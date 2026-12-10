//! The rules for the requests the page asks this process to make: which stored key may go where.
//!
//! This module depends only on std and url, so its rules can be tested without a window.

use url::Url;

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
