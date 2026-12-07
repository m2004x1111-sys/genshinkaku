import { Util } from './util.js'
import { Zip } from './zip.js'
import { Kakuyomu } from './kakuyomu.js'
import { extractBodyParagraphs } from './novel-html.js'

/* client-side EPUB3 generation (zero dependencies) */
export const Epub = (() => {
  const xml = value => Util.xmlEscape(Util.removeIncompatibleChars(value))
  const CSS = `body { font-size: 12px; line-height: 1.9; font-family: "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif; }
h1 { font-size: 16px; }`

  function xhtmlFor(title, paragraphs) {
    // Cached web HTML can contain HTML-only entities, unclosed <br> tags and
    // attributes/resources that are invalid or unavailable inside an EPUB.
    const doc = new DOMParser().parseFromString(`<html><body>${Util.removeIncompatibleChars(paragraphs.join('\n'))}</body></html>`, 'text/html')
    const body = extractBodyParagraphs(doc.body).join('\n')
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ja" xml:lang="ja">
<head><meta charset="UTF-8"/><title>${xml(title)}</title>
<link rel="stylesheet" href="style.css"/></head>
<body><h1>${xml(title)}</h1>\n${body}\n</body>
</html>`
  }

  function navXhtml(root, manifestIds) {
    function navItems(node) {
      const items = []
      for (const ep of node.episodes || []) {
        const id = manifestIds[ep.episodeId]
        if (!id) continue
        items.push(`<li><a href="${id}.xhtml">${xml(ep.title || '无标题章节')}</a></li>`)
      }
      for (const child of node.children || []) {
        const nested = navItems(child)
        if (nested) items.push(`<li><span>${xml(child.title || '章节')}</span>${nested}</li>`)
      }
      return items.length ? `<ol>\n${items.join('\n')}\n</ol>` : ''
    }
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ja" xml:lang="ja">
  <head><meta charset="UTF-8"/><title>目录</title></head>
  <body>
  <nav epub:type="toc" id="toc">
  <h1>目录</h1>
${navItems(root)}
</nav>
</body>
</html>`
  }

  function build(work, epHtmls) {
    const { meta, root } = work
    const entries = Kakuyomu.walk(root)
    if (!entries.length) throw new Error('目录中没有可导出的章节')
    const missing = entries.filter(ep => !Array.isArray(epHtmls.get(ep.episodeId)) || !epHtmls.get(ep.episodeId).some(p => typeof p === 'string' && p.trim()))
    if (missing.length) throw new Error(`有 ${missing.length} 话正文未准备好，请重试；首个缺失章节：${missing[0].title || missing[0].episodeId}`)
    const files = []
    const manifestIds = {}

    files.push({ name: 'mimetype', content: 'application/epub+zip' })

    files.push({
      name: 'META-INF/container.xml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    })

    let counter = 0
    for (const ep of entries) {
      const paragraphs = epHtmls.get(ep.episodeId)
      const id = `ep${++counter}`
      manifestIds[ep.episodeId] = id
      files.push({ name: `OEBPS/${id}.xhtml`, content: xhtmlFor(ep.title, paragraphs) })
    }

    const items = [
      `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
      `<item id="style" href="style.css" media-type="text/css"/>`,
    ]
    const spine = []
    for (const ep of entries) {
      const id = manifestIds[ep.episodeId]
      if (!id) continue
      items.push(`<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`)
      spine.push(`<itemref idref="${id}"/>`)
    }
    const hex = Util.hexUUID()
    const uuid = `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20)}`
    const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="ja">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">${uuid}</dc:identifier>
    <dc:title>${xml(meta.title || '无标题作品')}</dc:title>
    <dc:language>ja</dc:language>
    ${meta.author ? `<dc:creator>${xml(meta.author)}</dc:creator>` : ''}
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
  </metadata>
  <manifest>
    ${items.join('\n    ')}
  </manifest>
  <spine>
    ${spine.join('\n    ')}
  </spine>
</package>`
    files.push({ name: 'OEBPS/content.opf', content: opf })

    files.push({ name: 'OEBPS/nav.xhtml', content: navXhtml(root, manifestIds) })
    files.push({ name: 'OEBPS/style.css', content: CSS })

    return Zip.build(files, { type: 'application/epub+zip' })
  }

  return { build }
})()
