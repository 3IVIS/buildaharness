//! The page's way out to the network (chat-ui's tauri-http.ts): model calls, web search and page reads.
//!
//! The page never holds a stored key. It writes a placeholder where the key belongs and this module puts the real value in, only
//! for a destination `net_guard::secret_allowed` accepts. The response goes back through a channel as it arrives, so a streamed
//! model reply stays streamed.
//!
//! The webview has no HTTP permission of its own. An address on this computer, the local network or link-local is reachable only
//! by a model call to an endpoint the user confirmed in a system dialog, and a cloud metadata address never. The check is made
//! on the addresses the connection is actually opened to (`Guard`), so a name that answers differently the second time gets no
//! further. With a system proxy the proxy opens that connection, and only the check before the request applies.

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use tauri::ipc::Channel;
use tauri::Manager;
use url::{Host, Url};

use crate::host_settings::{visible, HostState};
use crate::net_guard;

const MAX_REDIRECTS: usize = 5;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
  /// Chosen by the page, to cancel the request with.
  pub id: String,
  pub url: String,
  pub method: String,
  pub headers: Vec<(String, String)>,
  pub body: Option<String>,
  /// False: a redirect is handed back as it is, for a caller that checks each hop itself.
  pub follow_redirects: bool,
  /// A call to the configured model endpoint: only such a call may ask the user to confirm a new endpoint.
  pub model_endpoint: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum HttpEvent {
  Head { status: u16, status_text: String, headers: Vec<(String, String)>, url: String },
  /// A piece of the body, base64.
  Chunk { data: String },
  End,
  Error { message: String },
}

#[derive(Default)]
struct Running {
  tasks: HashMap<String, tauri::async_runtime::JoinHandle<()>>,
  /// Cancelled before the task was registered.
  cancelled: HashSet<String>,
}

fn running() -> MutexGuard<'static, Running> {
  static RUNNING: OnceLock<Mutex<Running>> = OnceLock::new();
  RUNNING.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner())
}

/// Where the keys and the confirmed endpoints come from: the app in production, a fake in tests.
pub trait Keys: Send + Sync + 'static {
  fn secret(&self, name: &str) -> Result<Option<String>, String>;
  fn endpoint_confirmed(&self, origin: &str) -> bool;
  /// Asks the user whether `origin` is theirs. May show a dialog; must not be called on the main thread.
  fn confirm_endpoint(&self, origin: &str, with_token: bool) -> Result<bool, String>;
}

struct AppKeys(tauri::AppHandle);

impl Keys for AppKeys {
  fn secret(&self, name: &str) -> Result<Option<String>, String> {
    crate::secrets::read_secret(name)
  }

  fn endpoint_confirmed(&self, origin: &str) -> bool {
    self.0.state::<HostState>().endpoint_allowed(origin)
  }

  fn confirm_endpoint(&self, origin: &str, with_token: bool) -> Result<bool, String> {
    let token = if with_token { " together with your saved access token" } else { "" };
    self.0.state::<HostState>().allow_endpoint(origin, || {
      crate::confirm_with_user(
        &self.0,
        "Use this model endpoint?",
        format!(
          "Aielia will send your messages{token} to:\n\n{}\n\nAllow this only if it is the model server or proxy you set up. It may be on this computer or your local network.",
          visible(origin)
        ),
        "Use endpoint",
      )
    })
  }
}

fn secret_headers(request: &HttpRequest) -> Vec<&'static str> {
  let mut names: Vec<&'static str> = request.headers.iter().flat_map(|(_, v)| net_guard::named_secrets(v)).collect();
  names.sort_unstable();
  names.dedup();
  names
}

/// The headers as they are sent to `url`: each placeholder replaced by its key, or an error where the key may not go there.
fn resolve_headers(request: &HttpRequest, url: &Url, method: &str, keys: &dyn Keys) -> Result<Vec<(String, String)>, String> {
  let names = secret_headers(request);
  let origin = net_guard::origin_of(url);
  let mut values = HashMap::new();
  for name in names {
    let mut confirmed = keys.endpoint_confirmed(&origin);
    if name == "authToken" && !confirmed && request.model_endpoint {
      confirmed = keys.confirm_endpoint(&origin, true)?;
      if !confirmed {
        return Err(declined_endpoint(&origin));
      }
    }
    if !net_guard::secret_allowed(name, url, method, confirmed) {
      return Err(format!("The request was not sent: the saved {name} may not be sent to {origin}."));
    }
    let value = keys
      .secret(name)
      .map_err(|e| format!("The request was not sent: the saved {name} could not be read from the keychain ({e}). Enter it again in Settings."))?
      .ok_or_else(|| format!("The request was not sent: no {name} is saved. Enter it again in Settings."))?;
    values.insert(net_guard::placeholder(name), value);
  }
  Ok(
    request
      .headers
      .iter()
      .filter(|(name, _)| !name.eq_ignore_ascii_case("host"))
      .map(|(name, value)| {
        let value = values.iter().fold(value.clone(), |v, (placeholder, secret)| v.replace(placeholder.as_str(), secret));
        (name.clone(), value)
      })
      .collect(),
  )
}

fn parse_url(raw: &str) -> Result<Url, String> {
  let url = Url::parse(raw).map_err(|_| "The request was not sent: not a valid address.".to_string())?;
  if !matches!(url.scheme(), "http" | "https") {
    return Err("The request was not sent: only http and https addresses can be reached.".into());
  }
  if !url.username().is_empty() || url.password().is_some() {
    return Err("The request was not sent: credentials in the address are not allowed.".into());
  }
  Ok(url)
}

/// A no is remembered until the app closes (HostState), so the question only comes back after a restart.
fn declined_endpoint(origin: &str) -> String {
  format!(
    "{}You declined sending to {origin} in the system dialog, so nothing was sent. Restart Aielia to be asked again.",
    crate::actions::DECLINED
  )
}

fn refusal(host: &str, ip: IpAddr) -> String {
  format!("{host} is at {ip}, an address on this computer or the local network that may not be reached from here")
}

/// Name lookup for one target: the connection is only opened to an address that passes. Any other name asked for is the
/// system's proxy, which is not the page's choice.
struct Guard {
  host: String,
  local_allowed: bool,
}

impl reqwest::dns::Resolve for Guard {
  fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
    let name = name.as_str().to_string();
    let is_target = name.trim_end_matches('.').eq_ignore_ascii_case(self.host.trim_end_matches('.'));
    let local_allowed = self.local_allowed;
    Box::pin(async move {
      let found = lookup(name.clone()).await?;
      if is_target {
        if let Some(bad) = found.iter().find(|a| !net_guard::may_connect(a.ip(), local_allowed)) {
          return Err(refusal(&name, bad.ip()).into());
        }
      }
      Ok(Box::new(found.into_iter()) as reqwest::dns::Addrs)
    })
  }
}

async fn lookup(name: String) -> Result<Vec<SocketAddr>, Box<dyn std::error::Error + Send + Sync>> {
  let found = tauri::async_runtime::spawn_blocking(move || (name.as_str(), 0).to_socket_addrs().map(Iterator::collect)).await??;
  Ok(found)
}

/// The addresses of `url`'s host as they are now; none where this computer cannot look it up (a proxy may still).
async fn addresses(url: &Url) -> Vec<IpAddr> {
  match url.host() {
    Some(Host::Ipv4(ip)) => vec![ip.into()],
    Some(Host::Ipv6(ip)) => vec![ip.into()],
    Some(Host::Domain(name)) => lookup(name.to_string()).await.map(|found| found.iter().map(SocketAddr::ip).collect()).unwrap_or_default(),
    None => Vec::new(),
  }
}

/// Checks the target before anything is sent, asking the user about a new endpoint on the first hop of a model call. Returns
/// whether local addresses are open to this request.
async fn check_address(request: &HttpRequest, url: &Url, first_hop: bool, keys: Arc<dyn Keys>) -> Result<bool, String> {
  let origin = net_guard::origin_of(url);
  let asked = origin.clone();
  let host = url.host_str().unwrap_or("").to_string();
  let mut local_allowed = request.model_endpoint && keys.endpoint_confirmed(&origin);
  let found = addresses(url).await;
  if let Some(bad) = found.iter().find(|ip| !net_guard::may_connect(**ip, local_allowed)) {
    let askable = request.model_endpoint && first_hop && !local_allowed && found.iter().all(|ip| net_guard::may_connect(*ip, true));
    if askable {
      local_allowed = tauri::async_runtime::spawn_blocking(move || keys.confirm_endpoint(&origin, false))
        .await
        .map_err(|e| format!("Internal error confirming an endpoint: {e}"))??;
      if !local_allowed {
        return Err(declined_endpoint(&asked));
      }
    }
    if !local_allowed {
      return Err(format!("The request was not sent: {}.", refusal(&host, *bad)));
    }
  }
  Ok(local_allowed)
}

/// One client per target, so its connections, which `Guard` checked when they were opened, are reused only for that target.
fn client(url: &Url, local_allowed: bool) -> Result<reqwest::Client, String> {
  static CLIENTS: OnceLock<Mutex<HashMap<(String, bool), reqwest::Client>>> = OnceLock::new();
  let key = (url.host_str().unwrap_or("").to_ascii_lowercase(), local_allowed);
  let mut clients = CLIENTS.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner());
  if let Some(client) = clients.get(&key) {
    return Ok(client.clone());
  }
  let built = reqwest::Client::builder()
    .redirect(reqwest::redirect::Policy::none())
    // Some services (GitHub's among them) refuse a request that does not say what sent it.
    .user_agent(concat!("Aielia/", env!("CARGO_PKG_VERSION")))
    .connect_timeout(Duration::from_secs(30))
    .dns_resolver(Arc::new(Guard { host: key.0.clone(), local_allowed }))
    .build()
    .map_err(|e| format!("Couldn't start the network client: {e}"))?;
  // A page that fetched very many different hosts starts over rather than keeping them all.
  if clients.len() >= 64 {
    clients.clear();
  }
  clients.insert(key, built.clone());
  Ok(built)
}

/// reqwest's message without its address, which can carry a search query, and with the cause it hides.
fn describe(error: reqwest::Error) -> String {
  let error = error.without_url();
  let mut text = error.to_string();
  let mut source = std::error::Error::source(&error);
  while let Some(cause) = source {
    text.push_str(&format!(": {cause}"));
    source = cause.source();
  }
  text
}

/// Sends the request, following redirects if asked to. A stored key never follows a redirect to another origin.
async fn send(request: &HttpRequest, keys: Arc<dyn Keys>) -> Result<(reqwest::Response, Url), String> {
  let mut url = parse_url(&request.url)?;
  let first_origin = net_guard::origin_of(&url);
  let mut method = reqwest::Method::from_bytes(request.method.to_ascii_uppercase().as_bytes()).map_err(|_| "The request was not sent: unknown method.".to_string())?;
  let mut body = request.body.clone();
  for hop_number in 0..=MAX_REDIRECTS {
    let headers = {
      let keys = keys.clone();
      let hop = HttpRequest {
        id: request.id.clone(),
        url: url.to_string(),
        method: method.to_string(),
        headers: if net_guard::origin_of(&url) == first_origin {
          request.headers.clone()
        } else {
          request.headers.iter().filter(|(n, v)| net_guard::named_secrets(v).is_empty() && !n.eq_ignore_ascii_case("authorization")).cloned().collect()
        },
        body: None,
        follow_redirects: request.follow_redirects,
        model_endpoint: request.model_endpoint,
      };
      let target = url.clone();
      let verb = method.to_string();
      // A confirmation dialog and the keychain tool both block, so this runs off the async threads.
      tauri::async_runtime::spawn_blocking(move || resolve_headers(&hop, &target, &verb, keys.as_ref()))
        .await
        .map_err(|e| format!("Internal error preparing a request: {e}"))??
    };
    // After the headers: a call carrying the proxy's token has already asked about a new endpoint.
    let local_allowed = check_address(request, &url, hop_number == 0, keys.clone()).await?;
    let mut builder = client(&url, local_allowed)?.request(method.clone(), url.clone());
    for (name, value) in headers {
      builder = builder.header(name, value);
    }
    if let Some(body) = &body {
      builder = builder.body(body.clone());
    }
    let response = builder.send().await.map_err(describe)?;
    if !request.follow_redirects || !response.status().is_redirection() {
      return Ok((response, url));
    }
    let Some(location) = response.headers().get("location").and_then(|v| v.to_str().ok()) else { return Ok((response, url)) };
    url = parse_url(url.join(location).map_err(|_| "The server sent an unusable redirect.".to_string())?.as_str())?;
    if !matches!(response.status().as_u16(), 307 | 308) {
      method = reqwest::Method::GET;
      body = None;
    }
  }
  Err("Too many redirects.".into())
}

/// Runs the request and hands each part of the response to `emit`. A failure before the response starts is the returned error;
/// one after that is an `Error` event, which arrives in order with the body.
pub async fn perform(request: HttpRequest, keys: std::sync::Arc<dyn Keys>, emit: impl Fn(HttpEvent) + Send + 'static) -> Result<(), String> {
  let (mut response, url) = send(&request, keys).await?;
  let status = response.status();
  emit(HttpEvent::Head {
    status: status.as_u16(),
    status_text: status.canonical_reason().unwrap_or("").to_string(),
    // One byte per character, as the web's own Headers holds them: it refuses anything wider.
    headers: response.headers().iter().map(|(n, v)| (n.as_str().to_string(), v.as_bytes().iter().map(|b| *b as char).collect())).collect(),
    url: url.to_string(),
  });
  loop {
    match response.chunk().await {
      Ok(Some(bytes)) => emit(HttpEvent::Chunk { data: STANDARD.encode(&bytes) }),
      Ok(None) => break,
      Err(e) => {
        emit(HttpEvent::Error { message: describe(e) });
        return Ok(());
      }
    }
  }
  emit(HttpEvent::End);
  Ok(())
}

#[tauri::command]
pub async fn http_request(app_handle: tauri::AppHandle, request: HttpRequest, on_event: Channel<HttpEvent>) -> Result<(), String> {
  let id = request.id.clone();
  let (done, mut finished) = tauri::async_runtime::channel::<Result<(), String>>(1);
  {
    let mut running = running();
    if running.cancelled.remove(&id) {
      return Err("The request was cancelled.".into());
    }
    let keys = std::sync::Arc::new(AppKeys(app_handle));
    let task = tauri::async_runtime::spawn(async move {
      let result = perform(request, keys, move |event| {
        let _ = on_event.send(event);
      })
      .await;
      let _ = done.send(result).await;
    });
    running.tasks.insert(id.clone(), task);
  }
  // Nothing received means the task was aborted by `http_cancel`.
  let result = finished.recv().await.unwrap_or_else(|| Err("The request was cancelled.".into()));
  running().tasks.remove(&id);
  result
}

/// Drops a request the page no longer wants, closing its connection.
#[tauri::command]
pub fn http_cancel(id: String) {
  let mut running = running();
  match running.tasks.remove(&id) {
    Some(task) => task.abort(),
    None => {
      // Not started yet (or already over, which only leaves a spent id behind).
      if running.cancelled.len() > 1_000 {
        running.cancelled.clear();
      }
      running.cancelled.insert(id);
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::io::{BufRead, BufReader, Read, Write};
  use std::net::TcpListener;
  use std::sync::{Arc, Mutex as StdMutex};

  struct FakeKeys {
    confirmed: StdMutex<Vec<String>>,
    answer: bool,
    asked: StdMutex<Vec<String>>,
  }

  fn keys(answer: bool) -> Arc<FakeKeys> {
    Arc::new(FakeKeys { confirmed: Default::default(), answer, asked: Default::default() })
  }

  impl Keys for FakeKeys {
    fn secret(&self, name: &str) -> Result<Option<String>, String> {
      Ok(Some(format!("real-{name}")))
    }
    fn endpoint_confirmed(&self, origin: &str) -> bool {
      self.confirmed.lock().unwrap().iter().any(|o| o == origin)
    }
    fn confirm_endpoint(&self, origin: &str, _with_token: bool) -> Result<bool, String> {
      self.asked.lock().unwrap().push(origin.to_string());
      if self.answer {
        self.confirmed.lock().unwrap().push(origin.to_string());
      }
      Ok(self.answer)
    }
  }

  /// A one-request server on the loopback: returns its port and what it received.
  fn serve(response: &'static str) -> (u16, std::thread::JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = std::thread::spawn(move || {
      let (stream, _) = listener.accept().unwrap();
      let mut reader = BufReader::new(stream.try_clone().unwrap());
      let mut head = String::new();
      let mut length = 0;
      loop {
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
          length = n.trim().parse().unwrap();
        }
        if line == "\r\n" || line.is_empty() {
          break;
        }
        head.push_str(&line);
      }
      let mut body = vec![0; length];
      reader.read_exact(&mut body).unwrap();
      let mut stream = stream;
      stream.write_all(response.as_bytes()).unwrap();
      head + &String::from_utf8_lossy(&body)
    });
    (port, seen)
  }

  fn request(url: String, headers: &[(&str, &str)], model_endpoint: bool) -> HttpRequest {
    HttpRequest {
      id: "r".into(),
      url,
      method: "POST".into(),
      headers: headers.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(),
      body: Some("hello".into()),
      follow_redirects: true,
      model_endpoint,
    }
  }

  fn run(request: HttpRequest, keys: Arc<FakeKeys>) -> (Result<(), String>, Vec<HttpEvent>) {
    let events = Arc::new(StdMutex::new(Vec::new()));
    let sink = events.clone();
    let result = tauri::async_runtime::block_on(perform(request, keys, move |e| sink.lock().unwrap().push(e)));
    let events = events.lock().unwrap().clone();
    (result, events)
  }

  const OK: &str = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi";

  #[test]
  fn the_token_is_put_in_for_a_confirmed_endpoint_and_the_body_comes_back() {
    let (port, seen) = serve(OK);
    let keys = keys(true);
    let (result, events) = run(request(format!("http://127.0.0.1:{port}/llm/chat"), &[("Authorization", "Bearer keychain:authToken")], true), keys.clone());
    assert_eq!(result, Ok(()));
    let seen = seen.join().unwrap();
    assert!(seen.contains("authorization: Bearer real-authToken"), "{seen}");
    assert!(seen.ends_with("hello"));
    assert!(seen.contains("user-agent: Aielia/"), "{seen}");
    assert_eq!(keys.asked.lock().unwrap().len(), 1);
    assert!(matches!(&events[0], HttpEvent::Head { status: 200, .. }));
    assert!(matches!(&events[1], HttpEvent::Chunk { data } if data == "aGk="));
    assert!(matches!(events.last(), Some(HttpEvent::End)));
  }

  #[test]
  fn a_key_is_not_sent_where_it_may_not_go() {
    // Declined endpoint, a web request (which never asks), and a model key aimed somewhere else.
    let (result, events) = run(request("http://127.0.0.1:9/x".into(), &[("Authorization", "Bearer keychain:authToken")], true), keys(false));
    let error = result.unwrap_err();
    assert!(error.starts_with("declined_by_user: You declined sending to http://127.0.0.1:9 "), "{error}");
    assert!(events.is_empty());
    for (header, model_endpoint, answer) in [("Bearer keychain:authToken", false, true), ("keychain:apiKey", true, true)] {
      let (result, events) = run(request("http://127.0.0.1:9/x".into(), &[("Authorization", header)], model_endpoint), keys(answer));
      assert!(result.unwrap_err().contains("may not be sent"), "{header}");
      assert!(events.is_empty());
    }
  }

  #[test]
  fn a_key_does_not_follow_a_redirect_to_another_origin() {
    let (target, seen_there) = serve(OK);
    let keys = keys(true);
    keys.confirmed.lock().unwrap().push(format!("http://127.0.0.1:{target}"));
    let redirect: &'static str = Box::leak(
      format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:{target}/y\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").into_boxed_str(),
    );
    let (port, seen_first) = serve(redirect);
    let (result, _) = run(request(format!("http://127.0.0.1:{port}/x"), &[("Authorization", "Bearer keychain:authToken"), ("X-Other", "kept")], true), keys);
    assert_eq!(result, Ok(()));
    assert!(seen_first.join().unwrap().contains("real-authToken"));
    let there = seen_there.join().unwrap();
    assert!(!there.contains("real-authToken") && !there.to_lowercase().contains("authorization"), "{there}");
    assert!(there.contains("x-other: kept"));
  }

  #[test]
  fn a_local_address_is_reached_only_by_a_model_call_the_user_allowed() {
    // A web request never asks, and is refused even where the endpoint was confirmed for model calls.
    let confirmed = keys(true);
    confirmed.confirmed.lock().unwrap().push("http://127.0.0.1:9".to_string());
    let (result, events) = run(request("http://127.0.0.1:9/x".into(), &[], false), confirmed.clone());
    assert!(result.unwrap_err().contains("may not be reached"));
    assert!(events.is_empty() && confirmed.asked.lock().unwrap().is_empty());
    // A model call asks; a "no" refuses it, by name as by number.
    for url in ["http://127.0.0.1:9/x", "http://localhost:9/x", "http://[::1]:9/x", "http://192.168.1.1/"] {
      let declined = keys(false);
      let (result, _) = run(request(url.into(), &[], true), declined.clone());
      assert!(result.unwrap_err().starts_with("declined_by_user: You declined sending to "), "{url}");
      assert_eq!(declined.asked.lock().unwrap().len(), 1, "{url}");
    }
    // A "yes" lets it through.
    let (port, seen) = serve(OK);
    let allowed = keys(true);
    let (result, _) = run(request(format!("http://localhost:{port}/x"), &[], true), allowed.clone());
    assert_eq!(result, Ok(()));
    assert!(seen.join().unwrap().starts_with("POST /x"));
    // The metadata service is not even asked about.
    let asked = keys(true);
    let (result, _) = run(request("http://169.254.169.254/latest".into(), &[], true), asked.clone());
    assert!(result.is_err() && asked.asked.lock().unwrap().is_empty());
  }

  #[test]
  fn a_redirect_to_a_local_address_is_refused() {
    let (port, _seen) = serve("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:9/inner\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    let allowed = keys(true);
    let (result, _) = run(request(format!("http://127.0.0.1:{port}/x"), &[], true), allowed.clone());
    assert!(result.unwrap_err().contains("may not be reached"));
    assert_eq!(allowed.asked.lock().unwrap().len(), 1, "only the endpoint itself is asked about");
  }

  #[test]
  fn the_connection_itself_refuses_a_name_that_answers_with_a_local_address() {
    use reqwest::dns::Resolve;
    let resolve = |host: &str, asked: &str, local_allowed: bool| {
      let guard = Guard { host: host.into(), local_allowed };
      let name: reqwest::dns::Name = asked.parse().unwrap();
      tauri::async_runtime::block_on(guard.resolve(name)).map(|a| a.count()).map_err(|e| e.to_string())
    };
    assert!(resolve("localhost", "localhost", false).unwrap_err().contains("may not be reached"));
    assert!(resolve("localhost", "localhost", true).unwrap() > 0);
    // Another name than the target is the system's proxy.
    assert!(resolve("example.com", "localhost", false).unwrap() > 0);
  }

  #[test]
  fn only_http_addresses_without_credentials() {
    assert!(parse_url("file:///etc/passwd").is_err());
    assert!(parse_url("https://user:pw@example.com/").is_err());
    assert!(parse_url("https://example.com/").is_ok());
  }
}
