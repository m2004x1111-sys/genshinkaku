<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { Message } from '@shi-zhong/genshin-ui'
import ChapterNode from './components/ChapterNode.vue'
import HomeCarousel from './components/HomeCarousel.vue'
import AudioTimeline from './components/AudioTimeline.vue'
import ReadingCompanion from './components/ReadingCompanion.vue'
import { estimateSpeechDuration, timelineDuration, readBufferedRanges, clampSeekTime } from './lib/audio-timeline.js'
import { CONFIG } from './lib/config'
import { Util } from './lib/util'
import { ProxyUtil } from './lib/proxy'
import { Cache } from './lib/storage'
import { Novel } from './lib/novel.js'
import { createReadingPositions, readingTarget, findReadingEntry, reconcileReadingSelection, createWorkLoader } from './lib/reading-session.js'
import { EdgeTTS } from './lib/edge-tts'
import { Zip } from './lib/zip'
import { Epub } from './lib/epub'
import { Player } from './lib/player'
import { GeminiTTS, GEMINI_DEFAULTS, GEMINI_VOICES } from './lib/gemini-tts.js'
import { isRelay, detectRelay, getRelayBase, setRelayBase } from './lib/relay.js'

// ── state ──────────────────────────────────────────────────────────────
const workIdInput = ref('')
const work = ref(null)
const entries = ref([])
const episodeParas = ref(new Map())
const currentText = ref('')
const current = ref(null) // {episode, index}
const voice = ref('nanami')
const speechProvider = ref('edge')
const geminiSettings = ref(GeminiTTS.loadSettings())
const geminiDraft = ref({ ...geminiSettings.value })
const previewAudio = ref(null)
const previewUrl = ref('')
const previewBusy = ref(false)
const previewStatus = ref('')
let previewController = null
let playbackRequestId = 0
let batchController = null
const rate = ref('+0%')
const pitch = ref('+0Hz')
const pbRate = ref('1')
const volume = ref(1)
const saveToLocal = ref(false)
const autoNext = ref(true)
const busy = ref(false)
const loading = ref(false)
const loadingText = ref('')
const workLoading = ref(false)
const workLoadingText = ref('')
const catalogRefreshing = ref(false)
const catalogNotice = ref('')
const status = ref('')
const isPlaying = ref(false)
const curTime = ref(0)
const duration = ref(NaN)
const audioReady = ref(false)
const audioComplete = ref(false)
const audioFinalizing = ref(false)
const bufferedRanges = ref([])
const estimatedDuration = ref(0)
const seekLimit = ref(0)
const canSeek = computed(() => audioReady.value && seekLimit.value > 0 && !audioFinalizing.value && Player.mode !== 'speech')
const companionFailed = computed(() => /失败|错误/.test(status.value))

const batchRunning = ref(false)
const batchProgress = ref(0)
const batchStatus = ref('')

const settingsOpen = ref(false)
const settingsProvider = ref('edge')
const proxyIdx = ref('0')
const proxyCustom = ref('')
const proxyTestResult = ref('')
const relayBase = ref('')

const relayMode = ref(false)
const page = ref('parse')
const chaptersOpen = ref(false)
const audioControlsOpen = ref(false)
const moreOpen = ref(false)
const isEdge = computed(() => relayMode.value || Util.isEdgeTTSBrowser())
const isGemini = computed(() => speechProvider.value === 'gemini')
const audioFormat = computed(() => isGemini.value ? 'WAV' : 'MP3')
const AUDIO_SETTINGS_KEY = 'kakuyomu_audio_settings'
const LAST_WORK_INPUT_KEY = 'kakuyomu_last_work_input'
const LAST_PAGE_KEY = 'kakuyomu_last_page'
let restoreRequestId = 0
const readingPositions = createReadingPositions({
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
})
const modeLabel = computed(() => {
  if (isGemini.value) return `Gemini · ${geminiSettings.value.voice} · ${geminiSettings.value.apiKey ? '已配置' : '请配置 API Key'}`
  if (isEdge.value) {
    if (relayMode.value) return getRelayBase() ? '远程中转 · 全浏览器可放 MP3' : '喵！'
    return 'Edge TTS · 可导出 MP3'
  }
  return '浏览器语音 · 无 MP3'
})

const indexMap = computed(() => {
  const m = {}
  entries.value.forEach((e, i) => { m[e.episodeId] = i + 1 })
  return m
})
const activeId = computed(() => (current.value ? current.value.episode.episodeId : ''))

const voiceOptions = [
  { text: 'Nanami（女声）', value: 'nanami' },
  { text: 'Keita（男声）', value: 'keita' },
]
const providerOptions = [
  { text: 'Microsoft Edge', value: 'edge' },
  { text: 'Gemini', value: 'gemini' },
]
const geminiFormatOptions = [
  { text: '新版 TTS（Gemini 3.8）', value: 'modern' },
  { text: '经典格式（3.1 / 2.5 / 兼容中转）', value: 'classic' },
]
const rateOptions = CONFIG.RATES.map((r) => ({ text: r, value: r }))
const pitchOptions = CONFIG.PITCHES.map((p) => ({ text: p, value: p }))
const pbRateOptions = [
  { text: '0.5x', value: '0.5' },
  { text: '0.75x', value: '0.75' },
  { text: '1.0x', value: '1' },
  { text: '1.25x', value: '1.25' },
  { text: '1.5x', value: '1.5' },
  { text: '2.0x', value: '2' },
]
const proxyOptions = [
  { text: 'r.jina.ai（推荐）', value: '0' },
  { text: 'allorigins.win', value: '1' },
  { text: 'corsproxy.io', value: '2' },
  { text: '自定义代理', value: 'custom' },
]


function openParsePage() {
  workLoader.cancel()
  restoreRequestId++
  playbackRequestId++
  batchController?.abort()
  Player.stop()
  if (!batchRunning.value) busy.value = false
  chaptersOpen.value = false
  audioControlsOpen.value = false
  moreOpen.value = false
  page.value = 'parse'
  saveLastPage('parse')
}

function toggleAudioControls() {
  audioControlsOpen.value = !audioControlsOpen.value
  moreOpen.value = false
  chaptersOpen.value = false
}

function toggleMoreMenu() {
  moreOpen.value = !moreOpen.value
  audioControlsOpen.value = false
  chaptersOpen.value = false
}

// ── episode content ────────────────────────────────────────────────────
async function ensureParagraphs(entry, options = {}) {
  const paragraphs = episodeParas.value
  if (paragraphs.has(entry.episodeId)) return paragraphs.get(entry.episodeId)
  const cached = await Cache.get(entry.episodeId, 'episodes')
  if (cached && Array.isArray(cached.paragraphs)) {
    paragraphs.set(entry.episodeId, cached.paragraphs)
    return cached.paragraphs
  }
  const paras = await Novel.fetchEpisode(entry, {
    onRetry: options.onRetry || ((m) => {
      if (paragraphs === episodeParas.value && current.value?.episode.episodeId === entry.episodeId) status.value = `抓取失败重试中: ${m}`
    }),
  })
  paragraphs.set(entry.episodeId, paras)
  Cache.set(entry.episodeId, { paragraphs: paras, fetchedAt: Date.now() }, 'episodes')
  return paras
}
async function episodeText(entry, options) {
  const paras = await ensureParagraphs(entry, options)
  return Novel.paragraphsToText(paras)
}

async function mapConcurrent(list, worker, limit) {
  const results = new Array(list.length)
  let next = 0
  async function runner() {
    while (next < list.length) {
      const i = next++
      results[i] = await worker(list[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, runner))
  return results
}
async function fetchAllParagraphs(onProgress) {
  await mapConcurrent(entries.value, async (entry, i) => {
    await ensureParagraphs(entry)
    if (onProgress) onProgress(i + 1, entries.value.length)
  }, 4)
}

// ── load work ──────────────────────────────────────────────────────────
function applyWork(data) {
  playbackRequestId++
  restoreRequestId++
  Player.stop()
  busy.value = false
  estimatedDuration.value = 0
  duration.value = NaN
  syncAudioTimeline()
  work.value = data
  entries.value = Novel.walk(data.root)
  current.value = null
  currentText.value = ''
  episodeParas.value = new Map()
  status.value = ''
  chaptersOpen.value = false
  page.value = 'reader'
  saveLastPage('reader')
}

function refreshWork(data, pending) {
  work.value = data
  entries.value = Novel.walk(data.root)
  if (current.value) {
    current.value = reconcileReadingSelection(current.value, entries.value)
  } else if (pending?.requestId === restoreRequestId) {
    void restoreReadingTarget(pending)
  }
}

function saveLastWorkInput(input) {
  try {
    localStorage.setItem(LAST_WORK_INPUT_KEY, input)
  } catch (e) { /* ignore unavailable browser storage */ }
}

function saveLastPage(nextPage) {
  try {
    localStorage.setItem(LAST_PAGE_KEY, nextPage)
  } catch (e) { /* ignore unavailable browser storage */ }
}

function saveReadingPosition(ep) {
  readingPositions.save(ep, work.value?.meta.source || 'kakuyomu')
}

async function restoreReadingTarget({ episodeId: targetId, explicit, requestId }, pendingRefresh = false) {
  const active = () => requestId === restoreRequestId
  if (!active()) return
  const entry = findReadingEntry(entries.value, targetId)
  if (!entry) {
    if (targetId) status.value = pendingRefresh ? '缓存目录中暂无目标章节，正在更新目录...' : '目标章节已不在目录中，请从目录选择'
    return
  }

  current.value = { episode: entry, index: indexMap.value[entry.episodeId] }
  saveReadingPosition(entry)
  status.value = explicit ? '正在读取链接指定的章节...' : '正在恢复上次阅读位置...'
  try {
    const text = await episodeText(entry, { onRetry: message => { if (active()) status.value = `抓取失败重试中: ${message}` } })
    if (!active()) return
    currentText.value = text
    status.value = text ? (explicit ? '已读取链接指定的章节' : '已恢复上次阅读位置') : '正文为空 — 可能抓取失败'
  } catch (e) {
    if (active()) status.value = '恢复正文失败：' + e.message
  }
}

function loadAudioSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(AUDIO_SETTINGS_KEY) || 'null')
    if (!saved) return
    if (['edge', 'gemini'].includes(saved.speechProvider)) speechProvider.value = saved.speechProvider
    if (['nanami', 'keita'].includes(saved.voice)) voice.value = saved.voice
    if (CONFIG.RATES.includes(saved.rate)) rate.value = saved.rate
    if (CONFIG.PITCHES.includes(saved.pitch)) pitch.value = saved.pitch
    if (['0.5', '0.75', '1', '1.25', '1.5', '2'].includes(String(saved.pbRate))) pbRate.value = String(saved.pbRate)
    if (Number.isFinite(saved.volume)) volume.value = Math.min(1, Math.max(0, Number(saved.volume)))
    if (typeof saved.autoNext === 'boolean') autoNext.value = saved.autoNext
    if (typeof saved.saveToLocal === 'boolean') saveToLocal.value = saved.saveToLocal
    Player.audio.volume = volume.value
    Player.audio.playbackRate = parseFloat(pbRate.value)
  } catch (e) { /* ignore malformed local settings */ }
}

function saveAudioSettings() {
  try {
    localStorage.setItem(AUDIO_SETTINGS_KEY, JSON.stringify({
      voice: voice.value,
      speechProvider: speechProvider.value,
      rate: rate.value,
      pitch: pitch.value,
      pbRate: pbRate.value,
      volume: volume.value,
      autoNext: autoNext.value,
      saveToLocal: saveToLocal.value,
    }))
  } catch (e) { /* ignore storage failures */ }
}

const workLoader = createWorkLoader({
  cache: Cache,
  fetchWork: (request, options) => Novel.fetchWork(request, options),
  open(data, request, { input, resume, cached }) {
    applyWork(data)
    saveLastWorkInput(input)
    catalogNotice.value = ''
    const target = { ...readingTarget(request, readingPositions.get(request), resume), requestId: restoreRequestId }
    void restoreReadingTarget(target, cached)
    return target
  },
  refresh: refreshWork,
  onState({ loading: pending, refreshing, text }) {
    workLoading.value = pending
    catalogRefreshing.value = refreshing
    workLoadingText.value = text
  },
  onSuccess(data, cached) {
    if (!cached) Message.success(`读取成功：${data.meta.title}（${entries.value.length} 话）`)
  },
  onError(error, cached, pending) {
    if (cached) {
      catalogNotice.value = '目录更新失败，继续使用缓存'
      if (pending?.requestId === restoreRequestId && !current.value && pending.episodeId) status.value = '缓存中没有目标章节，目录更新失败；请重试解析链接'
    } else Message.error('读取失败: ' + error.message)
  },
})

async function loadWork(options = {}) {
  if (batchRunning.value) return
  const input = workIdInput.value.trim()
  if (!input) { Message.error('请输入作品 ID 或 URL'); return }
  let request
  try { request = Novel.parseInput(input) } catch (e) { Message.error(e.message); return }
  await workLoader.load(request, { input, resume: options.resume === true })
}

// ── select / play ──────────────────────────────────────────────────────
function selectEpisode(ep) {
  if (batchRunning.value) return
  restoreRequestId++
  current.value = { episode: ep, index: indexMap.value[ep.episodeId] }
  saveReadingPosition(ep)
  chaptersOpen.value = false
  playEpisode()
}
function stepEpisode(delta) {
  if (batchRunning.value) return
  if (!current.value || !entries.value.length) return
  const previous = entries.value.findIndex(entry => entry.episodeId === current.value.episode.episodeId)
  if (previous < 0) { status.value = '当前章节已不在最新目录中，请从目录选择'; return }
  const idx = previous + delta
  if (idx < 0 || idx >= entries.value.length) return
  const entry = entries.value[idx]
  restoreRequestId++
  current.value = { episode: entry, index: idx + 1 }
  saveReadingPosition(entry)
  playEpisode()
}

async function playEpisode() {
  if (!current.value || !work.value || batchRunning.value) return
  restoreRequestId++
  const requestId = ++playbackRequestId
  const ep = current.value.episode
  const provider = speechProvider.value
  const gemini = { ...geminiSettings.value }
  Player.stop()
  currentText.value = ''
  curTime.value = 0
  duration.value = NaN
  audioReady.value = false
  audioComplete.value = false
  audioFinalizing.value = false
  bufferedRanges.value = []
  estimatedDuration.value = 0
  seekLimit.value = 0
  busy.value = true
  status.value = '正在获取正文...'
  try {
    const text = await episodeText(ep, { onRetry: message => {
      if (requestId === playbackRequestId) status.value = `抓取失败重试中: ${message}`
    } })
    if (requestId !== playbackRequestId) return
    if (!text) { busy.value = false; status.value = '正文为空 — 可能抓取失败'; return }
    currentText.value = text
    estimatedDuration.value = estimateSpeechDuration(text, provider === 'gemini' ? '+0%' : rate.value)
    duration.value = estimatedDuration.value

    if (provider === 'gemini') {
      status.value = '正在合成 Gemini 语音...'
      busy.value = true
      let blocked = false
      const blob = await Player.playGemini({
        text, settings: gemini, save: saveToLocal.value,
        onProgress: ({ completed, total }) => {
          if (requestId === playbackRequestId) status.value = `Gemini 正在合成 ${completed}/${total} 段...`
        },
        onStatus: (kind, message) => {
          if (requestId !== playbackRequestId) return
          syncAudioTimeline()
          if (kind === 'blocked') { blocked = true; status.value = message }
          else if (kind === 'playing') status.value = `播放中 · Gemini ${gemini.voice}`
        },
      })
      if (requestId !== playbackRequestId) return
      busy.value = false
      if (blob) {
        const fname = `${String(indexMap.value[ep.episodeId]).padStart(3, '0')}_${Util.cleanFilename(ep.title)}.wav`
        Util.downloadBlob(blob, fname)
        if (!blocked) status.value = '已保存: ' + fname
      }
      return
    }

    // Re-check after a temporary backend failure instead of keeping the
    // initial browser-only mode for the lifetime of the page.
    relayMode.value = await detectRelay()
    if (requestId !== playbackRequestId) return
    if (isEdge.value) {
      status.value = '正在合成语音...'
      busy.value = true
      try {
        let playbackBlocked = false
        const blob = await Player.play({
          text, voice: voice.value, rate: rate.value, pitch: pitch.value,
          save: saveToLocal.value,
          onStatus: (kind, message) => {
            if (requestId !== playbackRequestId) return
            syncAudioTimeline()
            if (kind === 'blocked') { playbackBlocked = true; status.value = message || '音频已就绪，请点击播放' }
            else if (kind === 'finalizing') status.value = '正在准备完整音频...'
            else if (kind === 'loading') status.value = message || '正在准备音频...'
            else if (kind === 'streaming') status.value = '播放中 · 后续音频正在缓冲'
            else if (kind === 'ready') status.value = '音频已完整，可拖动全章进度'
            else if (kind === 'playing') status.value = '播放中'
          },
        })
        if (requestId !== playbackRequestId) return
        busy.value = false
        syncAudioTimeline()
        if (blob) {
          const fname = `${String(current.value.index).padStart(3, '0')}_${Util.cleanFilename(ep.title)}.mp3`
          Util.downloadBlob(blob, fname)
          status.value = '已保存: ' + fname
        } else if (!playbackBlocked) {
          status.value = Player.audio.paused ? '音频已完整，点击播放或拖动进度' : '播放中 · 可拖动全章进度'
        }
        return
      } catch (e) {
        if (requestId !== playbackRequestId) return
        busy.value = false
        status.value = `MP3 语音服务失败：${e.message}；正在尝试浏览器语音`
      }
    }

    busy.value = false
    await Player.playSpeech({
      text, rate: rate.value, pitch: pitch.value,
      onStatus: (kind, msg) => {
        if (requestId !== playbackRequestId) return
        if (kind === 'speaking') { status.value = '正在播放（浏览器语音，无法导出 MP3）'; isPlaying.value = true }
        else if (kind === 'error') { status.value = msg; isPlaying.value = false }
        else if (kind === 'done') { status.value = '播放完成'; isPlaying.value = false }
      },
      onEnd: () => { if (requestId === playbackRequestId && autoNext.value) stepEpisode(1) },
    })
  } catch (e) {
    if (requestId !== playbackRequestId || e.name === 'AbortError') return
    busy.value = false
    status.value = '合成失败: ' + e.message
  }
}

function togglePlay() {
  if (batchRunning.value) return
  if (audioFinalizing.value) return
  if (busy.value && !audioReady.value) {
    playbackRequestId++
    Player.stop()
    syncAudioTimeline()
    busy.value = false
    status.value = '已停止合成'
    return
  }
  if (Player.mode === 'speech') {
    Player.toggleSpeech()
    isPlaying.value = !(window.speechSynthesis && speechSynthesis.paused)
    return
  }
  const audio = Player.audio
  if (!audio.src) { playEpisode(); return }
  if (audio.paused) audio.play().catch((e) => { status.value = '无法开始播放：' + e.message }); else audio.pause()
}

function syncAudioTimeline() {
  const audio = Player.audio
  audioFinalizing.value = !!Player.finalizing
  // Keep the same visual position while replacing MSE with the full MP3.
  if (audioFinalizing.value) return
  audioComplete.value = !!Player.complete
  audioReady.value = !!audio.src && audio.readyState >= 1
  curTime.value = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
  const fullDuration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
  bufferedRanges.value = audioComplete.value && fullDuration ? [{ start: 0, end: fullDuration }] : readBufferedRanges(audio)
  seekLimit.value = audioComplete.value ? fullDuration : Math.max(0, ...bufferedRanges.value.map(range => range.end))
  duration.value = estimatedDuration.value || audioReady.value
    ? timelineDuration(duration.value || estimatedDuration.value, seekLimit.value, fullDuration, audioComplete.value)
    : NaN
}
function seekAudio(target) {
  if (!canSeek.value || !Number.isFinite(target)) return
  const audio = Player.audio
  const time = clampSeekTime(target, bufferedRanges.value, duration.value, audioComplete.value)
  if (time === null) return
  try { audio.currentTime = time; curTime.value = time } catch (e) { status.value = '此位置尚不可播放，请等待音频生成完成' }
}
function onVolume(e) {
  volume.value = parseFloat(e.target.value)
  Player.audio.volume = volume.value
}

watch([voice, rate, pitch], () => {
  if (!isGemini.value && current.value) playEpisode()
})
watch(speechProvider, () => {
  playbackRequestId++
  batchController?.abort()
  Player.stop()
  if (!batchRunning.value) busy.value = false
  if (current.value) status.value = '语音服务已切换，点击播放开始合成'
})
watch(geminiSettings, (settings) => {
  GeminiTTS.saveSettings(settings)
  batchController?.abort()
  if (isGemini.value) {
    playbackRequestId++
    Player.stop()
    if (!batchRunning.value) busy.value = false
    if (current.value) status.value = 'Gemini 设置已更新，点击播放开始合成'
  }
}, { deep: true })
watch(pbRate, (v) => { Player.audio.playbackRate = parseFloat(v) })
watch(saveToLocal, () => { if (!isGemini.value && current.value) playEpisode() })

// ── EPUB ───────────────────────────────────────────────────────────────
async function downloadEpub() {
  if (!work.value) return
  loading.value = true
  busy.value = true
  try {
    await fetchAllParagraphs((done, total) => { loadingText.value = `获取正文 ${done}/${total}...` })
    const blob = Epub.build(work.value, episodeParas.value)
    Util.downloadBlob(blob, `${Util.cleanFilename(work.value.meta.title)}.epub`)
    Message.success('EPUB 已下载')
  } catch (e) {
    Message.error('EPUB 生成失败: ' + e.message)
  } finally {
    busy.value = false
    loading.value = false
  }
}

// ── batch ──────────────────────────────────────────────────────────────
async function generateAll() {
  if (!isGemini.value && !isEdge.value) {
    Message.error('批量生成 MP3 需要 Microsoft Edge 143+（edge-tts）。其他浏览器只能浏览器语音播放。')
    return
  }
  if (!work.value || busy.value || batchRunning.value) return
  const provider = speechProvider.value
  const gemini = { ...geminiSettings.value }
  const edgeOptions = { voice: EdgeTTS.voiceName(voice.value), rate: rate.value, pitch: pitch.value }
  if (provider === 'gemini') {
    try { GeminiTTS.validateSettings(gemini) } catch (e) { Message.error(e.message); return }
  }
  const extension = provider === 'gemini' ? 'wav' : 'mp3'
  const format = extension.toUpperCase()
  batchController = new AbortController()
  const signal = batchController.signal
  playbackRequestId++
  Player.stop()
  busy.value = true
  batchRunning.value = true
  batchProgress.value = 0
  batchStatus.value = '准备中...'
  const zipEntries = []
  const base = Util.cleanFilename(work.value.meta.title)
  try {
    batchStatus.value = '正在获取正文...'
    await fetchAllParagraphs((done, total) => {
      batchProgress.value = Math.round((done / total) * 100)
    })
    for (let i = 0; i < entries.value.length; i++) {
      if (signal.aborted) break
      const entry = entries.value[i]
      batchStatus.value = `[${i + 1}/${entries.value.length}] 合成中: ${entry.title}`
      try {
        const paras = episodeParas.value.get(entry.episodeId)
        const t = Novel.paragraphsToText(paras)
        if (!t) throw new Error('正文为空')
        const audioBlob = provider === 'gemini'
          ? await GeminiTTS.synthBlob(t, gemini, { signal,
            onProgress: ({ completed, total }) => {
              batchStatus.value = `[${i + 1}/${entries.value.length}] ${entry.title} · ${completed}/${total} 段`
            },
          })
          : await EdgeTTS.synthBlob(t, edgeOptions)
        const sub = entry.chapterPath.length ? entry.chapterPath.map(Util.cleanFilename).join('/') : ''
        const name = `${base}/${sub ? sub + '/' : ''}${String(i + 1).padStart(3, '0')}_${Util.cleanFilename(entry.title)}.${extension}`
        zipEntries.push({ name, content: new Uint8Array(await audioBlob.arrayBuffer()) })
      } catch (e) {
        if (signal.aborted) break
        batchStatus.value = `[${i + 1}/${entries.value.length}] 失败: ${entry.title} — ${e.message}`
      }
      batchProgress.value = Math.round(((i + 1) / entries.value.length) * 100)
    }
    if (zipEntries.length) {
      const blob = Zip.build(zipEntries)
      Util.downloadBlob(blob, `${base}_全话${format}.zip`)
      batchStatus.value = `${signal.aborted ? '已停止' : '完成'}！${zipEntries.length}/${entries.value.length} 话，ZIP 已下载`
      Message.success('批量生成完成')
    } else {
      batchStatus.value = signal.aborted ? '已停止生成' : '没有生成任何音频'
    }
  } catch (e) {
    batchStatus.value = signal.aborted ? '已停止生成' : '批量生成失败：' + e.message
  } finally {
    busy.value = false
    batchRunning.value = false
    batchController = null
  }
}

// ── settings ───────────────────────────────────────────────────────────
function openSettings() {
  audioControlsOpen.value = false
  moreOpen.value = false
  chaptersOpen.value = false
  settingsProvider.value = speechProvider.value
  proxyCustom.value = ProxyUtil.getCustom()
  proxyIdx.value = proxyCustom.value ? 'custom' : String(ProxyUtil.getIndex())
  relayBase.value = getRelayBase()
  proxyTestResult.value = ''
  geminiDraft.value = { ...geminiSettings.value }
  settingsOpen.value = true
}
function clearPreview() {
  if (previewController) { previewController.abort(); previewController = null }
  if (previewAudio.value) previewAudio.value.pause()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  previewBusy.value = false
  previewStatus.value = ''
}
function closeSettings() {
  clearPreview()
  settingsOpen.value = false
}
function useOfficialGemini() {
  geminiDraft.value = { ...geminiDraft.value, ...GEMINI_DEFAULTS, apiKey: '' }
  previewStatus.value = '已切换 Google 官方接口，请填写对应的 API Key'
}
async function previewGeminiVoice() {
  if (previewUrl.value && previewAudio.value) {
    try { await previewAudio.value.play() } catch { previewStatus.value = '请使用下方音频控件播放试听' }
    return
  }
  clearPreview()
  const controller = new AbortController()
  previewController = controller
  previewBusy.value = true
  previewStatus.value = '正在生成试听...'
  try {
    const blob = await GeminiTTS.synthBlob('こんにちは。今日は、どんな物語を読みましょうか。', { ...geminiDraft.value }, { signal: controller.signal })
    if (controller.signal.aborted) return
    previewUrl.value = URL.createObjectURL(blob)
    previewStatus.value = '试听已就绪'
    await nextTick()
    if (controller.signal.aborted) return
    try { await previewAudio.value?.play() } catch { previewStatus.value = '试听已就绪，请点击下方播放' }
  } catch (e) {
    if (!controller.signal.aborted) previewStatus.value = '试听失败：' + e.message
  } finally {
    if (previewController === controller) { previewBusy.value = false; previewController = null }
  }
}
watch(geminiDraft, clearPreview, { deep: true })
function saveSettings() {
  try {
    if (settingsProvider.value === 'gemini' || geminiDraft.value.apiKey.trim()) GeminiTTS.validateSettings(geminiDraft.value)
    GeminiTTS.saveSettings(geminiDraft.value)
    geminiSettings.value = GeminiTTS.loadSettings()
    speechProvider.value = settingsProvider.value
  } catch (e) {
    Message.error(e.message)
    return
  }
  if (proxyIdx.value === 'custom') {
    ProxyUtil.setCustom(proxyCustom.value.trim())
  } else {
    ProxyUtil.setIndex(parseInt(proxyIdx.value, 10))
    ProxyUtil.setCustom('')
  }
  setRelayBase(relayBase.value)
  closeSettings()
  Message.success('设置已保存')
  detectRelay().then(() => { relayMode.value = isRelay() })
}
async function testProxy() {
  const sel = proxyIdx.value === 'custom'
    ? null
    : CONFIG.PROXY_SERVERS[parseInt(proxyIdx.value, 10)]
  const tpl = sel ? sel.template : proxyCustom.value.trim()
  if (!tpl) { Message.error('请先填写自定义代理'); return }
  const headers = (sel && sel.headers) || {}
  const r = await ProxyUtil.testProxy(tpl, headers)
  proxyTestResult.value = r.ok
    ? `✔ 可用 (HTTP ${r.status}, ${r.len} 字节)`
    : `✘ 不可用: ${r.error || 'HTTP ' + r.status}`
}
async function clearCache() {
  await Cache.clear()
  Message.info('缓存已清除')
}

// ── audio events + keyboard ────────────────────────────────────────────
let onKey = null
onMounted(() => {
  detectRelay().then(() => { relayMode.value = isRelay() })
  const audio = Player.audio
  for (const event of ['timeupdate', 'durationchange', 'loadedmetadata', 'progress', 'loadeddata', 'emptied']) {
    audio.addEventListener(event, syncAudioTimeline)
  }
  audio.addEventListener('play', () => { isPlaying.value = true })
  audio.addEventListener('pause', () => { isPlaying.value = false })
  audio.addEventListener('ended', () => {
    syncAudioTimeline()
    if (!Player.ended) return
    status.value = '播放完成'
    if (!batchRunning.value && autoNext.value) stepEpisode(1)
  })
  audio.addEventListener('error', () => {
    if (!busy.value && !/语音服务失败|浏览器语音/.test(status.value)) status.value = '播放错误 — 语音合成失败'
  })
  loadAudioSettings()

  const lastWorkInput = localStorage.getItem(LAST_WORK_INPUT_KEY)
  const lastPage = localStorage.getItem(LAST_PAGE_KEY)
  if (lastWorkInput) workIdInput.value = lastWorkInput
  if (lastWorkInput && lastPage !== 'parse') {
    loadWork({ resume: true })
  }

  onKey = (e) => {
    const tag = document.activeElement.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
    if (e.code === 'Space') { e.preventDefault(); togglePlay() }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seekAudio(audio.currentTime - 10) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seekAudio(audio.currentTime + 10) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); stepEpisode(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); stepEpisode(-1) }
  }
  document.addEventListener('keydown', onKey)
})
watch([speechProvider, voice, rate, pitch, pbRate, volume, autoNext, saveToLocal], saveAudioSettings)
onBeforeUnmount(() => {
  workLoader.cancel()
  restoreRequestId++
  playbackRequestId++
  Player.stop()
  batchController?.abort()
  clearPreview()
  if (onKey) document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="app with-companion">
    <!-- page 1: parse a work -->
    <main v-if="page === 'parse'" class="parse-page">
      <section class="parse-card">
        <div class="app-title">阅读机</div>
        <HomeCarousel />
        <p class="parse-intro gray-text">url:</p>
        <input v-model="workIdInput" class="text-input parse-input" aria-label="小说链接" placeholder="作品或章节 URL / N 码 / 作品 ID" @keydown.enter="loadWork" />
        <div class="parse-actions">
          <GButton type="shrink" @click="loadWork" :disable="busy || workLoading">解析作品</GButton>
        </div>
        <div class="mode-badge" :class="(isGemini ? geminiSettings.apiKey : isEdge) ? 'ok' : 'warn'">
          <span class="mode-logo" aria-hidden="true">
            <svg viewBox="0 0 24 24" role="img">
              <path d="M4 4h8.7L21 12.3 12.3 21 4 12.7V4Zm3 2v5.9l5.3 5.3 5.9-5.9-5.3-5.3H7Z" />
              <circle cx="8.4" cy="8.4" r="1.2" />
            </svg>
          </span>
          <span>{{ modeLabel }}</span>
        </div>
      </section>
    </main>

    <!-- page 2: browse and read -->
    <main v-else class="reader-page">
      <header class="reader-header">
        <button class="back-button" type="button" @click="openParsePage">← 返回主页</button>
        <div class="reader-work-info">
          <div class="reader-work-title">{{ work.meta.title }}</div>
          <div class="gray-text">{{ work.meta.sourceName || 'カクヨム' }} · {{ work.meta.author }} · {{ entries.length }} 话</div>
          <div v-if="catalogRefreshing || catalogNotice" class="catalog-notice gray-text" role="status">{{ catalogRefreshing ? workLoadingText : catalogNotice }}</div>
        </div>
      </header>

      <div class="reader-stage">
        <section class="reader-content">
          <template v-if="current">
            <article class="reader-panel">
              <div class="ep-title">{{ current.episode.title }}</div>
              <div class="ep-sub gray-text">
                {{ work.meta.title }} · <span class="gold-text">{{ current.index || '—' }}/{{ entries.length }}</span>
              </div>
              <div class="status-line">{{ status }}</div>
              <article v-if="currentText" class="episode-text">{{ currentText }}</article>
              <div v-else class="reader-wait gray-text">正在准备正文…</div>
            </article>
          </template>
          <div v-else class="empty-reader">
            <div class="empty-reader-title">开始阅读</div>
            <div class="gray-text">点击底部的「目录」选择章节。</div>
            <div v-if="status" class="status-line" role="status">{{ status }}</div>
          </div>

          <div v-if="batchRunning || batchProgress > 0" class="batch-progress reader-batch-progress">
            <div class="progress-track"><div class="progress-fill" :style="{ width: batchProgress + '%' }"></div></div>
            <div class="gray-text batch-status">{{ batchStatus }}</div>
          </div>
        </section>

        <aside v-if="chaptersOpen" class="chapter-drawer">
          <div class="drawer-header">
            <div class="gold-text">章节目录</div>
            <button class="drawer-close" type="button" @click="chaptersOpen = false" title="关闭目录">×</button>
          </div>
          <div class="tree">
            <ChapterNode :node="work.root" :depth="0" :index-map="indexMap" :active-id="activeId" @select="selectEpisode" />
          </div>
        </aside>
        <button v-if="chaptersOpen" class="drawer-mask" type="button" aria-label="关闭目录" @click="chaptersOpen = false"></button>
      </div>

      <section v-if="audioControlsOpen" class="audio-sheet">
        <div class="sheet-heading"><span>maliya · 声音与播放</span><button type="button" aria-label="关闭调音面板" @click="audioControlsOpen = false">×</button></div>
        <div class="settings-grid">
          <label class="setting">语音服务
            <GSelect v-model="speechProvider" :options="providerOptions" />
          </label>
          <label v-if="!isGemini" class="setting">发音人
            <GSelect v-model="voice" :options="voiceOptions" />
          </label>
          <label v-else class="setting">Gemini 声线
            <select v-model="geminiSettings.voice" class="text-input" aria-label="Gemini 声线">
              <option v-for="item in GEMINI_VOICES" :key="item.value" :value="item.value">{{ item.text }}</option>
            </select>
          </label>
          <label v-if="!isGemini" class="setting">语速
            <GSelect v-model="rate" :options="rateOptions" />
          </label>
          <label v-if="!isGemini" class="setting">音调
            <GSelect v-model="pitch" :options="pitchOptions" />
          </label>
          <label class="setting">播放倍速
            <GSelect v-model="pbRate" :options="pbRateOptions" />
          </label>
          <label class="setting">
            <span>音量</span>
            <input type="range" min="0" max="1" step="0.05" :value="volume" @input="onVolume" />
          </label>
          <div class="setting switch-row">
            <span>自动下一话</span>
            <GSwitch v-model="autoNext" :default-value="autoNext" />
          </div>
          <div class="setting switch-row">
            <span>保存 {{ audioFormat }}</span>
            <GSwitch v-model="saveToLocal" :default-value="saveToLocal" onText="开" offText="关" />
          </div>
        </div>
        <div v-if="isGemini" class="gemini-panel-note">
          <span>Gemini 按段合成后播放，可调播放倍速。</span>
          <span>API 和声线试听可在 maliya 的设置菜单中配置。</span>
        </div>
      </section>

      <section v-if="moreOpen" class="toolbar-more-menu">
        <div class="sheet-heading"><span>maliya · 下载与导出</span><button type="button" aria-label="关闭下载面板" @click="moreOpen = false">×</button></div>
        <GButton type="shrink" @click="downloadEpub" :disable="busy || !work">下载 EPUB</GButton>
        <GButton type="shrink" @click="generateAll" :disable="busy || !work">生成全话 {{ audioFormat }}</GButton>
        <GButton v-if="batchRunning" type="shrink" @click="batchController?.abort()">停止生成</GButton>
      </section>

      <footer class="bottom-toolbar">
        <AudioTimeline v-if="current" :current-time="curTime" :duration="Number.isFinite(duration) ? duration : 0"
          :buffered="bufferedRanges" :complete="audioComplete" :disabled="!canSeek"
          :loading="busy" :finalizing="audioFinalizing" @seek="seekAudio" />
        <div class="toolbar-actions">
          <GButton type="shrink" class="toolbar-action" @click="stepEpisode(-1)" :disable="!current || batchRunning" title="上一话">
            <span class="toolbar-icon">‹</span><span class="toolbar-label">上一话</span>
          </GButton>
          <GButton type="shrink" class="toolbar-action" @click="chaptersOpen = !chaptersOpen; audioControlsOpen = false; moreOpen = false">
            <span class="toolbar-icon">☰</span><span class="toolbar-label">目录</span>
          </GButton>
          <GButton type="shrink" class="toolbar-action toolbar-play" @click="togglePlay" :disable="!current || batchRunning || audioFinalizing" title="播放/暂停">
            <span class="toolbar-icon">{{ busy && !audioReady ? '■' : isPlaying ? 'Ⅱ' : '▶' }}</span><span class="toolbar-label">{{ busy && !audioReady ? '停止合成' : isPlaying ? '暂停' : '播放' }}</span>
          </GButton>
          <GButton type="shrink" class="toolbar-action" @click="stepEpisode(1)" :disable="!current || batchRunning" title="下一话">
            <span class="toolbar-icon">›</span><span class="toolbar-label">下一话</span>
          </GButton>
        </div>
      </footer>
    </main>

    <ReadingCompanion
      :reader="page === 'reader'" :playing="isPlaying" :busy="busy" :failed="companionFailed" :obstructed="chaptersOpen || settingsOpen"
      @audio-settings="toggleAudioControls" @connection-settings="openSettings" @downloads="toggleMoreMenu" />

    <!-- settings modal -->
    <GModal :visible="settingsOpen" title="设置" theme="dark" @close="closeSettings"
            :ok="{ text: '保存' }" @ok="saveSettings" :cancel="{ text: '取消' }" @cancel="closeSettings">
      <div class="settings-modal-body">
        <label class="setting">语音服务
          <GSelect v-model="settingsProvider" :options="providerOptions" />
        </label>
        <section v-if="settingsProvider === 'gemini'" class="gemini-config">
          <div class="setting-row">
            <strong class="gold-text">Gemini 语音</strong>
            <GButton type="shrink" @click="useOfficialGemini">使用 Google 官方</GButton>
          </div>
          <label class="setting">API Key
            <input v-model.trim="geminiDraft.apiKey" class="text-input" type="password" autocomplete="off" spellcheck="false" placeholder="填写你自己的 API Key" />
            <span class="modal-hint">Key 仅保留在本次浏览器会话，直接发送至下方服务地址。</span>
          </label>
          <label class="setting">API 地址
            <input v-model.trim="geminiDraft.baseUrl" class="text-input" type="url" spellcheck="false" :placeholder="GEMINI_DEFAULTS.baseUrl" />
            <span class="modal-hint">可填写 Google 官方地址或支持 Gemini API 的 HTTPS 中转地址。</span>
          </label>
          <div class="gemini-fields">
            <label class="setting">模型
              <input v-model.trim="geminiDraft.model" class="text-input" list="gemini-models" spellcheck="false" placeholder="gemini-3.8-flash-tts" />
              <datalist id="gemini-models">
                <option value="gemini-3.8-flash-tts" />
                <option value="gemini-3.8-flash-lite-tts" />
                <option value="gemini-3.1-flash-tts-preview" />
                <option value="gemini-2.5-flash-preview-tts" />
              </datalist>
            </label>
            <label class="setting">接口格式
              <select v-model="geminiDraft.format" class="text-input">
                <option v-for="item in geminiFormatOptions" :key="item.value" :value="item.value">{{ item.text }}</option>
              </select>
            </label>
          </div>
          <label class="setting">播放声线
            <select v-model="geminiDraft.voice" class="text-input" aria-label="试听声线">
              <option v-for="item in GEMINI_VOICES" :key="item.value" :value="item.value">{{ item.text }}</option>
            </select>
          </label>
          <label class="setting">朗读风格（选填）
            <input v-model="geminiDraft.style" class="text-input" maxlength="500" placeholder="例如：温柔、平静，像讲述睡前故事一样朗读" />
          </label>
          <div class="setting-row">
            <GButton type="shrink" @click="previewGeminiVoice" :disable="previewBusy">{{ previewBusy ? '正在合成...' : '试听声线' }}</GButton>
            <GButton v-if="previewBusy" type="shrink" @click="clearPreview">停止试听</GButton>
            <span class="modal-hint">试听会调用你填写的 API。</span>
          </div>
          <div v-if="previewStatus" class="gemini-preview-status" role="status">{{ previewStatus }}</div>
          <audio v-if="previewUrl" ref="previewAudio" :src="previewUrl" controls class="gemini-preview" />
        </section>
        <details class="connection-settings">
          <summary>小说抓取与 Edge 中转</summary>
        <div class="setting">
          <span>中转后端地址（可留空）</span>
          <input v-model="relayBase" class="text-input"
                 placeholder="如 https://xxx.onrender.com —— 静态前端指向单独的 Node 后端，任意浏览器可放 MP3" />
          <span class="gray-text modal-hint">留空 = 与本站同源（server.js 直接托管本站）时自动生效</span>
        </div>
        <div class="setting">
          <span>CORS 代理（无中转时才用）</span>
          <GSelect v-model="proxyIdx" :options="proxyOptions" />
        </div>
        <div class="setting">
          <span>自定义代理模板</span>
          <input v-model="proxyCustom" class="text-input" placeholder="https://your-proxy.com/?url={url}" />
        </div>
        <div class="setting-row">
          <GButton type="shrink" @click="testProxy">测试代理</GButton>
          <span class="gray-text modal-hint">{{ proxyTestResult }}</span>
        </div>
        <div class="setting-row">
          <GButton type="shrink" @click="clearCache">清除本地缓存</GButton>
          <span class="gray-text modal-hint">缓存加速重复下载</span>
        </div>
        </details>
      </div>
    </GModal>

    <!-- loading overlay -->
    <div v-if="loading || workLoading" class="loading-overlay">
      <div class="loading-box">
        <div class="loading-spinner"></div>
        <div class="loading-text">{{ workLoading ? workLoadingText : loadingText }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app { display: flex; flex-direction: column; height: 100%; max-height: 100%; overflow: hidden; }

/* left function area */
.app-title { font-size: 22px; font-weight: 600; }
.side-brand {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 8px 8px 18px;
  border-bottom: 1px solid rgba(180, 148, 96, 0.25);
}
.brand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sidebar-toggle {
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  border: 1px solid rgba(180, 148, 96, 0.45);
  border-radius: 6px;
  background: rgba(180, 148, 96, 0.08);
  color: var(--font-gold, #fed57f);
  font-size: 24px;
  line-height: 24px;
  cursor: pointer;
}
.sidebar-toggle:hover {
  background: rgba(254, 213, 127, 0.18);
}
.side-brand .mode-badge { align-self: flex-start; margin-left: 0; }
.wid-input { width: 100%; }
.function-panel {
  padding: 16px 8px;
  border-bottom: 1px solid rgba(180, 148, 96, 0.25);
}
.side-section-title { font-size: 14px; font-weight: 600; margin-bottom: 10px; }
.function-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.function-actions :deep(.button-wrap-button) { flex: 1 1 auto; min-width: 0; }
.work-info { margin-top: 16px; min-width: 0; }
.work-title {
  font-size: 14px;
  color: var(--blank-white, #ede5d8);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.work-meta { font-size: 12px; margin-top: 2px; }
.work-tags { display: flex; gap: 4px; margin-top: 4px; flex-wrap: wrap; }
.tag {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px solid rgba(180, 148, 96, 0.4);
  color: var(--font-gold, #fed57f);
  background: rgba(180, 148, 96, 0.08);
}
.mode-badge {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 12px;
  border: 1px solid;
  overflow-wrap: anywhere;
}
.mode-logo {
  display: inline-flex;
  width: 15px;
  height: 15px;
  flex: 0 0 15px;
}
.mode-logo svg {
  width: 100%;
  height: 100%;
  fill: currentColor;
}
.mode-badge.ok { color: var(--font-green, #6bb463); border-color: rgba(107, 180, 99, 0.5); background: rgba(107, 180, 99, 0.1); }
.mode-badge.warn { color: var(--font-gold, #fed57f); border-color: rgba(254, 213, 127, 0.5); background: rgba(254, 213, 127, 0.1); }

/* main */
.app-main { flex: 1; display: flex; min-height: 0; }
.app-side {
  width: 320px;
  min-width: 280px;
  overflow-y: auto;
  padding: 14px 12px;
  border-right: 1px solid rgba(180, 148, 96, 0.25);
  background: rgba(10, 18, 30, 0.55);
  transition: width 0.22s ease, min-width 0.22s ease, padding 0.22s ease;
}
.app-side.collapsed {
  width: 68px;
  min-width: 68px;
  padding-left: 8px;
  padding-right: 8px;
}
.app-side.collapsed .side-brand {
  align-items: center;
  padding-left: 0;
  padding-right: 0;
}
.app-side.collapsed .brand-row { width: 100%; flex-direction: column; }
.app-side.collapsed .app-title { font-size: 16px; }
.app-side.collapsed .mode-badge { display: none; }
.chapter-panel { padding-top: 14px; }
.side-title { font-size: 14px; font-weight: 600; padding: 4px 8px 10px; }
.side-empty { padding: 24px; text-align: center; font-size: 13px; }

.app-content { flex: 1; min-width: 0; overflow-y: auto; padding: 24px 32px; display: flex; flex-direction: column; gap: 16px; }
.browse-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 4px 4px;
}
.browse-title { font-size: 20px; font-weight: 600; color: #f6e3b4; }
.browse-subtitle { font-size: 12px; margin-top: 4px; }
.browse-work-title { max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #c8d0db; font-size: 13px; }

/* panels */
.panel {
  background: linear-gradient(160deg, rgba(18, 30, 46, 0.92), rgba(12, 21, 34, 0.9));
  border: 1px solid rgba(180, 148, 96, 0.35);
  border-radius: 10px;
  padding: 24px;
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.35);
}
.player-panel { width: 100%; margin: 0; }
.empty-panel { text-align: center; padding: 40px 0; font-size: 14px; }
.ep-title { font-size: 17px; font-weight: 600; text-align: center; margin-bottom: 4px; }
.ep-sub { font-size: 12px; text-align: center; margin-bottom: 18px; }


.controls { display: flex; align-items: center; justify-content: center; gap: 16px; margin-bottom: 20px; }
.ctl { width: 58px; min-height: 50px; flex: 0 0 58px; }
.ctl.play { width: 68px; flex-basis: 68px; }

.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px 20px;
  align-items: center;
  margin-bottom: 14px;
}
.setting {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--font-light-gray, #747780);
}
.switch-row { flex-direction: row; align-items: center; justify-content: space-between; }

.status-line {
  text-align: center;
  font-size: 12px;
  color: var(--font-gold, #fed57f);
  min-height: 18px;
}

.text-panel {
  margin-top: 14px;
  border-top: 1px solid rgba(180, 148, 96, 0.22);
  padding-top: 10px;
}
.text-panel summary {
  cursor: pointer;
  color: var(--font-light-gray, #a6a9b2);
  font-size: 12px;
  user-select: none;
}
.episode-text {
  margin-top: 10px;
  max-height: 360px;
  overflow-y: auto;
  white-space: pre-wrap;
  line-height: 1.85;
  color: var(--blank-white, #ede5d8);
  font-family: "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif;
  font-size: 14px;
}

/* batch */
.batch-panel { width: 100%; margin: 0; }
.batch-title { font-size: 15px; font-weight: 600; margin-bottom: 8px; }
.batch-hint { font-size: 12px; margin-bottom: 12px; }
.batch-actions { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.batch-progress { margin-top: 6px; }
.progress-track { height: 8px; border-radius: 4px; background: rgba(72, 85, 103, 0.5); overflow: hidden; }
.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, var(--selected-border, #82b245), #a8d24f);
  border-radius: 4px;
  transition: width 0.3s;
}
.batch-status { font-size: 12px; margin-top: 6px; }

/* modal */
.settings-modal-body { display: flex; flex-direction: column; gap: 14px; max-height: min(65vh, calc(100vh - 210px), 680px); overflow-y: auto; padding-right: 8px; color: var(--blank-white, #ede5d8); }
.settings-modal-body .setting { flex-direction: column; gap: 6px; }
.setting-row { display: flex; align-items: center; gap: 12px; }
.modal-hint { font-size: 12px; }
.gemini-config { display: grid; gap: 14px; padding-top: 12px; border-top: 1px solid rgba(180, 148, 96, 0.3); }
.gemini-config .setting, .gemini-config .modal-hint { color: #b4b7c0; }
.gemini-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.gemini-fields .setting { min-width: 0; }
.gemini-config .text-input, .audio-sheet select { width: 100%; min-width: 0; }
.gemini-preview { width: 100%; height: 36px; }
.gemini-preview-status { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; color: #f6dfaa; }
.gemini-panel-note { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; font-size: 12px; color: #b4b7c0; }
.connection-settings { display: grid; gap: 14px; font-size: 13px; }
.connection-settings summary { cursor: pointer; color: #cfb783; }
.connection-settings > div { margin-top: 14px; }

/* loading overlay */
.loading-overlay {
  position: fixed;
  inset: 0;
  background: rgba(4, 8, 14, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 999;
  backdrop-filter: blur(2px);
}
.loading-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 28px 40px;
  border: 1px solid rgba(180, 148, 96, 0.4);
  border-radius: 12px;
  background: rgba(16, 26, 40, 0.95);
}
.loading-spinner {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 3px solid rgba(72, 85, 103, 0.6);
  border-top-color: var(--font-gold, #fed57f);
  animation: spin 0.8s linear infinite;
}
.loading-text { font-size: 14px; color: var(--font-gold, #fed57f); }
@keyframes spin { to { transform: rotate(360deg); } }

@media (max-width: 700px) {
  .app-title { font-size: 19px; }
  .wid-input { width: 100%; min-width: 0; flex: 1 1 100%; }
  .side-brand { flex-direction: row; align-items: center; justify-content: space-between; }
  .function-panel { padding: 14px 4px; }
  .function-actions :deep(.button-wrap-button) { width: auto; flex: 1 1 auto; }
  .work-info { width: 100%; max-height: 70px; overflow: hidden; }
  .work-tags { max-height: 22px; overflow: hidden; }

  .app-main { flex-direction: column; }
  .app-side {
    width: 100%;
    min-width: 0;
    max-height: 46vh;
    border-right: 0;
    border-bottom: 1px solid rgba(180, 148, 96, 0.25);
  }
  .app-side.collapsed {
    width: 100%;
    min-width: 0;
    max-height: 64px;
  }
  .app-side.collapsed .brand-row { flex-direction: row; }
  .app-content { padding: 16px 12px; gap: 12px; }
  .browse-header { align-items: flex-start; flex-direction: column; gap: 6px; }
  .browse-work-title { max-width: 100%; }
  .panel { padding: 16px; }
  .settings-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .setting { min-width: 0; }
  .gemini-fields { grid-template-columns: 1fr; }
  .controls { gap: 8px; }
  .ctl { width: 52px; min-width: 52px; flex-basis: 52px; }
  .ctl.play { width: 60px; flex-basis: 60px; }
  .batch-actions { flex-wrap: wrap; }
  .batch-status { overflow-wrap: anywhere; }
}
</style>

<style scoped>
/* Two-page flow: parse page first, then a focused reader page. */
.parse-page {
  flex: 1;
  min-height: 0;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  overflow-x: hidden;
  overflow-y: auto;
  padding: clamp(16px, 3vh, 48px) clamp(16px, 10vw, 150px);
}
.parse-card {
  width: min(100%, 520px);
  margin-block: auto;
  padding: clamp(20px, 4vw, 52px);
  border: 1px solid rgba(180, 148, 96, 0.38);
  border-radius: 18px;
  background: linear-gradient(145deg, rgba(17, 30, 47, 0.96), rgba(10, 18, 30, 0.92));
  box-shadow: 0 18px 52px rgba(0, 0, 0, 0.32);
}
.parse-card .app-title { font-size: clamp(28px, 4vw, 40px); }
.parse-intro { margin: 14px 0 24px; line-height: 1.7; }
.parse-input { width: 100%; }
.parse-actions { display: flex; gap: 10px; margin-top: 12px; }
.parse-actions :deep(.button-wrap-button):first-child { flex: 1; }
.parse-card .mode-badge { margin: 22px 0 0; }

.reader-page {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.reader-header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 16px;
  min-height: 64px;
  padding: 10px clamp(16px, 4vw, 56px);
  border-bottom: 1px solid rgba(180, 148, 96, 0.28);
  background: rgba(10, 18, 30, 0.72);
}
.back-button, .drawer-close {
  border: 0;
  background: transparent;
  color: var(--font-gold, #fed57f);
  cursor: pointer;
  font-size: 14px;
}
.back-button:hover, .drawer-close:hover { color: #fff0be; }
.back-button { flex: 0 0 auto; white-space: nowrap; }
.reader-work-info { flex: 1; min-width: 0; }
.reader-work-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; color: #f6e3b4; }
.reader-work-info .gray-text { margin-top: 3px; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reader-stage {
  position: relative;
  isolation: isolate;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.reader-content {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 30px clamp(18px, 9vw, 160px) 28px;
}
.reader-panel, .empty-reader {
  width: min(100%, 900px);
  margin: 0 auto;
}
.reader-panel {
  padding: clamp(22px, 4vw, 46px);
  border: 1px solid rgba(180, 148, 96, 0.32);
  border-radius: 14px;
  background: rgba(15, 26, 42, 0.78);
}
.reader-panel .ep-title { font-size: clamp(19px, 2.5vw, 26px); }
.reader-panel .ep-sub { margin-bottom: 14px; }
.reader-panel .status-line { margin-bottom: 16px; }
.reader-panel .episode-text {
  max-height: none;
  overflow: visible;
  padding-top: 18px;
  border-top: 1px solid rgba(180, 148, 96, 0.2);
  font-size: 16px;
  line-height: 2;
}
@media (min-width: 1200px) and (min-height: 640px) {
  .with-companion .reader-content { padding-left: clamp(24px, 4vw, 72px); padding-right: 232px; }
}
.reader-wait, .empty-reader { text-align: center; padding: 72px 20px; }
.empty-reader-title { margin-bottom: 10px; color: #f6e3b4; font-size: 22px; }
.reader-batch-progress { width: min(100%, 900px); margin: 18px auto 0; }

.chapter-drawer {
  position: absolute;
  z-index: 30;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(360px, 88vw);
  overflow-y: auto;
  padding: 18px 12px 24px;
  border-left: 1px solid rgba(180, 148, 96, 0.42);
  background: #101c2d;
  box-shadow: -16px 0 42px rgba(0, 0, 0, 0.35);
}
.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 14px;
  font-size: 16px;
}
.drawer-close { font-size: 26px; line-height: 1; }
.drawer-mask {
  position: absolute;
  z-index: 20;
  inset: 0;
  border: 0;
  background: rgba(0, 0, 0, 0.34);
}

.audio-sheet {
  min-height: 0;
  flex: 0 1 auto;
  z-index: 24;
  width: min(680px, calc(100% - 24px));
  max-height: min(42vh, 360px);
  overflow-x: hidden;
  overflow-y: auto;
  margin: 0 auto 8px;
  padding: 14px 16px;
  border: 1px solid rgba(180, 148, 96, 0.42);
  border-radius: 12px;
  background: rgba(13, 24, 39, 0.98);
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.28);
}
.audio-sheet .settings-grid { margin-bottom: 0; }
.sheet-heading { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; color: #e2c58d; font-size: 12px; }
.sheet-heading button { width: 28px; height: 28px; border: 0; border-radius: 50%; color: #a9b8cc; background: #ffffff08; cursor: pointer; font-size: 20px; }
.sheet-heading button:hover { color: #f3d9a1; background: #ffffff12; }
.toolbar-more-menu .sheet-heading { margin-bottom: 0; }
.audio-sheet .setting { min-width: 0; }
.audio-sheet :deep(.select-show) { width: 100%; min-width: 0; font-size: 14px; }
.audio-sheet :deep(.select-show > div) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.audio-sheet .switch-row { gap: 10px; min-height: 28px; }
.audio-sheet :deep(.switch) { flex: 0 0 auto; }
.toolbar-more-menu {
  flex: 0 0 auto;
  z-index: 24;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  width: min(620px, calc(100% - 24px));
  max-height: 36dvh;
  overflow-y: auto;
  margin: 0 auto 8px;
  padding: 12px 12px 8px;
  border: 1px solid rgba(180, 148, 96, 0.42);
  border-radius: 14px;
  background: rgba(13, 24, 39, 0.98);
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.28);
}
.bottom-toolbar {
  flex: 0 0 auto;
  z-index: 25;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 7px;
  width: min(620px, calc(100% - 24px));
  margin: 0 auto;
  padding: 8px 8px max(8px, env(safe-area-inset-bottom, 0px));
  border: 1px solid rgba(180, 148, 96, 0.42);
  border-bottom: 0;
  border-radius: 16px 16px 0 0;
  background: rgba(10, 18, 30, 0.96);
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.3);
}
.toolbar-actions {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  width: 100%;
}
.toolbar-actions :deep(.button-wrap-button) {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  min-height: 58px;
  padding: 5px 2px;
  border-radius: 9px;
  line-height: 1.15;
  font-size: 12px;
  overflow: hidden;
}
.toolbar-icon {
  display: block;
  min-height: 25px;
  font-size: 22px;
  line-height: 22px;
}
.toolbar-label {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 18px;
}
.toolbar-actions :deep(.toolbar-play) {
  color: var(--font-gold, #fed57f);
  border-color: rgba(254, 213, 127, 0.65);
  background: rgba(254, 213, 127, 0.12);
}

@media (max-width: 700px) {
  .parse-page { justify-content: center; align-items: flex-start; padding: 16px; }
  .parse-card { width: 100%; }
  .reader-header { padding: 9px 14px; }
  .reader-content { padding: 22px 12px 20px; }
  .reader-panel { padding: 22px 18px; }
  .reader-panel .episode-text { font-size: 15px; line-height: 1.9; }
  .audio-sheet, .toolbar-more-menu, .bottom-toolbar {
    width: calc(100% - 16px);
  }
  .audio-sheet { max-height: min(50dvh, 400px); padding: 12px; }
  .toolbar-more-menu { padding: 10px 10px 6px; }
  .bottom-toolbar {
    gap: 6px;
    padding: 8px 10px max(8px, env(safe-area-inset-bottom, 0px));
    border-bottom: 1px solid rgba(180, 148, 96, 0.42);
    border-radius: 14px 14px 0 0;
  }
  .toolbar-actions { width: 100%; gap: 3px; }
  .toolbar-actions :deep(.button-wrap-button) { min-width: 0; min-height: 52px; padding: 4px 1px; font-size: 11px; }
  .toolbar-icon { min-height: 22px; font-size: 20px; line-height: 20px; }
  .toolbar-label { font-size: 11px; line-height: 16px; }
}

@media (max-height: 640px) {
  .reader-header { min-height: 48px; padding-top: 6px; padding-bottom: 6px; }
  .audio-sheet { max-height: min(32vh, 220px); }
  .toolbar-actions :deep(.button-wrap-button) { min-height: 46px; }
}
</style>
