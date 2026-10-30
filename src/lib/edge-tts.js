import { Util } from './util.js'
import { EDGE_TTS_TOKEN, CONFIG } from './config.js'
import { detectRelay, relayUrl } from './relay.js'
import { SEC_MS_GEC_VERSION } from './tts-auth.js'
import { splitTtsText } from './tts-text.js'

/* browser-side Microsoft Edge TTS client over WebSocket */
export const EdgeTTS = (() => {
  const WSS_URL =
    `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/` +
    `edge/v1?TrustedClientToken=${EDGE_TTS_TOKEN}`

  function dateToStr(d = new Date()) {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const pad = (n) => String(n).padStart(2, '0')
    return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${pad(d.getUTCDate())} ` +
      `${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} ` +
      `GMT+0000 (Coordinated Universal Time)`
  }

  function speechConfigMessage() {
    return (
      `X-Timestamp:${dateToStr()}\r\n` +
      `Content-Type:application/json; charset=utf-8\r\n` +
      `Path:speech.config\r\n\r\n` +
      `{"context":{"synthesis":{"audio":{"metadataoptions":` +
      `{"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"},` +
      `"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`
    )
  }

  function ssmlMessage(text, { voice, rate, pitch }) {
    const speak =
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>` +
      `<voice name='${voice}'><prosody pitch='${pitch || '+0Hz'}' rate='${rate || '+0%'}' volume='+0%'>` +
      `${text}</prosody></voice></speak>`
    return (
      `X-RequestId:${Util.hexUUID()}\r\n` +
      `Content-Type:application/ssml+xml\r\n` +
      `X-Timestamp:${dateToStr()}Z\r\n` +
      `Path:ssml\r\n\r\n` +
      `${speak}`
    )
  }

  function parseTextHeaders(msg) {
    const sep = msg.indexOf('\r\n\r\n')
    const head = sep < 0 ? msg : msg.slice(0, sep)
    const headers = {}
    for (const line of head.split('\r\n')) {
      const idx = line.indexOf(':')
      if (idx < 0) continue
      headers[line.slice(0, idx)] = line.slice(idx + 1)
    }
    return headers
  }

  function parseBinaryFrame(data) {
    if (data.length < 2) return null
    const hl = (data[0] << 8) | data[1]
    if (2 + hl > data.length) return null
    const head = Util.decoder.decode(data.subarray(2, 2 + hl))
    const headers = parseTextHeaders(head)
    const payload = data.subarray(2 + hl)
    return { headers, payload }
  }

  function abortError(signal) {
    return signal?.reason instanceof Error ? signal.reason : new DOMException('语音合成已取消', 'AbortError')
  }
  function throwIfAborted(signal) {
    if (signal?.aborted) throw abortError(signal)
  }
  function waitWithSignal(promise, signal) {
    if (!signal) return promise
    return new Promise((resolve, reject) => {
      const cleanup = () => signal.removeEventListener('abort', onAbort)
      const onAbort = () => { cleanup(); reject(abortError(signal)) }
      Promise.resolve(promise).then(
        value => { cleanup(); resolve(value) },
        error => { cleanup(); reject(error) },
      )
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  async function* synthesizeSegment(text, opts) {
    const signal = opts.signal
    throwIfAborted(signal)
    const connId = Util.hexUUID()
    const token = Util.generateSecMsGec(Date.now())
    const url = `${WSS_URL}&ConnectionId=${connId}&Sec-MS-GEC=${token}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}`
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    const queue = []
    let wake = null
    let ended = false
    let opened = false
    let failure = null
    let resolveOpening
    let rejectOpening
    const opening = new Promise((resolve, reject) => {
      resolveOpening = resolve
      rejectOpening = reject
    })
    const notify = () => { if (wake) { const resolve = wake; wake = null; resolve() } }
    const fail = error => { failure = error; ended = true; rejectOpening(error); notify() }
    ws.onopen = () => { opened = true; resolveOpening() }
    ws.onmessage = event => { if (!ended) { queue.push(event); notify() } }
    ws.onclose = () => {
      ended = true
      if (!opened) rejectOpening(new Error('连接语音服务在建立前关闭'))
      notify()
    }
    ws.onerror = () => fail(new Error(opened ? '语音传输失败' : '连接语音服务失败'))
    const onAbort = () => {
      fail(abortError(signal))
      try { ws.close() } catch { /* socket may still be connecting */ }
    }
    const timer = setTimeout(() => {
      fail(new Error('语音服务响应超时'))
      try { ws.close() } catch { /* ignore */ }
    }, 90000)
    signal?.addEventListener('abort', onAbort, { once: true })
    let audioReceived = false
    let turnEnded = false
    try {
      if (signal?.aborted) onAbort()
      await opening
      throwIfAborted(signal)
      ws.send(speechConfigMessage())
      ws.send(ssmlMessage(text, opts))
      while (true) {
        throwIfAborted(signal)
        if (failure) throw failure
        if (!queue.length) {
          if (ended) break
          await new Promise(resolve => { wake = resolve })
          continue
        }
        const event = queue.shift()
        if (typeof event.data === 'string') {
          if (parseTextHeaders(event.data).Path === 'turn.end') { turnEnded = true; break }
        } else {
          const frame = parseBinaryFrame(new Uint8Array(event.data))
          if (frame?.headers.Path === 'audio' && frame.headers['Content-Type'] === 'audio/mpeg' && frame.payload.length) {
            audioReceived = true
            yield frame.payload
          }
        }
      }
      throwIfAborted(signal)
      if (!audioReceived) throw new Error('未收到音频 — 参数或连接可能有问题')
      if (!turnEnded) throw new Error('语音传输中断（未收到 turn.end），请重试')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      try { ws.close() } catch { /* socket may already be closed */ }
    }
  }

  // Use one short request per segment to avoid whole-chapter cloud timeouts.
  async function* relayStream(text, opts = {}) {
    const signal = opts.signal
    throwIfAborted(signal)
    const res = await waitWithSignal(fetch(relayUrl('api/tts'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ text, voice: opts.voice, rate: opts.rate || '+0%', pitch: opts.pitch || '+0Hz' }),
    }), signal)
    throwIfAborted(signal)
    const contentType = res.headers.get('content-type') || ''
    if (!res.ok || !res.body || !/audio\/mpeg/i.test(contentType)) {
      let detail = ''
      try {
        const data = await waitWithSignal(res.json(), signal)
        detail = [...new Set([data.error, data.detail].filter(Boolean))].join('：')
      } catch { throwIfAborted(signal) }
      throw new Error(detail || `语音中转失败（HTTP ${res.status}）`)
    }
    const reader = res.body.getReader()
    let received = false
    let completed = false
    const cancelReader = () => {
      try { reader.cancel().catch(() => {}) } catch { /* stream may already have failed */ }
    }
    signal?.addEventListener('abort', cancelReader, { once: true })
    try {
      while (true) {
        throwIfAborted(signal)
        const { done, value } = await waitWithSignal(reader.read(), signal)
        throwIfAborted(signal)
        if (done) { completed = true; break }
        if (value?.length) { received = true; yield value }
      }
    } finally {
      signal?.removeEventListener('abort', cancelReader)
      if (!completed) cancelReader()
      reader.releaseLock()
    }
    if (!received) throw new Error('语音中转返回了空音频')
  }

  async function* stream(text, opts = {}) {
    throwIfAborted(opts.signal)
    const clean = Util.removeIncompatibleChars(text)
    if (!clean.trim()) return
    const useRelay = await waitWithSignal(detectRelay(), opts.signal)
    const segments = splitTtsText(clean, useRelay ? 2048 : CONFIG.TTS_CHUNK_BYTES)
    for (const segment of segments) {
      throwIfAborted(opts.signal)
      if (useRelay) yield* relayStream(segment, opts)
      else yield* synthesizeSegment(Util.xmlEscape(segment), opts)
    }
  }

  async function synthBlob(text, opts = {}, onProgress) {
    const parts = []
    let total = 0
    for await (const chunk of stream(text, opts)) {
      parts.push(chunk)
      total += chunk.length
      if (onProgress) onProgress(total)
    }
    return new Blob(parts, { type: 'audio/mpeg' })
  }

  function voiceName(voice) {
    return CONFIG.VOICE_MAP[voice] || voice
  }

  return { stream, synthBlob, voiceName, WSS_URL, SEC_MS_GEC_VERSION, dateToStr }
})()
