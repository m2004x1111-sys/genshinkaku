import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateSpeechDuration, timelineDuration, clampSeekTime, readBufferedRanges } from '../src/lib/audio-timeline.js'

test('the timeline stays fixed as successive network chunks arrive', () => {
  let duration = estimateSpeechDuration('あ'.repeat(3300))
  const initial = duration
  for (const buffered of [0.024, 1, 18, 90, 300, 600]) {
    duration = timelineDuration(duration, buffered, Infinity, false)
    assert.equal(duration, initial)
  }
  assert.equal(timelineDuration(duration, 645.36, 645.36, true), 645.36)
})

test('duration estimates respect speech rate and ignore whitespace', () => {
  const text = 'あ'.repeat(1500)
  assert.equal(estimateSpeechDuration(' \n' + text + ' \t'), estimateSpeechDuration(text))
  assert.ok(estimateSpeechDuration(text, '+50%') < estimateSpeechDuration(text))
  assert.ok(estimateSpeechDuration(text, '-50%') > estimateSpeechDuration(text))
  assert.ok(Number.isFinite(estimateSpeechDuration('', '-100%')))
})

test('audio longer than estimated extends the axis in coarse steps without oscillating', () => {
  const extended = timelineDuration(120, 121, Infinity, false)
  assert.ok(extended > 121)
  assert.equal(timelineDuration(extended, 125, Infinity, false), extended)
  assert.equal(timelineDuration(extended, 1, Infinity, false), extended)
})

test('stream seeks clamp to real buffered intervals including gaps', () => {
  const ranges = [{ start: 0, end: 30 }, { start: 40, end: 70 }]
  assert.equal(clampSeekTime(20, ranges, 600, false), 20)
  assert.equal(clampSeekTime(580, ranges, 600, false), 69.98)
  assert.equal(clampSeekTime(38, ranges, 600, false), 40)
  assert.equal(clampSeekTime(31, ranges, 600, false), 29.98)
  assert.equal(clampSeekTime(-5, ranges, 600, false), 0)
  assert.equal(clampSeekTime(30, [], 600, false), null)
  assert.equal(clampSeekTime(NaN, ranges, 600, false), null)
})

test('complete audio can seek throughout the chapter even before native ranges update', () => {
  assert.equal(clampSeekTime(500, [], 645.36, true), 500)
  assert.equal(clampSeekTime(900, [], 645.36, true), 645.34)
})

test('buffer reads tolerate source changes and exclude invalid ranges', () => {
  const audio = { buffered: { length: 3, start: i => [0, 40, NaN][i], end: i => [30, 70, Infinity][i] } }
  assert.deepEqual(readBufferedRanges(audio), [{ start: 0, end: 30 }, { start: 40, end: 70 }])
  assert.deepEqual(readBufferedRanges({ get buffered() { throw new Error('source replaced') } }), [])
})
