<script setup>
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { clampSeekTime } from '../lib/audio-timeline.js'

const props = defineProps({
  currentTime: { type: Number, default: 0 },
  duration: { type: Number, default: 0 },
  buffered: { type: Array, default: () => [] },
  complete: Boolean,
  disabled: Boolean,
  loading: Boolean,
  finalizing: Boolean,
})
const emit = defineEmits(['seek'])
const dragging = ref(false)
const draft = ref(0)
const hoverTime = ref(null)
const shownTime = computed(() => dragging.value ? draft.value : props.currentTime)
const percent = time => Math.max(0, Math.min(100, props.duration > 0 ? time / props.duration * 100 : 0))
const bufferedEnd = computed(() => props.complete ? props.duration : Math.max(0, ...props.buffered.map(range => range.end)))
const canSeek = computed(() => !props.disabled && !props.finalizing && bufferedEnd.value > 0)
const previewAvailable = computed(() => props.complete || props.buffered.some(range => hoverTime.value >= range.start && hoverTime.value < range.end))
const fmt = time => {
  if (!Number.isFinite(time) || time < 0) return '--:--'
  const seconds = Math.floor(time)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
function seek(event) {
  const time = clampSeekTime(Number(event.target.value), props.buffered, props.duration, props.complete)
  if (!canSeek.value || time === null) return
  draft.value = time
  event.target.value = String(time)
  emit('seek', time)
}
function endDrag() {
  dragging.value = false
  window.removeEventListener('pointerup', endDrag)
  window.removeEventListener('pointercancel', endDrag)
}
function startDrag() {
  if (!canSeek.value) return
  draft.value = props.currentTime
  dragging.value = true
  window.addEventListener('pointerup', endDrag, { once: true })
  window.addEventListener('pointercancel', endDrag, { once: true })
}
function preview(event) {
  if (event.pointerType === 'touch') return
  const rect = event.currentTarget.getBoundingClientRect()
  hoverTime.value = Math.max(0, Math.min(1, (event.clientX - rect.left - 6) / Math.max(1, rect.width - 12))) * props.duration
}
watch(() => props.disabled, disabled => { if (disabled) endDrag() })
onBeforeUnmount(endDrag)
</script>

<template>
  <div class="audio-timeline" :class="{ 'is-dragging': dragging, 'is-disabled': !canSeek }">
    <div class="timeline-row">
      <span class="timeline-time">{{ fmt(shownTime) }}</span>
      <div class="timeline-slider" @pointermove="preview" @pointerleave="hoverTime = null">
        <div class="timeline-rail" aria-hidden="true">
          <span v-for="(range, index) in (complete ? [{ start: 0, end: duration }] : buffered)" :key="index"
            class="timeline-buffer" :style="{ left: percent(range.start) + '%', width: (percent(range.end) - percent(range.start)) + '%' }" />
          <span class="timeline-played" :style="{ width: percent(shownTime) + '%' }" />
        </div>
        <input type="range" class="timeline-input" aria-label="播放进度" min="0" :max="duration || 1" step="0.1"
          :value="shownTime" :disabled="!canSeek" :aria-valuetext="fmt(shownTime) + '，已缓冲至 ' + fmt(bufferedEnd)"
          @input="seek" @pointerdown="startDrag" @change="endDrag" @blur="endDrag" />
        <span v-if="hoverTime !== null && duration > 0" class="timeline-tooltip"
          :style="{ left: 'clamp(48px, ' + percent(hoverTime) + '%, calc(100% - 48px))' }">
          {{ fmt(hoverTime) }}<small v-if="!previewAvailable">尚未缓冲</small>
        </span>
      </div>
      <span class="timeline-time timeline-total">{{ duration > 0 ? (complete ? '' : '约 ') + fmt(duration) : '--:--' }}</span>
    </div>
    <div class="timeline-caption">
      <span class="timeline-legend"><i class="played-dot" />播放 <i class="buffer-dot" />缓冲 {{ bufferedEnd > 0 ? fmt(bufferedEnd) : '' }}</span>
      <span>{{ finalizing ? '正在整理音频' : complete ? '整话已缓冲' : loading ? (bufferedEnd > 0 ? '边播边缓冲 · 总时长预计' : '正在准备音频…') : '等待播放' }}</span>
    </div>
  </div>
</template>

<style scoped>
/* Layered buffer/playback treatment inspired by Plyr's audio scrubber. */
.audio-timeline { width: 100%; min-width: 0; padding: 2px 4px 0; }
.timeline-row { display: flex; align-items: center; gap: 8px; height: 28px; }
.timeline-time { flex: 0 0 42px; font-size: 11px; font-variant-numeric: tabular-nums; color: #ccd4df; }
.timeline-total { flex-basis: 64px; text-align: right; color: #aebbcf; }
.timeline-slider { position: relative; flex: 1; min-width: 0; height: 28px; }
.timeline-rail { position: absolute; left: 6px; right: 6px; top: 11px; height: 5px; border-radius: 99px; background: rgba(182, 199, 225, 0.10); overflow: hidden; }
.timeline-buffer, .timeline-played { position: absolute; top: 0; height: 100%; border-radius: inherit; }
.timeline-buffer { background: rgba(216, 230, 249, 0.32); transition: width 180ms linear; }
.timeline-played { left: 0; background: linear-gradient(90deg, #ba9655, #f0d69b); transition: width 120ms linear; }
.is-dragging .timeline-played { transition: none; }
.timeline-input { position: relative; display: block; width: 100%; height: 28px; margin: 0; background: transparent; cursor: pointer; border-radius: 4px; }
.timeline-input::-webkit-slider-thumb { width: 12px; height: 12px; background: #fae7bd; border: 2px solid #d2af6f; box-shadow: 0 0 0 3px rgba(240, 214, 155, 0.10); }
.timeline-input::-moz-range-thumb { width: 8px; height: 8px; background: #fae7bd; border: 2px solid #d2af6f; box-shadow: 0 0 0 3px rgba(240, 214, 155, 0.10); }
.timeline-input::-moz-range-track { background: transparent; }
.timeline-input:focus-visible { outline: 1px solid #e8c784; outline-offset: 1px; }
.is-disabled .timeline-input { cursor: default; }
.is-disabled .timeline-input::-webkit-slider-thumb { opacity: 0; }
.is-disabled .timeline-input::-moz-range-thumb { opacity: 0; }
.timeline-tooltip { position: absolute; bottom: 33px; transform: translateX(-50%); padding: 6px 9px; border: 1px solid rgba(218, 233, 252, 0.16); border-radius: 7px; background: #172436; color: #f7e6c5; font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; box-shadow: 0 3px 16px #0005; }
.timeline-tooltip small { display: block; margin-top: 2px; color: #aebbcf; font-size: 10px; }
.timeline-caption { display: flex; justify-content: space-between; align-items: center; gap: 8px; min-width: 0; min-height: 18px; font-size: 10px; color: #8f9fb6; overflow: hidden; }
.timeline-caption span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.timeline-legend { display: inline-flex; align-items: center; gap: 5px; }
.timeline-legend i { width: 5px; height: 5px; border-radius: 50%; }
.played-dot { background: #e4c381; }
.buffer-dot { margin-left: 6px; background: rgba(216, 230, 249, 0.5); }
@media (prefers-reduced-motion: reduce) { .timeline-buffer, .timeline-played { transition: none; } }
@media (max-width: 420px) { .timeline-row { gap: 4px; } .timeline-total { flex-basis: 58px; } .timeline-caption { font-size: 9px; gap: 4px; } }
</style>
