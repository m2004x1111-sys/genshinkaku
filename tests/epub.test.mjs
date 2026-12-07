import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { DOMParser } from 'linkedom'
import { Epub } from '../src/lib/epub.js'
import { Zip } from '../src/lib/zip.js'
import { collectEpubParagraphs } from '../src/lib/epub-export.js'

const originalParser = globalThis.DOMParser
globalThis.DOMParser = DOMParser
after(() => { if (originalParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = originalParser })
const ep = (id, title = `第 ${id} 话`) => ({ workId: '123', episodeId: id, title })
const work = {
  meta: { title: '作品 & <旅>\u0001', author: '作者 & 友人', workId: '123' },
  root: { title: '作品', episodes: [ep('1')], children: [
    { title: '第一部 & 旅', episodes: [ep('2')], children: [
      { title: '第一章', episodes: [ep('3')], children: [] },
    ] },
    { title: '空目录', episodes: [], children: [] },
  ] },
}
const content = new Map([
  ['1', ['<p id="old">First&nbsp;line<br>next &amp; line<script>bad()</script></p>']],
  ['2', ['<p><ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby><img src="https://invalid.test/a.jpg" alt="挿絵">\u0002</p>']],
  ['3', ['<p>Final.</p>']],
])

// Read the actual ZIP records, not a text search over a binary archive. This
// also checks CRCs, offsets, STORE compression and the central directory.
async function readZip(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const decoder = new TextDecoder()
  const files = new Map()
  let at = 0
  while (view.getUint32(at, true) === 0x04034b50) {
    assert.equal(view.getUint16(at + 8, true), 0)
    const size = view.getUint32(at + 18, true)
    const nameLength = view.getUint16(at + 26, true)
    const extraLength = view.getUint16(at + 28, true)
    const name = decoder.decode(bytes.subarray(at + 30, at + 30 + nameLength))
    const start = at + 30 + nameLength + extraLength
    const data = bytes.subarray(start, start + size)
    assert.equal(Zip.crc32(data), view.getUint32(at + 14, true), name)
    files.set(name, { text: decoder.decode(data), offset: at, extraLength })
    at = start + size
  }
  const centralStart = at
  for (const [name, file] of files) {
    assert.equal(view.getUint32(at, true), 0x02014b50)
    assert.equal(view.getUint32(at + 42, true), file.offset)
    const length = view.getUint16(at + 28, true)
    assert.equal(decoder.decode(bytes.subarray(at + 46, at + 46 + length)), name)
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  assert.equal(view.getUint32(at, true), 0x06054b50)
  assert.equal(view.getUint16(at + 10, true), files.size)
  assert.equal(view.getUint32(at + 16, true), centralStart)
  return files
}

test('EPUB uses its registered MIME type and starts with the uncompressed mimetype record', async () => {
  const blob = Epub.build(work, content)
  assert.equal(blob.type, 'application/epub+zip')
  const files = await readZip(blob)
  assert.equal(files.keys().next().value, 'mimetype')
  assert.equal(files.get('mimetype').text, 'application/epub+zip')
  assert.equal(files.get('mimetype').extraLength, 0)
  assert.match(files.get('META-INF/container.xml').text, /full-path="OEBPS\/content.opf"/)
  assert.equal(Zip.build([{ name: 'a.txt', content: 'test' }]).type, 'application/zip')
})

test('legacy cached HTML becomes standalone XHTML while ruby, line breaks and text are preserved', async () => {
  const files = await readZip(Epub.build(work, content))
  const first = files.get('OEBPS/ep1.xhtml').text
  assert.match(first, /First\u00a0line<br \/>next &amp; line/)
  assert.doesNotMatch(first, /&nbsp;|<br>|<script|bad\(\)|id="old"/)
  const second = files.get('OEBPS/ep2.xhtml').text
  assert.match(second, /<ruby>漢字<rp>\(<\/rp><rt>かんじ<\/rt><rp>\)<\/rp><\/ruby>挿絵/)
  assert.doesNotMatch(second, /<img|https:\/\/invalid|\u0002/)
  for (const { text } of files.values()) assert.doesNotMatch(text, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/)
})

test('nested chapter groups use one root ordered list with list-item children and working links', async () => {
  const files = await readZip(Epub.build(work, content))
  const nav = new DOMParser().parseFromString(files.get('OEBPS/nav.xhtml').text, 'application/xml').querySelector('nav')
  const lists = Array.from(nav.children).filter(e => e.localName === 'ol')
  assert.equal(lists.length, 1)
  assert.equal(nav.querySelectorAll('h3').length, 0)
  for (const ol of nav.querySelectorAll('ol')) {
    assert.ok(ol.children.length)
    for (const li of ol.children) assert.equal(li.localName, 'li')
  }
  assert.deepEqual(Array.from(nav.querySelectorAll('a')).map(a => a.getAttribute('href')), ['ep1.xhtml', 'ep2.xhtml', 'ep3.xhtml'])
  for (const a of nav.querySelectorAll('a')) assert.ok(files.has(`OEBPS/${a.getAttribute('href')}`))
  assert.doesNotMatch(nav.textContent, /空目录/)
})

test('package metadata is XML escaped, has a valid UUID URN and matches chapter/spine order', async () => {
  const files = await readZip(Epub.build(work, content))
  const opf = files.get('OEBPS/content.opf').text
  assert.match(opf, /urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/)
  assert.match(opf, /作品 &amp; &lt;旅&gt;/)
  assert.match(opf, /作者 &amp; 友人/)
  assert.deepEqual([...opf.matchAll(/<itemref idref="(.*?)"/g)].map(m => m[1]), ['ep1', 'ep2', 'ep3'])
})

test('EPUB never silently exports an empty book or skips missing chapters', () => {
  assert.throws(() => Epub.build({ ...work, root: { children: [], episodes: [] } }, new Map()), /没有可导出/)
  assert.throws(() => Epub.build(work, new Map([['1', ['<p>one</p>']]])), /2 话正文未准备好/)
  assert.throws(() => Epub.build(work, new Map([['1', []]])), /3 话正文未准备好/)
})

test('whole-book collection retries failed chapters only and reports actual completed counts', async () => {
  const calls = [], progress = []
  let active = 0, maxActive = 0
  const chapters = ['1', '2', '3', '4'].map(id => ep(id))
  const result = await collectEpubParagraphs(chapters, async entry => {
    calls.push(entry.episodeId)
    active++
    maxActive = Math.max(active, maxActive)
    await new Promise(resolve => setImmediate(resolve))
    active--
    if (entry.episodeId === '2' && calls.filter(id => id === '2').length === 1) throw Error('temporary')
    return [`<p>${entry.episodeId}</p>`]
  }, { onProgress: ({ completed }) => progress.push(completed) })
  assert.equal(result.size, 4)
  assert.deepEqual(progress, [1, 2, 3, 4])
  assert.deepEqual(calls, ['1', '2', '3', '4', '2'])
  assert.equal(maxActive, 2)
})

test('collection waits for all requests before reporting a failed chapter and supports a cached retry', async () => {
  const cache = new Map()
  const chapters = [ep('1'), ep('2'), ep('3')]
  await assert.rejects(collectEpubParagraphs(chapters, async entry => {
    await new Promise(resolve => setImmediate(resolve))
    if (entry.episodeId === '2') return []
    const paragraphs = [`<p>${entry.episodeId}</p>`]
    cache.set(entry.episodeId, paragraphs)
    return paragraphs
  }), /1\/3 话正文获取失败（第 2 话）：未抓取到正文/)
  assert.equal(cache.size, 2)
  const fetched = []
  const result = await collectEpubParagraphs(chapters, async entry => {
    if (cache.has(entry.episodeId)) return cache.get(entry.episodeId)
    fetched.push(entry.episodeId)
    return ['<p>retried</p>']
  })
  assert.deepEqual(fetched, ['2'])
  assert.equal(result.size, 3)
})
