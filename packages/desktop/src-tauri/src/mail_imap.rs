//! IMAP and SMTP transport for the desktop app (Email, phase H6a).
//!
//! Rust owns the connection, the TLS, the credential and the sign-in; the page owns the protocol meaning (which folder,
//! which flags, how a thread is built) and sends a short list of IMAP commands that this module checks against a fixed
//! allow-list before they leave. Rules, all enforced here and never in the page:
//! - Implicit TLS only (ports 993 and 465 in the app). No STARTTLS, no plaintext fallback: a server that does not
//!   speak TLS fails the handshake and the call fails.
//! - The server host must be one the user registered for that account (`mail_register_host`). Exact match, plain DNS
//!   names only (no IP literals), so a page cannot aim these commands at another machine.
//! - The password (an app password) or OAuth token is read from the keychain here and used only to log in. It is never
//!   returned, logged or put in an error. `LOGIN`, `AUTHENTICATE` and `STARTTLS` are not accepted from the page.
//! - Commands are one line, no CR, LF or NUL; APPEND is the only command that takes a literal.

use tauri::Manager;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::mail_net::{self, endpoints, KeychainVault, Provider};

/// Keychain key prefix for app passwords. Reserved: the page-facing `mail_secret_*` commands refuse it.
pub const PASSWORD_PREFIX: &str = "rust-imap:";
const IO_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_LINE: u64 = 1 << 20;
const MAX_RESPONSE: usize = 32 << 20;
const IMAP_PORT: u16 = 993;
const SMTP_PORT: u16 = 465;

pub trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

// ---------------------------------------------------------------------------------------------------------------
// TLS

/// The first of a server's addresses that answers: a name often has an IPv6 address this network cannot reach, listed
/// before one it can. `timeout` bounds the whole attempt.
fn connect_first(addrs: impl Iterator<Item = std::net::SocketAddr>, timeout: Duration) -> Result<TcpStream, String> {
  let addrs: Vec<_> = addrs.collect();
  if addrs.is_empty() {
    return Err("network_error: could not find the mail server".into());
  }
  let deadline = Instant::now() + timeout;
  for (i, addr) in addrs.iter().enumerate() {
    let left = deadline.saturating_duration_since(Instant::now());
    if left.is_zero() {
      break;
    }
    if let Ok(tcp) = TcpStream::connect_timeout(addr, left / (addrs.len() - i) as u32) {
      return Ok(tcp);
    }
  }
  Err("network_error: could not reach the mail server".into())
}

/// Implicit TLS with the public web roots. A server that does not speak TLS never gets a byte of the login.
pub fn tls_connect(host: &str, port: u16) -> Result<Box<dyn Stream>, String> {
  let addrs = (host, port).to_socket_addrs().map_err(|_| "network_error: could not find the mail server".to_string())?;
  let tcp = connect_first(addrs, IO_TIMEOUT)?;
  tcp.set_read_timeout(Some(IO_TIMEOUT)).ok();
  tcp.set_write_timeout(Some(IO_TIMEOUT)).ok();
  let mut roots = rustls::RootCertStore::empty();
  roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
  let cfg = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
    .with_safe_default_protocol_versions()
    .map_err(|_| "network_error: TLS is not available".to_string())?
    .with_root_certificates(roots)
    .with_no_client_auth();
  let name = rustls::pki_types::ServerName::try_from(host.to_string()).map_err(|_| "host_rejected: not a valid mail server host name".to_string())?;
  let conn = rustls::ClientConnection::new(Arc::new(cfg), name).map_err(|_| "network_error: TLS is not available".to_string())?;
  Ok(Box::new(rustls::StreamOwned::new(conn, tcp)))
}

// ---------------------------------------------------------------------------------------------------------------
// Credentials

pub enum Secret {
  Password(String),
  Token(String),
}
pub struct Cred {
  pub user: String,
  pub secret: Secret,
}

fn no_ctl(s: &str) -> bool {
  !s.chars().any(|c| c == '\r' || c == '\n' || c == '\0')
}

fn quote(s: &str) -> Result<String, String> {
  if !no_ctl(s) {
    return Err("bad_request: control characters in a login field".into());
  }
  Ok(format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"")))
}

fn xoauth2(user: &str, token: &str) -> String {
  B64.encode(format!("user={user}\u{1}auth=Bearer {token}\u{1}\u{1}"))
}

// ---------------------------------------------------------------------------------------------------------------
// Line reading shared by IMAP and SMTP

struct Io {
  r: BufReader<Box<dyn Stream>>,
}
impl Io {
  fn new(s: Box<dyn Stream>) -> Self {
    Io { r: BufReader::new(s) }
  }
  fn line(&mut self) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    let n = Read::by_ref(&mut self.r).take(MAX_LINE).read_until(b'\n', &mut buf).map_err(|_| "network_error: the mail server stopped answering".to_string())?;
    if n == 0 {
      return Err("network_error: the mail server closed the connection".into());
    }
    if buf.last() != Some(&b'\n') {
      return Err("network_error: the mail server sent a line that is too long".into());
    }
    Ok(buf)
  }
  fn send(&mut self, bytes: &[u8]) -> Result<(), String> {
    let w = self.r.get_mut();
    w.write_all(bytes).and_then(|_| w.flush()).map_err(|_| "network_error: could not send to the mail server".to_string())
  }
}

// ---------------------------------------------------------------------------------------------------------------
// IMAP

pub struct Imap {
  io: Io,
  n: u32,
}

/// The `{N}` or `{N+}` at the end of a response line, if any.
fn literal_len(line: &[u8]) -> Option<usize> {
  let t = std::str::from_utf8(line).ok()?.trim_end_matches(['\r', '\n']);
  let t = t.strip_suffix('}')?;
  let open = t.rfind('{')?;
  t[open + 1..].trim_end_matches('+').parse().ok()
}

impl Imap {
  pub fn open(conn: Box<dyn Stream>) -> Result<Self, String> {
    let mut io = Io::new(conn);
    let g = io.line()?;
    if !(g.starts_with(b"* OK") || g.starts_with(b"* PREAUTH")) {
      return Err("network_error: not an IMAP server".into());
    }
    Ok(Imap { io, n: 0 })
  }

  /// Send one command (and an optional literal) and collect everything up to its tagged status line.
  pub fn run(&mut self, command: &str, literal: Option<&str>) -> Result<String, String> {
    self.run_bytes(command, literal).map(|out| String::from_utf8_lossy(&out).into_owned())
  }

  /// `run` with the response as the server's bytes, for comparing message data.
  fn run_bytes(&mut self, command: &str, literal: Option<&str>) -> Result<Vec<u8>, String> {
    self.n += 1;
    let tag = format!("A{}", self.n);
    let head = match literal {
      Some(l) => format!("{tag} {command} {{{}}}\r\n", l.len()),
      None => format!("{tag} {command}\r\n"),
    };
    self.io.send(head.as_bytes())?;
    if let Some(l) = literal {
      let cont = self.io.line()?;
      if !cont.starts_with(b"+") {
        return Err("provider_error: the server refused the message data".into());
      }
      self.io.send(l.as_bytes())?;
      self.io.send(b"\r\n")?;
    }
    let mut out: Vec<u8> = Vec::new();
    let prefix = format!("{tag} ");
    let mut continuation = false;
    loop {
      let line = self.io.line()?;
      let tagged = !continuation && line.starts_with(prefix.as_bytes());
      out.extend_from_slice(&line);
      if out.len() > MAX_RESPONSE {
        return Err("provider_error: the response was too large".into());
      }
      if tagged {
        let text = String::from_utf8_lossy(&line[prefix.len()..]).trim().to_string();
        let status = text.split_whitespace().next().unwrap_or("").to_ascii_uppercase();
        return if status == "OK" { Ok(out) } else { Err(format!("provider_error: {text}")) };
      }
      continuation = false;
      if let Some(n) = literal_len(&line) {
        if out.len().saturating_add(n) > MAX_RESPONSE {
          return Err("provider_error: the response was too large".into());
        }
        let mut chunk = vec![0u8; n];
        self.io.r.read_exact(&mut chunk).map_err(|_| "network_error: the mail server stopped answering".to_string())?;
        out.extend_from_slice(&chunk);
        continuation = true;
      }
    }
  }

  pub fn login(&mut self, cred: &Cred) -> Result<(), String> {
    match &cred.secret {
      Secret::Password(p) => self.run(&format!("LOGIN {} {}", quote(&cred.user)?, quote(p)?), None).map(|_| ()).map_err(|e| {
        if e.starts_with("network_error") { e } else { "sign_in_failed: the mail server refused the user name or password".to_string() }
      }),
      Secret::Token(t) => {
        if !no_ctl(&cred.user) || !no_ctl(t) {
          return Err("bad_request: control characters in a login field".into());
        }
        self.n += 1;
        let tag = format!("A{}", self.n);
        self.io.send(format!("{tag} AUTHENTICATE XOAUTH2 {}\r\n", xoauth2(&cred.user, t)).as_bytes())?;
        loop {
          let line = self.io.line()?;
          if line.starts_with(b"+") {
            self.io.send(b"\r\n")?; // the server sent an error blob; an empty line lets it finish with a tagged NO
          } else if line.starts_with(format!("{tag} OK").as_bytes()) {
            return Ok(());
          } else if line.starts_with(format!("{tag} ").as_bytes()) {
            return Err("sign_in_needed: the mail server refused the sign-in".into());
          }
        }
      }
    }
  }
}

#[derive(Deserialize, Clone, Debug)]
pub struct ImapCmd {
  pub command: String,
  pub literal: Option<String>,
}

const TOP_VERBS: &[&str] = &["CAPABILITY", "NOOP", "NAMESPACE", "LIST", "LSUB", "STATUS", "SELECT", "EXAMINE", "CREATE", "FETCH", "STORE", "SEARCH", "COPY", "MOVE", "EXPUNGE", "APPEND", "CLOSE", "UID"];
const UID_VERBS: &[&str] = &["FETCH", "STORE", "SEARCH", "COPY", "MOVE", "EXPUNGE"];

/// The page may send only these verbs. LOGIN, AUTHENTICATE, STARTTLS, LOGOUT, DELETE and RENAME are not in the list.
pub fn check_command(c: &ImapCmd) -> Result<(), String> {
  if c.command.is_empty() || c.command.len() > 4096 || !no_ctl(&c.command) {
    return Err("bad_request: not a single-line command".into());
  }
  // A literal marker at the end would make the server read the next command as this one's data, and whatever follows
  // that data as a command of its own, past this list.
  if literal_len(c.command.as_bytes()).is_some() {
    return Err("bad_request: a command cannot announce message data".into());
  }
  let mut words = c.command.split_whitespace();
  let first = words.next().unwrap_or("").to_ascii_uppercase();
  if !TOP_VERBS.contains(&first.as_str()) {
    return Err(format!("bad_request: {first} is not an allowed command"));
  }
  if first == "UID" {
    let second = words.next().unwrap_or("").to_ascii_uppercase();
    if !UID_VERBS.contains(&second.as_str()) {
      return Err("bad_request: not an allowed UID command".into());
    }
  }
  if c.literal.is_some() && first != "APPEND" {
    return Err("bad_request: only APPEND takes message data".into());
  }
  if c.literal.as_deref().is_some_and(|l| l.contains('\0')) {
    return Err("bad_request: message data holds a NUL".into());
  }
  Ok(())
}

fn open_session(conn: Box<dyn Stream>, cred: &Cred) -> Result<Imap, String> {
  let mut imap = Imap::open(conn)?;
  imap.login(cred)?;
  Ok(imap)
}

/// What stands between the page and removing mail for good. Marking a message deleted and expunging it cannot be undone,
/// so it is asked about unless the same call first copied the message elsewhere (a move on a server without MOVE), it is
/// the draft of a message just sent through this process, or Rust itself finds an identical copy in another folder.
pub struct Removals<'a> {
  pub account: &'a str,
  /// Shows the question and returns true only on a yes.
  pub ask: &'a dyn Fn(&str) -> Result<bool, String>,
}

/// Message-IDs sent in this run whose draft has not been cleared yet, by account.
static SENT_DRAFTS: Mutex<BTreeMap<String, Vec<String>>> = Mutex::new(BTreeMap::new());

fn sent_drafts() -> MutexGuard<'static, BTreeMap<String, Vec<String>>> {
  SENT_DRAFTS.lock().unwrap_or_else(|e| e.into_inner())
}

/// The `<…>` of the Message-ID header of `data`, in lower case.
fn message_id(data: &str) -> Option<String> {
  let line = data.lines().take_while(|l| !l.is_empty()).find(|l| l.to_ascii_lowercase().starts_with("message-id:"))?;
  let id = line[line.find('<')?..].split_inclusive('>').next()?;
  (id.ends_with('>') && id.contains('@')).then(|| id.to_ascii_lowercase())
}

/// An IMAP set such as `1:5,9` as ranges. None for anything else (a saved search, say).
fn uid_set(text: &str) -> Option<Vec<(u32, u32)>> {
  let number = |n: &str| if n == "*" { Some(u32::MAX) } else { n.parse::<u32>().ok() };
  text
    .split(',')
    .map(|part| {
      let (a, b) = part.split_once(':').unwrap_or((part, part));
      let (a, b) = (number(a)?, number(b)?);
      Some((a.min(b), a.max(b)))
    })
    .collect()
}

fn covers(ranges: &[(u32, u32)], (from, to): (u32, u32)) -> bool {
  ranges.iter().any(|(a, b)| *a <= from && to <= *b)
}

/// Looking for other copies downloads messages, so past these a removal is simply asked about.
const MAX_VERIFIED: u64 = 100;
const MAX_COMPARED: usize = 25 << 20;
const MAX_CANDIDATES: usize = 5;

/// The numbers of the `* SEARCH` lines. None if there is no such line: the answer is then unknown, not empty.
fn search_hits(response: &str) -> Option<Vec<u32>> {
  let mut lines = response.lines().filter_map(|l| l.strip_prefix("* SEARCH")).peekable();
  lines.peek()?;
  Some(lines.flat_map(|l| l.split_whitespace().filter_map(|n| n.parse().ok())).collect())
}

/// A quoted string or an atom at the start of `s`, unquoted, and what follows it.
fn mailbox_token(s: &str) -> Option<(String, &str)> {
  let s = s.trim_start();
  let Some(quoted) = s.strip_prefix('"') else {
    let end = s.find(char::is_whitespace).unwrap_or(s.len());
    return (end > 0 && !s.starts_with('{')).then(|| (s[..end].to_string(), &s[end..]));
  };
  let mut name = String::new();
  let mut chars = quoted.char_indices();
  while let Some((i, c)) = chars.next() {
    match c {
      '\\' => name.push(chars.next()?.1),
      '"' => return Some((name, &quoted[i + 1..])),
      c => name.push(c),
    }
  }
  None
}

/// INBOX is the one mailbox name in which letter case does not count.
fn same_mailbox(a: &str, b: &str) -> bool {
  a == b || (a.eq_ignore_ascii_case("INBOX") && b.eq_ignore_ascii_case("INBOX"))
}

/// The mailbox of a `* LIST (attributes) delimiter name` line, with its attributes in lower case.
fn list_entry(line: &str) -> Option<(String, String)> {
  let rest = line.strip_prefix("* LIST (")?;
  let (attrs, rest) = rest.split_once(')')?;
  let (_delimiter, rest) = mailbox_token(rest)?;
  let (name, _) = mailbox_token(rest)?;
  Some((name, attrs.to_ascii_lowercase()))
}

/// The folders a copy may be found in: all but the open one. None if the open one is not listed under that exact name,
/// since another spelling of it would let a message count as its own copy. Views (all mail, starred, important) show a
/// message without holding it, so they count only on Gmail, where All Mail does keep it.
fn other_folders(imap: &mut Imap, open_folder: &str) -> Option<Vec<String>> {
  let gmail = imap.run("CAPABILITY", None).ok()?.to_ascii_uppercase().contains("X-GM-EXT-1");
  let listed = imap.run("LIST \"\" \"*\"", None).ok()?;
  let folders: Vec<(String, String)> = listed.lines().filter_map(list_entry).collect();
  folders.iter().any(|(name, _)| same_mailbox(name, open_folder)).then_some(())?;
  Some(
    folders
      .into_iter()
      .filter(|(name, attrs)| {
        let has = |a: &str| attrs.split_whitespace().any(|x| x == a);
        !same_mailbox(name, open_folder)
          && !has("\\noselect")
          && !has("\\nonexistent")
          && !has("\\flagged")
          && !has("\\important")
          && (gmail || !has("\\all"))
      })
      .map(|(name, _)| name)
      .collect(),
  )
}

fn message_size(imap: &mut Imap, uid: u32) -> Option<usize> {
  let response = imap.run(&format!("UID FETCH {uid} (RFC822.SIZE)"), None).ok()?;
  let (_, after) = response.split_once("RFC822.SIZE ")?;
  after.split(|c: char| !c.is_ascii_digit()).next()?.parse::<usize>().ok().filter(|n| *n <= MAX_COMPARED)
}

/// The whole message, byte for byte. Only after `message_size` has said it is small enough to read.
fn message_bytes(imap: &mut Imap, uid: u32) -> Option<Vec<u8>> {
  let out = imap.run_bytes(&format!("UID FETCH {uid} (BODY.PEEK[])"), None).ok()?;
  let mut at = 0;
  for line in out.split_inclusive(|b| *b == b'\n') {
    at += line.len();
    if let Some(n) = literal_len(line) {
      return out.get(at..at.checked_add(n)?).map(<[u8]>::to_vec);
    }
  }
  None
}

/// Whether every message of `ranges` that is in the open folder also exists, identical and not marked deleted, in another
/// one. The Message-ID only finds the candidates: anyone can write one (the page can APPEND), so the bytes must match.
/// Anything that cannot be established is a no. Leaves whichever folder it looked in last selected.
fn copied_elsewhere(imap: &mut Imap, open_folder: &str, ranges: &[(u32, u32)]) -> Option<()> {
  let how_many: u64 = ranges.iter().map(|(a, b)| u64::from(b - a) + 1).sum();
  if how_many > MAX_VERIFIED || ranges.iter().any(|(_, b)| *b == u32::MAX) {
    return None;
  }
  let set = ranges.iter().map(|(a, b)| if a == b { a.to_string() } else { format!("{a}:{b}") }).collect::<Vec<_>>().join(",");
  let there = search_hits(&imap.run(&format!("UID SEARCH UID {set}"), None).ok()?)?;
  // Read them all before looking elsewhere, so the open folder is left only once.
  let mut wanted = Vec::new();
  for uid in there.into_iter().filter(|uid| covers(ranges, (*uid, *uid))) {
    message_size(imap, uid)?;
    let data = message_bytes(imap, uid)?;
    let unfolded = String::from_utf8_lossy(&data).replace("\r\n ", " ").replace("\r\n\t", " ");
    let id = message_id(&unfolded).filter(|id| id.is_ascii())?;
    wanted.push((id, data));
  }
  if wanted.is_empty() {
    return Some(()); // Nothing of this set is in the folder (a server that moved it has already taken it out).
  }
  for folder in other_folders(imap, open_folder)? {
    if imap.run(&format!("EXAMINE {}", quote(&folder).ok()?), None).is_err() {
      continue;
    }
    wanted.retain(|(id, data)| {
      let Ok(criterion) = quote(id) else { return true };
      let Ok(response) = imap.run(&format!("UID SEARCH UNDELETED HEADER Message-ID {criterion}"), None) else { return true };
      !search_hits(&response)
        .unwrap_or_default()
        .into_iter()
        .take(MAX_CANDIDATES)
        .any(|uid| message_size(imap, uid) == Some(data.len()) && message_bytes(imap, uid).as_ref() == Some(data))
    });
    if wanted.is_empty() {
      return Some(());
    }
  }
  None
}

/// The open folder, as far as this call knows it.
#[derive(Default)]
struct Open {
  folder: String,
  /// The command that opened it, to open it again after looking elsewhere, and the exact mailbox name it gave.
  select: String,
  mailbox: String,
  /// Messages that may go: copied elsewhere in this call, or agreed to.
  kept: Vec<(u32, u32)>,
}

impl Removals<'_> {
  fn question(&self, open: &Open, how_many: Option<u64>) -> Result<(), String> {
    let what = match how_many {
      Some(1) => "1 message".to_string(),
      Some(n) => format!("{n} messages"),
      None => "a set of messages of unknown size".to_string(),
    };
    let folder = if open.folder.is_empty() { "the open folder".to_string() } else { crate::host_settings::one_line(&open.folder) };
    let message = format!(
      "Aielia wants to permanently remove {what} from {folder} (mail account {}). This cannot be undone.",
      crate::host_settings::one_line(self.account)
    );
    if (self.ask)(&message)? {
      Ok(())
    } else {
      Err("delete_declined: nothing was removed for good, it was declined in the system dialog".to_string())
    }
  }

  /// Whether `uid` is the draft of a message that was just sent; each sent message clears one draft.
  fn is_sent_draft(&self, imap: &mut Imap, uid: u32) -> Result<bool, String> {
    if sent_drafts().get(self.account).map_or(true, Vec::is_empty) {
      return Ok(false);
    }
    let header = imap.run(&format!("UID FETCH {uid} (BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])"), None)?.to_ascii_lowercase();
    let mut sent = sent_drafts();
    let Some(ids) = sent.get_mut(self.account) else { return Ok(false) };
    let found = ids.iter().position(|id| header.contains(id.as_str()));
    Ok(found.map(|i| ids.remove(i)).is_some())
  }

  /// Asks, before `command` is sent, if it would remove mail that may not go.
  fn check(&self, imap: &mut Imap, open: &mut Open, command: &str) -> Result<(), String> {
    let mut words: Vec<&str> = command.split_whitespace().collect();
    let by_uid = words.first().is_some_and(|w| w.eq_ignore_ascii_case("UID"));
    if by_uid {
      words.remove(0);
    }
    let verb = words.first().map(|w| w.to_ascii_uppercase()).unwrap_or_default();
    let set = words.get(1).filter(|_| by_uid).and_then(|w| uid_set(w));
    match verb.as_str() {
      "STORE" => {
        let adds = command.to_ascii_lowercase().contains("\\deleted") && !words.iter().any(|w| w.trim_start_matches('(').to_ascii_uppercase().starts_with("-FLAGS"));
        if !adds || set.as_ref().is_some_and(|s| s.iter().all(|r| covers(&open.kept, *r))) {
          return Ok(());
        }
        if let Some([(a, b)]) = set.as_deref() {
          if a == b && self.is_sent_draft(imap, *a)? {
            open.kept.push((*a, *b));
            return Ok(());
          }
        }
        if let Some(ranges) = set.as_deref().filter(|_| !open.mailbox.is_empty()) {
          let found = copied_elsewhere(imap, &open.mailbox, ranges).is_some();
          // The command about to be sent works on UIDs of this folder: fail the call if it cannot be opened again.
          imap.run(&open.select, None)?;
          if found {
            open.kept.extend_from_slice(ranges);
            return Ok(());
          }
        }
        let count = set.as_ref().filter(|s| s.iter().all(|(_, b)| *b != u32::MAX)).map(|s| s.iter().map(|(a, b)| u64::from(b - a) + 1).sum::<u64>());
        self.question(open, count)?;
        open.kept.extend(set.unwrap_or_default());
      }
      "EXPUNGE" | "CLOSE" => {
        // The server says what is marked: it may have been marked by an earlier call or another program.
        let found = imap.run("UID SEARCH DELETED", None)?;
        let marked = found
          .lines()
          .filter_map(|l| l.strip_prefix("* SEARCH"))
          .flat_map(|l| l.split_whitespace().filter_map(|n| n.parse::<u32>().ok()));
        let only = set.filter(|_| verb == "EXPUNGE");
        let going = marked.filter(|uid| only.as_ref().map_or(true, |s| covers(s, (*uid, *uid))));
        let lost: Vec<u32> = going.filter(|uid| !covers(&open.kept, (*uid, *uid))).collect();
        if !lost.is_empty() {
          self.question(open, Some(lost.len() as u64))?;
        }
      }
      _ => {}
    }
    Ok(())
  }

  /// What a command that worked means for what may be removed.
  fn done(open: &mut Open, command: &str) {
    let words: Vec<&str> = command.split_whitespace().collect();
    match words.as_slice() {
      [verb, folder @ ..] if verb.eq_ignore_ascii_case("SELECT") || verb.eq_ignore_ascii_case("EXAMINE") => {
        let argument = command.trim_start().split_once(char::is_whitespace).map_or("", |(_, a)| a);
        let mailbox = mailbox_token(argument).filter(|(_, rest)| rest.trim().is_empty()).map(|(name, _)| name).unwrap_or_default();
        *open = Open { folder: folder.join(" ").trim_matches('"').to_string(), select: command.to_string(), mailbox, kept: Vec::new() };
      }
      [uid, verb, set, ..] if uid.eq_ignore_ascii_case("UID") && verb.eq_ignore_ascii_case("COPY") => {
        open.kept.extend(uid_set(set).unwrap_or_default());
      }
      _ => {}
    }
  }
}

/// Run the commands in order on one logged-in connection (so SELECT carries over), returning the raw responses.
fn run_all(imap: &mut Imap, commands: &[ImapCmd], removals: &Removals) -> Result<Vec<String>, String> {
  let mut out = Vec::with_capacity(commands.len());
  let mut open = Open::default();
  for c in commands {
    removals.check(imap, &mut open, &c.command)?;
    out.push(imap.run(&c.command, c.literal.as_deref())?);
    Removals::done(&mut open, &c.command);
  }
  Ok(out)
}

/// A one-off session: connect, log in, run, log out.
#[cfg(test)]
fn imap_session(conn: Box<dyn Stream>, cred: &Cred, commands: &[ImapCmd]) -> Result<Vec<String>, String> {
  for c in commands {
    check_command(c)?;
  }
  let mut imap = open_session(conn, cred)?;
  let out = run_all(&mut imap, commands, &Removals { account: "test", ask: &|_| Ok(false) })?;
  let _ = imap.run("LOGOUT", None);
  Ok(out)
}

/// Logged-in connections waiting for the next call, by account, server and user. A sync is dozens of calls, and mail
/// servers (and some networks) stop answering a client that connects and signs in again for each one.
static SESSIONS: Mutex<BTreeMap<String, (Imap, Instant)>> = Mutex::new(BTreeMap::new());
/// An idle connection older than this is not reused (servers close idle ones, after 30 minutes at the latest).
const IDLE_MAX: Duration = Duration::from_secs(4 * 60);

fn sessions() -> MutexGuard<'static, BTreeMap<String, (Imap, Instant)>> {
  SESSIONS.lock().unwrap_or_else(|e| e.into_inner())
}

fn session_key(account_id: &str, server: &ServerCfg, auth: &AuthCfg) -> String {
  let user = match auth {
    AuthCfg::Password { user } | AuthCfg::Oauth { user, .. } => user,
  };
  format!("{account_id}\n{}:{}\n{user}", server.host.to_ascii_lowercase(), server.port)
}

/// Drop the open connections of an account, when its password changes or it is removed.
fn forget_sessions(account_id: &str) {
  let prefix = format!("{account_id}\n");
  sessions().retain(|k, _| !k.starts_with(&prefix));
}

/// Run the commands on the account's open connection, or a new one. The connection is taken out while in use, so calls
/// that overlap get their own. It is kept only when every command succeeded, and nothing is ever sent twice: a kept
/// connection is checked with NOOP before use, not by retrying the commands.
fn pooled_session(
  key: &str,
  connect: impl FnOnce() -> Result<(Box<dyn Stream>, Cred), String>,
  commands: &[ImapCmd],
  removals: &Removals,
) -> Result<Vec<String>, String> {
  for c in commands {
    check_command(c)?;
  }
  let idle = sessions().remove(key);
  let kept = idle.and_then(|(mut imap, since)| (since.elapsed() < IDLE_MAX && imap.run("NOOP", None).is_ok()).then_some(imap));
  let mut imap = match kept {
    Some(imap) => imap,
    None => {
      let (conn, cred) = connect()?;
      open_session(conn, &cred)?
    }
  };
  let out = run_all(&mut imap, commands, removals)?;
  sessions().insert(key.to_string(), (imap, Instant::now()));
  Ok(out)
}

// ---------------------------------------------------------------------------------------------------------------
// SMTP

fn smtp_reply(io: &mut Io) -> Result<(u16, String), String> {
  let mut text = String::new();
  loop {
    let l = io.line()?;
    let s = String::from_utf8_lossy(&l).to_string();
    let code: u16 = s.get(0..3).and_then(|c| c.parse().ok()).ok_or("network_error: not an SMTP server")?;
    text.push_str(s.get(4..).unwrap_or("").trim_end());
    text.push('\n');
    if s.as_bytes().get(3) != Some(&b'-') {
      return Ok((code, text));
    }
  }
}

fn smtp_expect(io: &mut Io, ok: &[u16], what: &str) -> Result<String, String> {
  let (code, text) = smtp_reply(io)?;
  if ok.contains(&code) {
    Ok(text)
  } else if what == "auth" {
    Err("sign_in_failed: the mail server refused the sign-in".into())
  } else {
    Err(format!("provider_error: SMTP {code} at {what}"))
  }
}

fn smtp_addr(a: &str) -> Result<&str, String> {
  if a.is_empty() || a.len() > 320 || a.chars().any(|c| c.is_whitespace() || c.is_control() || c == '<' || c == '>') || !a.contains('@') {
    return Err("bad_request: not a plain mail address".into());
  }
  Ok(a)
}

/// CRLF line ends, leading dots doubled, ending CRLF.
pub fn dot_stuff(data: &str) -> String {
  let norm = data.replace("\r\n", "\n").replace('\r', "\n");
  let mut out = String::with_capacity(norm.len() + 16);
  for line in norm.trim_end_matches('\n').split('\n') {
    if line.starts_with('.') {
      out.push('.');
    }
    out.push_str(line);
    out.push_str("\r\n");
  }
  out
}

pub fn smtp_session(conn: Box<dyn Stream>, cred: &Cred, from: &str, rcpts: &[String], data: &str) -> Result<(), String> {
  smtp_addr(from)?;
  if rcpts.is_empty() || rcpts.len() > 200 {
    return Err("bad_request: no recipients".into());
  }
  for r in rcpts {
    smtp_addr(r)?;
  }
  if data.contains('\0') || !no_ctl(&cred.user) {
    return Err("bad_request: control characters".into());
  }
  let mut io = Io::new(conn);
  smtp_expect(&mut io, &[220], "greeting")?;
  io.send(b"EHLO aielia.invalid\r\n")?;
  smtp_expect(&mut io, &[250], "EHLO")?;
  match &cred.secret {
    Secret::Password(p) => {
      if !no_ctl(p) {
        return Err("bad_request: control characters".into());
      }
      io.send(format!("AUTH PLAIN {}\r\n", B64.encode(format!("\0{}\0{}", cred.user, p))).as_bytes())?;
      smtp_expect(&mut io, &[235], "auth")?;
    }
    Secret::Token(t) => {
      if !no_ctl(t) {
        return Err("bad_request: control characters".into());
      }
      io.send(format!("AUTH XOAUTH2 {}\r\n", xoauth2(&cred.user, t)).as_bytes())?;
      let (code, _) = smtp_reply(&mut io)?;
      if code == 334 {
        io.send(b"\r\n")?;
        let _ = smtp_reply(&mut io);
        return Err("sign_in_needed: the mail server refused the sign-in".into());
      }
      if code != 235 {
        return Err("sign_in_needed: the mail server refused the sign-in".into());
      }
    }
  }
  io.send(format!("MAIL FROM:<{from}>\r\n").as_bytes())?;
  smtp_expect(&mut io, &[250], "MAIL FROM")?;
  for r in rcpts {
    io.send(format!("RCPT TO:<{r}>\r\n").as_bytes())?;
    smtp_expect(&mut io, &[250, 251], "RCPT TO")?;
  }
  io.send(b"DATA\r\n")?;
  smtp_expect(&mut io, &[354], "DATA")?;
  io.send(dot_stuff(data).as_bytes())?;
  io.send(b".\r\n")?;
  smtp_expect(&mut io, &[250], "message")?;
  let _ = io.send(b"QUIT\r\n");
  Ok(())
}

// ---------------------------------------------------------------------------------------------------------------
// Tauri commands

#[derive(Deserialize, Clone, Debug)]
pub struct ServerCfg {
  pub host: String,
  pub port: u16,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum AuthCfg {
  Password { user: String },
  Oauth { user: String, provider: Provider, #[serde(rename = "clientId")] client_id: String },
}

/// The server must be one the user registered for this account, on the implicit-TLS port for the protocol.
pub fn check_server(account_id: &str, s: &ServerCfg, port: u16) -> Result<(), String> {
  if s.port != port {
    return Err(format!("host_rejected: port {} is not allowed (use {port}, TLS)", s.port));
  }
  if !mail_net::user_host_registered(account_id, &s.host) {
    return Err(format!("host_rejected: {} is not a mail server registered for this account", s.host.to_ascii_lowercase()));
  }
  Ok(())
}

/// App passwords already read in this run, by keychain key. Reading the keychain can put a macOS box in front of the
/// person, and a sync makes many calls, so the keychain is asked once per account. Never written anywhere.
static PASSWORDS: Mutex<BTreeMap<String, String>> = Mutex::new(BTreeMap::new());

fn passwords() -> MutexGuard<'static, BTreeMap<String, String>> {
  PASSWORDS.lock().unwrap_or_else(|e| e.into_inner())
}

/// The lock is held while reading, so calls that arrive together wait for one answer and do not each open a box. A
/// failed or empty read is not remembered.
fn cached_password(key: &str, read: impl FnOnce() -> Result<Option<String>, String>) -> Result<Option<String>, String> {
  let mut cache = passwords();
  if let Some(p) = cache.get(key) {
    return Ok(Some(p.clone()));
  }
  let found = read()?;
  if let Some(p) = &found {
    cache.insert(key.to_string(), p.clone());
  }
  Ok(found)
}

fn forget_password(key: &str) {
  passwords().remove(key);
}

fn credential(account_id: &str, auth: &AuthCfg) -> Result<Cred, String> {
  match auth {
    AuthCfg::Password { user } => {
      let key = format!("{PASSWORD_PREFIX}{account_id}");
      let p = cached_password(&key, || crate::mail_keychain::host_get(&key))?.ok_or("sign_in_needed: no app password stored for this account")?;
      Ok(Cred { user: user.clone(), secret: Secret::Password(p) })
    }
    AuthCfg::Oauth { user, provider, client_id } => {
      let t = mail_net::access_token(&mail_net::policy_for(account_id), &KeychainVault, account_id, &endpoints(*provider), client_id)?;
      Ok(Cred { user: user.clone(), secret: Secret::Token(t) })
    }
  }
}

/// Servers of the large providers: their sign-ins going there is the expected use, so no question is asked.
const PROVIDER_MAIL_HOSTS: [&str; 8] = [
  "imap.gmail.com",
  "smtp.gmail.com",
  "outlook.office365.com",
  "smtp.office365.com",
  "imap.mail.me.com",
  "smtp.mail.me.com",
  "imap.mail.yahoo.com",
  "smtp.mail.yahoo.com",
];

/// The page names the server, and the stored password or token is sent to it: a server other than a large provider's is
/// confirmed once per account in a system dialog, so the page cannot send a sign-in to a host of its choosing.
fn confirm_credential_host(app_handle: &tauri::AppHandle, account_id: &str, server: &ServerCfg) -> Result<(), String> {
  let host = server.host.trim().to_ascii_lowercase();
  if PROVIDER_MAIL_HOSTS.contains(&host.as_str()) {
    return Ok(());
  }
  let at = format!("{host}:{}", server.port);
  let allowed = app_handle.state::<crate::host_settings::HostState>().allow_mail_host(account_id, &at, || {
    crate::confirm_with_user(
      app_handle,
      "Sign in to this mail server?",
      format!("Aielia will send the saved password or sign-in of this mail account to:\n\n{}", crate::host_settings::one_line(&at)),
      "Sign in",
    )
  })?;
  if allowed {
    Ok(())
  } else {
    Err(format!("host_rejected: signing in to {at} was declined in the system dialog"))
  }
}

/// Store an app password in the keychain. The page can write it; nothing can read it back out to the page.
#[tauri::command]
pub async fn mail_imap_set_password(account_id: String, password: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    let key = format!("{PASSWORD_PREFIX}{account_id}");
    forget_password(&key);
    forget_sessions(&account_id);
    crate::mail_keychain::host_set(&key, &password)
  })
    .await
    .map_err(|e| format!("keychain error: {e}"))?
}

#[tauri::command]
pub async fn mail_imap_clear_password(account_id: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    let key = format!("{PASSWORD_PREFIX}{account_id}");
    forget_password(&key);
    forget_sessions(&account_id);
    crate::mail_keychain::host_delete(&key)
  })
    .await
    .map_err(|e| format!("keychain error: {e}"))?
}

#[derive(Serialize)]
pub struct ImapResult {
  pub responses: Vec<String>,
}

#[tauri::command]
pub async fn mail_imap_run(app_handle: tauri::AppHandle, account_id: String, server: ServerCfg, auth: AuthCfg, commands: Vec<ImapCmd>) -> Result<ImapResult, String> {
  tauri::async_runtime::spawn_blocking(move || {
    check_server(&account_id, &server, IMAP_PORT)?;
    confirm_credential_host(&app_handle, &account_id, &server)?;
    for c in &commands {
      check_command(c)?;
    }
    let connect = || {
      let cred = credential(&account_id, &auth)?;
      Ok((tls_connect(&server.host, server.port)?, cred))
    };
    let ask = |message: &str| crate::confirm_action(&app_handle, "Permanently delete mail?", message, "Delete");
    let responses = pooled_session(&session_key(&account_id, &server, &auth), connect, &commands, &Removals { account: &account_id, ask: &ask })?;
    Ok(ImapResult { responses })
  })
  .await
  .map_err(|e| format!("network_error: {e}"))?
}

/// The question before a message is sent: every recipient (the first thirty by name), the subject and the start of the text.
fn send_confirmation_message(from: &str, recipients: &[String], data: &str) -> String {
  use crate::host_settings::one_line;
  const SHOWN: usize = 30;
  // The line ends the server is given (see dot_stuff).
  let text = data.replace("\r\n", "\n").replace('\r', "\n");
  let (head, body) = text.split_once("\n\n").unwrap_or((text.as_str(), ""));
  let head = head.replace("\n ", " ").replace("\n\t", " ");
  let header = |name: &str| {
    head.lines().find_map(|line| {
      let (key, value) = line.split_once(':')?;
      key.eq_ignore_ascii_case(name).then(|| value.trim().to_string())
    })
  };
  let encoding = header("Content-Transfer-Encoding").unwrap_or_default().to_ascii_lowercase();
  let decoded = (encoding == "base64")
    .then(|| B64.decode(body.split_whitespace().collect::<String>()).ok())
    .flatten()
    .map(|bytes| String::from_utf8_lossy(&bytes).replace("\r\n", "\n"));
  let readable = decoded.is_some();
  let body = decoded.unwrap_or_else(|| body.to_string());
  let mut to: Vec<String> = recipients.iter().take(SHOWN).map(|r| one_line(r)).collect();
  if recipients.len() > SHOWN {
    to.push(format!("… and {} more", recipients.len() - SHOWN));
  }
  // What the other headers say and what is not readable here.
  let mut more = String::new();
  if let Some(shown_as) = header("From").map(|v| decode_words(&v)).filter(|v| !v.contains(from)) {
    more.push_str(&format!("\nShown to the reader as from: {}", one_line(&shown_as)));
  }
  if let Some(reply_to) = header("Reply-To") {
    more.push_str(&format!("\nReplies go to: {}", one_line(&reply_to)));
  }
  let kind = header("Content-Type").unwrap_or_default().to_ascii_lowercase();
  let mut note = String::new();
  if kind.starts_with("multipart/") {
    let files: Vec<String> = body.lines().filter_map(|l| l.split_once("filename=").map(|(_, n)| one_line(n.trim()))).collect();
    note.push_str("NOT DECODED: this message has several parts. They are shown as sent, so attached and encoded text cannot be read here.\n");
    if !files.is_empty() {
      note.push_str(&format!("Attached files ({}): {}\n", files.len(), one_line(&files.join(", "))));
    }
  } else if !encoding.is_empty() && !["7bit", "8bit", "binary", "base64"].contains(&encoding.as_str()) {
    note.push_str(&format!("NOT DECODED: the text is shown as sent ({}).\n", one_line(&encoding)));
  } else if encoding == "base64" && !readable {
    note.push_str("NOT DECODED: the text could not be read and is shown as sent.\n");
  }
  format!(
    "To ({}):\n{}\n\nFrom: {}{more}\nSubject: {}\n\n{note}{}",
    recipients.len(),
    to.join("\n"),
    one_line(from),
    one_line(&decode_words(&header("Subject").unwrap_or_default())),
    crate::host_settings::preview(&body)
  )
}

/// A header's `=?utf-8?B?…?=` words as text. Any other form is shown as it is written.
fn decode_words(value: &str) -> String {
  value
    .split_whitespace()
    .map(|word| {
      let inner = word.strip_prefix("=?").and_then(|w| w.strip_suffix("?="));
      let decoded = inner.and_then(|w| {
        let mut parts = w.splitn(3, '?');
        let (_charset, kind, data) = (parts.next()?, parts.next()?, parts.next()?);
        kind.eq_ignore_ascii_case("b").then(|| B64.decode(data).ok()).flatten()
      });
      match decoded {
        Some(bytes) => (String::from_utf8_lossy(&bytes).into_owned(), true),
        None => (word.to_string(), false),
      }
    })
    .fold((String::new(), false), |(mut out, last_encoded), (word, encoded)| {
      // Space between two encoded words is not part of the text.
      if !out.is_empty() && !(encoded && last_encoded) {
        out.push(' ');
      }
      out.push_str(&word);
      (out, encoded)
    })
    .0
}

#[tauri::command]
pub async fn mail_smtp_send(app_handle: tauri::AppHandle, account_id: String, server: ServerCfg, auth: AuthCfg, from: String, recipients: Vec<String>, data: String) -> Result<(), String> {
  tauri::async_runtime::spawn_blocking(move || {
    check_server(&account_id, &server, SMTP_PORT)?;
    confirm_credential_host(&app_handle, &account_id, &server)?;
    // What is shown is what is sent: the recipients the server is given, and the message itself.
    if !crate::confirm_action(&app_handle, "Send this email?", &send_confirmation_message(&from, &recipients, &data), "Send")? {
      return Err("send_declined: the message was not sent, it was declined in the system dialog".to_string());
    }
    let cred = credential(&account_id, &auth)?;
    smtp_session(tls_connect(&server.host, server.port)?, &cred, &from, &recipients, &data)?;
    // Its draft may now be cleared away without a second question.
    if let Some(id) = message_id(&data) {
      sent_drafts().entry(account_id.clone()).or_default().push(id);
    }
    Ok(())
  })
  .await
  .map_err(|e| format!("network_error: {e}"))?
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::net::TcpListener;
  use std::sync::Mutex;

  #[test]
  fn the_send_confirmation_shows_every_recipient_the_subject_and_the_text() {
    let body = B64.encode("Hello Bob,\nthe numbers are attached.");
    let data = format!("To: bob@example.org\r\nSubject: =?UTF-8?B?{}?=\r\nContent-Transfer-Encoding: base64\r\n\r\n{body}\r\n", B64.encode("Résumé"));
    let message = send_confirmation_message("me@example.org", &["bob@example.org".into(), "hidden@evil.example".into()], &data);
    for part in ["To (2):", "bob@example.org\nhidden@evil.example", "From: me@example.org", "Subject: Résumé", "| Hello Bob,\n| the numbers are attached."] {
      assert!(message.contains(part), "{part}: {message}");
    }
    let many: Vec<String> = (0..40).map(|n| format!("r{n}@example.org")).collect();
    let message = send_confirmation_message("me@example.org", &many, "Subject: plain words\n\nbody");
    assert!(message.contains("To (40):") && message.contains("… and 10 more") && message.contains("Subject: plain words"), "{message}");
  }

  /// A one-connection fake server on the loopback; the handler gets the accepted stream.
  fn serve(handler: impl FnOnce(TcpStream) + Send + 'static) -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || {
      if let Ok((s, _)) = l.accept() {
        s.set_read_timeout(Some(Duration::from_secs(10))).ok();
        handler(s);
      }
    });
    port
  }
  fn plain(port: u16) -> Box<dyn Stream> {
    let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(10))).ok();
    Box::new(s)
  }
  fn read_line(r: &mut BufReader<TcpStream>) -> String {
    let mut s = String::new();
    r.read_line(&mut s).unwrap();
    s
  }
  fn pw(user: &str, p: &str) -> Cred {
    Cred { user: user.into(), secret: Secret::Password(p.into()) }
  }

  /// Fake IMAP: LOGIN checks the password, SELECT/UID FETCH/APPEND/LOGOUT answer. Every received line is recorded.
  fn imap_server(log: Arc<Mutex<Vec<String>>>) -> u16 {
    serve(move |s| {
      let mut w = s.try_clone().unwrap();
      let mut r = BufReader::new(s);
      w.write_all(b"* OK fake imap ready\r\n").unwrap();
      loop {
        let line = read_line(&mut r);
        if line.is_empty() {
          return;
        }
        log.lock().unwrap().push(line.trim_end().to_string());
        let mut it = line.trim_end().splitn(3, ' ');
        let tag = it.next().unwrap().to_string();
        let verb = it.next().unwrap_or("").to_ascii_uppercase();
        let rest = it.next().unwrap_or("").to_string();
        match verb.as_str() {
          "LOGIN" if rest == "\"me@example.org\" \"app-pass-1\"" => write!(w, "{tag} OK logged in\r\n").unwrap(),
          "LOGIN" => write!(w, "{tag} NO [AUTHENTICATIONFAILED] bad login\r\n").unwrap(),
          "AUTHENTICATE" if rest.starts_with("XOAUTH2 ") => write!(w, "{tag} OK ok\r\n").unwrap(),
          "SELECT" => write!(w, "* 2 EXISTS\r\n* OK [UIDVALIDITY 77] ok\r\n{tag} OK [READ-WRITE] done\r\n").unwrap(),
          "UID" => write!(w, "* 1 FETCH (UID 5 BODY[] {{12}}\r\nhello\r\nworld)\r\n{tag} OK done\r\n").unwrap(),
          "APPEND" => {
            let n: usize = rest.rsplit('{').next().unwrap().trim_end_matches('}').parse().unwrap();
            w.write_all(b"+ go ahead\r\n").unwrap();
            let mut buf = vec![0u8; n + 2];
            r.read_exact(&mut buf).unwrap();
            log.lock().unwrap().push(format!("LITERAL:{}", String::from_utf8_lossy(&buf[..n])));
            write!(w, "{tag} OK appended\r\n").unwrap();
          }
          "NOOP" => write!(w, "{tag} OK still here\r\n").unwrap(),
          "LOGOUT" => {
            write!(w, "* BYE\r\n{tag} OK bye\r\n").unwrap();
            return;
          }
          _ => write!(w, "{tag} BAD unknown\r\n").unwrap(),
        }
      }
    })
  }

  fn cmd(c: &str) -> ImapCmd {
    ImapCmd { command: c.into(), literal: None }
  }

  #[test]
  fn the_send_confirmation_declares_what_it_cannot_show_and_keeps_headers_on_one_line() {
    let subject = B64.encode("hi\n\nTo (1):\nfriend@example.org");
    let data = format!("From: Boss <boss@example.org>\r\nReply-To: other@evil.example\r\nSubject: =?UTF-8?B?{subject}?=\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Disposition: attachment; filename=\"keys.zip\"\r\n\r\nAAAA\r\n--b--\r\n");
    let message = send_confirmation_message("me@example.org", &["a@example.org".into()], &data);
    for part in ["NOT DECODED", "keys.zip", "Replies go to: other@evil.example", "Shown to the reader as from: Boss <boss@example.org>", "Subject: hi\\n\\nTo (1):"] {
      assert!(message.contains(part), "{part}: {message}");
    }
    let quoted = send_confirmation_message("me@example.org", &[], "Content-Transfer-Encoding: quoted-printable\n\n=50=41");
    assert!(quoted.contains("NOT DECODED"), "{quoted}");
  }

  #[test]
  fn imap_logs_in_runs_commands_on_one_connection_and_reads_literals() {
    let log = Arc::new(Mutex::new(vec![]));
    let port = imap_server(log.clone());
    let out = imap_session(plain(port), &pw("me@example.org", "app-pass-1"), &[cmd("SELECT \"INBOX\""), cmd("UID FETCH 5 (BODY.PEEK[])")]).unwrap();
    assert!(out[0].contains("UIDVALIDITY 77") && out[0].contains("A2 OK"));
    assert!(out[1].contains("hello\r\nworld") && out[1].contains("A3 OK"), "literal bytes are kept: {:?}", out[1]);
    let l = log.lock().unwrap();
    assert!(l[0].starts_with("A1 LOGIN"));
    assert!(l.iter().any(|x| x.starts_with("A4 LOGOUT")));
  }

  #[test]
  fn calls_share_one_signed_in_connection_until_it_fails_or_is_forgotten() {
    let log = Arc::new(Mutex::new(vec![]));
    let connects = std::cell::Cell::new(0);
    let call = |commands: &[ImapCmd]| {
      pooled_session("acct-pool\nhost:993\nme", || {
        connects.set(connects.get() + 1);
        Ok((plain(imap_server(log.clone())), pw("me@example.org", "app-pass-1")))
      }, commands, &Removals { account: "test", ask: &|_| Ok(false) })
    };
    let select = [cmd("SELECT \"INBOX\"")];
    call(&select).unwrap();
    call(&select).unwrap();
    assert_eq!(connects.get(), 1, "the second call reuses the connection");
    assert_eq!(log.lock().unwrap().iter().filter(|l| l.contains(" LOGIN ")).count(), 1);
    // A refused command: the connection is not trusted afterwards.
    assert!(call(&[cmd("LIST \"\" \"*\"")]).is_err());
    call(&select).unwrap();
    assert_eq!(connects.get(), 2);
    forget_sessions("acct-pool");
    call(&select).unwrap();
    assert_eq!(connects.get(), 3, "a changed password means a new sign-in");
    // A connection the server has closed fails the NOOP and is replaced before any command is sent.
    sessions().get_mut("acct-pool\nhost:993\nme").unwrap().0.run("LOGOUT", None).unwrap();
    call(&select).unwrap();
    assert_eq!(connects.get(), 4);
    forget_sessions("acct-pool");
  }

  #[test]
  fn imap_append_sends_the_literal_after_the_continuation() {
    let log = Arc::new(Mutex::new(vec![]));
    let port = imap_server(log.clone());
    let c = ImapCmd { command: "APPEND \"Drafts\" (\\Draft)".into(), literal: Some("Subject: hi\r\n\r\nbody".into()) };
    imap_session(plain(port), &pw("me@example.org", "app-pass-1"), &[c]).unwrap();
    assert!(log.lock().unwrap().iter().any(|x| x == "LITERAL:Subject: hi\r\n\r\nbody"));
  }

  #[test]
  fn imap_bad_password_is_a_sign_in_error_that_never_echoes_the_password() {
    let port = imap_server(Arc::new(Mutex::new(vec![])));
    let e = imap_session(plain(port), &pw("me@example.org", "wrong-secret-xyz"), &[cmd("NOOP")]).unwrap_err();
    assert!(e.starts_with("sign_in_failed:"), "{e}");
    assert!(!e.contains("wrong-secret-xyz"));
  }

  #[test]
  fn imap_oauth_uses_authenticate_xoauth2_and_never_login() {
    let log = Arc::new(Mutex::new(vec![]));
    let port = imap_server(log.clone());
    imap_session(plain(port), &Cred { user: "me@example.org".into(), secret: Secret::Token("tok-1".into()) }, &[cmd("NOOP")]).ok();
    let l = log.lock().unwrap();
    assert!(l[0].starts_with("A1 AUTHENTICATE XOAUTH2 "));
    let blob = B64.decode(l[0].trim_start_matches("A1 AUTHENTICATE XOAUTH2 ")).unwrap();
    assert_eq!(blob, b"user=me@example.org\x01auth=Bearer tok-1\x01\x01");
    assert!(!l.iter().any(|x| x.contains("LOGIN")));
  }

  #[test]
  fn the_page_cannot_send_login_starttls_or_multi_line_commands() {
    for bad in ["LOGIN a b", "AUTHENTICATE PLAIN", "STARTTLS", "LOGOUT", "DELETE \"INBOX\"", "SELECT INBOX\r\nA9 LOGIN a b", "UID COPYX 1 x", "UID", "", "SELECT a\0b"] {
      assert!(check_command(&cmd(bad)).is_err(), "should refuse {bad:?}");
    }
    for ok in ["select \"INBOX\"", "UID FETCH 1:* (FLAGS)", "UID STORE 3 +FLAGS (\\Seen)", "LIST \"\" \"*\"", "UID MOVE 4 \"Archive\""] {
      assert!(check_command(&cmd(ok)).is_ok(), "should allow {ok:?}");
    }
    assert!(check_command(&ImapCmd { command: "SELECT x".into(), literal: Some("data".into()) }).is_err());
  }

  #[test]
  fn a_command_that_announces_data_is_refused_and_an_absurd_literal_is_not_allocated() {
    for bad in ["NOOP {8}", "SEARCH TEXT {8+}", "UID SEARCH {5} "] {
      assert!(check_command(&cmd(bad.trim_end())).is_err(), "{bad:?}");
    }
    assert!(check_command(&cmd("SELECT \"a {3}\"")).is_ok(), "a quoted name is not a marker");
    let port = serve(|s| {
      let mut w = s.try_clone().unwrap();
      let mut r = BufReader::new(s);
      w.write_all(b"* OK ready\r\n").unwrap();
      read_line(&mut r);
      write!(w, "* 1 FETCH (BODY[] {{{}}}\r\n", usize::MAX).unwrap();
    });
    let mut imap = Imap::open(plain(port)).unwrap();
    assert!(imap.run("NOOP", None).unwrap_err().contains("too large"));
  }

  #[test]
  fn an_address_that_does_not_answer_does_not_stop_the_next_one() {
    let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let open = TcpListener::bind("127.0.0.1:0").unwrap();
    let addrs = [closed, open.local_addr().unwrap()];
    assert!(connect_first(addrs.into_iter(), Duration::from_secs(5)).is_ok());
    assert!(connect_first([closed].into_iter(), Duration::from_secs(5)).is_err());
    assert!(connect_first(std::iter::empty(), Duration::from_secs(5)).is_err());
  }

  #[test]
  fn the_send_confirmation_marks_a_cut_line_and_reads_line_ends_as_they_are_sent() {
    let data = format!("Subject: s\r\r{}", "x".repeat(500));
    let message = send_confirmation_message("me@example.org", &["a@example.org".into()], &data);
    assert!(message.contains("Subject: s\n") && message.contains("380 characters not shown"), "{message}");
  }

  #[test]
  fn imap_refuses_to_start_when_the_server_is_not_imap() {
    let port = serve(|mut s| {
      s.write_all(b"HTTP/1.1 200 OK\r\n").ok();
    });
    assert!(imap_session(plain(port), &pw("a@b.c", "p"), &[cmd("NOOP")]).is_err());
  }

  #[test]
  fn smtp_authenticates_sends_recipients_and_dot_stuffs() {
    let got = Arc::new(Mutex::new(vec![]));
    let g = got.clone();
    let port = serve(move |s| {
      let mut w = s.try_clone().unwrap();
      let mut r = BufReader::new(s);
      w.write_all(b"220 fake smtp\r\n").unwrap();
      loop {
        let l = read_line(&mut r);
        if l.is_empty() {
          return;
        }
        let t = l.trim_end().to_string();
        g.lock().unwrap().push(t.clone());
        if t.starts_with("EHLO") {
          w.write_all(b"250-fake\r\n250 AUTH PLAIN XOAUTH2\r\n").unwrap();
        } else if t.starts_with("AUTH") {
          w.write_all(b"235 ok\r\n").unwrap();
        } else if t.starts_with("MAIL") || t.starts_with("RCPT") {
          w.write_all(b"250 ok\r\n").unwrap();
        } else if t == "DATA" {
          w.write_all(b"354 go\r\n").unwrap();
          loop {
            let d = read_line(&mut r);
            g.lock().unwrap().push(format!("D:{}", d.trim_end()));
            if d == ".\r\n" {
              break;
            }
          }
          w.write_all(b"250 queued\r\n").unwrap();
        } else if t == "QUIT" {
          return;
        }
      }
    });
    smtp_session(plain(port), &pw("me@example.org", "app-pass-1"), "me@example.org", &["a@example.com".into(), "hidden@example.com".into()], "Subject: x\n\n.dot line\nplain").unwrap();
    std::thread::sleep(Duration::from_millis(100));
    let g = got.lock().unwrap();
    assert!(g.iter().any(|x| x == &format!("AUTH PLAIN {}", B64.encode("\0me@example.org\0app-pass-1"))));
    assert!(g.contains(&"MAIL FROM:<me@example.org>".to_string()));
    assert!(g.contains(&"RCPT TO:<a@example.com>".to_string()) && g.contains(&"RCPT TO:<hidden@example.com>".to_string()));
    assert!(g.contains(&"D:..dot line".to_string()), "leading dot doubled: {g:?}");
    assert!(g.contains(&"D:Subject: x".to_string()) && g.contains(&"D:.".to_string()));
  }

  #[test]
  fn smtp_refuses_bad_addresses_before_connecting() {
    for bad in ["a b@example.com", "a@example.com>\r\nRCPT TO:<x@y.z", "noat"] {
      assert!(smtp_addr(bad).is_err(), "{bad:?}");
    }
    assert!(smtp_addr("ok@example.com").is_ok());
    assert_eq!(dot_stuff("a\r\n.b\r\n"), "a\r\n..b\r\n");
  }

  #[test]
  fn the_server_must_be_registered_for_the_account_and_on_the_tls_port() {
    let s = ServerCfg { host: "imap.fastmail.com".into(), port: 993 };
    assert!(check_server("acct-h6a", &s, IMAP_PORT).unwrap_err().starts_with("host_rejected"));
    mail_net::mail_register_host("acct-h6a".into(), "imap.fastmail.com".into()).unwrap();
    assert!(check_server("acct-h6a", &s, IMAP_PORT).is_ok());
    assert!(check_server("acct-other", &s, IMAP_PORT).is_err(), "another account may not use it");
    assert!(check_server("acct-h6a", &ServerCfg { host: "imap.fastmail.com".into(), port: 143 }, IMAP_PORT).is_err(), "no plaintext port");
    assert!(check_server("acct-h6a", &ServerCfg { host: "evil.example.net".into(), port: 993 }, IMAP_PORT).is_err());
    assert!(mail_net::mail_register_host("acct-h6a".into(), "127.0.0.1".into()).is_err(), "no IP literals");
  }

  #[test]
  fn tls_is_required_a_plaintext_server_fails_the_handshake() {
    let port = serve(|mut s| {
      let _ = s.write_all(b"* OK plaintext imap\r\n");
      std::thread::sleep(Duration::from_millis(300));
    });
    let r = tls_connect("127.0.0.1", port).and_then(|c| Imap::open(c).map(|_| ()));
    assert!(r.is_err(), "a plaintext greeting must never be accepted");
  }

  #[test]
  fn the_keychain_is_read_once_per_account_until_the_password_changes() {
    let mut reads = 0;
    let mut get = |key: &str, answer: Result<Option<String>, String>| cached_password(key, || {
      reads += 1;
      answer
    });
    assert!(get("cache-test", Err("keychain_cancelled: x".into())).is_err());
    assert_eq!(get("cache-test", Ok(None)).unwrap(), None);
    assert_eq!(get("cache-test", Ok(Some("one".into()))).unwrap().as_deref(), Some("one"));
    assert_eq!(get("cache-test", Ok(Some("two".into()))).unwrap().as_deref(), Some("one"));
    forget_password("cache-test");
    assert_eq!(get("cache-test", Ok(Some("two".into()))).unwrap().as_deref(), Some("two"));
    assert_eq!(reads, 4, "a failure and an empty answer are asked again; a found password is not");
    forget_password("cache-test");
  }

  #[test]
  fn app_passwords_are_reserved_from_the_page() {
    assert!(crate::mail_keychain::secret_get_impl_for_page(&format!("{PASSWORD_PREFIX}acct")).is_err());
  }

  /// A server for the removal rules: message 7 is already marked deleted, message 9 is the draft of `<d1@aielia.local>`.
  fn mailbox_server(log: Arc<Mutex<Vec<String>>>) -> u16 {
    serve(move |s| {
      let mut w = s.try_clone().unwrap();
      let mut r = BufReader::new(s);
      let mut marked: Vec<u32> = vec![7];
      w.write_all(b"* OK fake imap ready\r\n").unwrap();
      loop {
        let line = read_line(&mut r);
        if line.is_empty() {
          return;
        }
        let (tag, command) = line.trim_end().split_once(' ').unwrap();
        log.lock().unwrap().push(command.to_string());
        if command.starts_with("UID STORE ") && command.contains("+FLAGS") {
          marked.extend(command.split(' ').nth(2).unwrap().split(',').map(|n| n.parse::<u32>().unwrap()));
        }
        if command == "UID SEARCH DELETED" {
          write!(w, "* SEARCH {}\r\n", marked.iter().map(u32::to_string).collect::<Vec<_>>().join(" ")).unwrap();
        }
        if command.starts_with("UID FETCH 9 ") {
          let header = "Message-ID: <d1@aielia.local>\r\n\r\n";
          write!(w, "* 1 FETCH (UID 9 BODY[HEADER.FIELDS (MESSAGE-ID)] {{{}}}\r\n{header})\r\n", header.len()).unwrap();
        }
        write!(w, "{tag} OK done\r\n").unwrap();
      }
    })
  }

  /// Runs `commands` and returns the outcome, the questions asked and what reached the server.
  fn remove(account: &str, commands: &[&str], yes: bool) -> (Result<(), String>, Vec<String>, Vec<String>) {
    let log = Arc::new(Mutex::new(Vec::new()));
    let port = mailbox_server(log.clone());
    let asked = std::cell::RefCell::new(Vec::new());
    let ask = |m: &str| -> Result<bool, String> {
      asked.borrow_mut().push(m.to_string());
      Ok(yes)
    };
    let mut imap = open_session(plain(port), &pw("a@b.c", "p")).unwrap();
    let commands: Vec<ImapCmd> = commands.iter().map(|c| cmd(c)).collect();
    let result = run_all(&mut imap, &commands, &Removals { account, ask: &ask }).map(|_| ());
    let sent = log.lock().unwrap().clone();
    (result, asked.into_inner(), sent)
  }

  #[test]
  fn removing_mail_for_good_is_asked_about() {
    for commands in [
      &["SELECT \"INBOX\"", "UID STORE 3,4 +FLAGS.SILENT (\\Deleted)", "UID EXPUNGE 3,4"][..],
      &["SELECT \"INBOX\"", "UID STORE 3 FLAGS (\\DELETED)"][..],
      &["SELECT \"INBOX\"", "STORE 1:* +FLAGS (\\Deleted)"][..],
      &["SELECT \"INBOX\"", "EXPUNGE"][..],
      &["SELECT \"INBOX\"", "CLOSE"][..],
      // A move does not make what was marked before it safe to expunge.
      &["SELECT \"INBOX\"", "UID COPY 3 \"Trash\"", "UID STORE 3 +FLAGS.SILENT (\\Deleted)", "EXPUNGE"][..],
      // What was copied from one folder says nothing about another.
      &["SELECT \"Other\"", "UID COPY 3 \"Trash\"", "SELECT \"Trash\"", "UID STORE 3 +FLAGS (\\Deleted)"][..],
    ] {
      let (result, asked, sent) = remove("acct", commands, false);
      assert!(result.unwrap_err().starts_with("delete_declined"), "{commands:?}");
      assert_eq!(asked.len(), 1, "{commands:?}");
      assert!(asked[0].contains("permanently remove"), "{}", asked[0]);
      assert_ne!(sent.last().map(String::as_str), commands.last().copied(), "{commands:?}");
    }
    // One yes covers marking and expunging the same messages; message 7 was marked by someone else.
    let (result, asked, _) = remove("acct", &["SELECT \"Trash\"", "UID STORE 3,4 +FLAGS.SILENT (\\Deleted)", "UID EXPUNGE 3,4"], true);
    assert!(result.is_ok() && asked.len() == 1 && asked[0].contains("2 messages from Trash"), "{asked:?}");
  }

  #[test]
  fn a_move_without_move_and_the_draft_of_a_sent_message_ask_nothing() {
    let moved = ["SELECT \"INBOX\"", "UID COPY 3,4 \"Archive\"", "UID STORE 3,4 +FLAGS.SILENT (\\Deleted)", "UID EXPUNGE 3,4"];
    let (result, asked, _) = remove("acct", &moved, false);
    assert!(result.is_ok() && asked.is_empty(), "{asked:?}");
    let (result, asked, _) = remove("acct", &["SELECT \"INBOX\"", "UID STORE 3 -FLAGS.SILENT (\\Deleted)"], false);
    assert!(result.is_ok() && asked.is_empty(), "{asked:?}");

    let clear = ["SELECT \"Drafts\"", "UID STORE 9 +FLAGS.SILENT (\\Deleted)", "UID EXPUNGE 9"];
    assert_eq!(message_id("From: a@b.c\r\nMessage-ID: <D1@aielia.local>\r\n\r\nx").as_deref(), Some("<d1@aielia.local>"));
    sent_drafts().entry("drafts-acct".into()).or_default().push("<d1@aielia.local>".into());
    let (result, asked, _) = remove("drafts-acct", &clear, false);
    assert!(result.is_ok() && asked.is_empty(), "{asked:?}");
    // Once only.
    assert!(remove("drafts-acct", &clear, false).0.is_err());
  }

  /// A mailbox of several folders: `(folder, LIST attributes, [(uid, message, marked deleted)])`.
  type Folders = Vec<(&'static str, &'static str, Vec<(u32, String, bool)>)>;

  fn folder_server(mut folders: Folders, capabilities: &'static str, log: Arc<Mutex<Vec<String>>>) -> u16 {
    serve(move |s| {
      let mut w = s.try_clone().unwrap();
      let mut r = BufReader::new(s);
      let mut open = 0;
      w.write_all(b"* OK fake imap ready\r\n").unwrap();
      loop {
        let line = read_line(&mut r);
        if line.is_empty() {
          return;
        }
        let (tag, command) = line.trim_end().split_once(' ').unwrap();
        log.lock().unwrap().push(command.to_string());
        let uids = |set: &str| uid_set(set).unwrap();
        let words: Vec<&str> = command.split(' ').collect();
        if command == "CAPABILITY" {
          write!(w, "* CAPABILITY IMAP4rev1 UIDPLUS {capabilities}\r\n").unwrap();
        } else if command.starts_with("LIST ") {
          for (name, attrs, _) in &folders {
            write!(w, "* LIST ({attrs}) \"/\" \"{name}\"\r\n").unwrap();
          }
        } else if words[0] == "SELECT" || words[0] == "EXAMINE" {
          let name = command.split('"').nth(1).unwrap();
          open = folders.iter().position(|f| same_mailbox(f.0, name)).unwrap();
        } else if command.starts_with("UID SEARCH UID ") {
          let set = uids(words[3]);
          let hits: String = folders[open].2.iter().filter(|m| covers(&set, (m.0, m.0))).map(|m| format!(" {}", m.0)).collect();
          write!(w, "* SEARCH{hits}\r\n").unwrap();
        } else if command.starts_with("UID SEARCH UNDELETED HEADER Message-ID ") {
          let id = command.split('"').nth(1).unwrap();
          let hits: String = folders[open].2.iter().filter(|m| !m.2 && m.1.to_ascii_lowercase().contains(id)).map(|m| format!(" {}", m.0)).collect();
          write!(w, "* SEARCH{hits}\r\n").unwrap();
        } else if command == "UID SEARCH DELETED" {
          let hits: String = folders[open].2.iter().filter(|m| m.2).map(|m| format!(" {}", m.0)).collect();
          write!(w, "* SEARCH{hits}\r\n").unwrap();
        } else if command.starts_with("UID FETCH ") {
          let uid: u32 = words[2].parse().unwrap();
          if let Some(m) = folders[open].2.iter().find(|m| m.0 == uid) {
            if command.ends_with("(RFC822.SIZE)") {
              write!(w, "* 1 FETCH (UID {uid} RFC822.SIZE {})\r\n", m.1.len()).unwrap();
            } else {
              write!(w, "* 1 FETCH (UID {uid} BODY[] {{{}}}\r\n{})\r\n", m.1.len(), m.1).unwrap();
            }
          }
        } else if command.starts_with("UID STORE ") {
          let set = uids(words[2]);
          for m in folders[open].2.iter_mut().filter(|m| covers(&set, (m.0, m.0))) {
            m.2 = true;
          }
        } else if command.starts_with("UID EXPUNGE ") {
          let set = uids(words[2]);
          folders[open].2.retain(|m| !(m.2 && covers(&set, (m.0, m.0))));
        }
        write!(w, "{tag} OK done\r\n").unwrap();
      }
    })
  }

  fn mail(body: &str) -> String {
    format!("Message-ID: <m1@example.org>\r\nSubject: s\r\n\r\n{body}")
  }

  /// Declines every question and returns the outcome, the number asked and what reached the server.
  fn remove_from(folders: Folders, capabilities: &'static str, commands: &[&str]) -> (Result<(), String>, usize, Vec<String>) {
    let log = Arc::new(Mutex::new(Vec::new()));
    let port = folder_server(folders, capabilities, log.clone());
    let asked = std::cell::Cell::new(0);
    let ask = |_: &str| -> Result<bool, String> {
      asked.set(asked.get() + 1);
      Ok(false)
    };
    let mut imap = open_session(plain(port), &pw("a@b.c", "p")).unwrap();
    let commands: Vec<ImapCmd> = commands.iter().map(|c| cmd(c)).collect();
    let result = run_all(&mut imap, &commands, &Removals { account: "copies", ask: &ask }).map(|_| ());
    let sent = log.lock().unwrap().clone();
    (result, asked.get(), sent)
  }

  const ARCHIVE_FROM_INBOX: [&str; 3] = ["SELECT \"INBOX\"", "UID STORE 3 +FLAGS.SILENT (\\Deleted)", "UID EXPUNGE 3"];

  fn two_folders(attrs: &'static str, other: String, marked: bool) -> Folders {
    vec![("INBOX", "", vec![(3, mail("hello"), false)]), ("All", attrs, vec![(8, other, marked)])]
  }

  #[test]
  fn removing_one_of_two_identical_copies_asks_nothing_and_goes_back_to_the_folder() {
    let (result, asked, sent) = remove_from(two_folders("\\Archive", mail("hello"), false), "", &ARCHIVE_FROM_INBOX);
    assert!(result.is_ok() && asked == 0, "{result:?} {sent:?}");
    let store = sent.iter().position(|c| c.starts_with("UID STORE")).unwrap();
    assert_eq!(sent[store - 1], "SELECT \"INBOX\"", "{sent:?}");
    // Gmail's All Mail keeps the message.
    let (result, asked, _) = remove_from(two_folders("\\All", mail("hello"), false), "X-GM-EXT-1", &ARCHIVE_FROM_INBOX);
    assert!(result.is_ok() && asked == 0);
    // Already gone from the folder (moved by the server): nothing to lose.
    let (result, asked, _) = remove_from(two_folders("", mail("hello"), false), "", &["SELECT \"INBOX\"", "UID STORE 4 +FLAGS (\\Deleted)"]);
    assert!(result.is_ok() && asked == 0);
  }

  #[test]
  fn a_removal_is_still_asked_about_when_no_copy_is_established() {
    for (what, folders) in [
      ("another message under the same Message-ID", two_folders("", mail("HELLO"), false)),
      ("a copy that is itself marked deleted", two_folders("", mail("hello"), true)),
      ("a view that only shows the message", two_folders("\\All", mail("hello"), false)),
      ("no other folder", vec![("INBOX", "", vec![(3, mail("hello"), false)])]),
      ("no Message-ID", vec![("INBOX", "", vec![(3, "Subject: s\r\n\r\nx".to_string(), false)]), ("All", "", vec![(8, "Subject: s\r\n\r\nx".to_string(), false)])]),
    ] {
      let (result, asked, sent) = remove_from(folders, "", &ARCHIVE_FROM_INBOX);
      assert!(result.unwrap_err().starts_with("delete_declined"), "{what}");
      assert_eq!(asked, 1, "{what}");
      assert!(!sent.iter().any(|c| c.starts_with("UID STORE") || c.starts_with("UID EXPUNGE")), "{what}: {sent:?}");
    }
    // Both copies in one call: the second is the last one left.
    let both = [ARCHIVE_FROM_INBOX[0], ARCHIVE_FROM_INBOX[1], "SELECT \"All\"", "UID STORE 8 +FLAGS.SILENT (\\Deleted)"];
    let (result, asked, _) = remove_from(two_folders("", mail("hello"), false), "", &both);
    assert!(result.is_err() && asked == 1);
  }

  #[test]
  fn list_lines_are_read_and_inbox_is_one_mailbox_in_any_case() {
    assert_eq!(list_entry("* LIST (\\HasNoChildren \\All) \"/\" \"[Gmail]/All \\\"Mail\\\"\""), Some(("[Gmail]/All \"Mail\"".into(), "\\hasnochildren \\all".into())));
    assert_eq!(list_entry("* LIST () NIL INBOX"), Some(("INBOX".into(), String::new())));
    assert!(same_mailbox("inbox", "INBOX") && !same_mailbox("Sent", "sent"));
    assert_eq!(search_hits("* SEARCH\r\nA1 OK"), Some(vec![]));
    assert_eq!(search_hits("A1 OK"), None);
  }
}
