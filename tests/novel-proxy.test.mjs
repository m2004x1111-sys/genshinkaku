import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onRequest } from '../cloud-functions/api/proxy.js'

const requestFor = target => ({ request: new Request('https://reader.test/api/proxy?url=' + encodeURIComponent(target)) })

test('cloud proxy supports Narou and retains Kakuyomu support', async t => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    seen.push(String(url))
    assert.equal(options.redirect, 'manual')
    return new Response('<p>ok</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  })
  for (const target of ['https://ncode.syosetu.com/n1234ab/', 'https://kakuyomu.jp/works/123']) {
    const response = await onRequest(requestFor(target))
    assert.equal(response.status, 200)
    assert.equal(await response.text(), '<p>ok</p>')
    assert.equal(response.headers.get('access-control-allow-origin'), '*')
  }
  assert.equal(seen.length, 2)
})

test('unapproved targets never initiate a fetch', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch') })
  for (const target of ['https://127.0.0.1/', 'https://example.com/', 'http://ncode.syosetu.com/n1234ab/', 'https://ncode.syosetu.com.evil.test/', 'https://ncode.syosetu.com:8443/']) {
    assert.equal((await onRequest(requestFor(target))).status, 400)
  }
  assert.equal(mock.mock.callCount(), 0)
})

test('redirects are validated before following them', async t => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(String(url))
    return new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/private' } })
  })
  const response = await onRequest(requestFor('https://ncode.syosetu.com/n1234ab/'))
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /allowed novel site/)
  assert.equal(seen.length, 1)
})

test('relative canonical redirects on supported sites continue normally', async t => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(String(url))
    return seen.length === 1
      ? new Response(null, { status: 301, headers: { Location: '/n1234ab/' } })
      : new Response('body')
  })
  const response = await onRequest(requestFor('https://ncode.syosetu.com/n1234ab'))
  assert.equal(response.status, 200)
  assert.deepEqual(seen, ['https://ncode.syosetu.com/n1234ab', 'https://ncode.syosetu.com/n1234ab/'])
})
