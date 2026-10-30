import assert from 'node:assert/strict'
import { test } from 'node:test'
import { companionLookFrame, clampCompanionOffset } from '../src/lib/companion.js'

test('gaze follows the pointer in all four screen directions', () => {
  assert.deepEqual(companionLookFrame(0, -100), { row: 9, frame: 0 })
  assert.deepEqual(companionLookFrame(100, 0), { row: 9, frame: 4 })
  assert.deepEqual(companionLookFrame(0, 100), { row: 10, frame: 0 })
  assert.deepEqual(companionLookFrame(-100, 0), { row: 10, frame: 4 })
  assert.deepEqual(companionLookFrame(100, -100), { row: 9, frame: 2 })
  assert.equal(companionLookFrame(0, 0), null)
  assert.equal(companionLookFrame(NaN, 0), null)
})

test('vertical dragging keeps the companion below the header and above playback controls', () => {
  assert.equal(clampCompanionOffset(-1000, 170, 360, 720), -86)
  assert.equal(clampCompanionOffset(1000, 170, 360, 720), 34)
  assert.equal(clampCompanionOffset(20, 170, 360, 720), 20)
  assert.equal(clampCompanionOffset(NaN, 170, 360, 720), 0)
  const shifted = clampCompanionOffset(0, 140, 360, 640)
  assert.ok(140 + shifted + 360 <= 640 - 156)
})
