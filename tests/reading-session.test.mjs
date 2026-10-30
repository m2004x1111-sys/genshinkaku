import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReadingPositions, readingTarget, findReadingEntry, reconcileReadingSelection, createWorkLoader } from '../src/lib/reading-session.js'

const request = (workId = '123', episodeId = '', source = 'kakuyomu') => ({ source, workId, episodeId, cacheKey: `${source}:${workId}` })
const episode = (workId, episodeId, source = 'kakuyomu') => ({ source, workId, episodeId })
function memoryStorage() {
  const data = new Map()
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
}
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('each book and source keeps its own last selected chapter across reloads', () => {
  const storage = memoryStorage()
  const positions = createReadingPositions(storage)
  positions.save(episode('123', 'chapter-7'))
  positions.save(episode('456', 'chapter-2'))
  positions.save(episode('123', 'narou:123:3', 'narou'))
  const reloaded = createReadingPositions(storage)
  assert.equal(reloaded.get(request('123')).episodeId, 'chapter-7')
  assert.equal(reloaded.get(request('456')).episodeId, 'chapter-2')
  assert.equal(reloaded.get(request('123', '', 'narou')).episodeId, 'narou:123:3')
  assert.equal(reloaded.get(request('789')), null)
})

test('legacy progress is restored only for the matching book and source', () => {
  const storage = memoryStorage()
  storage.setItem('kakuyomu_last_reading_position', JSON.stringify({ workId: '123', episodeId: 'old-7' }))
  const positions = createReadingPositions(storage)
  assert.equal(positions.get(request('123')).episodeId, 'old-7')
  assert.equal(positions.get(request('456')), null)
  assert.equal(positions.get(request('123', '', 'narou')), null)
})

test('corrupt or unavailable local storage does not prevent opening an explicit link', () => {
  for (const storage of [
    { getItem: () => '{bad json', setItem: () => {} },
    { getItem() { throw Error('disabled') }, setItem() { throw Error('full') } },
  ]) {
    const positions = createReadingPositions(storage)
    assert.equal(positions.get(request()), null)
    assert.doesNotThrow(() => positions.save(episode('123', '7')))
    assert.deepEqual(readingTarget(request('123', '7'), positions.get(request())), { episodeId: '7', explicit: true })
  }
})

test('a manually submitted chapter URL wins over the saved chapter', () => {
  for (const source of ['kakuyomu', 'narou']) {
    assert.deepEqual(readingTarget(request('123', 'link-1', source), episode('123', 'saved-8', source)), { episodeId: 'link-1', explicit: true })
  }
})

test('browser reload resumes the last selection instead of the original chapter URL', () => {
  assert.deepEqual(readingTarget(request('123', 'link-1'), episode('123', 'saved-8'), true), { episodeId: 'saved-8', explicit: false })
  assert.deepEqual(readingTarget(request('123', 'link-1'), null, true), { episodeId: 'link-1', explicit: true })
  assert.deepEqual(readingTarget(request('123', 'link-1'), episode('other', 'saved-8'), true), { episodeId: 'link-1', explicit: true })
  assert.deepEqual(readingTarget(request('123'), episode('123', 'saved-8')), { episodeId: 'saved-8', explicit: false })
})

test('catalogue insertions and reordered entries preserve chapter identity instead of its old index', () => {
  const selected = { episode: episode('123', 'chapter-2'), index: 2 }
  const updated = { ...selected.episode, title: 'Updated chapter title' }
  const entries = [episode('123', 'new'), episode('123', 'chapter-1'), updated]
  assert.deepEqual(reconcileReadingSelection(selected, entries), { episode: updated, index: 3 })
  assert.equal(findReadingEntry(entries, 'chapter-2'), updated)
  assert.equal(findReadingEntry(entries, 'missing'), null)
})

test('deleted chapters stay visible without selecting the chapter at the same index', () => {
  const selected = { episode: episode('123', 'removed'), index: 1 }
  assert.deepEqual(reconcileReadingSelection(selected, [episode('123', 'other')]), { episode: selected.episode, index: 0 })
  assert.equal(reconcileReadingSelection(null, []), null)
})

test('short stories auto-open only when there is no missing explicit destination', () => {
  const short = { ...episode('n1234ab', 'narou:n1234ab:short', 'narou'), short: true }
  assert.equal(findReadingEntry([short], ''), short)
  assert.equal(findReadingEntry([short], 'narou:n1234ab:12'), null)
  assert.equal(findReadingEntry([episode('123', 'first')], ''), null)
})

function harness({ cacheGet = async () => undefined, fetchWork } = {}) {
  const opened = [], refreshed = [], states = [], errors = [], writes = [], successes = []
  const loader = createWorkLoader({
    cache: { get: cacheGet, async set(...args) { writes.push(args) } },
    fetchWork,
    open(data, req, context) {
      const pending = { target: readingTarget(req, null, context.resume), navigation: 1 }
      opened.push({ data, req, context, pending })
      return pending
    },
    refresh: (data, pending) => refreshed.push({ data, pending }),
    onState: state => states.push(state),
    onError: (...args) => errors.push(args),
    onSuccess: (...args) => successes.push(args),
  })
  return { loader, opened, refreshed, states, errors, writes, successes }
}

test('cached books open once; background updates cannot reopen the original chapter', async () => {
  const network = deferred()
  const h = harness({ cacheGet: async () => ({ work: 'cached' }), fetchWork: () => network.promise })
  const loaded = h.loader.load(request('123', 'chapter-1'), { input: 'chapter URL' })
  await tick()
  assert.equal(h.opened.length, 1)
  assert.equal(h.opened[0].data, 'cached')
  assert.equal(h.states.at(-1).loading, false)
  assert.equal(h.states.at(-1).refreshing, true)
  // A user may choose chapter 8 while the network is still reading the index.
  // The original navigation context is retained so the UI can discard a pending
  // restore, rather than rerunning open() and selecting chapter 1 again.
  h.opened[0].pending.navigation = 2
  network.resolve('fresh')
  await loaded
  assert.equal(h.opened.length, 1)
  assert.deepEqual(h.refreshed, [{ data: 'fresh', pending: h.opened[0].pending }])
  assert.equal(h.states.at(-1).refreshing, false)
  assert.equal(h.writes[0][1].work, 'fresh')
})

test('uncached books open only after a successful network response', async () => {
  const network = deferred()
  const h = harness({ fetchWork: () => network.promise })
  const loaded = h.loader.load(request(), { resume: true })
  await tick()
  assert.equal(h.opened.length, 0)
  assert.equal(h.states.at(-1).loading, true)
  network.resolve('fresh')
  await loaded
  assert.equal(h.opened.length, 1)
  assert.equal(h.opened[0].context.resume, true)
  assert.equal(h.opened[0].context.cached, false)
  assert.equal(h.refreshed.length, 0)
  assert.equal(h.states.at(-1).loading, false)
})

test('an older cache lookup cannot replace a more recently requested book', async () => {
  const oldCache = deferred()
  const fetched = []
  const h = harness({
    cacheGet: key => key.endsWith(':old') ? oldCache.promise : Promise.resolve(undefined),
    fetchWork: async req => { fetched.push(req.workId); return req.workId },
  })
  const old = h.loader.load(request('old'))
  await h.loader.load(request('new'))
  oldCache.resolve({ work: 'stale' })
  await old
  assert.deepEqual(fetched, ['new'])
  assert.deepEqual(h.opened.map(item => item.data), ['new'])
})

test('an older network result, progress event and finally cannot alter a newer load', async () => {
  const oldNetwork = deferred(), newNetwork = deferred()
  let oldProgress
  const h = harness({ fetchWork: (req, options) => {
    if (req.workId === 'old') { oldProgress = options.onProgress; return oldNetwork.promise }
    return newNetwork.promise
  } })
  const old = h.loader.load(request('old'))
  await tick()
  const latest = h.loader.load(request('new'))
  await tick()
  const stateCount = h.states.length
  oldProgress({ page: 3, total: 8 })
  oldNetwork.resolve('stale')
  await old
  assert.equal(h.states.length, stateCount)
  assert.equal(h.states.at(-1).loading, true)
  assert.equal(h.opened.length, 0)
  assert.equal(h.writes.length, 0)
  newNetwork.resolve('new')
  await latest
  assert.deepEqual(h.opened.map(item => item.data), ['new'])
})

test('returning home invalidates a pending background refresh and its error notices', async () => {
  const network = deferred()
  const h = harness({ cacheGet: async () => ({ work: 'cached' }), fetchWork: () => network.promise })
  const loaded = h.loader.load(request())
  await tick()
  h.loader.cancel()
  const stateCount = h.states.length
  network.reject(new Error('offline'))
  await loaded
  assert.equal(h.opened.length, 1)
  assert.equal(h.refreshed.length, 0)
  assert.equal(h.errors.length, 0)
  assert.equal(h.states.length, stateCount)
})

test('a failed background update retains the cached book and its restore context', async () => {
  const h = harness({ cacheGet: async () => ({ work: 'cached' }), fetchWork: async () => { throw Error('offline') } })
  await h.loader.load(request('123', '7'))
  assert.equal(h.opened.length, 1)
  assert.equal(h.refreshed.length, 0)
  assert.equal(h.errors[0][1], true)
  assert.equal(h.errors[0][2].target.episodeId, '7')
  assert.equal(h.states.at(-1).loading, false)
})
