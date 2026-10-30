const LEGACY_POSITION_KEY = 'kakuyomu_last_reading_position'
const positionKey = ({ source = 'kakuyomu', workId }) => `kakuyomu_reading_position:${source}:${workId}`
const matchesWork = (position, work) => position && typeof position.episodeId === 'string'
  && String(position.workId) === String(work.workId)
  && (position.source || 'kakuyomu') === (work.source || 'kakuyomu')

export function createReadingPositions(storage) {
  const read = key => {
    try { return JSON.parse(storage.getItem(key) || 'null') } catch { return null }
  }
  return {
    get(work) {
      const saved = read(positionKey(work))
      if (matchesWork(saved, work)) return saved
      const legacy = read(LEGACY_POSITION_KEY)
      return matchesWork(legacy, work) ? legacy : null
    },
    save(episode, source = 'kakuyomu') {
      const position = { source: episode.source || source, workId: String(episode.workId), episodeId: String(episode.episodeId) }
      try {
        storage.setItem(positionKey(position), JSON.stringify(position))
        storage.setItem(LEGACY_POSITION_KEY, JSON.stringify(position))
      } catch { /* Reading remains available when browser storage is full or disabled. */ }
    },
  }
}

// A submitted chapter link is an explicit destination. A browser reload resumes
// the latest chapter of that book, even if its original input was a chapter URL.
export function readingTarget(request, saved, resume = false) {
  const savedId = matchesWork(saved, request) ? saved.episodeId : ''
  const explicit = !!request.episodeId && !(resume && savedId)
  return { episodeId: explicit ? request.episodeId : savedId || request.episodeId || '', explicit }
}

export function findReadingEntry(entries, episodeId) {
  return entries.find(entry => entry.episodeId === episodeId)
    || (!episodeId && entries.length === 1 && entries[0].short ? entries[0] : null)
}

export function reconcileReadingSelection(current, entries) {
  if (!current) return null
  const index = entries.findIndex(entry => entry.episodeId === current.episode.episodeId)
  // Keep a removed chapter visible rather than silently switching to whichever
  // chapter now occupies its old numerical position in the refreshed catalogue.
  return { episode: index < 0 ? current.episode : entries[index], index: index + 1 }
}

// Only the initial open may select a chapter. Refreshing a cached catalogue has
// its own callback, so it cannot accidentally reopen the book or stop playback.
export function createWorkLoader({ cache, fetchWork, open, refresh, onState, onSuccess, onError }) {
  let revision = 0
  return {
    cancel() {
      revision++
      onState({ loading: false, refreshing: false, text: '' })
    },
    async load(request, context = {}) {
      const mine = ++revision
      const active = () => mine === revision
      const state = value => { if (active()) onState(value) }
      let cached
      let opened
      state({ loading: true, refreshing: false, text: '正在读取本地缓存...' })
      try {
        cached = await cache.get(request.cacheKey, 'works')
        if (!active()) return
        if (cached?.work) opened = open(cached.work, request, { ...context, cached: true })
        state({ loading: !cached?.work, refreshing: !!cached?.work, text: cached?.work ? '已加载缓存，正在更新目录...' : '正在获取作品信息...' })
        const updateText = text => state({ loading: !cached?.work, refreshing: !!cached?.work, text })
        const data = await fetchWork(request, {
          onRetry: message => updateText(`抓取失败重试中: ${message}`),
          onProgress: ({ page, total }) => updateText(`正在读取成为小说家目录 ${page}/${total} 页...`),
        })
        if (!active()) return
        void cache.set(request.cacheKey, { work: data }, 'works')
        if (cached?.work) refresh(data, opened)
        else open(data, request, { ...context, cached: false })
        onSuccess?.(data, !!cached?.work)
      } catch (error) {
        if (active()) onError?.(error, !!cached?.work, opened)
      } finally {
        state({ loading: false, refreshing: false, text: '' })
      }
    },
  }
}
