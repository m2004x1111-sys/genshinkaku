// Google TTS formats and voices: https://ai.google.dev/gemini-api/docs/speech-generation
// generateContent schema: https://ai.google.dev/gemini-api/docs/generate-content/speech-generation
export const GEMINI_DEFAULTS = Object.freeze({
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  model: 'gemini-3.8-flash-tts',
  format: 'modern',
  voice: 'Kore',
  style: '',
})

export const GEMINI_VOICES = Object.freeze([
  ['Zephyr', '明亮'], ['Puck', '轻快'], ['Charon', '叙述'], ['Kore', '稳健'],
  ['Fenrir', '热情'], ['Leda', '年轻'], ['Orus', '坚定'], ['Aoede', '轻盈'],
  ['Callirrhoe', '随和'], ['Autonoe', '明亮'], ['Enceladus', '气声'], ['Iapetus', '清晰'],
  ['Umbriel', '随和'], ['Algieba', '流畅'], ['Despina', '柔顺'], ['Erinome', '清晰'],
  ['Algenib', '沙哑'], ['Rasalgethi', '解说'], ['Laomedeia', '轻快'], ['Achernar', '柔和'],
  ['Alnilam', '坚定'], ['Schedar', '平稳'], ['Gacrux', '成熟'], ['Pulcherrima', '鲜明'],
  ['Achird', '友好'], ['Zubenelgenubi', '随性'], ['Vindemiatrix', '温柔'],
  ['Sadachbia', '活泼'], ['Sadaltager', '博学'], ['Sulafat', '温暖'],
].map(([value, description]) => Object.freeze({ text: `${value} · ${description}`, value })))

const SETTINGS_KEY = 'kakuyomu-gemini-tts-settings-v1'
const API_KEY = 'kakuyomu-gemini-tts-key-v1'
const MAX_CHARS = 600
const REQUEST_TIMEOUT_MS = 120000
const VOICES = new Set(GEMINI_VOICES.map(({ value }) => value))
const encoder = new TextEncoder()

function settingsWithDefaults(settings = {}, requireKey = true) {
  const source = { ...GEMINI_DEFAULTS, ...settings }
  const value = {}
  for (const field of [...Object.keys(GEMINI_DEFAULTS), 'apiKey']) {
    value[field] = String(source[field] ?? '').trim()
  }
  let base
  try { base = new URL(value.baseUrl) } catch { throw new Error('请输入有效的 Gemini API 地址') }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  if (!/^https?:\/\//i.test(value.baseUrl) || (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback))) {
    throw new Error('Gemini API 地址必须使用 HTTPS（本机测试地址除外）')
  }
  if (base.username || base.password || base.search || base.hash || /[\x00-\x20\x7f]/.test(value.baseUrl)) {
    throw new Error('API 地址不能包含账号、密码、查询参数、片段或空白')
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value.model)) {
    throw new Error('模型名称只能包含字母、数字、点、下划线和短横线')
  }
  if (!['modern', 'classic'].includes(value.format)) throw new Error('请选择新版或经典 Gemini 接口格式')
  if (!VOICES.has(value.voice)) throw new Error('请选择有效的 Gemini 声线')
  if (Array.from(value.style).length > 500) throw new Error('朗读风格请控制在 500 字以内')
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.style)) throw new Error('朗读风格包含不支持的字符')
  if ((requireKey && !value.apiKey) || /[\x00-\x20\x7f]/.test(value.apiKey)) {
    throw new Error('请填写有效的 API Key，且不要包含空白或换行')
  }
  value.baseUrl = base.href.replace(/\/+$/, '')
  return value
}

function loadSettings() {
  let stored = {}
  let apiKey = ''
  try { stored = JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || '{}') } catch { /* use defaults */ }
  try { apiKey = globalThis.sessionStorage?.getItem(API_KEY) || '' } catch { /* key stays in memory */ }
  try { return settingsWithDefaults({ ...stored, apiKey }, false) } catch {
    return { ...GEMINI_DEFAULTS, apiKey: '' }
  }
}

function saveSettings(settings) {
  const normalized = settingsWithDefaults(settings, false)
  const { apiKey, ...nonSecret } = normalized
  try {
    if (!globalThis.localStorage || !globalThis.sessionStorage) throw new Error('Storage unavailable')
    if (apiKey) globalThis.sessionStorage.setItem(API_KEY, apiKey)
    else globalThis.sessionStorage.removeItem(API_KEY)
    globalThis.localStorage.setItem(SETTINGS_KEY, JSON.stringify(nonSecret))
  } catch {
    throw new Error('浏览器无法保存设置，请检查浏览器的存储权限')
  }
  return normalized
}

function validateSettings(settings) {
  return settingsWithDefaults(settings)
}

// Split by code points, retaining every character, and prefer natural sentence/paragraph boundaries.
function splitText(text) {
  const chars = Array.from(text)
  const chunks = []
  let start = 0
  while (start < chars.length) {
    let end = Math.min(start + MAX_CHARS, chars.length)
    if (end < chars.length) {
      for (let candidate = end; candidate > start + MAX_CHARS / 2; candidate--) {
        let previous = candidate - 1
        while (previous > start && /[」』”’）)】\]"']/.test(chars[previous])) previous--
        if (/[\n\r。！？!?．.]/.test(chars[previous])) { end = candidate; break }
      }
      if (chars[end - 1] === '\r' && chars[end] === '\n') end--
    }
    chunks.push(chars.slice(start, end).join(''))
    start = end
  }
  return chunks
}

function abortError() {
  return new DOMException('朗读已取消', 'AbortError')
}

function checkAborted(signal) {
  if (signal?.aborted) throw abortError()
}

function redact(message, apiKey) {
  let safe = String(message || '')
  for (const secret of [apiKey, encodeURIComponent(apiKey)]) {
    if (secret) safe = safe.split(secret).join('[已隐藏]')
  }
  return safe.replace(/((?:api[_-]?key|x-goog-api-key|authorization)\s*[=:]\s*)[^\s,;"'<>]+/gi, '$1[已隐藏]').slice(0, 400)
}

function requestBody(text, settings) {
  const modern = settings.format === 'modern'
  const part = modern
    ? { text, speech_metadata: { style: settings.style } }
    : { text: `Read the following text verbatim. Do not speak these instructions, add words, omit words, or translate the text.${settings.style ? `\nSpeaking style: ${settings.style}` : ''}\n\n${text}` }
  return {
    contents: [{ role: 'user', parts: [part] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: modern ? { voice: settings.voice } : { prebuiltVoiceConfig: { voiceName: settings.voice } },
      },
    },
  }
}

function decodeBase64(data) {
  if (typeof data !== 'string' || !data.trim()) throw new Error('语音服务返回了空音频')
  let decoded
  try { decoded = atob(data) } catch { throw new Error('语音服务返回了无效的音频编码') }
  if (!decoded.length) throw new Error('语音服务返回了空音频')
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0))
}

function ascii(bytes, start, length) {
  return String.fromCharCode(...bytes.subarray(start, start + length))
}

function parseWav(bytes) {
  if (bytes.length < 44 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') {
    throw new Error('语音服务返回了无效的 WAV 音频')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const limit = view.getUint32(4, true) + 8
  if (limit !== bytes.length || limit < 44) throw new Error('语音服务返回的 WAV 音频不完整或包含多段容器')
  const parts = []
  let sampleRate
  let offset = 12
  while (offset + 8 <= limit) {
    const id = ascii(bytes, offset, 4)
    const length = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + length > limit) throw new Error('语音服务返回的 WAV 音频不完整')
    if (id === 'fmt ') {
      if (length < 16 || view.getUint16(start, true) !== 1 || view.getUint16(start + 2, true) !== 1 || view.getUint16(start + 14, true) !== 16) {
        throw new Error('WAV 音频必须是单声道 16 位 PCM 格式')
      }
      sampleRate = view.getUint32(start + 4, true)
      if (view.getUint16(start + 12, true) !== 2 || view.getUint32(start + 8, true) !== sampleRate * 2) {
        throw new Error('语音服务返回了无效的 WAV 音频格式')
      }
    }
    if (id === 'data' && length) parts.push(bytes.subarray(start, start + length))
    offset = start + length + (length % 2)
  }
  if (!sampleRate || !parts.length) throw new Error('语音服务返回了空音频或缺少 WAV 格式信息')
  return { parts, sampleRate }
}

function parseAudio(inlineData) {
  const mime = String(inlineData.mimeType || inlineData.mime_type || '').toLowerCase()
  const type = mime.split(';')[0].trim()
  const wav = ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'].includes(type)
  const pcm = ['audio/l16', 'audio/pcm', 'audio/x-pcm'].includes(type)
  if (!wav && !pcm) throw new Error(`不支持的语音格式：${type || '未知'}（需要 WAV 或 PCM）`)
  const bytes = decodeBase64(inlineData.data)
  let audio
  if (wav || (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE')) audio = parseWav(bytes)
  else {
    const parameters = Object.fromEntries(mime.split(';').slice(1).map((entry) => {
      const equals = entry.indexOf('=')
      return equals < 0 ? [entry.trim(), ''] : [entry.slice(0, equals).trim(), entry.slice(equals + 1).trim().replace(/^"|"$/g, '')]
    }))
    if (parameters.channels != null && parameters.channels !== '1') throw new Error('PCM 音频必须是单声道格式')
    const bits = parameters.bits || parameters.bit_depth || parameters.bitdepth
    if ((bits && bits !== '16') || (parameters.codec && !['pcm', 's16le', 'pcm_s16le'].includes(parameters.codec))) {
      throw new Error('PCM 音频必须是 16 位有符号小端格式')
    }
    const rate = parameters.rate ?? parameters.sample_rate
    if (rate != null && !/^\d+$/.test(rate)) throw new Error('语音服务返回了无效的 PCM 采样率')
    audio = { parts: [bytes], sampleRate: rate == null ? 24000 : Number(rate) }
  }
  if (!Number.isInteger(audio.sampleRate) || audio.sampleRate < 8000 || audio.sampleRate > 192000 || audio.parts.some((part) => part.byteLength % 2)) {
    throw new Error('语音服务返回了无效的 PCM 采样率或音频数据')
  }
  return audio
}

async function requestAudio(text, settings, signal) {
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => controller.abort()
  checkAborted(signal)
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, REQUEST_TIMEOUT_MS)
  const endpoint = settings.baseUrl.endsWith(':generateContent')
    ? settings.baseUrl
    : `${settings.baseUrl}/models/${settings.model}:generateContent`
  try {
    let response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey },
        body: JSON.stringify(requestBody(text, settings)),
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      })
    } catch {
      checkAborted(signal)
      if (timedOut) throw new Error('语音生成超时，请缩短文本后再试')
      throw new Error('无法连接语音服务，请检查接口地址、网络和服务的跨域 CORS 设置')
    }
    let data
    try { data = await response.json() } catch {
      checkAborted(signal)
      if (timedOut) throw new Error('语音生成超时，请稍后再试')
      throw new Error(`语音服务未返回有效 JSON（HTTP ${response.status}）`)
    }
    checkAborted(signal)
    if (!response.ok || data.error) {
      const detail = data.error?.message || data.error || data.message || ''
      throw new Error(`语音服务请求失败（HTTP ${response.status}）${detail ? `：${redact(detail, settings.apiKey)}` : ''}`)
    }
    const candidate = data.candidates?.[0]
    if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
      throw new Error(`语音生成未完成：${redact(candidate.finishReason, settings.apiKey)}`)
    }
    const audioParts = candidate?.content?.parts?.map((part) => part.inlineData || part.inline_data).filter(Boolean) || []
    if (!audioParts.length) {
      const reason = data.promptFeedback?.blockReason || candidate?.finishMessage || ''
      throw new Error(`语音服务未返回音频${reason ? `：${redact(reason, settings.apiKey)}` : '，请检查所选模型是否支持语音生成'}`)
    }
    return audioParts.map(parseAudio)
  } catch (error) {
    checkAborted(signal)
    if (timedOut) throw new Error('语音生成超时，请稍后再试')
    throw new Error(redact(error?.message || '语音生成失败', settings.apiKey))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

function wavHeader(byteLength, sampleRate) {
  const header = new Uint8Array(44)
  const view = new DataView(header.buffer)
  header.set(encoder.encode('RIFF'), 0)
  view.setUint32(4, byteLength + 36, true)
  header.set(encoder.encode('WAVEfmt '), 8)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  header.set(encoder.encode('data'), 36)
  view.setUint32(40, byteLength, true)
  return header
}

async function synthBlob(text, settings, { signal, onProgress } = {}) {
  const normalized = validateSettings(settings)
  if (typeof text !== 'string' || !text.trim()) throw new Error('没有可朗读的正文')
  checkAborted(signal)
  const chunks = splitText(text)
  const parts = []
  let sampleRate
  let byteLength = 0
  onProgress?.({ completed: 0, total: chunks.length })
  for (let index = 0; index < chunks.length; index++) {
    checkAborted(signal)
    const audios = await requestAudio(chunks[index], normalized, signal)
    for (const audio of audios) {
      if (sampleRate && sampleRate !== audio.sampleRate) throw new Error('语音分段的采样率不一致，请检查接口返回的音频格式')
      sampleRate = audio.sampleRate
      for (const part of audio.parts) { parts.push(part); byteLength += part.byteLength }
    }
    if (byteLength > 0xffffffff - 36) throw new Error('音频过长，请分章生成')
    onProgress?.({ completed: index + 1, total: chunks.length })
  }
  checkAborted(signal)
  return new Blob([wavHeader(byteLength, sampleRate), ...parts], { type: 'audio/wav' })
}

export const GeminiTTS = { loadSettings, saveSettings, validateSettings, synthBlob }
