import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { generateSecMsGec, SEC_MS_GEC_VERSION } from '../src/lib/tts-auth.js'
import { EDGE_TTS_TOKEN } from '../src/lib/config.js'

// Captured Edge token published with upstream's implementation:
// https://github.com/rany2/edge-tts/pull/492
const CAPTURED_TIME = 1791888000000
const CAPTURED_TOKEN = '492D7694A183A45E-56E821F95D4579C5B7C7E33DC7303FF379EC36D510213555BBBB9EB17EF15876'

test('v2 token matches the independently captured Edge token', () => {
  assert.equal(SEC_MS_GEC_VERSION, '2-143.0.3650.75')
  assert.equal(generateSecMsGec(CAPTURED_TIME), CAPTURED_TOKEN)
  assert.match(generateSecMsGec(CAPTURED_TIME), /^[0-9A-F]{16}-[0-9A-F]{64}$/)
})

test('token uses five-minute windows, including millisecond boundaries', () => {
  assert.equal(generateSecMsGec(CAPTURED_TIME + 1), CAPTURED_TOKEN)
  assert.equal(generateSecMsGec(CAPTURED_TIME + 299999), CAPTURED_TOKEN)
  assert.notEqual(generateSecMsGec(CAPTURED_TIME - 1), CAPTURED_TOKEN)
  assert.notEqual(generateSecMsGec(CAPTURED_TIME + 300000), CAPTURED_TOKEN)
})

test('SHA-256 component agrees with Node crypto across different time windows', () => {
  for (const time of [0, 1700000000123, CAPTURED_TIME, CAPTURED_TIME + 300000, 2000000000000]) {
    const seconds = Math.floor(time / 300000) * 300 + 11644473600
    const ticks = BigInt(seconds) * 10000000n
    const input = `Copyright (C) Microsoft Corporation. All rights reserved.${ticks}${EDGE_TTS_TOKEN}`
    const expected = createHash('sha256').update(input).digest('hex').toUpperCase()
    assert.equal(generateSecMsGec(time).split('-')[1], expected)
  }
})

test('omitting the timestamp uses the current clock', () => {
  const originalNow = Date.now
  try {
    Date.now = () => CAPTURED_TIME + 1000
    assert.equal(generateSecMsGec(), CAPTURED_TOKEN)
  } finally {
    Date.now = originalNow
  }
})
