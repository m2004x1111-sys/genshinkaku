const INLINE = new Set(['ruby', 'rb', 'rt', 'rp', 'em', 'strong', 'b', 'i', 'u', 's', 'span'])
const OMIT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'button', 'input', 'textarea', 'select', 'noscript'])
export const escapeNovelHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

function inlineHtml(node) {
  if (node.nodeType === 3) return escapeNovelHtml(node.textContent)
  if (node.nodeType !== 1) return ''
  const tag = node.localName.toLowerCase()
  if (OMIT.has(tag)) return ''
  if (tag === 'br') return '<br />'
  if (tag === 'img') return escapeNovelHtml(node.getAttribute('alt') || '')
  const inner = Array.from(node.childNodes, inlineHtml).join('')
  return INLINE.has(tag) ? `<${tag}>${inner}</${tag}>` : inner
}

export function extractBodyParagraphs(body) {
  const paragraphs = Array.from(body.querySelectorAll('p'))
  if (paragraphs.length) return paragraphs.map(node => `<p>${Array.from(node.childNodes, inlineHtml).join('')}</p>`)
  const html = Array.from(body.childNodes, inlineHtml).join('')
  return html.trim() ? [`<p>${html}</p>`] : []
}

export function novelParagraphsToText(paragraphs) {
  return paragraphs.map(html => {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
    const root = doc.querySelector('div')
    root.querySelectorAll('rt, rp, script, style, iframe, noscript').forEach(node => node.remove())
    root.querySelectorAll('br').forEach(node => node.replaceWith(doc.createTextNode('\n')))
    return root.textContent.trim()
  }).filter(Boolean).join('\n\n')
}
