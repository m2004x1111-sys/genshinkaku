import assert from 'node:assert/strict'
import { test } from 'node:test'

let moduleId = 0
const freshRelay = () => import(`../src/lib/relay.js?test=${moduleId++}`)
const response = (ok) => ({ ok, text: async () => ok ? 'ok' : 'unavailable' })
const deferred = () => {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

test('relay detection recovers and respects changes to its backend', async (t) => {
  const originalFetch = globalThis.fetch
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const originalNow = Date.now
  let now = 100000
  let storedBase = ''
  Date.now = () => now
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => storedBase,
      setItem: (_key, value) => { storedBase = value },
    },
  })

  try {
    await t.test('a failed check is retried after a short cache period', async () => {
      const relay = await freshRelay()
      let calls = 0
      globalThis.fetch = async () => response(++calls > 1)

      assert.equal(await relay.detectRelay(), false)
      assert.equal(await relay.detectRelay(), false)
      assert.equal(calls, 1)
      now += 5001
      assert.equal(await relay.detectRelay(), true)
      assert.equal(relay.isRelay(), true)
      assert.equal(calls, 2)
      assert.equal(await relay.detectRelay(), true)
      assert.equal(calls, 2, 'successful detection remains cached')
    })

    await t.test('concurrent callers share one in-progress request', async () => {
      const relay = await freshRelay()
      const pending = deferred()
      let calls = 0
      globalThis.fetch = () => { calls++; return pending.promise }

      const first = relay.detectRelay()
      const second = relay.detectRelay()
      assert.equal(first, second)
      assert.equal(calls, 1)
      pending.resolve(response(true))
      assert.deepEqual(await Promise.all([first, second]), [true, true])
    })

    await t.test('an old successful response cannot overwrite a newer failed base', async () => {
      const relay = await freshRelay()
      const oldRequest = deferred()
      const urls = []
      globalThis.fetch = (url) => {
        urls.push(url)
        return urls.length === 1 ? oldRequest.promise : Promise.resolve(response(false))
      }

      relay.setRelayBase('https://old.example')
      const oldCheck = relay.detectRelay()
      relay.setRelayBase('https://new.example/')
      assert.equal(await relay.detectRelay(), false)
      oldRequest.resolve(response(true))
      assert.equal(await oldCheck, false)
      assert.equal(relay.isRelay(), false)
      assert.deepEqual(urls, ['https://old.example/api/ping', 'https://new.example/api/ping'])
    })

    await t.test('an old failure joins a newer request without clearing it', async () => {
      const relay = await freshRelay()
      const oldRequest = deferred()
      const newRequest = deferred()
      let calls = 0
      globalThis.fetch = () => ++calls === 1 ? oldRequest.promise : newRequest.promise

      relay.setRelayBase('https://old.example')
      const oldCheck = relay.detectRelay()
      relay.setRelayBase('https://new.example')
      const newCheck = relay.detectRelay()
      oldRequest.resolve(response(false))
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(relay.detectRelay(), newCheck)
      assert.equal(calls, 2)
      newRequest.resolve(response(true))
      assert.deepEqual(await Promise.all([oldCheck, newCheck]), [true, true])
      assert.equal(relay.isRelay(), true)
    })
  } finally {
    globalThis.fetch = originalFetch
    Date.now = originalNow
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
    else delete globalThis.localStorage
  }
})
