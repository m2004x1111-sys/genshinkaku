import { isAllowedNovelUrl } from './novel-url.js'

export async function fetchNovelPage(target, options = {}) {
  let url = new URL(target)
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (!isAllowedNovelUrl(url)) throw new Error('redirect destination is not an allowed novel site')
    const response = await fetch(url, { ...options, redirect: 'manual' })
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    const location = response.headers.get('location')
    if (!location) throw new Error('novel site returned a redirect without a destination')
    await response.body?.cancel()
    url = new URL(location, url)
  }
  throw new Error('too many redirects from novel site')
}
