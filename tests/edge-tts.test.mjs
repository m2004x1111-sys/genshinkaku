import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EdgeTTS } from '../src/lib/edge-tts.js'
import { setRelayBase } from '../src/lib/relay.js'

function mockRelay(t, response) {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('api/ping')) return new Response('ok')
    assert.equal(url, 'api/tts')
    return response()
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
