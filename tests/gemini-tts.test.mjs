import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GeminiTTS, GEMINI_DEFAULTS, GEMINI_VOICES } from '../src/lib/gemini-tts.js'

const SETTINGS = { ...GEMINI_DEFAULTS, apiKey: 'test-secret-key' }
const PCM = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0xff, 0x7f])

function fixtureWav(pcm = PCM, sampleRate = 24000, withMetadata = false) {
  const extra = withMetadata ? 10 : 0
  const bytes = new Uint8Array(44 + extra + pcm.length)
  const view = new DataView(bytes.buffer)
  const put = (offset, text) => bytes.set(new TextEncoder().encode(text), offset)
  put(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  put(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  if (withMetadata) {
    put(36, 'JUNK')
    view.setUint32(40, 1, true)
    bytes[44] = 0x61
  }
  put(36 + extra, 'data')
  view.setUint32(40 + extra, pcm.length, true)
  bytes.set(pcm, 44 + extra)
  return bytes
}

function audioResponse(bytes = PCM, mimeType = 'audio/L16;codec=pcm;rate=24000') {
  return Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ inlineData: { mimeType, data: Buffer.from(bytes).toString('base64') } }] },
    }],
  })
}

function mockStorage(t) {
  const storage = () => {
    const values = new Map()
    return {
      values,
      getItem(key) { return values.get(key) ?? null },
      setItem(key, value) { values.set(key, String(value)) },
      removeItem(key) { values.delete(key) },
    }
  }
  const local = storage()
  const session = storage()
  for (const [name, value] of [['localStorage', local], ['sessionStorage', session]]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else delete globalThis[name]
    })
  }
  return { local, session }
}

test('Gemini exposes 30 unique official prebuilt voice names', () => {
  assert.equal(GEMINI_VOICES.length, 30)
  assert.equal(new Set(GEMINI_VOICES.map(({ value }) => value)).size, 30)
  assert.deepEqual(GEMINI_VOICES.find(({ value }) => value === 'Kore'), { text: 'Kore · 稳健', value: 'Kore' })
  assert.ok(GEMINI_VOICES.every(({ text, value }) => text.startsWith(`${value} · `)))
})

test('settings save non-secret preferences locally and retain the key only for the session', (t) => {
  const { local, session } = mockStorage(t)
  assert.deepEqual(GeminiTTS.loadSettings(), { ...GEMINI_DEFAULTS, apiKey: '' })
  GeminiTTS.saveSettings({ ...SETTINGS, voice: 'Puck', style: 'calm' })
  const localText = JSON.stringify([...local.values.entries()])
  assert.doesNotMatch(localText, /test-secret-key|apiKey/)
  assert.match(JSON.stringify([...session.values.values()]), /test-secret-key/)
  assert.equal(GeminiTTS.loadSettings().apiKey, SETTINGS.apiKey)
  assert.equal(GeminiTTS.loadSettings().voice, 'Puck')
  GeminiTTS.saveSettings({ ...SETTINGS, apiKey: '' })
  assert.equal(session.values.size, 0)
  assert.equal(GeminiTTS.loadSettings().apiKey, '')
})

test('corrupted or unsafe stored settings fall back to defaults', (t) => {
  const { local } = mockStorage(t)
  GeminiTTS.saveSettings(SETTINGS)
  const key = [...local.values.keys()][0]
  local.setItem(key, '{invalid json')
  assert.equal(GeminiTTS.loadSettings().model, GEMINI_DEFAULTS.model)
  local.setItem(key, JSON.stringify({ baseUrl: 'http://example.com' }))
  assert.deepEqual(GeminiTTS.loadSettings(), { ...GEMINI_DEFAULTS, apiKey: '' })
})

test('settings require HTTPS, a simple model ID, a supported format and a key', () => {
  for (const baseUrl of ['http://example.com/v1beta', 'file:///tmp/key', 'https://user:pass@example.com', 'https://example.com?key=secret', 'https://example.com#fragment']) {
    assert.throws(() => GeminiTTS.validateSettings({ ...SETTINGS, baseUrl }), /地址|HTTPS/)
  }
  for (const model of ['../other', 'models/gemini-3.8-flash-tts', 'model?key=secret', 'model/name']) {
    assert.throws(() => GeminiTTS.validateSettings({ ...SETTINGS, model }), /模型名称/)
  }
  assert.throws(() => GeminiTTS.validateSettings({ ...SETTINGS, apiKey: '' }), /API Key/)
  assert.throws(() => GeminiTTS.validateSettings({ ...SETTINGS, format: 'unknown' }), /接口格式/)
  assert.throws(() => GeminiTTS.validateSettings({ ...SETTINGS, voice: 'unknown' }), /声线/)
  assert.throws(() => GeminiTTS.validateSettings({ ...SETTINGS, style: 'あ'.repeat(501) }), /500/)
  assert.equal(GeminiTTS.validateSettings({ ...SETTINGS, baseUrl: 'http://127.0.0.1:8888/v1beta/' }).baseUrl, 'http://127.0.0.1:8888/v1beta')
})

test('modern requests use the Google REST schema and keep style outside the transcript', async (t) => {
  let called = false
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    called = true
    assert.equal(url, `${GEMINI_DEFAULTS.baseUrl}/models/gemini-3.8-flash-tts:generateContent`)
    assert.equal(options.method, 'POST')
    assert.equal(options.headers['x-goog-api-key'], SETTINGS.apiKey)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.signal.aborted, false)
    const body = JSON.parse(options.body)
    assert.deepEqual(body, {
      contents: [{ role: 'user', parts: [{ text: 'こんにちは。', speech_metadata: { style: 'soft' } }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice: 'Kore' } } },
    })
    assert.doesNotMatch(options.body, /test-secret-key/)
    return audioResponse(fixtureWav(), 'audio/wav')
  })
  const blob = await GeminiTTS.synthBlob('こんにちは。', { ...SETTINGS, style: 'soft' })
  assert.equal(called, true)
  assert.equal(blob.type, 'audio/wav')
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), fixtureWav())
})

test('classic requests support third-party full endpoints and prebuiltVoiceConfig', async (t) => {
  const endpoint = 'https://speech.example.com/v1beta/models/legacy-tts:generateContent'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, endpoint)
    const body = JSON.parse(options.body)
    assert.deepEqual(body.generationConfig.speechConfig.voiceConfig, { prebuiltVoiceConfig: { voiceName: 'Puck' } })
    const part = body.contents[0].parts[0]
    assert.equal(part.speech_metadata, undefined)
    assert.match(part.text, /verbatim/)
    assert.match(part.text, /Speaking style: warm/)
    assert.ok(part.text.endsWith('\n\nそのまま読んで。'))
    return audioResponse()
  })
  await GeminiTTS.synthBlob('そのまま読んで。', { ...SETTINGS, baseUrl: endpoint, format: 'classic', voice: 'Puck', style: 'warm' })
})

test('long text is sent sequentially in at most 600 Unicode characters with no lost text', async (t) => {
  const text = `${'序'.repeat(380)}。\r\n${'あ😀'.repeat(430)}！\n${'終'.repeat(400)}。  `
  const sent = []
  const progress = []
  let active = 0
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    active++
    assert.equal(active, 1)
    const chunk = JSON.parse(options.body).contents[0].parts[0].text
    assert.ok(Array.from(chunk).length <= 600)
    assert.doesNotMatch(chunk, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u)
    sent.push(chunk)
    await Promise.resolve()
    active--
    return audioResponse()
  })
  await GeminiTTS.synthBlob(text, SETTINGS, { onProgress: (value) => progress.push(value) })
  assert.ok(sent.length >= 3)
  assert.equal(sent.join(''), text)
  assert.ok(sent[0].endsWith('\r\n'))
  assert.deepEqual(progress, Array.from({ length: sent.length + 1 }, (_, completed) => ({ completed, total: sent.length })))
})

test('WAV segments including metadata are merged into one WAV header', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return audioResponse(fixtureWav(PCM, 24000, true), 'audio/wav')
  })
  const blob = await GeminiTTS.synthBlob('長'.repeat(1000), SETTINGS)
  assert.equal(calls, 2)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  assert.equal(bytes.length, 44 + PCM.length * 2)
  assert.deepEqual(bytes.subarray(44), new Uint8Array([...PCM, ...PCM]))
  assert.equal(new DataView(bytes.buffer).getUint32(40, true), PCM.length * 2)
  assert.equal(Buffer.from(bytes).toString('ascii').split('RIFF').length - 1, 1)
})

test('classic raw PCM gets exactly one WAV header at the declared sample rate', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => audioResponse(PCM, 'audio/L16;codec=pcm;rate=16000'))
  const blob = await GeminiTTS.synthBlob('こんにちは。', { ...SETTINGS, format: 'classic' })
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), fixtureWav(PCM, 16000))
})

test('mixed response blocks in the first candidate preserve all audio', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [
      { text: 'metadata' },
      { inlineData: { mimeType: 'audio/wav', data: Buffer.from(fixtureWav()).toString('base64') } },
      { inlineData: { mimeType: 'audio/L16;rate=24000', data: Buffer.from(PCM).toString('base64') } },
    ] } }],
  }))
  const bytes = new Uint8Array(await (await GeminiTTS.synthBlob('テスト。', SETTINGS)).arrayBuffer())
  assert.deepEqual(bytes.subarray(44), new Uint8Array([...PCM, ...PCM]))
})

test('inconsistent sample rates, malformed WAV and unsupported codecs fail explicitly', async (t) => {
  let calls = 0
  const mock = t.mock.method(globalThis, 'fetch', async () => audioResponse(PCM, `audio/L16;rate=${calls++ ? 16000 : 24000}`))
  await assert.rejects(GeminiTTS.synthBlob('長'.repeat(700), SETTINGS), /采样率不一致/)
  mock.mock.mockImplementation(async () => audioResponse(PCM, 'audio/wav'))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /无效的 WAV/)
  mock.mock.mockImplementation(async () => audioResponse(PCM, 'audio/mpeg'))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /不支持的语音格式/)
  mock.mock.mockImplementation(async () => audioResponse(new Uint8Array([1]), 'audio/L16;rate=24000'))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /无效的 PCM/)
  mock.mock.mockImplementation(async () => audioResponse(PCM, 'audio/L16;rate=unknown'))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /无效的 PCM 采样率/)
  mock.mock.mockImplementation(async () => audioResponse(PCM, 'audio/pcm;bits=32'))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /16 位/)
})

test('HTTP failures expose useful details while redacting the key and never retry', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json({ error: { message: `invalid key ${SETTINGS.apiKey}` } }, { status: 403 })
  })
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), (error) => {
    assert.match(error.message, /HTTP 403.*invalid key/)
    assert.doesNotMatch(error.message, /test-secret-key/)
    return true
  })
  assert.equal(calls, 1)
})

test('missing, empty or blocked audio never produces a success blob', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ candidates: [{ content: { parts: [{ text: 'Hello' }] } }] }))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /未返回音频/)
  mock.mock.mockImplementation(async () => audioResponse(new Uint8Array()))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /空音频/)
  mock.mock.mockImplementation(async () => Response.json({ promptFeedback: { blockReason: 'SAFETY' } }))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /SAFETY/)
  mock.mock.mockImplementation(async () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /MAX_TOKENS/)
})

test('invalid HTTP responses and browser network/CORS failures are explained', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('<html>bad gateway</html>', { status: 502 }))
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /JSON.*HTTP 502/)
  mock.mock.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS), /网络.*跨域 CORS/)
})

test('cancellation before synthesis makes no request', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return audioResponse() })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(GeminiTTS.synthBlob('テスト。', SETTINGS, { signal: controller.signal }), { name: 'AbortError' })
  assert.equal(calls, 0)
})

test('cancellation reaches fetch and prevents subsequent text segments', async (t) => {
  let calls = 0
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    calls++
    assert.equal(options.signal.aborted, false)
    return await new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      queueMicrotask(() => controller.abort())
    })
  })
  await assert.rejects(GeminiTTS.synthBlob('長'.repeat(700), SETTINGS, { signal: controller.signal }), { name: 'AbortError' })
  assert.equal(calls, 1)
})

test('a stalled request times out without retrying', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    calls++
    return await new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    })
  })
  const result = GeminiTTS.synthBlob('テスト。', SETTINGS)
  const rejected = assert.rejects(result, /语音生成超时/)
  t.mock.timers.tick(120000)
  await rejected
  assert.equal(calls, 1)
})
