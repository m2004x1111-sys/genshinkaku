<script setup>
import { ref } from 'vue'
import AudioTimeline from './AudioTimeline.vue'

defineProps({
  label: { type: String, required: true },
  playing: Boolean,
  stoppingAvailable: Boolean,
  playDisabled: Boolean,
  previousDisabled: Boolean,
  nextDisabled: Boolean,
  chaptersOpen: Boolean,
  timeline: { type: Object, default: null },
})
defineEmits(['previous', 'next', 'toggle-play', 'toggle-chapters', 'seek'])
const chaptersButton = ref(null)
defineExpose({ focusChapters: () => chaptersButton.value?.focus({ preventScroll: true }) })
</script>

<template>
  <footer class="playback-dock" aria-label="播放控制">
    <div class="layout-frame playback-frame has-companion-rail">
      <div class="playback-controls">
        <button class="control chapter-action" type="button" :disabled="previousDisabled" @click="$emit('previous')">
          <span class="step-mark" aria-hidden="true">‹</span>上一话
        </button>
        <button class="control primary play-action" type="button" :disabled="playDisabled" @click="$emit('toggle-play')">
          <span class="play-mark" aria-hidden="true">{{ stoppingAvailable ? '■' : playing ? 'Ⅱ' : '▶' }}</span>{{ label }}
        </button>
        <button class="control chapter-action" type="button" :disabled="nextDisabled" @click="$emit('next')">
          下一话<span class="step-mark" aria-hidden="true">›</span>
        </button>
      </div>
      <AudioTimeline v-if="timeline" v-bind="timeline" @seek="$emit('seek', $event)" />
      <div v-else class="playback-empty" aria-hidden="true"></div>
      <button
        ref="chaptersButton"
        class="control chapters-action"
        type="button"
        :aria-expanded="chaptersOpen"
        aria-controls="chapter-panel"
        @click="$emit('toggle-chapters')"
      >目录</button>
    </div>
  </footer>
</template>

<style scoped>
.playback-dock {
  flex: 0 0 auto;
  border-top: 1px solid var(--line);
  background: var(--surface);
  box-shadow: 0 -6px 28px #35232b08;
}
.playback-frame {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding-block: 10px max(10px, env(safe-area-inset-bottom));
}
.playback-controls { display: grid; grid-template-columns: auto minmax(98px, auto) auto; gap: 6px; }
.chapter-action, .chapters-action { padding-inline: 11px; white-space: nowrap; }
.play-action { font-variant-numeric: tabular-nums; white-space: nowrap; }
.play-mark { display: grid; place-items: center; width: 14px; flex: 0 0 14px; font-size: 12px; }
.step-mark { font-size: 19px; line-height: 1; }
.chapters-action[aria-expanded='true'] { color: var(--accent); background: var(--accent-wash); border-color: var(--accent); }

@media (max-width: 720px) {
  .playback-frame { grid-template-columns: minmax(0, 1fr) auto; gap: 5px 8px; padding-block-start: 4px; }
  .playback-frame :deep(.audio-timeline) { grid-column: 1 / -1; grid-row: 1; }
  .playback-controls { grid-template-columns: minmax(0, 1fr) minmax(0, 1.45fr) minmax(0, 1fr); }
  .playback-empty { display: none; }
  .chapter-action, .chapters-action, .play-action { padding-inline: 7px; gap: 4px; font-size: 13px; }
}

@media (max-width: 360px) {
  .chapter-action, .chapters-action, .play-action { padding-inline: 5px; font-size: 12px; }
  .chapter-action .step-mark { display: none; }
}
</style>
