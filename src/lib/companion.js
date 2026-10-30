export const COMPANION = Object.freeze({
  id: 'pet_6ac98caa3ea88191ac86cf72143fcbd1', name: 'maliya',
  cellWidth: 192, cellHeight: 208, columns: 8, rows: 11,
})

export const COMPANION_MOTIONS = Object.freeze({
  idle: { row: 0, frames: 6, delay: 260 },
  wave: { row: 3, frames: 4, delay: 180 },
  jump: { row: 4, frames: 5, delay: 150 },
  error: { row: 5, frames: 8, delay: 220 },
  working: { row: 7, frames: 6, delay: 180 },
  reading: { row: 8, frames: 6, delay: 240 },
})

// v2 gaze frames run clockwise from twelve o'clock in screen coordinates.
export function companionLookFrame(dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 16) return null
  const angle = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360
  const direction = Math.round(angle / 22.5) % 16
  return { row: 9 + Math.floor(direction / 8), frame: direction % 8 }
}

export function clampCompanionOffset(offset, baseTop, height, viewportHeight, topInset = 84, bottomInset = 156) {
  const min = topInset - baseTop
  const max = viewportHeight - bottomInset - height - baseTop
  if (max < min) return min
  return Math.min(max, Math.max(min, Number.isFinite(offset) ? offset : 0))
}
