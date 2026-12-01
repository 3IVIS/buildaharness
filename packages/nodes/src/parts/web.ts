// Safe web access. It is imported from the runtime's web subpath, which holds no Node code: the host supplies DNS.
import { bool, closed, code, effects, list, never, num, obj, optional, part, port, str, WEB } from './schema'

const searchResult = obj({ title: str, url: str, snippet: str }, ['title', 'url', 'snippet'])
const url = obj({ url: str }, ['url'])
const html = obj({ html: str }, ['html'])

export const webParts = [
  part({
    id: 'parts.web_tools',
    description: 'Web search and page fetch as two tools, with the address check on every redirect and size and type limits.',
    kind: 'code',
    role: 'step',
    implementation: {
      import: WEB,
      exports: ['createWebTools', 'braveSearch', 'fetchTextSafely', 'formatSearchResults', 'WEB_SEARCH_TOOL', 'FETCH_URL_TOOL', 'WEB_TOOLS', 'MAX_FETCH_CHARS', 'MAX_REDIRECTS', 'UnsupportedContentTypeError', 'UpstreamServerError'],
      types: ['WebSearchResult', 'WebToolsOptions', 'BraveSearchOptions', 'FetchTextSafelyOptions', 'FetchTextSafelyResult'],
    },
    operations: [
      { export: 'createWebTools', description: 'The tools web_search and fetch_url.', input: obj({ userAgent: str }), code: [code('search', 'The search, e.g. braveSearch with a key.'), code('resolve', 'DNS.', 'DnsResolver'), optional('fetch', 'Transport.'), optional('allowUrl', 'A further limit on URLs.')] },
      { export: 'createWebTools', method: 'execute', description: 'Run one tool; the input holds `query` or `url`.', input: obj({ name: str, input: obj({ query: str, url: str }) }, ['name', 'input']), code: [], output: str },
      { export: 'braveSearch', description: 'Search through the Brave API.', input: obj({ query: str, apiKey: str, maxResults: num }, ['query', 'apiKey']), code: [optional('fetchImpl', 'Transport.')], output: list(searchResult) },
      {
        export: 'fetchTextSafely',
        description: 'Fetch one page as text.',
        input: obj({ url: str, userAgent: str, maxBytes: num, maxChars: num, maxRedirects: num, allowedContentTypes: list(str), timeoutMs: num }, ['url']),
        code: [code('resolve', 'DNS.', 'DnsResolver'), optional('fetch', 'Transport.'), optional('signal', 'Stop.')],
        output: obj({ text: str, finalUrl: str, status: num, truncated: bool }),
        returns: 'FetchTextSafelyResult',
      },
    ],
    ports: [
      port('resolve', 'DnsResolver', 'DNS; nodes have no port for it.'),
      port('fetch', 'fetch', 'Transport; a Node host passes the pinned one.', { required: false, nodePort: 'http' }),
    ],
    effects: effects('read', [], ['public http and https addresses on ports 80 and 443', 'api.search.brave.com for braveSearch']),
    failure: closed('A private or refused target, a wrong content type, an HTTP 5xx, a timeout and too many redirects all throw. A 4xx page is content.', ['PrivateNetworkTargetError', 'UnsupportedContentTypeError', 'UpstreamServerError', 'Error']),
    outsideText: [{ field: '(value)', wrapped: false }],
    limits: 'Results are raw outside text: wrap before a model reads them. A query or URL sends data off the machine, which `read` does not say.',
  }),
  part({
    id: 'parts.web_address',
    description: 'Checks that a URL points to a public address.',
    kind: 'code',
    role: 'helper',
    implementation: { import: WEB, exports: ['assertPublicHttpUrl', 'isPrivateAddress', 'isLiteralIpAddress', 'isLoopbackName', 'stripBrackets', 'PrivateNetworkTargetError'] },
    operations: [
      { export: 'assertPublicHttpUrl', description: 'Throw unless public.', input: url, code: [code('resolve', 'DNS.', 'DnsResolver')] },
      { export: 'isPrivateAddress', description: 'Is an IP address private?', input: obj({ ip: str }, ['ip']), code: [], output: bool },
    ],
    ports: [port('resolve', 'DnsResolver', 'DNS.')],
    effects: effects('read', [], ['DNS']),
    failure: closed('Throws for a refused target.', ['PrivateNetworkTargetError']),
  }),
  part({
    id: 'parts.web_html',
    description: 'HTML as markdown, and the title of a page.',
    kind: 'code',
    role: 'helper',
    implementation: { import: WEB, exports: ['htmlToMarkdown', 'htmlTitle', 'looksLikeHtml'] },
    operations: [
      { export: 'htmlToMarkdown', description: 'Convert.', input: html, code: [], output: str },
      { export: 'htmlTitle', description: 'The title.', input: html, code: [], output: str },
      { export: 'looksLikeHtml', description: 'Is it HTML?', input: obj({ text: str }, ['text']), code: [], output: bool },
    ],
    failure: never(),
    outsideText: [{ field: '(value)', wrapped: false }],
  }),
  part({
    id: 'parts.pinned_fetch',
    description: 'A fetch for Node that connects only to the address that passed the check.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: WEB, exports: ['createPinnedFetch'], types: ['PinnedFetchOptions', 'PinnedFetchPlatform'] },
    operations: [{ export: 'createPinnedFetch', description: 'The fetch.', input: obj(), code: [code('platform', "Node's http, https, zlib and stream, or a loader of them.", 'PinnedFetchPlatform'), code('resolve', 'DNS.', 'DnsResolver'), optional('isBlocked', 'Which addresses to refuse.')] }],
    ports: [
      port('platform', 'PinnedFetchPlatform', 'Node modules.'),
      port('resolve', 'DnsResolver', 'DNS.'),
    ],
    effects: effects('read', [], ['whatever it is asked to fetch that passes the check']),
    failure: closed('A refused address or a network error rejects. Redirects are not followed.', ['PrivateNetworkTargetError']),
    limits: 'The returned fetch sends any method: used on its own it can change things at the other end.',
  }),
  part({
    id: 'parts.url_provenance',
    description: 'Remembers which URLs the user typed, for a host that lets only those be fetched.',
    kind: 'code',
    role: 'helper',
    implementation: { import: WEB, exports: ['createUrlProvenance'] },
    operations: [
      { export: 'createUrlProvenance', description: 'The memory.', input: obj(), code: [] },
      { export: 'createUrlProvenance', method: 'rememberFrom', description: "Note the URLs of the user's text.", input: obj({ userText: str }, ['userText']), code: [] },
      { export: 'createUrlProvenance', method: 'isUserAuthored', description: 'Did the user type it?', input: url, code: [], output: bool },
    ],
    failure: never(),
  }),
]
