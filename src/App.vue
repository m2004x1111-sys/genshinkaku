<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import HomePage from './components/HomePage.vue'
import ReaderPage from './components/ReaderPage.vue'
import PlaybackBar from './components/PlaybackBar.vue'
import AudioPanel from './components/AudioPanel.vue'
import ExportPanel from './components/ExportPanel.vue'
import SettingsDialog from './components/SettingsDialog.vue'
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
import { Player } from './lib/player'
import { GeminiTTS, GEMINI_DEFAULTS } from './lib/gemini-tts.js'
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
const settingsDialog = ref(null)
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
const settingsError = ref('')

const relayMode = ref(false)
const page = ref('parse')
const chaptersOpen = ref(false)
const audioControlsOpen = ref(false)
const moreOpen = ref(false)
const epubPreparing = ref(false)
const epubResult = ref(null)
const exportPanel = ref(null)
const epubError = ref('')
const playbackBar = ref(null)
const companion = ref(null)
const recentReading = ref(null)
const parseError = ref('')
const announcement = ref(null)
let announcementTimer
const theme = ref('day')
const isEdge = computed(() => relayMode.value || Util.isEdgeTTSBrowser())
const isGemini = computed(() => speechProvider.value === 'gemini')
const audioFormat = computed(() => isGemini.value ? 'WAV' : 'MP3')
const AUDIO_SETTINGS_KEY = 'kakuyomu_audio_settings'
const LAST_WORK_INPUT_KEY = 'kakuyomu_last_work_input'
const LAST_PAGE_KEY = 'kakuyomu_last_page'
const THEME_KEY = 'kakuyomu_theme'
let restoreRequestId = 0
const readingPositions = createReadingPositions({
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
})
const modeLabel = computed(() => {
  if (isGemini.value) return `Gemini · ${geminiSettings.value.voice} · ${geminiSettings.value.apiKey ? '已配置' : '请配置 API Key'}`
  if (isEdge.value) {
    if (relayMode.value) return 'Edge TTS · 中转已连接'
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
const stoppingAvailable = computed(() => busy.value && !audioReady.value)
const playLabel = computed(() => stoppingAvailable.value ? '停止合成' : isPlaying.value ? '暂停' : '播放')
const canStep = computed(() => !!current.value?.index && !batchRunning.value)
const timeline = computed(() => current.value ? {
  currentTime: curTime.value,
  duration: Number.isFinite(duration.value) ? duration.value : 0,
  buffered: bufferedRanges.value,
  complete: audioComplete.value,
  disabled: !canSeek.value,
  loading: busy.value,
  finalizing: audioFinalizing.value,
} : null)

const proxyOptions = CONFIG.PROXY_SERVERS.map((proxy, index) => ({ text: proxy.name, value: String(index) }))
proxyOptions.push({ text: '自定义代理', value: 'custom' })

function announce(text, error = false) {
  clearTimeout(announcementTimer)
  announcement.value = { text, error }
  announcementTimer = setTimeout(() => { announcement.value = null }, 4500)
}

function setTheme(nextTheme) {
  theme.value = nextTheme
  document.documentElement.dataset.theme = nextTheme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', nextTheme === 'night' ? '#1b1c23' : '#faf7f5')
}

function toggleTheme() {
  setTheme(theme.value === 'day' ? 'night' : 'day')
  try { localStorage.setItem(THEME_KEY, theme.value) } catch { /* theme works without storage */ }
}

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
  focusMain()
}

function focusMain() {
  nextTick(() => document.getElementById('main-content')?.focus({ preventScroll: true }))
}

function closeChapters(moveFocus = true) {
  chaptersOpen.value = false
  if (moveFocus) nextTick(() => playbackBar.value?.focusChapters())
}

function toggleChapters() {
  if (chaptersOpen.value) {
    closeChapters()
    return
  }
  audioControlsOpen.value = false
  moreOpen.value = false
  chaptersOpen.value = true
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

function closeReaderSheet() {
  audioControlsOpen.value = false
  moreOpen.value = false
  nextTick(() => companion.value?.focusMenuButton())
}

// ── episode content ────────────────────────────────────────────────────
async function ensureParagraphs(entry, options = {}) {
  const paragraphs = episodeParas.value
  if (paragraphs.get(entry.episodeId)?.length) return paragraphs.get(entry.episodeId)
  const cached = await Cache.get(entry.episodeId, 'episodes')
  if (cached && Array.isArray(cached.paragraphs) && cached.paragraphs.length) {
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
  clearEpubResult()
  epubError.value = ''
  playbackRequestId++
  restoreRequestId++
  Player.stop()
  busy.value = false
  batchProgress.value = 0
  batchStatus.value = ''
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
  if (recentReading.value && work.value) recentReading.value.episodeTitle = ep.title
}

function describeRecent(input, request, data) {
  const bookmark = readingPositions.get(request)
  const episode = data && bookmark && findReadingEntry(Novel.walk(data.root), bookmark.episodeId)
  return {
    input,
    title: data?.meta.title || '',
    sourceName: data?.meta.sourceName || (request.source === 'narou' ? '成为小说家' : 'カクヨム'),
    episodeTitle: episode?.title || '',
  }
}

async function restoreRecent(input) {
  let request
  try { request = Novel.parseInput(input) } catch { return }
  recentReading.value = describeRecent(input, request)
  const pending = recentReading.value
  const cached = await Cache.get(request.cacheKey, 'works')
  if (cached?.work && recentReading.value === pending) recentReading.value = describeRecent(input, request, cached.work)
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
    recentReading.value = describeRecent(input, request, data)
    catalogNotice.value = ''
    const target = { ...readingTarget(request, readingPositions.get(request), resume), requestId: restoreRequestId }
    void restoreReadingTarget(target, cached)
    focusMain()
    return target
  },
  refresh: refreshWork,
  onState({ loading: pending, refreshing, text }) {
    workLoading.value = pending
    catalogRefreshing.value = refreshing
    workLoadingText.value = text
  },
  onError(error, cached, pending) {
    if (cached) {
      catalogNotice.value = '目录更新失败，继续使用缓存'
      if (pending?.requestId === restoreRequestId && !current.value && pending.episodeId) status.value = '缓存中没有目标章节，目录更新失败；请重试解析链接'
    } else parseError.value = '读取失败：' + error.message
  },
})

async function loadWork(options = {}) {
  if (batchRunning.value || epubPreparing.value || workLoading.value) return
  parseError.value = ''
  const input = workIdInput.value.trim()
  if (!input) { parseError.value = '请输入小说链接、作品 ID 或 N 码。'; return }
  let request
  try { request = Novel.parseInput(input) } catch (e) { parseError.value = e.message; return }
  await workLoader.load(request, { input, resume: options.resume === true })
}
watch(workIdInput, () => { parseError.value = '' }, { flush: 'sync' })

function openRecentWork() {
  if (!recentReading.value) return
  workIdInput.value = recentReading.value.input
  void loadWork({ resume: true })
}

// ── select / play ──────────────────────────────────────────────────────
function selectEpisode(ep) {
  if (batchRunning.value) return
  restoreRequestId++
  current.value = { episode: ep, index: indexMap.value[ep.episodeId] }
  saveReadingPosition(ep)
  closeChapters(false)
  focusMain()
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
watch(volume, (value) => { Player.audio.volume = value })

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
function clearEpubResult() {
  if (epubResult.value) URL.revokeObjectURL(epubResult.value.url)
  epubResult.value = null
}

async function downloadEpub() {
  if (!work.value || epubPreparing.value || batchRunning.value) return
  const exportingWork = work.value
  const exportingEntries = Novel.walk(exportingWork.root)
  epubPreparing.value = true
  epubError.value = ''
  loading.value = true
  loadingText.value = `获取正文 0/${exportingEntries.length}...`
  try {
    const [{ Epub }, { collectEpubParagraphs }] = await Promise.all([
      import('./lib/epub.js'), import('./lib/epub-export.js'),
    ])
    const paragraphs = await collectEpubParagraphs(exportingEntries, entry => ensureParagraphs(entry), {
      onProgress: ({ completed, total }) => { loadingText.value = `获取正文 ${completed}/${total}...` },
    })
    loadingText.value = '正在生成 EPUB 文件...'
    const blob = Epub.build(exportingWork, paragraphs)
    clearEpubResult()
    epubResult.value = {
      url: URL.createObjectURL(blob),
      filename: `${Util.cleanFilename(exportingWork.meta.title)}.epub`,
      size: blob.size < 1024 * 1024 ? `${Math.ceil(blob.size / 1024)} KB` : `${(blob.size / (1024 * 1024)).toFixed(1)} MB`,
    }
    moreOpen.value = true
    audioControlsOpen.value = false
    chaptersOpen.value = false
    loading.value = false
    await nextTick()
    exportPanel.value?.download()
    exportPanel.value?.focusSave()
  } catch (e) {
    epubError.value = 'EPUB 生成失败：' + e.message
  } finally {
    epubPreparing.value = false
    loading.value = false
  }
}

// ── batch ──────────────────────────────────────────────────────────────
async function generateAll() {
  if (!isGemini.value && !isEdge.value) {
    announce('批量生成 MP3 需要 Edge 语音服务。', true)
    return
  }
  if (!work.value || busy.value || batchRunning.value || epubPreparing.value) return
  const provider = speechProvider.value
  const gemini = { ...geminiSettings.value }
  const edgeOptions = { voice: EdgeTTS.voiceName(voice.value), rate: rate.value, pitch: pitch.value }
  if (provider === 'gemini') {
    try { GeminiTTS.validateSettings(gemini) } catch (e) { announce(e.message, true); return }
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
      announce('批量生成完成')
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
  settingsError.value = ''
  geminiDraft.value = { ...geminiSettings.value }
  settingsOpen.value = true
}
function clearPreview() {
  if (previewController) { previewController.abort(); previewController = null }
  settingsDialog.value?.pausePreview()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  previewBusy.value = false
  previewStatus.value = ''
}
function closeSettings() {
  clearPreview()
  settingsOpen.value = false
  nextTick(() => companion.value?.focusMenuButton())
}
function useOfficialGemini() {
  geminiDraft.value = { ...geminiDraft.value, ...GEMINI_DEFAULTS, apiKey: '' }
  nextTick(() => { previewStatus.value = '已切换 Google 官方接口，请填写对应的 API Key' })
}
async function previewGeminiVoice() {
  if (previewUrl.value) {
    try { await settingsDialog.value?.playPreview() } catch { previewStatus.value = '请使用下方音频控件播放试听' }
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
    try { await settingsDialog.value?.playPreview() } catch { previewStatus.value = '试听已就绪，请点击下方播放' }
  } catch (e) {
    if (!controller.signal.aborted) previewStatus.value = '试听失败：' + e.message
  } finally {
    if (previewController === controller) { previewBusy.value = false; previewController = null }
  }
}
watch(geminiDraft, () => {
  clearPreview()
  settingsError.value = ''
}, { deep: true })
function saveSettings() {
  try {
    if (settingsProvider.value === 'gemini' || geminiDraft.value.apiKey.trim()) GeminiTTS.validateSettings(geminiDraft.value)
    GeminiTTS.saveSettings(geminiDraft.value)
    geminiSettings.value = GeminiTTS.loadSettings()
    speechProvider.value = settingsProvider.value
  } catch (e) {
    settingsError.value = e.message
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
  announce('设置已保存')
  detectRelay().then(() => { relayMode.value = isRelay() })
}
async function testProxy() {
  const sel = proxyIdx.value === 'custom'
    ? null
    : CONFIG.PROXY_SERVERS[parseInt(proxyIdx.value, 10)]
  const tpl = sel ? sel.template : proxyCustom.value.trim()
  if (!tpl) { proxyTestResult.value = '请先填写自定义代理'; return }
  const headers = (sel && sel.headers) || {}
  const r = await ProxyUtil.testProxy(tpl, headers)
  proxyTestResult.value = r.ok
    ? `✔ 可用 (HTTP ${r.status}, ${r.len} 字节)`
    : `✘ 不可用: ${r.error || 'HTTP ' + r.status}`
}
async function clearCache() {
  await Cache.clear()
  proxyTestResult.value = '本地缓存已清除'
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

  try {
    if (localStorage.getItem(THEME_KEY) === 'night') setTheme('night')
    const lastWorkInput = localStorage.getItem(LAST_WORK_INPUT_KEY)
    if (lastWorkInput) {
      workIdInput.value = lastWorkInput
      if (localStorage.getItem(LAST_PAGE_KEY) === 'parse') void restoreRecent(lastWorkInput)
      else void loadWork({ resume: true })
    }
  } catch { /* opening links works without saved state */ }

  onKey = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || page.value !== 'reader' || settingsOpen.value) return
    if (e.key === 'Escape' && chaptersOpen.value) { closeChapters(); return }
    if (e.key === 'Escape' && (audioControlsOpen.value || moreOpen.value) && !loading.value) { closeReaderSheet(); return }
    if (e.target?.closest?.('input, select, textarea, button, a, summary, [contenteditable], .reader-scroll, .reader-sheet')) return
    if (!current.value || loading.value || workLoading.value) return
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
  clearTimeout(announcementTimer)
  clearEpubResult()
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
  <div class="app-shell">
    <header class="masthead" :inert="loading || workLoading">
      <div class="layout-frame masthead-inner">
        <a class="skip-link" href="#main-content">跳到主要内容</a>
        <button v-if="page === 'reader'" class="brand" type="button" aria-label="返回首页" @click="openParsePage">
          <span class="brand-mark" aria-hidden="true"></span><span>阅读机</span><small>首页</small>
        </button>
        <div v-else class="brand" aria-label="阅读机">
          <span class="brand-mark" aria-hidden="true"></span><span>阅读机</span>
        </div>
        <ReadingCompanion
          ref="companion"
          :reader="page === 'reader'"
          :playing="isPlaying"
          :busy="busy || workLoading"
          :failed="companionFailed"
          :theme="theme"
          @audio-settings="toggleAudioControls"
          @connection-settings="openSettings"
          @downloads="toggleMoreMenu"
          @toggle-theme="toggleTheme"
        />
      </div>
    </header>

    <HomePage
      v-if="page === 'parse'"
      v-model="workIdInput"
      :recent="recentReading"
      :mode-label="modeLabel"
      :error="parseError"
      :disabled="workLoading || batchRunning || epubPreparing"
      :inert="loading || workLoading"
      @open="loadWork()"
      @resume="openRecentWork"
    />
    <template v-else>
      <ReaderPage
        :work="work"
        :entries="entries"
        :index-map="indexMap"
        :current="current"
        :text="currentText"
        :status="status"
        :catalog-status="catalogRefreshing ? workLoadingText : catalogNotice"
        :chapters-open="chaptersOpen"
        :inert="loading || workLoading"
        :chapter-select-disabled="batchRunning"
        :batch-status="batchStatus"
        :batch-progress="batchProgress"
        @toggle-chapters="toggleChapters"
        @close-chapters="closeChapters()"
        @select="selectEpisode"
      />
      <AudioPanel
        v-if="audioControlsOpen"
        v-model:provider="speechProvider"
        v-model:voice="voice"
        v-model:gemini-voice="geminiSettings.voice"
        v-model:rate="rate"
        v-model:pitch="pitch"
        v-model:playback-rate="pbRate"
        v-model:volume="volume"
        v-model:auto-next="autoNext"
        v-model:save-audio="saveToLocal"
        :format="audioFormat"
        :inert="loading || workLoading"
        @close="closeReaderSheet"
      />
      <ExportPanel
        v-if="moreOpen"
        ref="exportPanel"
        :epub="epubResult"
        :epub-error="epubError"
        :format="audioFormat"
        :preparing="epubPreparing"
        :busy="busy"
        :batch-running="batchRunning"
        :inert="loading || workLoading"
        @close="closeReaderSheet"
        @export-epub="downloadEpub"
        @export-audio="generateAll"
        @stop-batch="batchController?.abort()"
      />
      <PlaybackBar
        ref="playbackBar"
        :label="playLabel"
        :playing="isPlaying"
        :stopping-available="stoppingAvailable"
        :play-disabled="!current || batchRunning || audioFinalizing"
        :previous-disabled="!canStep || current.index <= 1"
        :next-disabled="!canStep || current.index >= entries.length"
        :chapters-open="chaptersOpen"
        :timeline="timeline"
        :inert="loading || workLoading"
        @previous="stepEpisode(-1)"
        @next="stepEpisode(1)"
        @toggle-play="togglePlay"
        @toggle-chapters="toggleChapters"
        @seek="seekAudio"
      />
    </template>

    <SettingsDialog
      v-if="settingsOpen"
      ref="settingsDialog"
      v-model:provider="settingsProvider"
      v-model:gemini="geminiDraft"
      v-model:relay-base="relayBase"
      v-model:proxy-index="proxyIdx"
      v-model:proxy-custom="proxyCustom"
      :proxy-options="proxyOptions"
      :proxy-test-result="proxyTestResult"
      :preview-busy="previewBusy"
      :preview-status="previewStatus"
      :preview-url="previewUrl"
      :error="settingsError"
      @close="closeSettings"
      @save="saveSettings"
      @use-official="useOfficialGemini"
      @preview="previewGeminiVoice"
      @stop-preview="clearPreview"
      @test-proxy="testProxy"
      @clear-cache="clearCache"
    />

    <div v-if="loading || workLoading" class="loading-overlay">
      <div class="loading-box" role="status">
        <span class="loading-spinner" aria-hidden="true"></span>
        {{ workLoading ? workLoadingText : loadingText }}
      </div>
    </div>

    <p v-if="announcement" class="announcement" :class="{ 'field-error': announcement.error }"
      :role="announcement.error ? 'alert' : 'status'">{{ announcement.text }}</p>
  </div>
</template>

<style scoped>
.app-shell { display: flex; flex-direction: column; height: 100%; background: var(--paper); }
.masthead {
  position: relative;
  z-index: 10;
  flex: 0 0 var(--masthead);
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}
.masthead-inner { display: flex; height: 100%; min-height: 0; align-items: center; justify-content: space-between; gap: 12px; }
.skip-link {
  position: absolute;
  z-index: 20;
  top: 12px;
  inset-inline-start: var(--gutter);
  padding: 9px 14px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: var(--surface);
  transform: translateY(-150%);
}
.skip-link:focus { transform: translateY(0); }
.brand {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ink);
  white-space: nowrap;
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.06em;
}
button.brand:hover { color: var(--accent); }
.brand small {
  border-inline-start: 1px solid var(--line);
  padding-inline-start: 11px;
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
  letter-spacing: normal;
}
.brand-mark {
  position: relative;
  display: block;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: var(--accent-wash);
  color: var(--accent);
}
.brand-mark::before, .brand-mark::after {
  position: absolute;
  top: 9px;
  width: 7px;
  height: 12px;
  border: 1.5px solid currentColor;
  border-radius: 2px 1px 2px 2px;
  content: '';
}
.brand-mark::before { left: 8px; transform: skewY(11deg); }
.brand-mark::after { right: 8px; transform: skewY(-11deg); }
.loading-overlay {
  position: fixed;
  z-index: 30;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 18px;
  background: #32263570;
}
.loading-box, .announcement {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 17px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: var(--shadow);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.loading-spinner {
  flex: 0 0 20px;
  height: 20px;
  border: 2px solid var(--line);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 850ms linear infinite;
}
.announcement { position: fixed; z-index: 25; inset: calc(var(--masthead) + 10px) var(--gutter) auto auto; max-width: calc(100% - 2 * var(--gutter)); }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .loading-spinner { animation: none; } }
</style>
