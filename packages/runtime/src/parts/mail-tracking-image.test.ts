import { describe, expect, it } from 'vitest'
import { isTrackingImage } from './mail-html-rules'

describe('isTrackingImage', () => {
  const me = { recipients: ['sam@example.org'] }
  it.each([
    ['drawn one pixel wide', 'https://cdn.example.net/a.gif', { width: '1' }],
    ['drawn one pixel high by style', 'https://cdn.example.net/a.gif', { height: '1px' }],
    ['of no size at all', 'https://cdn.example.net/a.gif', { width: '0', height: '0' }],
    ['carrying the address', 'https://cdn.example.net/a.gif?e=Sam%40Example.org', me],
    ['carrying the address in base64', `https://cdn.example.net/i/${Buffer.from('sam@example.org').toString('base64').replace(/=+$/, '')}.png`, me],
    ['on a tracking path', 'https://news.example.net/wf/open?u=1', {}],
    ['named as a pixel', 'https://news.example.net/x/pixel.gif', {}],
    ['on a tracking host', 'https://track.example.net/logo.png', {}],
    ['with no scheme', '//cdn.example.net/a.gif', { width: '1' }],
  ])('is true for an image %s', (_name, src, traits) => {
    expect(isTrackingImage(src, traits)).toBe(true)
  })
  it.each([
    ['an ordinary picture', 'https://cdn.example.net/photos/team.jpg', { width: '600', height: '300' }],
    ['one with no size given', 'https://cdn.example.net/logo.png', me],
    ['a name that only contains a tracking word', 'https://cdn.example.net/openhouse/soundtrack.png', {}],
    ['a thin but visible rule', 'https://cdn.example.net/rule.png', { width: '600', height: '10' }],
    ['an image inside the message', 'data:image/png;base64,AAAA', { width: '1' }],
  ])('is false for %s', (_name, src, traits) => {
    expect(isTrackingImage(src, traits)).toBe(false)
  })
})
