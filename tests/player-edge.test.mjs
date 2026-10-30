import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { EdgeTTS } from '../src/lib/edge-tts.js'

const sources = new Map()
const instances = []
let appendBehavior = 'ok'
class MockAudio extends EventTarget {
  _src = ''
  get src() { return this._src }
  set src(value) {
    this._src = value
    this.currentTime = 0
    this.readyState = 0
    this.paused = true
    this.duration = NaN
    const source = sources.get(value)
    if (source instanceof MockMediaSource) { source.audio = this; this.duration = Infinity }
  }
  get buffered() { return sources.get(this.src)?.buffer?.buffered || { length: 0 } }
  currentTime = 0
  duration = NaN
  volume = 1
  playbackRate = 1
  defaultPlaybackRate = 1
  readyState = 0
  paused = true
  ended = false
  playCalls = 0
  async play() { this.playCalls++; this.paused = false; this.ended = false; this.dispatchEvent(new Event('play')) }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')) }
  removeAttribute(name) { if (name === 'src') this.src = '' }
  load() {
    this.playbackRate = this.defaultPlaybackRate
    this.readyState = 0
    this.currentTime = 0
    this.duration = NaN
    this.ended = false
    this.dispatchEvent(new Event('emptied'))
  }
  metadata(duration = 120) {
    this.duration = duration
    this.readyState = 4
    this.dispatchEvent(new Event('loadedmetadata'))
  }
}
class MockSourceBuffer extends EventTarget {
  updating = false
  appendCalls = 0
  end = 0
  constructor(source) { super(); this.source = source }
  get buffered() { return { length: this.end ? 1 : 0, start: () => 0, end: () => this.end } }
  appendBuffer() {
    this.appendCalls++
    if (appendBehavior === 'throw') throw new DOMException('buffer full', 'QuotaExceededError')
    this.updating = true
    if (appendBehavior === 'hang') return
    queueMicrotask(() => {
      this.updating = false
      if (appendBehavior === 'error') { this.dispatchEvent(new Event('error')); return }
      this.end += 30
      this.source.audio.readyState = 2
      this.dispatchEvent(new Event('updateend'))
    })
  }
}
class MockMediaSource extends EventTarget {
  readyState = 'closed'
  static isTypeSupported() { return true }
  constructor() { super(); instances.push(this); this.buffer = new MockSourceBuffer(this) }
  open() { this.readyState = 'open'; this.dispatchEvent(new Event('sourceopen')) }
  addSourceBuffer() { return this.buffer }
  endOfStream() {
    this.readyState = 'ended'
    if (this.audio) { this.audio.paused = true; this.audio.dispatchEvent(new Event('ended')) }
  }
}
const originals = { Audio: globalThis.Audio, window: globalThis.window, MediaSource: globalThis.MediaSource }
globalThis.Audio = MockAudio
globalThis.MediaSource = MockMediaSource
globalThis.window = { MediaSource: MockMediaSource }
const { Player } = await import('../src/lib/player.js')
after(() => {
  Player.stop()
  for (const [name, value] of Object.entries(originals)) {
    if (value === undefined) delete globalThis[name]
    else globalThis[name] = value
  }
})
beforeEach(() => {
  Player.stop()
  sources.clear()
  instances.length = 0
  appendBehavior = 'ok'
  Player.audio.playCalls = 0
  Player.audio.volume = 1
  Player.audio.playbackRate = 1
})
function setup(t) {
  const revoked = []
  let nextUrl = 0
  t.mock.method(URL, 'createObjectURL', source => {
    const url = 'blob:edge-test-' + ++nextUrl
    sources.set(url, source)
    return url
  })
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url))
  t.after(() => Player.stop())
  return { revoked }
}
function controlledStream(t, { stuckReturn = false } = {}) {
  const queue = []
  let waiting = null
  const stream = {
    calls: 0, returned: 0, signal: null,
    [Symbol.asyncIterator]() { return this },
    next() {
      this.calls++
      if (queue.length) return Promise.resolve(queue.shift())
      return new Promise(resolve => { waiting = resolve })
    },
    return() { this.returned++; return stuckReturn ? new Promise(() => {}) : Promise.resolve({ done: true }) },
    push(value) { this.send({ value, done: false }) },
    finish() { this.send({ done: true }) },
    send(item) {
      if (waiting) { const resolve = waiting; waiting = null; resolve(item) }
      else queue.push(item)
    },
  }
  t.mock.method(EdgeTTS, 'stream', (text, opts) => { stream.signal = opts.signal; return stream })
  return stream
}
async function until(condition) {
  for (let turn = 0; turn < 60; turn++) {
    if (condition()) return
    await Promise.resolve()
  }
  assert.fail('Expected playback transition did not occur')
}
async function settles(promise) {
  let timer
  try {
    return await Promise.race([promise, new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Cancelled playback remained pending')), 100)
    })])
  } finally { clearTimeout(timer) }
}
const options = { text: 'test chapter', voice: 'nanami', rate: '+0%' }
const isBlob = () => sources.get(Player.audio.src) instanceof Blob


test('the first audio chunk starts playback while later audio is still arriving', async t => {
  setup(t)
  const stream = controlledStream(t)
  const statuses = []
  const playback = Player.play({ ...options, save: true, onStatus: kind => statuses.push(kind) })
  const mediaSource = instances[0]
  mediaSource.open()
  stream.push(new Uint8Array([1, 2]))
  await until(() => Player.audio.playCalls === 1)
  assert.equal(Player.synthesizing, true)
  assert.equal(Player.complete, false)
  assert.equal(Player.audio.paused, false)
  assert.equal(Player.audio.buffered.end(0), 30)
  Player.audio.currentTime = 12
  stream.push(new Uint8Array([3, 4]))
  stream.finish()
  await until(isBlob)
  assert.equal(Player.finalizing, true)
  assert.equal(Player.complete, false)
  Player.audio.metadata(120)
  const saved = await playback
  assert.deepEqual(new Uint8Array(await saved.arrayBuffer()), new Uint8Array([1, 2, 3, 4]))
  assert.equal(Player.audio.currentTime, 12)
  assert.equal(Player.audio.paused, false)
  assert.equal(Player.complete, true)
  assert.equal(Player.finalizing, false)
  assert.ok(statuses.includes('buffered'))
  assert.ok(statuses.includes('ready'))
})

test('pause continues buffering and survives finalization with position and settings intact', async t => {
  const { revoked } = setup(t)
  const stream = controlledStream(t)
  const playback = Player.play(options)
  const sourceUrl = Player.audio.src
  instances[0].open()
  stream.push(new Uint8Array([1, 2]))
  await until(() => Player.audio.playCalls === 1)
  Player.audio.currentTime = 21
  Player.audio.volume = 0.3
  Player.audio.playbackRate = 1.4
  Player.audio.pause()
  stream.push(new Uint8Array([3, 4]))
  await until(() => instances[0].buffer.end === 60)
  assert.equal(Player.audio.playCalls, 1)
  stream.finish()
  await until(isBlob)
  Player.audio.metadata()
  await playback
  assert.equal(Player.audio.paused, true)
  assert.equal(Player.audio.currentTime, 21)
  assert.equal(Player.audio.volume, 0.3)
  assert.equal(Player.audio.playbackRate, 1.4)
  assert.equal(Player.audio.playCalls, 1)
  assert.ok(revoked.includes(sourceUrl))
})

test('MSE end-of-stream cannot auto-advance before the complete MP3 is ready', async t => {
  setup(t)
  const stream = controlledStream(t)
  const endedStates = []
  const onEnded = () => endedStates.push(Player.ended)
  Player.audio.addEventListener('ended', onEnded)
  t.after(() => Player.audio.removeEventListener('ended', onEnded))
  const playback = Player.play(options)
  instances[0].open()
  stream.push(new Uint8Array([1, 2]))
  stream.finish()
  await until(isBlob)
  assert.deepEqual(endedStates, [false])
  Player.audio.metadata()
  await playback
  // A delayed event from the previous source is not the new file ending.
  Player.audio.dispatchEvent(new Event('ended'))
  assert.deepEqual(endedStates, [false, false])
  Player.audio.ended = true
  Player.audio.currentTime = 10
  Player.audio.dispatchEvent(new Event('ended'))
  assert.deepEqual(endedStates, [false, false, false])
  Player.audio.currentTime = Player.audio.duration
  Player.audio.dispatchEvent(new Event('ended'))
  assert.deepEqual(endedStates, [false, false, false, true])
})

test('stop releases a pending sourceopen immediately', async t => {
  setup(t)
  const stream = controlledStream(t)
  const playback = Player.play(options)
  Player.stop()
  assert.equal(await settles(playback), null)
  assert.equal(stream.calls, 0)
  assert.equal(Player.complete, false)
  assert.equal(Player.audio.src, '')
})

test('stop releases a pending append without updateend', async t => {
  setup(t)
  appendBehavior = 'hang'
  const stream = controlledStream(t)
  const playback = Player.play(options)
  instances[0].open()
  stream.push(new Uint8Array([1, 2]))
  await until(() => instances[0].buffer.appendCalls === 1)
  Player.stop()
  assert.equal(await settles(playback), null)
  assert.equal(stream.signal.aborted, true)
  assert.equal(stream.returned, 1)
})

test('stop cancels a stalled iterator without waiting for return', async t => {
  setup(t)
  const stream = controlledStream(t, { stuckReturn: true })
  const playback = Player.play(options)
  instances[0].open()
  await until(() => stream.calls === 1)
  Player.stop()
  assert.equal(await settles(playback), null)
  assert.equal(stream.signal.aborted, true)
  assert.equal(stream.returned, 1)
})

for (const failure of ['throw', 'error']) {
  test('append ' + failure + ' falls back without discarding later audio', async t => {
    setup(t)
    appendBehavior = failure
    const stream = controlledStream(t)
    const playback = Player.play({ ...options, save: true })
    instances[0].open()
    stream.push(new Uint8Array([1, 2]))
    stream.push(new Uint8Array([3, 4]))
    stream.finish()
    await until(isBlob)
    assert.equal(Player.audio.playCalls, 0)
    Player.audio.metadata()
    const saved = await playback
    assert.deepEqual(new Uint8Array(await saved.arrayBuffer()), new Uint8Array([1, 2, 3, 4]))
    assert.equal(Player.complete, true)
    assert.equal(Player.audio.playCalls, 1)
  })
}

test('stop during full-file loading cannot publish a stale ready state', async t => {
  setup(t)
  const stream = controlledStream(t)
  const statuses = []
  const playback = Player.play({ ...options, onStatus: kind => statuses.push(kind) })
  instances[0].open()
  stream.push(new Uint8Array([1, 2]))
  stream.finish()
  await until(isBlob)
  Player.stop()
  assert.equal(await settles(playback), null)
  Player.audio.metadata()
  assert.equal(Player.complete, false)
  assert.equal(Player.finalizing, false)
  assert.equal(statuses.includes('ready'), false)
})

test('a new chapter cancels the old one and ignores its late chunk', async t => {
  setup(t)
  const old = controlledStream(t)
  const first = Player.play(options)
  instances[0].open()
  await until(() => old.calls === 1)
  t.mock.method(EdgeTTS, 'stream', async function* () { yield new Uint8Array([9, 8]) })
  const second = Player.play({ ...options, text: 'next', save: true })
  instances[1].open()
  await until(isBlob)
  const currentUrl = Player.audio.src
  old.push(new Uint8Array([1, 2]))
  assert.equal(await settles(first), null)
  Player.audio.metadata()
  const saved = await second
  assert.equal(Player.audio.src, currentUrl)
  assert.deepEqual(new Uint8Array(await saved.arrayBuffer()), new Uint8Array([9, 8]))
})

test('unsupported MSE waits for complete audio and still plays normally', async t => {
  setup(t)
  t.mock.method(MockMediaSource, 'isTypeSupported', () => false)
  const stream = controlledStream(t)
  const playback = Player.play(options)
  stream.push(new Uint8Array([1, 2]))
  await until(() => stream.calls === 2)
  assert.equal(Player.audio.playCalls, 0)
  stream.finish()
  await until(isBlob)
  Player.audio.metadata()
  await playback
  assert.equal(Player.complete, true)
  assert.equal(Player.audio.playCalls, 1)
})

test('autoplay blocking retains the complete MP3 for a manual play gesture', async t => {
  setup(t)
  const stream = controlledStream(t)
  const statuses = []
  const blockedPlay = t.mock.method(Player.audio, 'play', async () => { throw new DOMException('gesture required', 'NotAllowedError') })
  const playback = Player.play({ ...options, save: true, onStatus: kind => statuses.push(kind) })
  instances[0].open()
  stream.push(new Uint8Array([1, 2]))
  await until(() => statuses.includes('blocked'))
  stream.finish()
  await until(isBlob)
  Player.audio.metadata()
  const saved = await playback
  assert.equal(saved, sources.get(Player.audio.src))
  assert.equal(Player.complete, true)
  assert.equal(Player.audio.paused, true)
  blockedPlay.mock.restore()
  await Player.audio.play()
  assert.equal(Player.audio.paused, false)
})
