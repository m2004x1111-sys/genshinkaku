// A stable initial estimate avoids rescaling the track on every network chunk.
// It is explicitly labelled as an estimate until synthesis finishes.
export function estimateSpeechDuration(text, rate = '+0%') {
  const characters = Array.from(String(text).replace(/\s/g, '')).length
  const speed = Math.max(0.25, 1 + (parseInt(rate, 10) || 0) / 100)
  return Math.max(15, Math.ceil(characters / (5.2 * speed) / 15) * 15)
}

export function timelineDuration(previous, bufferedEnd, actualDuration, complete) {
  if (complete && Number.isFinite(actualDuration) && actualDuration > 0) return actualDuration
  const current = Number.isFinite(previous) && previous > 0 ? previous : 15
  // Unusually slow speech can exceed the estimate. Grow in coarse steps only,
  // retaining all received audio on the track without per-chunk oscillation.
  if (bufferedEnd > current) return Math.ceil(Math.max(bufferedEnd, current * 1.25) / 30) * 30
  return current
}

export function readBufferedRanges(audio) {
  const ranges = []
  try {
    for (let i = 0; i < audio.buffered.length; i++) {
      const start = audio.buffered.start(i)
      const end = audio.buffered.end(i)
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) ranges.push({ start, end })
    }
  } catch { /* a source may be replaced while its ranges are read */ }
  return ranges
}

export function clampSeekTime(target, ranges, duration, complete) {
  if (!Number.isFinite(target)) return null
  if (complete && Number.isFinite(duration) && duration > 0) return Math.min(Math.max(0, target), Math.max(0, duration - 0.02))
  if (!ranges.length) return null
  let closest = ranges[0].start
  for (const { start, end } of ranges) {
    const candidate = Math.min(Math.max(start, target), Math.max(start, end - 0.02))
    if (Math.abs(candidate - target) < Math.abs(closest - target)) closest = candidate
  }
  return closest
}
