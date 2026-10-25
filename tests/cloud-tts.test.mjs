import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const sockets = []
class FakeWebSocket extends EventEmitter {
  constructor(url) {
    super()
    this.url = url
    sockets.push(this)
  }
  send() {}
  close() { this.emit('close', 1000) }
  terminate() { this.emit('close', 1006) }
}

// Replace only this handler's WebSocket dependency; use its actual imports,
// authentication, synthesis and HTTP handling without reaching the network.
const cloudUrl = new URL('../cloud-functions/api/tts.js', import.meta.url).href
const mockKey = Symbol.for('kakuyomu.test.cloud-tts.websocket')
globalThis[mockKey] = FakeWebSocket
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'ws' && context.parentURL === cloudUrl) {
      return { url: 'test:cloud-tts-websocket', shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'test:cloud-tts-websocket') {
      return {
        format: 'module',
        source: "export default globalThis[Symbol.for('kakuyomu.test.cloud-tts.websocket')]",
        shortCircuit: true,
      }
    }
    return nextLoad(url, context)
  },
})
let cloud
try {
  cloud = await import(cloudUrl)
} finally {
  hooks.deregister()
  delete globalThis[mockKey]
}

const tick = () => new Promise((resolve) => setImmediate(resolve))
const request = (text = 'こんにちは。') => new Request('https://example.com/api/tts', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ text, voice: 'nanami' }),
})
const audioFrame = (bytes) => {
  const headers = Buffer.from('Path:audio\r\nContent-Type:audio/mpeg\r\n\r\n')
  const headerLength = Buffer.alloc(2)
  headerLength.writeUInt16BE(headers.length)
  return Buffer.concat([headerLength, headers, Buffer.from(bytes)])
}
const endTurn = (socket) => socket.emit('message', Buffer.from('Path:turn.end\r\n\r\n'), false)

test('cloud TTS reports upstream failures and streams only after audio arrives', async (t) => {
  t.after(() => {
    for (const socket of sockets) socket.terminate()
  })

  await t.test('waits for first audio, then streams before synthesis finishes', async () => {
    let settled = false
    const pendingResponse = cloud.onRequest({ request: request() }).then((response) => {
      settled = true
      return response
    })
    await tick()
    const socket = sockets.at(-1)
    assert.equal(settled, false)
    assert.equal(new URL(socket.url).searchParams.get('Sec-MS-GEC-Version'), '2-143.0.3650.75')

    socket.emit('message', audioFrame([1, 2, 3]), true)
    const response = await pendingResponse
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'audio/mpeg')
    const reader = response.body.getReader()
    assert.deepEqual(Array.from((await reader.read()).value), [1, 2, 3])

    const nextChunk = reader.read()
    socket.emit('message', audioFrame([4, 5]), true)
    assert.deepEqual(Array.from((await nextChunk).value), [4, 5])
    endTurn(socket)
    assert.equal((await reader.read()).done, true)
  })

  await t.test('returns 502 JSON with the upstream error before any audio', async () => {
    const pendingResponse = cloud.onRequest({ request: request() })
    await tick()
    sockets.at(-1).emit('error', new Error('Unexpected server response: 403'))
    const response = await pendingResponse
    assert.equal(response.status, 502)
    assert.match(response.headers.get('content-type'), /application\/json/)
    assert.deepEqual(await response.json(), { error: 'edge-tts 连接失败: Unexpected server response: 403' })
  })

  await t.test('rejects a socket close without any audio', async () => {
    const pendingResponse = cloud.onRequest({ request: request() })
    await tick()
    sockets.at(-1).close()
    const response = await pendingResponse
    assert.equal(response.status, 502)
    assert.match((await response.json()).error, /未返回音频/)
  })

  await t.test('rejects turn.end without nonempty audio', async () => {
    const pendingResponse = cloud.onRequest({ request: request() })
    await tick()
    const socket = sockets.at(-1)
    socket.emit('message', audioFrame([]), true)
    endTurn(socket)
    const response = await pendingResponse
    assert.equal(response.status, 502)
    assert.match((await response.json()).error, /未返回音频/)
  })

  await t.test('rejects partial synthesis when the socket closes without turn.end', async () => {
    const chunks = []
    const synthesis = cloud.synthesizeSegment('こんにちは。', { voice: 'ja-JP-NanamiNeural' }, (chunk) => chunks.push(chunk))
    const rejected = assert.rejects(synthesis, /未收到 turn\.end/)
    const socket = sockets.at(-1)
    socket.emit('message', audioFrame([1, 2, 3]), true)
    socket.close()
    await rejected
    assert.equal(chunks.length, 1)
  })

  await t.test('surfaces an interrupted response body after streaming starts', async () => {
    const pendingResponse = cloud.onRequest({ request: request() })
    await tick()
    const socket = sockets.at(-1)
    socket.emit('message', audioFrame([1]), true)
    const response = await pendingResponse
    const reader = response.body.getReader()
    assert.deepEqual(Array.from((await reader.read()).value), [1])
    const interruptedRead = assert.rejects(reader.read(), /未收到 turn\.end/)
    socket.close()
    await interruptedRead
  })

  await t.test('returns an error when text produces no synthesis segments', async () => {
    const response = await cloud.onRequest({ request: request('   ') })
    assert.equal(response.status, 502)
    assert.match((await response.json()).error, /未返回音频/)
  })
})
