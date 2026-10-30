const KAKUYOMU_HOSTS = new Set(['kakuyomu.jp', 'www.kakuyomu.jp'])
export const NOVEL_HOSTS = new Set([...KAKUYOMU_HOSTS, 'ncode.syosetu.com'])

export function isAllowedNovelUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && NOVEL_HOSTS.has(url.hostname)
  } catch { return false }
}

export function narouEpisodeId(workId, number = 'short') {
  return `narou:${String(workId).toLowerCase()}:${number}`
}

export function parseNovelInput(input) {
  const text = String(input).trim()
  if (/^\d+$/.test(text)) return { source: 'kakuyomu', workId: text, episodeId: '', cacheKey: text }
  if (/^n\d+[a-z]+$/i.test(text)) return narouRequest(text)
  let url
  try { url = new URL(/^(?:www\.)?kakuyomu\.jp\/|^ncode\.syosetu\.com\//i.test(text) ? `https://${text}` : text) } catch {
    throw new Error('请输入カクヨム或成为小说家的作品／章节链接，也可输入作品 ID 或 N 码')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) throw new Error('小说链接格式无效')
  if (KAKUYOMU_HOSTS.has(url.hostname)) {
    const match = url.pathname.match(/^\/works\/(\d+)(?:\/episodes\/(\d+))?\/?$/)
    if (match) return { source: 'kakuyomu', workId: match[1], episodeId: match[2] || '', cacheKey: match[1] }
  }
  if (url.hostname === 'ncode.syosetu.com') {
    const info = url.pathname.match(/^\/novelview\/infotop\/ncode\/(n\d+[a-z]+)\/?$/i)
    if (info) return narouRequest(info[1])
    const match = url.pathname.match(/^\/(n\d+[a-z]+)(?:\/(\d+))?\/?$/i)
    if (match) {
      if (match[2] && (!Number.isSafeInteger(Number(match[2])) || Number(match[2]) < 1)) throw new Error('章节编号无效')
      return narouRequest(match[1], match[2] ? Number(match[2]) : undefined)
    }
  }
  throw new Error('目前支持 kakuyomu.jp 和 ncode.syosetu.com 的公开作品及章节链接')
}

function narouRequest(id, number) {
  const workId = id.toLowerCase()
  return { source: 'narou', workId, episodeId: number ? narouEpisodeId(workId, number) : '', cacheKey: `narou:${workId}` }
}
