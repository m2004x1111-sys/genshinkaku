import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { EdgeTTS } from '../src/lib/edge-tts.js'
import { GeminiTTS } from '../src/lib/gemini-tts.js'

class MockAudio {
  src = ''
  volume = 1
  playbackRate = 1
  defaultPlaybackRate = 1
  readyState = 4
  paused = true
  playCalls = 0
  async play() { this.playCalls++; this.paused = false }
  pause() { this.paused = true }
  removeAttribute(name) { if (name === 'src') this.src = '' }
  load() { this.playbackRate = this.defaultPlaybackRate }
}

const oldAudio = globalThis.Audio
const oldWindow = globalThis.window
globalThis.Audio = MockAudio
globalThis.window = {}
const { Player } = await import('../src/lib/player.js')

after(() => {
  Player.stop()
  if (oldAudio === undefined) delete globalThis.Audio
  else globalThis.Audio = oldAudio
  if (oldWindow === undefined) delete globalThis.window
  else globalThis.window = oldWindow
})

beforeEach(() => {
  Player.stop()
  Player.audio.playCalls = 0
})

function mockUrls(t) {
  const blobs = new Map()
  const revoked = []
  let next = 0
  t.mock.method(URL, 'createObjectURL', blob => {
    const url = `blob:mock-${++next}`
    blobs.set(url, blob)
    return url
  })
  t.mock.method(URL, 'revokeObjectURL', url => { revoked.push(url) })
  return { blobs, revoked }
}

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('Gemini plays the returned WAV and preserves playback preferences', async t => {
  const { blobs, revoked } = mockUrls(t)
  const wav = new Blob(['RIFF mock WAV'], { type: 'audio/wav' })
  const settings = { apiKey: 'user-key', voice: 'Kore' }
  const statuses = []
  const progress = []
  Player.audio.volume = 0.4
  Player.audio.playbackRate = 1.25
  t.mock.method(GeminiTTS, 'synthBlob', async (text, options, callbacks) => {
    assert.equal(text, 'こんにちは。')
    assert.equal(options, settings)
    assert.equal(callbacks.signal.aborted, false)
    callbacks.onProgress(1, 2)
    return wav
  })
  const saved = await Player.playGemini({
    text: 'こんにちは。', settings, save: true,
    onStatus: (...args) => statuses.push(args),
    onProgress: (...args) => progress.push(args),
  })
  assert.equal(saved, wav)
  assert.equal(saved.type, 'audio/wav')
  assert.equal(Player.mode, 'gemini')
  assert.equal(blobs.get(Player.audio.src), wav)
  assert.equal(Player.audio.volume, 0.4)
  assert.equal(Player.audio.playbackRate, 1.25)
  assert.equal(Player.audio.playCalls, 1)
  assert.deepEqual(progress, [[1, 2]])
  assert.deepEqual(statuses, [['playing']])
  const url = Player.audio.src
  Player.stop()
  assert.equal(Player.audio.src, '')
  assert.deepEqual(revoked, [url])
})

test('Gemini does not return a downloadable WAV when saving is off', async t => {
  mockUrls(t)
  t.mock.method(GeminiTTS, 'synthBlob', async () => new Blob(['RIFF'], { type: 'audio/wav' }))
  assert.equal(await Player.playGemini({ text: 'test', settings: {} }), null)
  assert.equal(Player.audio.playCalls, 1)
})

test('autoplay blocking leaves the WAV ready and reports blocked without playing', async t => {
  const { blobs } = mockUrls(t)
  const wav = new Blob(['RIFF'], { type: 'audio/wav' })
  const statuses = []
  t.mock.method(GeminiTTS, 'synthBlob', async () => wav)
  t.mock.method(Player.audio, 'play', async () => { throw new DOMException('gesture required', 'NotAllowedError') })
  const saved = await Player.playGemini({
    text: 'test', settings: {}, save: true,
    onStatus: (...args) => statuses.push(args),
  })
  assert.equal(saved, wav)
  assert.equal(blobs.get(Player.audio.src), wav)
  assert.deepEqual(statuses, [['blocked', '音频已就绪，请点击播放']])
})

test('audio errors other than autoplay blocking reject and report an error', async t => {
  mockUrls(t)
  const statuses = []
  t.mock.method(GeminiTTS, 'synthBlob', async () => new Blob(['RIFF'], { type: 'audio/wav' }))
  t.mock.method(Player.audio, 'play', async () => { throw new Error('decoder failed') })
  await assert.rejects(Player.playGemini({
    text: 'test', settings: {}, onStatus: (...args) => statuses.push(args),
  }), /decoder failed/)
  assert.deepEqual(statuses, [['error', 'decoder failed']])
})

test('a superseded Gemini result cannot overwrite the new audio or status', async t => {
  const { blobs } = mockUrls(t)
  const old = deferred()
  let oldCallbacks
  const oldStatuses = []
  const oldProgress = []
  const newWav = new Blob(['RIFF new'], { type: 'audio/wav' })
  t.mock.method(GeminiTTS, 'synthBlob', (text, settings, callbacks) => {
    if (text === 'old') { oldCallbacks = callbacks; return old.promise }
    return Promise.resolve(newWav)
  })
  const first = Player.playGemini({
    text: 'old', settings: {}, save: true,
    onStatus: (...args) => oldStatuses.push(args),
    onProgress: (...args) => oldProgress.push(args),
  })
  const second = await Player.playGemini({ text: 'new', settings: {}, save: true })
  assert.equal(oldCallbacks.signal.aborted, true)
  const currentUrl = Player.audio.src
  oldCallbacks.onProgress(1, 1)
  old.resolve(new Blob(['RIFF old'], { type: 'audio/wav' }))
  assert.equal(await first, null)
  assert.equal(second, newWav)
  assert.equal(Player.audio.src, currentUrl)
  assert.equal(blobs.get(currentUrl), newWav)
  assert.equal(Player.audio.playCalls, 1)
  assert.deepEqual(oldStatuses, [])
  assert.deepEqual(oldProgress, [])
})

test('switching to Edge aborts Gemini and ignores its late failure', async t => {
  const { blobs } = mockUrls(t)
  const old = deferred()
  let signal
  const statuses = []
  t.mock.method(GeminiTTS, 'synthBlob', (text, settings, callbacks) => {
    signal = callbacks.signal
    return old.promise
  })
  t.mock.method(EdgeTTS, 'stream', async function* () { yield new Uint8Array([0xff, 0xfb]) })
  const first = Player.playGemini({
    text: 'old', settings: {}, onStatus: (...args) => statuses.push(args),
  })
  const saved = await Player.play({ text: 'edge', voice: 'nanami', rate: '+0%', save: true })
  const edgeUrl = Player.audio.src
  assert.equal(signal.aborted, true)
  assert.equal(Player.mode, 'edge')
  assert.equal(saved.type, 'audio/mpeg')
  assert.equal(blobs.get(edgeUrl).type, 'audio/mpeg')
  old.reject(new Error('late Gemini failure'))
  assert.equal(await first, null)
  assert.equal(Player.audio.src, edgeUrl)
  assert.equal(Player.audio.playCalls, 1)
  assert.deepEqual(statuses, [])
})

test('an old audio.play rejection cannot change the status of newer playback', async t => {
  mockUrls(t)
  const oldPlay = deferred()
  const playbackStarted = deferred()
  const statuses = []
  t.mock.method(GeminiTTS, 'synthBlob', async () => new Blob(['RIFF'], { type: 'audio/wav' }))
  t.mock.method(EdgeTTS, 'stream', async function* () { yield new Uint8Array([0xff, 0xfb]) })
  let calls = 0
  t.mock.method(Player.audio, 'play', () => {
    playbackStarted.resolve()
    return ++calls === 1 ? oldPlay.promise : Promise.resolve()
  })
  const first = Player.playGemini({
    text: 'old', settings: {}, onStatus: (...args) => statuses.push(args),
  })
  await playbackStarted.promise
  assert.equal(calls, 1)
  await Player.play({ text: 'edge', voice: 'nanami', rate: '+0%' })
  const currentUrl = Player.audio.src
  oldPlay.reject(new DOMException('gesture required', 'NotAllowedError'))
  assert.equal(await first, null)
  assert.equal(Player.mode, 'edge')
  assert.equal(Player.audio.src, currentUrl)
  assert.deepEqual(statuses, [])
})

test('stop aborts pending Gemini synthesis and ignores its late result', async t => {
  const { blobs } = mockUrls(t)
  const old = deferred()
  let signal
  const statuses = []
  t.mock.method(GeminiTTS, 'synthBlob', (text, settings, callbacks) => {
    signal = callbacks.signal
    return old.promise
  })
  const first = Player.playGemini({
    text: 'old', settings: {}, onStatus: (...args) => statuses.push(args),
  })
  Player.stop()
  assert.equal(signal.aborted, true)
  old.resolve(new Blob(['RIFF'], { type: 'audio/wav' }))
  assert.equal(await first, null)
  assert.equal(Player.audio.src, '')
  assert.equal(Player.audio.playCalls, 0)
  assert.equal(blobs.size, 0)
  assert.deepEqual(statuses, [])
})

test('switching to browser speech aborts pending Gemini synthesis', async t => {
  mockUrls(t)
  const old = deferred()
  let signal
  t.mock.method(GeminiTTS, 'synthBlob', (text, settings, callbacks) => {
    signal = callbacks.signal
    return old.promise
  })
  const first = Player.playGemini({ text: 'old', settings: {} })
  // An unavailable Web Speech API still switches modes and cancels synthesis.
  assert.equal(await Player.playSpeech({ text: 'speech' }), null)
  assert.equal(signal.aborted, true)
  assert.equal(Player.mode, 'speech')
  old.reject(new DOMException('cancelled', 'AbortError'))
  assert.equal(await first, null)
  assert.equal(Player.audio.src, '')
  assert.equal(Player.audio.playCalls, 0)
})
