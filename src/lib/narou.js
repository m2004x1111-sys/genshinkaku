import { ProxyUtil } from './proxy.js'
import { narouEpisodeId } from './novel-url.js'
import { extractBodyParagraphs } from './novel-html.js'

const workUrl = id => `https://ncode.syosetu.com/${id}/`
const bodySelector = '#novel_honbun, .js-novel-text:not(.p-novel__text--preface):not(.p-novel__text--afterword)'
const expectedIndex = /p-eplist|novel_sublist2|novel_honbun|js-novel-text/
const text = node => node?.textContent.trim() || ''

function parseDocument(html) { return new DOMParser().parseFromString(html, 'text/html') }
function accessError(doc) {
  if (/年齢確認|18歳以上|ログインが必要|アクセス制限/.test(doc.body?.textContent || doc.textContent || '')) {
    return new Error('此页面需要原站的访问确认或登录，当前无法直接解析')
  }
  return new Error('未找到成为小说家的目录或正文，请确认作品仍公开且链接有效')
}

export function parseNarouIndex(html, workId) {
  const doc = parseDocument(html)
  const title = text(doc.querySelector('.p-novel__title, .novel_title')) || doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || ''
  const author = text(doc.querySelector('.p-novel__author a, .novel_writername a'))
    || text(doc.querySelector('.p-novel__author, .novel_writername')).replace(/^作者[：:]\s*/, '')
    || doc.querySelector('meta[name="twitter:creator"]')?.getAttribute('content') || ''
  const introduction = text(doc.querySelector('#novel_ex, .p-novel__summary'))
  const meta = { source: 'narou', sourceName: '小説家になろう', sourceUrl: workUrl(workId), workId, title, author, introduction, catchphrase: '', tags: [] }
  const items = []
  const container = doc.querySelector('.p-eplist, .index_box') || doc
  for (const node of container.querySelectorAll('.p-eplist__chapter-title, .chapter_title, a.p-eplist__subtitle, .novel_sublist2 .subtitle a')) {
    if (node.localName !== 'a') { items.push({ chapter: text(node) }); continue }
    let url
    try { url = new URL(node.getAttribute('href'), workUrl(workId)) } catch { continue }
    const match = url.pathname.match(/^\/(n\d+[a-z]+)\/(\d+)\/?$/i)
    if (url.hostname !== 'ncode.syosetu.com' || !match || match[1].toLowerCase() !== workId || Number(match[2]) < 1) continue
    const number = Number(match[2])
    items.push({ episode: { source: 'narou', workId, episodeId: narouEpisodeId(workId, number), episodeNumber: number, title: text(node), url: `${workUrl(workId)}${number}/` } })
  }
  let pageCount = 1
  for (const anchor of doc.querySelectorAll('.c-pager a[href], .novelview_pager a[href], a[rel="next"][href]')) {
    let url
    try { url = new URL(anchor.getAttribute('href'), workUrl(workId)) } catch { continue }
    if (url.hostname !== 'ncode.syosetu.com' || url.pathname.toLowerCase() !== `/${workId}/`) continue
    const page = Number(url.searchParams.get('p'))
    if (Number.isSafeInteger(page) && page > pageCount) pageCount = page
  }
  if (pageCount > 1000) throw new Error('目录分页数量异常，已停止读取')
  const short = !items.some(item => item.episode) && !!doc.querySelector(bodySelector)
  if (!short && !items.some(item => item.episode)) throw accessError(doc)
  if (!title) throw new Error('未找到作品标题，成为小说家页面结构可能已变更')
  return { meta, items, pageCount, short }
}

export function extractNarouParagraphs(html) {
  const doc = parseDocument(html)
  const body = doc.querySelector(bodySelector)
  if (!body) throw accessError(doc)
  const paragraphs = extractBodyParagraphs(body)
  if (!paragraphs.length) throw new Error('成为小说家的正文为空')
  return paragraphs
}

export async function fetchNarouWork(workId, { onRetry, onProgress } = {}) {
  const getPage = page => ProxyUtil.text(workUrl(workId) + (page > 1 ? `?p=${page}` : ''), { onRetry, expect: expectedIndex })
  let parsed = parseNarouIndex(await getPage(1), workId)
  const root = { title: parsed.meta.title, level: 0, children: [], episodes: [] }
  const meta = parsed.meta
  if (parsed.short) {
    root.episodes.push({ source: 'narou', workId, episodeId: narouEpisodeId(workId), title: meta.title, url: workUrl(workId), short: true })
    onProgress?.({ page: 1, total: 1 })
    return { meta, root }
  }
  let total = parsed.pageCount
  let current = root
  const seen = new Set()
  for (let page = 1; page <= total; page++) {
    if (page > 1) parsed = parseNarouIndex(await getPage(page), workId)
    if (parsed.short) throw new Error(`第 ${page} 页不是有效目录，已停止读取`)
    total = Math.max(total, parsed.pageCount)
    for (const item of parsed.items) {
      if (item.chapter !== undefined) {
        if (current !== root && current.title === item.chapter) continue
        current = { title: item.chapter, level: 1, children: [], episodes: [] }
        root.children.push(current)
      } else if (!seen.has(item.episode.episodeId)) {
        current.episodes.push(item.episode)
        seen.add(item.episode.episodeId)
      }
    }
    onProgress?.({ page, total })
  }
  return { meta, root }
}

export async function fetchNarouEpisode(entry, { onRetry } = {}) {
  const url = entry.short ? workUrl(entry.workId) : `${workUrl(entry.workId)}${entry.episodeNumber}/`
  const html = await ProxyUtil.text(url, { onRetry, expect: /novel_honbun|js-novel-text/ })
  return extractNarouParagraphs(html)
}
