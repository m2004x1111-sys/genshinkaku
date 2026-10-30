import { EdgeTTS } from './edge-tts.js'

import { GeminiTTS } from './gemini-tts.js'

/* Audio controller: stream Edge MP3 while retaining the full file for seeking.
   Gemini uses complete WAV audio. Web Speech remains a browser fallback. */
export const Player = (() => {
  const audio = new Audio()
  audio.preload = 'auto'
  audio.volume = 1

  let session = 0
  let blobUrl = null
  let activeMediaSource = null
  let mode = 'edge' // 'edge' | 'gemini' | 'speech'
  let geminiController = null
  let edgeController = null
  let synthesizing = false
  let finalizing = false
  let complete = false

  function abortError() { return new DOMException('播放已取消', 'AbortError') }

  function waitFor(promise, signal, timeout = 15000, message = '音频等待超时') {
    return new Promise((resolve, reject) => {
      let timer
      const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', onAbort) }
      const finish = (fn, value) => { cleanup(); fn(value) }
      const onAbort = () => finish(reject, abortError())
      Promise.resolve(promise).then(value => finish(resolve, value), error => finish(reject, error))
      if (signal.aborted) { reject(abortError()); return }
      signal.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => finish(reject, new Error(message)), timeout)
    })
  }

  function waitForEvent(target, event, signal, message, failures = ['error']) {
    return new Promise((resolve, reject) => {
      let timer
      const cleanup = () => {
        clearTimeout(timer)
        target.removeEventListener(event, onReady)
        for (const name of failures) target.removeEventListener(name, onError)
        signal.removeEventListener('abort', onAbort)
      }
      const finish = (fn, value) => { cleanup(); fn(value) }
      const onReady = () => finish(resolve)
      const onError = () => finish(reject, new Error(message))
      const onAbort = () => finish(reject, abortError())
      if (signal.aborted) { reject(abortError()); return }
      target.addEventListener(event, onReady, { once: true })
      for (const name of failures) target.addEventListener(name, onError, { once: true })
      signal.addEventListener('abort', onAbort, { once: true })
      timer = setTimeout(() => finish(reject, new Error(`${message}（等待超时）`)), 15000)
    })
  }

  function waitForMetadata(signal) {
    return audio.readyState >= 1 ? Promise.resolve() : waitForEvent(audio, 'loadedmetadata', signal, '完整音频加载失败')
  }

  function cancelGemini() {
    if (geminiController) {
      geminiController.abort()
      geminiController = null
    }
  }

  function clearBlobUrl() {
    if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null }
  }

  function resetAudio() {
    // Loading a new source resets playbackRate to defaultPlaybackRate.
    audio.defaultPlaybackRate = audio.playbackRate
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  }

  function stop() {
    session++
    cancelGemini()
    edgeController?.abort()
    edgeController = null
    synthesizing = false
    finalizing = false
    complete = false
    if (window.speechSynthesis) speechSynthesis.cancel()
    if (activeMediaSource?.readyState === 'open') {
      try { activeMediaSource.endOfStream() } catch { /* a pending append may be cancelled */ }
    }
    activeMediaSource = null
    resetAudio()
    clearBlobUrl()
  }

  // Start with MSE, then retain a complete MP3 for reliable whole-chapter seeking.
  async function play({ text, voice, rate, pitch = '+0Hz', save = false, onStatus }) {
    stop()
    const my = session
    mode = 'edge'
    synthesizing = true
    const controller = new AbortController()
    edgeController = controller
    const { signal } = controller
    const isCurrent = () => my === session && !signal.aborted
    const notify = (...args) => { if (isCurrent() && onStatus) onStatus(...args) }
    const collected = []
    let mediaSource = null
    let sourceBuffer = null
    let streamFailed = false
    let attemptedPlayback = false
    let started = false
    let playPending = false
    let autoplayBlocked = false
    const listeners = []
    const listen = (target, event, callback) => {
      target.addEventListener(event, callback)
      listeners.push(() => target.removeEventListener(event, callback))
    }
    const clearListeners = () => { for (const remove of listeners.splice(0)) remove() }
    const failStreaming = error => {
      if (!isCurrent() || streamFailed || finalizing) return
      streamFailed = true
      notify('loading', '正在准备完整音频：' + error.message)
    }
    const ensurePlaying = () => {
      if (!isCurrent() || finalizing || streamFailed || started || playPending || autoplayBlocked || audio.readyState < 1) return
      playPending = true
      attemptedPlayback = true
      waitFor(audio.play(), signal, 15000, '播放启动超时').then(() => {
        if (!isCurrent()) return
        started = true
        if (synthesizing && !finalizing) notify('streaming')
      }).catch(error => {
        if (!isCurrent()) return
        if (error.name === 'NotAllowedError') {
          autoplayBlocked = true
          notify('blocked', '音频已缓冲，请点击播放')
        } else failStreaming(error)
      }).finally(() => { playPending = false })
    }
    try {
      notify('loading', '正在连接语音服务...')
      if (window.MediaSource && MediaSource.isTypeSupported('audio/mpeg')) {
        try {
          mediaSource = new MediaSource()
          activeMediaSource = mediaSource
          const opened = waitForEvent(mediaSource, 'sourceopen', signal, '流式音频加载失败', ['error', 'sourceclose'])
          blobUrl = URL.createObjectURL(mediaSource)
          audio.src = blobUrl
          await opened
          if (!isCurrent()) return null
          sourceBuffer = mediaSource.addSourceBuffer('audio/mpeg')
          listen(sourceBuffer, 'error', () => failStreaming(new Error('音频解码失败')))
          listen(audio, 'error', () => failStreaming(new Error('音频解码失败')))
          listen(audio, 'loadedmetadata', ensurePlaying)
          listen(audio, 'canplay', ensurePlaying)
        } catch (error) {
          if (!isCurrent()) return null
          failStreaming(error)
        }
      }
      const opts = { voice: EdgeTTS.voiceName(voice), rate, pitch, signal }
      const iterator = EdgeTTS.stream(text, opts)[Symbol.asyncIterator]()
      let finished = false
      try {
        while (true) {
          const { value: chunk, done } = await waitFor(iterator.next(), signal, 60000, '语音流响应超时')
          if (!isCurrent()) return null
          if (done) { finished = true; break }
          if (!chunk?.byteLength) continue
          collected.push(chunk)
          if (sourceBuffer && !streamFailed) {
            const updateController = new AbortController()
            const onAbort = () => updateController.abort()
            signal.addEventListener('abort', onAbort, { once: true })
            const updated = waitForEvent(sourceBuffer, 'updateend', updateController.signal, '音频缓冲失败', ['error', 'abort'])
            try {
              sourceBuffer.appendBuffer(chunk)
              await updated
              ensurePlaying()
              notify('buffered')
            } catch (error) {
              updateController.abort()
              await updated.catch(() => {})
              if (!isCurrent()) return null
              failStreaming(error)
            } finally { signal.removeEventListener('abort', onAbort) }
          }
        }
      } finally {
        if (!finished) {
          try { Promise.resolve(iterator.return?.()).catch(() => {}) } catch { /* cleanup only */ }
        }
      }
      if (!isCurrent()) return null
      if (!collected.length) throw new Error('语音服务返回了空音频')
      const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
      const shouldPlay = !audio.paused || (!attemptedPlayback && !autoplayBlocked)
      synthesizing = false
      finalizing = true
      notify('finalizing')
      clearListeners()
      if (mediaSource?.readyState === 'open') {
        try { mediaSource.endOfStream() } catch { /* replace failed MSE with complete Blob */ }
      }
      if (activeMediaSource === mediaSource) activeMediaSource = null
      const blob = new Blob(collected, { type: 'audio/mpeg' })
      const oldUrl = blobUrl
      audio.pause()
      audio.defaultPlaybackRate = audio.playbackRate
      blobUrl = URL.createObjectURL(blob)
      audio.src = blobUrl
      audio.load()
      if (oldUrl) URL.revokeObjectURL(oldUrl)
      await waitForMetadata(signal)
      if (!isCurrent()) return null
      audio.currentTime = Number.isFinite(audio.duration) ? Math.min(position, audio.duration) : position
      finalizing = false
      complete = true
      notify('ready')
      if (shouldPlay) {
        try {
          await waitFor(audio.play(), signal, 15000, '音频播放启动超时')
          if (!isCurrent()) return null
          notify('playing')
        } catch (error) {
          if (!isCurrent()) return null
          if (error.name !== 'NotAllowedError') throw error
          notify('blocked', '音频已就绪，请点击播放')
        }
      } else if (autoplayBlocked) notify('blocked', '音频已就绪，请点击播放')
      return save ? blob : null
    } catch (error) {
      if (!isCurrent()) return null
      synthesizing = false
      finalizing = false
      complete = false
      controller.abort()
      resetAudio()
      clearBlobUrl()
      if (onStatus) onStatus('error', error.message)
      throw error
    } finally {
      clearListeners()
      if (edgeController === controller) edgeController = null
    }
  }

  // Gemini returns a complete WAV, so playback begins after synthesis finishes.
  async function playGemini({ text, settings, save = false, onStatus, onProgress }) {
    stop()
    const my = session
    mode = 'gemini'
    synthesizing = true
    const controller = new AbortController()
    geminiController = controller
    const isCurrent = () => my === session && !controller.signal.aborted

    try {
      const blob = await GeminiTTS.synthBlob(text, settings, {
        signal: controller.signal,
        onProgress: (...args) => { if (isCurrent() && onProgress) onProgress(...args) },
      })
      if (!isCurrent()) return null

      synthesizing = false
      finalizing = true
      blobUrl = URL.createObjectURL(blob)
      audio.src = blobUrl
      audio.load()
      await waitForMetadata(controller.signal)
      if (!isCurrent()) return null
      finalizing = false
      complete = true
      try {
        await audio.play()
      } catch (error) {
        if (!isCurrent()) return null
        if (error.name !== 'NotAllowedError') throw error
        if (onStatus) onStatus('blocked', '音频已就绪，请点击播放')
        return save ? blob : null
      }
      if (!isCurrent()) return null
      if (onStatus) onStatus('playing')
      return save ? blob : null
    } catch (error) {
      if (!isCurrent()) return null
      synthesizing = false
      finalizing = false
      complete = false
      if (onStatus) onStatus('error', error.message)
      throw error
    } finally {
      if (geminiController === controller) geminiController = null
    }
  }

  // ── Web Speech API fallback ──────────────────────────────────────────────
  let _lastUtterance = null
  function getJaVoice() {
    const vs = window.speechSynthesis ? speechSynthesis.getVoices() : []
    return vs.find((v) => /^ja[-_]?JP/i.test(v.lang)) || vs.find((v) => /^ja/i.test(v.lang)) || null
  }
  function playSpeech({ text, rate = '+0%', pitch = '+0Hz', onStatus, onEnd }) {
    return new Promise((resolve) => {
      stop()
      const my = session
      mode = 'speech'
      if (!window.speechSynthesis) { resolve(null); return }
      speechSynthesis.cancel()
      const u = new SpeechSynthesisUtterance(text)
      _lastUtterance = u
      const ja = getJaVoice()
      if (ja) u.voice = ja
      const pct = parseInt(String(rate), 10) || 0
      u.rate = Math.min(2, Math.max(0.5, 1 + pct / 100))
      u.pitch = 1
      u.lang = 'ja-JP'
      if (onStatus) onStatus('speaking')
      u.onend = () => {
        if (my === session) { if (onStatus) onStatus('done'); if (onEnd) onEnd() }
        resolve(null)
      }
      u.onerror = () => {
        if (my === session && onStatus) onStatus('error', '浏览器语音播放失败')
        resolve(null)
      }
      speechSynthesis.speak(u)
    })
  }
  function toggleSpeech() {
    if (!window.speechSynthesis) return
    if (speechSynthesis.speaking) {
      if (speechSynthesis.paused) speechSynthesis.resume()
      else speechSynthesis.pause()
    } else if (_lastUtterance) {
      speechSynthesis.resume()
    }
  }

  return {
    audio, play, playGemini, playSpeech, toggleSpeech, stop,
    get mode() { return mode },
    get synthesizing() { return synthesizing },
    get finalizing() { return finalizing },
    get complete() { return complete },
    // An ended event queued by the old MSE source may arrive after the Blob
    // is ready. Only the current media element's genuine endpoint qualifies.
    get ended() {
      return complete && !synthesizing && !finalizing && !!audio.ended
        && (!Number.isFinite(audio.duration) || audio.currentTime >= audio.duration - 0.25)
    },
  }
})()
