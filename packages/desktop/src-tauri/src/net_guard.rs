//! The rules for the requests the page asks this process to make: which addresses may be reached, and which stored key may go
//! where.
//!
//! This module depends only on std and url, so its rules can be tested without a window.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use url::Url;

/// What kind of place an address is. The same ranges as the runtime's web-address.ts, split by whether the user may allow them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reach {
  /// On the public internet.
  Public,
  /// This computer, the local network or link-local: reachable only at an endpoint the user confirmed.
  Local,
  /// Cloud metadata services, "this network", multicast and broadcast: never reachable.
  Never,
}

/// The metadata services of the large clouds, which hand out credentials to whoever asks.
const METADATA_V4: [Ipv4Addr; 4] = [Ipv4Addr::new(169, 254, 169, 254), Ipv4Addr::new(169, 254, 170, 2), Ipv4Addr::new(100, 100, 100, 200), Ipv4Addr::new(192, 0, 0, 192)];
const METADATA_V6: Ipv6Addr = Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x254);

fn reach_v4(ip: Ipv4Addr) -> Reach {
  let [a, b, c, _] = ip.octets();
  if METADATA_V4.contains(&ip) || a == 0 || a >= 224 {
    return Reach::Never;
  }
  let local = a == 127
    || a == 10
    || (a == 172 && (16..=31).contains(&b))
    || (a == 192 && b == 168)
    || (a == 169 && b == 254)
    || (a == 100 && (64..=127).contains(&b))
    || (a == 192 && b == 0 && c == 0)
    || (a == 198 && (b == 18 || b == 19));
  if local {
    Reach::Local
  } else {
    Reach::Public
  }
}

fn reach_v6(ip: Ipv6Addr) -> Reach {
  let g = ip.segments();
  if ip == METADATA_V6 || ip.is_unspecified() || (g[0] & 0xff00) == 0xff00 {
    return Reach::Never;
  }
  if ip.is_loopback() {
    return Reach::Local;
  }
  // IPv4-mapped, IPv4-compatible and NAT64 addresses carry an IPv4 target: judge that target.
  let carries_v4 = g[..5] == [0; 5] && (g[5] == 0 || g[5] == 0xffff) || (g[0] == 0x64 && g[1] == 0xff9b && g[2..6] == [0; 4]);
  if carries_v4 {
    let [a, b] = g[6].to_be_bytes();
    let [c, d] = g[7].to_be_bytes();
    return reach_v4(Ipv4Addr::new(a, b, c, d));
  }
  if (g[0] & 0xffc0) == 0xfe80 || (g[0] & 0xffc0) == 0xfec0 || (g[0] & 0xfe00) == 0xfc00 {
    return Reach::Local;
  }
  Reach::Public
}

pub fn reach(ip: IpAddr) -> Reach {
  match ip {
    IpAddr::V4(ip) => reach_v4(ip),
    IpAddr::V6(ip) => reach_v6(ip),
  }
}

/// Whether a connection to `ip` is allowed; `local_allowed` is true for an endpoint the user confirmed.
pub fn may_connect(ip: IpAddr, local_allowed: bool) -> bool {
  match reach(ip) {
    Reach::Public => true,
    Reach::Local => local_allowed,
    Reach::Never => false,
  }
}

/// The keys the page may name in a header, each with the keychain entry it stands for.
pub const SECRET_NAMES: [&str; 4] = ["apiKey", "authToken", "braveApiKey", "githubToken"];

/// What the page puts in a header where a stored key belongs. Mirrors chat-ui's stored-secret.ts.
pub fn placeholder(name: &str) -> String {
  format!("keychain:{name}")
}

/// The stored keys a header value asks for.
pub fn named_secrets(value: &str) -> Vec<&'static str> {
  SECRET_NAMES.into_iter().filter(|name| value.contains(&placeholder(name))).collect()
}

/// `scheme://host:port`, with the port always written, so `https://a` and `https://a:443` are one endpoint.
pub fn origin_of(url: &Url) -> String {
  format!("{}://{}:{}", url.scheme(), url.host_str().unwrap_or("").to_ascii_lowercase(), url.port_or_known_default().unwrap_or(0))
}

/// The providers a model key is for.
const MODEL_HOSTS: [&str; 4] = ["api.anthropic.com", "api.openai.com", "openrouter.ai", "api.deepseek.com"];

/// Whether the stored key `name` may be sent with this request. Each provider key goes to its provider over https only; the
/// proxy's token goes only to an endpoint the user confirmed.
pub fn secret_allowed(name: &str, url: &Url, method: &str, endpoint_confirmed: bool) -> bool {
  let host = url.host_str().unwrap_or("").to_ascii_lowercase();
  let https_to = |hosts: &[&str]| url.scheme() == "https" && url.port_or_known_default() == Some(443) && hosts.contains(&host.as_str());
  let read_only = method.eq_ignore_ascii_case("GET");
  match name {
    "apiKey" => https_to(&MODEL_HOSTS),
    "braveApiKey" => read_only && https_to(&["api.search.brave.com"]),
    // Only used to read repositories, so it cannot be used to change one.
    "githubToken" => read_only && https_to(&["api.github.com"]),
    "authToken" => endpoint_confirmed,
    _ => false,
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn url(text: &str) -> Url {
    Url::parse(text).unwrap()
  }

  #[test]
  fn local_addresses_need_a_confirmed_endpoint_and_metadata_is_never_reachable() {
    let ip = |text: &str| text.parse::<IpAddr>().unwrap();
    for public in ["1.1.1.1", "93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8"] {
      assert_eq!(reach(ip(public)), Reach::Public, "{public}");
    }
    for local in [
      "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.1.1", "100.64.0.1", "192.0.0.1", "198.18.0.1",
      "::1", "fe80::1", "fec0::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1",
    ] {
      assert_eq!(reach(ip(local)), Reach::Local, "{local}");
      assert!(!may_connect(ip(local), false) && may_connect(ip(local), true), "{local}");
    }
    for never in ["169.254.169.254", "169.254.170.2", "100.100.100.200", "192.0.0.192", "0.0.0.0", "0.1.2.3", "224.0.0.1", "255.255.255.255", "::", "ff02::1", "fd00:ec2::254", "::ffff:169.254.169.254"] {
      assert_eq!(reach(ip(never)), Reach::Never, "{never}");
      assert!(!may_connect(ip(never), true), "{never}");
    }
  }

  #[test]
  fn a_provider_key_goes_only_to_its_provider_over_https() {
    for ok in ["https://api.anthropic.com/v1/messages", "https://api.openai.com/v1/chat/completions", "https://openrouter.ai/api/v1/x", "https://api.deepseek.com/chat/completions"] {
      assert!(secret_allowed("apiKey", &url(ok), "POST", false), "{ok}");
    }
    for refused in ["http://api.anthropic.com/v1", "https://api.anthropic.com:8443/v1", "https://api.anthropic.com.evil.example/v1", "https://evil.example/", "http://localhost:8787/llm/chat"] {
      assert!(!secret_allowed("apiKey", &url(refused), "POST", true), "{refused}");
    }
  }

  #[test]
  fn the_proxy_token_needs_a_confirmed_endpoint() {
    let proxy = url("http://localhost:8787/llm/chat");
    assert!(!secret_allowed("authToken", &proxy, "POST", false));
    assert!(secret_allowed("authToken", &proxy, "POST", true));
  }

  #[test]
  fn the_search_and_repository_keys_are_for_reading_only() {
    assert!(secret_allowed("braveApiKey", &url("https://api.search.brave.com/res/v1/web/search?q=a"), "GET", false));
    assert!(secret_allowed("githubToken", &url("https://api.github.com/repos/o/r/contents/a"), "get", false));
    assert!(!secret_allowed("githubToken", &url("https://api.github.com/gists"), "POST", true));
    assert!(!secret_allowed("githubToken", &url("https://raw.githubusercontent.com/o/r/main/a"), "GET", true));
    assert!(!secret_allowed("braveApiKey", &url("https://api.github.com/"), "GET", true));
    assert!(!secret_allowed("somethingElse", &url("https://api.github.com/"), "GET", true));
  }

  #[test]
  fn placeholders_and_origins() {
    assert_eq!(named_secrets("Bearer keychain:authToken"), vec!["authToken"]);
    assert_eq!(named_secrets("keychain:apiKey"), vec!["apiKey"]);
    assert!(named_secrets("Bearer sk-real").is_empty());
    assert_eq!(origin_of(&url("https://Example.com/a")), "https://example.com:443");
    assert_eq!(origin_of(&url("http://localhost:8787/llm")), "http://localhost:8787");
    assert_eq!(origin_of(&url("http://[::1]:1234/")), "http://[::1]:1234");
  }
}
