// Split plain text before XML escaping. Each code point stays intact, and its
// escaped UTF-8 size counts toward the SSML text budget.
function escapedBytes(character) {
  if (character === '&') return 5 // &amp;
  if (character === '<' || character === '>') return 4 // &lt; / &gt;
  if (character === '"' || character === "'") return 6 // &quot; / &apos;
  const point = character.codePointAt(0)
  if (point <= 0x7f) return 1
  if (point <= 0x7ff) return 2
  if (point <= 0xffff) return 3
  return 4
}

export function splitTtsText(text, maxBytes = 4096) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError('maxBytes must be a positive safe integer')
  }
  const source = String(text)
  const chunks = []
  let start = 0
  let cursor = 0
  let bytes = 0
  let boundary = 0
  let boundaryBytes = 0

  for (const character of source) {
    const size = escapedBytes(character)
    if (size > maxBytes) {
      throw new RangeError('maxBytes cannot fit one escaped Unicode code point')
    }
    if (bytes + size > maxBytes) {
      // Prefer a complete sentence or whitespace boundary when one is present.
      const end = boundary > start ? boundary : cursor
      chunks.push(source.slice(start, end))
      bytes = end === cursor ? 0 : bytes - boundaryBytes
      start = end
      boundary = start
      boundaryBytes = 0

      // A short earlier sentence may leave an almost-full unbroken word.
      if (bytes + size > maxBytes) {
        chunks.push(source.slice(start, cursor))
        start = cursor
        bytes = 0
      }
    }
    bytes += size
    cursor += character.length
    if (/[\s。！？.!?…]/u.test(character)) {
      boundary = cursor
      boundaryBytes = bytes
    }
  }
  if (cursor > start) chunks.push(source.slice(start))
  return chunks
}
