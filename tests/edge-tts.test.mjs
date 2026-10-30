import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EdgeTTS } from '../src/lib/edge-tts.js'
import { setRelayBase } from '../src/lib/relay.js'
import { Util } from '../src/lib/util.js'

function mockRelay(t, response) {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).endsWith('api/ping')) return new Response('ok')
    assert.equal(url, 'api/tts')
    return response(options)
  })
  setRelayBase('')
}

test('relay synthesis retains the upstream failure details', async (t) => {
  mockRelay(t, () => Response.json({
    error: 'edge-tts synthesis failed',
    detail: 'edge-tts 连接失败: Unexpected server response: 403',
  }, { status: 502 }))
  await assert.rejects(EdgeTTS.synthBlob('こんにちは。'), /Unexpected server response: 403/)
})

test('successful relay audio reaches the returned MP3 blob unchanged', async (t) => {
  const bytes = new Uint8Array([0xff, 0xfb, 0x90, 0x64])
  mockRelay(t, () => new Response(bytes, { headers: { 'Content-Type': 'audio/mpeg' } }))
  const blob = await EdgeTTS.synthBlob('こんにちは。')
  assert.equal(blob.type, 'audio/mpeg')
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes)
})

test('ending playback cancels the pending relay stream', async (t) => {
  let cancelled = false
  mockRelay(t, () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([0xff, 0xfb])) },
    cancel() { cancelled = true },
  }), { headers: { 'Content-Type': 'audio/mpeg' } }))
  const stream = EdgeTTS.stream('こんにちは。')
  assert.equal((await stream.next()).done, false)
  await stream.return()
  assert.equal(cancelled, true)
})

test('empty relay audio reports an error', async (t) => {
  mockRelay(t, () => new Response(new Uint8Array(), { headers: { 'Content-Type': 'audio/mpeg' } }))
  await assert.rejects(EdgeTTS.synthBlob('こんにちは。'), /空音频/)
})

const tick = () => new Promise(resolve => setImmediate(resolve))
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

test('relay posts preserve the whole text and audio order within the escaped 2048-byte budget', async (t) => {
  const input = '  前文。\n\n' + 'あ'.repeat(3000) + '😀𠮷 &<>\"\' 終。\n\t後文。\u0001'
  const texts = []
  const progress = []
  mockRelay(t, options => {
    texts.push(JSON.parse(options.body).text)
    return new Response(new Uint8Array([texts.length]), { headers: { 'Content-Type': 'audio/mpeg' } })
  })

  const blob = await EdgeTTS.synthBlob(input, {}, bytes => progress.push(bytes))
  assert.ok(texts.length > 1)
  assert.equal(texts.join(''), Util.removeIncompatibleChars(input))
  for (const text of texts) {
    assert.ok(Buffer.byteLength(Util.xmlEscape(text), 'utf8') <= 2048)
    assert.ok(!text.includes('\uFFFD'))
  }
  const expected = texts.map((_, index) => index + 1)
  assert.deepEqual(Array.from(new Uint8Array(await blob.arrayBuffer())), expected)
  assert.deepEqual(progress, expected, 'legacy onProgress still receives cumulative bytes')
})

test('relay waits for the current response to finish before posting the next segment', async (t) => {
  let posts = 0
  let firstController
  mockRelay(t, () => {
    posts++
    if (posts > 1) return new Response(new Uint8Array([posts]), { headers: { 'Content-Type': 'audio/mpeg' } })
    return new Response(new ReadableStream({
      start(controller) { firstController = controller; controller.enqueue(new Uint8Array([1])) },
    }), { headers: { 'Content-Type': 'audio/mpeg' } })
  })
  const stream = EdgeTTS.stream('あ'.repeat(2000))
  t.after(() => stream.return())
  assert.deepEqual(Array.from((await stream.next()).value), [1])
  const secondChunk = stream.next()
  await tick()
  assert.equal(posts, 1)
  firstController.close()
  assert.deepEqual(Array.from((await secondChunk).value), [2])
  assert.equal(posts, 2)
})

function mockDirect(t) {
  const sockets = []
  class FakeSocket {
    sent = []
    closeCalls = 0
    constructor(url) { this.url = url; sockets.push(this) }
    send(message) { this.sent.push(message) }
    close() { this.closeCalls++; this.onclose?.() }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: FakeSocket })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'WebSocket', original)
    else delete globalThis.WebSocket
  })
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(String(url).endsWith('api/ping'))
    return new Response('unavailable', { status: 503 })
  })
  setRelayBase('')
  return { sockets, fetchMock }
}

test('an already aborted request starts neither relay detection nor a WebSocket', async (t) => {
  const { sockets, fetchMock } = mockDirect(t)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(EdgeTTS.synthBlob('こんにちは。', { signal: controller.signal }), { name: 'AbortError' })
  assert.equal(fetchMock.mock.callCount(), 0)
  assert.equal(sockets.length, 0)
})

test('abort promptly rejects a hanging relay fetch and passes the caller signal', { timeout: 2000 }, async (t) => {
  const started = deferred()
  const hanging = deferred()
  const controller = new AbortController()
  let receivedSignal
  mockRelay(t, options => {
    receivedSignal = options.signal
    started.resolve()
    return hanging.promise
  })
  const synthesis = EdgeTTS.synthBlob('こんにちは。', { signal: controller.signal })
  const rejected = assert.rejects(synthesis, { name: 'AbortError' })
  await started.promise
  assert.equal(receivedSignal, controller.signal)
  controller.abort()
  await rejected
})

test('abort cancels a hanging relay reader and prevents later segment requests', { timeout: 2000 }, async (t) => {
  const firstChunk = deferred()
  const controller = new AbortController()
  let posts = 0
  let cancelled = false
  mockRelay(t, () => {
    posts++
    return new Response(new ReadableStream({
      start(streamController) { streamController.enqueue(new Uint8Array([1])) },
      cancel() { cancelled = true },
    }), { headers: { 'Content-Type': 'audio/mpeg' } })
  })
  const synthesis = EdgeTTS.synthBlob('あ'.repeat(2000), { signal: controller.signal }, () => firstChunk.resolve())
  const rejected = assert.rejects(synthesis, { name: 'AbortError' })
  await firstChunk.promise
  await tick()
  controller.abort()
  await rejected
  assert.equal(cancelled, true)
  assert.equal(posts, 1)
})

test('direct synthesis rejects partial audio when the socket closes before turn.end', { timeout: 2000 }, async (t) => {
  const { sockets } = mockDirect(t)
  const synthesis = EdgeTTS.synthBlob('こんにちは。')
  const rejected = assert.rejects(synthesis, /未收到 turn\.end/)
  await tick()
  assert.equal(sockets.length, 1)
  const socket = sockets[0]
  socket.onopen()
  await tick()
  const header = Buffer.from('Path:audio\r\nContent-Type:audio/mpeg\r\n\r\n')
  const size = Buffer.alloc(2)
  size.writeUInt16BE(header.length)
  const frame = Buffer.concat([size, header, Buffer.from([0xff, 0xfb])])
  socket.onmessage({ data: frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) })
  socket.close()
  await rejected
  assert.ok(socket.closeCalls >= 1)
  assert.equal(socket.onmessage, null)
  assert.equal(socket.onclose, null)
})
