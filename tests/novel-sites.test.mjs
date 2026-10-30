import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { DOMParser, parseHTML } from 'linkedom'
import { parseNovelInput, isAllowedNovelUrl } from '../src/lib/novel-url.js'
import { parseNarouIndex, extractNarouParagraphs, fetchNarouWork } from '../src/lib/narou.js'
import { novelParagraphsToText } from '../src/lib/novel-html.js'
import { ProxyUtil } from '../src/lib/proxy.js'
import { Novel } from '../src/lib/novel.js'
import { Kakuyomu } from '../src/lib/kakuyomu.js'
import { Epub } from '../src/lib/epub.js'

const originals = { DOMParser: globalThis.DOMParser, document: globalThis.document }
globalThis.DOMParser = DOMParser
globalThis.document = parseHTML('<html><body></body></html>').document
after(() => {
  for (const [key, value] of Object.entries(originals)) {
    if (value === undefined) delete globalThis[key]
    else globalThis[key] = value
  }
})

const page = body => `<html><head><meta property="og:title" content="試験物語" /></head><body>${body}</body></html>`
const header = '<h1 class="p-novel__title">試験物語 &amp; 旅</h1><div class="p-novel__author">作者：<a>試験作者</a></div><div id="novel_ex">紹介文</div>'
const episodeLink = (number, title = `第${number}話`) => `<div class="p-eplist__sublist"><a class="p-eplist__subtitle" href="/n1234ab/${number}/">${title}</a></div>`
const firstPage = page(header + '<div class="p-eplist"><div class="p-eplist__chapter-title">第一章</div>' + episodeLink(1) + episodeLink(2) + '</div><div class="c-pager"><a href="/n1234ab/?p=2">最後へ</a><a href="https://example.com/?p=999">広告</a></div>')
const secondPage = page(header + '<div class="p-eplist">' + episodeLink(2) + episodeLink(3) + '<div class="p-eplist__chapter-title">第二章</div>' + episodeLink(4) + '</div>')

test('Narou work, chapter, info and bare N-code inputs normalize to the same work cache', () => {
  const inputs = ['n1234ab', 'N1234AB', 'https://ncode.syosetu.com/n1234ab/', 'http://ncode.syosetu.com/n1234ab/?p=2', 'ncode.syosetu.com/n1234ab/', 'https://ncode.syosetu.com/novelview/infotop/ncode/n1234ab/']
  for (const input of inputs) {
    assert.deepEqual(parseNovelInput(input), { source: 'narou', workId: 'n1234ab', episodeId: '', cacheKey: 'narou:n1234ab' })
  }
  const chapter = parseNovelInput('https://ncode.syosetu.com/N1234AB/17/?x=1#novel_honbun')
  assert.equal(chapter.episodeId, 'narou:n1234ab:17')
  assert.equal(chapter.cacheKey, 'narou:n1234ab')
})

test('Kakuyomu keeps its old cache keys and now retains a requested chapter', () => {
  assert.deepEqual(parseNovelInput('12345678'), { source: 'kakuyomu', workId: '12345678', episodeId: '', cacheKey: '12345678' })
  assert.equal(parseNovelInput('https://kakuyomu.jp/works/12345678/episodes/9999').episodeId, '9999')
  assert.equal(parseNovelInput('www.kakuyomu.jp/works/12345678').cacheKey, '12345678')
})

test('unrelated sites, invalid chapter numbers, credentials and custom ports are rejected', () => {
  for (const input of ['https://example.com/works/123', 'https://kakuyomu.jp.evil.com/works/123', 'https://ncode.syosetu.com/n1234ab/0/', 'https://ncode.syosetu.com/n1234ab/999999999999999999/', 'https://user:pass@ncode.syosetu.com/n1234ab/', 'https://ncode.syosetu.com:8443/n1234ab/', 'ftp://ncode.syosetu.com/n1234ab/']) assert.throws(() => parseNovelInput(input))
  for (const url of ['https://kakuyomu.jp/works/123', 'https://www.kakuyomu.jp/works/123', 'https://ncode.syosetu.com/n1234ab/']) assert.equal(isAllowedNovelUrl(url), true)
  for (const url of ['http://ncode.syosetu.com/n1234ab/', 'https://localhost/', 'https://ncode.syosetu.com.evil.test/', 'https://ncode.syosetu.com:8443/']) assert.equal(isAllowedNovelUrl(url), false)
})

test('modern Narou pages yield title, author, ordered chapters and bounded pagination', () => {
  const parsed = parseNarouIndex(firstPage, 'n1234ab')
  assert.equal(parsed.meta.title, '試験物語 & 旅')
  assert.equal(parsed.meta.author, '試験作者')
  assert.equal(parsed.meta.introduction, '紹介文')
  assert.equal(parsed.pageCount, 2)
  assert.deepEqual(parsed.items.map(item => item.chapter || item.episode.episodeNumber), ['第一章', 1, 2])
  assert.equal(parsed.items[1].episode.episodeId, 'narou:n1234ab:1')
})

test('multi-page works keep a chapter across page boundaries and deduplicate episodes', async t => {
  const calls = []
  const progress = []
  t.mock.method(ProxyUtil, 'text', async url => { calls.push(url); return url.endsWith('?p=2') ? secondPage : firstPage })
  const work = await fetchNarouWork('n1234ab', { onProgress: event => progress.push(event) })
  assert.deepEqual(calls, ['https://ncode.syosetu.com/n1234ab/', 'https://ncode.syosetu.com/n1234ab/?p=2'])
  assert.deepEqual(work.root.children.map(chapter => chapter.title), ['第一章', '第二章'])
  assert.deepEqual(work.root.children[0].episodes.map(ep => ep.episodeNumber), [1, 2, 3])
  assert.deepEqual(Novel.walk(work.root).map(ep => ep.episodeNumber), [1, 2, 3, 4])
  assert.deepEqual(progress, [{ page: 1, total: 2 }, { page: 2, total: 2 }])
  assert.equal(work.meta.source, 'narou')
})

test('a missing later index page rejects instead of returning a silently truncated work', async t => {
  t.mock.method(ProxyUtil, 'text', async url => url.endsWith('?p=2') ? page(header) : firstPage)
  await assert.rejects(fetchNarouWork('n1234ab'), /未找到/)
})

test('legacy lists and short stories remain readable', async t => {
  const old = page('<div class="novel_title">旧作</div><div class="novel_writername">作者：昔の作者</div><div class="index_box"><div class="chapter_title">章</div><dl class="novel_sublist2"><dd class="subtitle"><a href="/n1234ab/1/">一話</a></dd></dl></div>')
  assert.equal(parseNarouIndex(old, 'n1234ab').items[1].episode.title, '一話')
  const shortHtml = page(header + '<div class="js-novel-text p-novel__text"><p>短編本文。</p></div>')
  t.mock.method(ProxyUtil, 'text', async () => shortHtml)
  const work = await fetchNarouWork('n1234ab')
  assert.equal(Novel.walk(work.root).length, 1)
  assert.equal(work.root.episodes[0].episodeId, 'narou:n1234ab:short')
  assert.equal(work.root.episodes[0].short, true)
  assert.equal(novelParagraphsToText(await Novel.fetchEpisode(work.root.episodes[0])), '短編本文。')
})

test('body extraction excludes prefaces, afterwords and scripts while preserving ruby in EPUB', () => {
  const html = page('<div class="js-novel-text p-novel__text p-novel__text--preface"><p>前書き</p></div><div class="js-novel-text p-novel__text"><p id="L1" onclick="bad()">本文<ruby>漢字<rp>（</rp><rt>かんじ</rt><rp>）</rp></ruby><br>次の行。<script>bad()</script><a href="javascript:bad()">リンク文字</a></p><p>&lt;終&gt;</p></div><div class="js-novel-text p-novel__text p-novel__text--afterword"><p>後書き</p></div>')
  const paragraphs = extractNarouParagraphs(html)
  assert.equal(paragraphs.length, 2)
  assert.ok(paragraphs[0].includes('<ruby>'))
  assert.equal(/onclick|javascript|script|前書き|後書き/.test(paragraphs.join('')), false)
  assert.equal(novelParagraphsToText(paragraphs), '本文漢字\n次の行。リンク文字\n\n<終>')
  assert.equal(novelParagraphsToText(extractNarouParagraphs(page('<div id="novel_honbun">旧本文<br />次の行</div>'))), '旧本文\n次の行')
})

test('unavailable pages and access confirmation screens fail clearly', () => {
  assert.throws(() => parseNarouIndex(page('<h1>削除された作品</h1>'), 'n1234ab'), /未找到/)
  assert.throws(() => extractNarouParagraphs(page('年齢確認')), /访问确认/)
  const excessive = firstPage.replace('?p=2', '?p=1001')
  assert.throws(() => parseNarouIndex(excessive, 'n1234ab'), /分页数量异常/)
})

test('the facade preserves existing Kakuyomu routes and text conversion', async t => {
  const root = { title: '旧作品', level: 0, children: [], episodes: [] }
  t.mock.method(Kakuyomu, 'fetchWork', async id => ({ meta: { workId: id, title: '旧作品' }, root }))
  t.mock.method(Kakuyomu, 'fetchEpisode', async (wid, eid) => [`<p>${wid}:${eid}</p>`])
  const work = await Novel.fetchWork(parseNovelInput('123'))
  assert.equal(work.meta.source, 'kakuyomu')
  assert.equal(Novel.paragraphsToText(await Novel.fetchEpisode({ workId: '123', episodeId: '456' })), '123:456')
})

test('Narou works export through the existing EPUB pipeline', async t => {
  t.mock.method(ProxyUtil, 'text', async url => url.endsWith('?p=2') ? secondPage : firstPage)
  const work = await fetchNarouWork('n1234ab')
  const paragraphs = new Map(Novel.walk(work.root).map(ep => [ep.episodeId, ['<p>本文。</p>']]))
  const epub = Epub.build(work, paragraphs)
  const payload = new TextDecoder().decode(await epub.arrayBuffer())
  assert.ok(payload.includes('ep4.xhtml'))
  assert.ok(payload.includes('試験作者'))
  assert.ok(payload.includes('試験物語 &amp; 旅'))
})
