// A page that will take an API key must never arrive unencrypted. Everything else is the static files and public/_headers.
export default {
  fetch(request, env) {
    const url = new URL(request.url)
    if (url.protocol !== 'https:') {
      url.protocol = 'https:'
      return Response.redirect(url.href, 301)
    }
    return env.ASSETS.fetch(request)
  },
}
