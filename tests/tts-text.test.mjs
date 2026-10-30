import assert from 'node:assert/strict'
import { test } from 'node:test'
import { splitTtsText } from '../src/lib/tts-text.js'

const escapeXml = (text) => text
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

function verifyChunks(text, budget = 4096) {
  const chunks = splitTtsText(text, budget)
  assert.equal(chunks.join(''), text, 'all source text must remain in its original order')
  for (const chunk of chunks) {
    assert.notEqual(chunk, '', 'chunks must not be empty')
    assert.ok(Buffer.byteLength(escapeXml(chunk), 'utf8') <= budget, 'escaped chunk must fit its byte budget')
    assert.equal(chunk.includes('\uFFFD'), false, 'splitting must not create replacement characters')
    assert.equal(chunk.isWellFormed(), true, 'chunks must not split a surrogate pair')
  }
  return chunks
}

test('long Japanese text survives byte boundaries without replacement characters', () => {
  const chunks = verifyChunks('あ'.repeat(3000))
  assert.equal(chunks.length, 3)
  assert.deepEqual(chunks.map((chunk) => Buffer.byteLength(chunk, 'utf8')), [4095, 4095, 810])
})

test('a long sentence stays after the preceding short sentence', () => {
  const chunks = verifyChunks('前。' + 'あ'.repeat(1500) + '終。後。')
  assert.equal(chunks[0], '前。')
  assert.ok(chunks[1].startsWith('あ'))
  assert.ok(chunks.at(-1).endsWith('終。後。'))
})

test('emoji and supplementary kanji remain complete Unicode code points', () => {
  verifyChunks('初め。' + '😀𠮷あ'.repeat(1000) + '終わり。')
  assert.deepEqual(splitTtsText('😀𠮷', 4), ['😀', '𠮷'])
})

test('keeps leading, trailing and paragraph whitespace exactly', () => {
  const source = ' \t\r\n前。\n\n' + 'あ'.repeat(1500) + '\r\n \t終。 \n'
  verifyChunks(source)
  verifyChunks(' \t\r\n\u3000\n', 3)
  assert.deepEqual(splitTtsText(''), [])
})

test('counts XML escaping before a boundary without splitting an entity', () => {
  const source = 'a'.repeat(4094) + '&b'
  assert.deepEqual(verifyChunks(source), ['a'.repeat(4094), '&b'])
  assert.deepEqual(splitTtsText('&<>"\'', 6), ['&', '<', '>', '"', "'"])
  verifyChunks('前。' + '&<>"\'😀'.repeat(800) + '後。')
})

test('the configured budget includes the complete escaped code point', () => {
  assert.deepEqual(splitTtsText('&&', 5), ['&', '&'])
  assert.deepEqual(splitTtsText('ああ', 6), ['ああ'])
  assert.deepEqual(splitTtsText('ああ', 5), ['あ', 'あ'])
  assert.deepEqual(splitTtsText('12345 6', 6), ['12345 ', '6'])
})

test('rejects invalid budgets and budgets too small for an escaped code point', () => {
  for (const budget of [0, -1, 1.5, NaN, Infinity, '4096', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => splitTtsText('text', budget), RangeError)
  }
  for (const [source, budget] of [['あ', 2], ['😀', 3], ['&', 4], ['"', 5]]) {
    assert.throws(() => splitTtsText(source, budget), RangeError)
  }
})

test('coerces the input to a string', () => {
  assert.deepEqual(splitTtsText(12345, 3), ['123', '45'])
})
