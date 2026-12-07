<script setup>
import { ref, watch } from 'vue'
import ChapterPanel from './ChapterPanel.vue'

const props = defineProps({
  work: { type: Object, required: true },
  entries: { type: Array, required: true },
  indexMap: { type: Object, required: true },
  current: { type: Object, default: null },
  text: { type: String, default: '' },
  status: { type: String, default: '' },
  catalogStatus: { type: String, default: '' },
  chaptersOpen: Boolean,
  chapterSelectDisabled: Boolean,
  batchStatus: { type: String, default: '' },
  batchProgress: { type: Number, default: 0 },
})
defineEmits(['toggle-chapters', 'close-chapters', 'select'])

const scroller = ref(null)
watch(() => props.current?.episode.episodeId, () => {
  if (scroller.value) scroller.value.scrollTop = 0
}, { flush: 'post' })
</script>

<template>
  <main id="main-content" class="reader-page" tabindex="-1">
    <div class="reader-layout layout-frame has-companion-rail" :class="{ 'with-chapters': chaptersOpen }">
      <ChapterPanel
        v-if="chaptersOpen"
        class="reader-chapters"
        :root="work.root"
        :entries="entries"
        :index-map="indexMap"
        :active-id="current?.episode.episodeId || ''"
        :disabled="chapterSelectDisabled"
        @select="$emit('select', $event)"
        @close="$emit('close-chapters')"
      />

      <section ref="scroller" class="reader-scroll" aria-label="章节正文" tabindex="0">
        <article class="reading-paper">
          <div class="work-details">
            <span class="work-source">{{ work.meta.sourceName || 'カクヨム' }}</span>
            <span v-if="work.meta.author" lang="ja">{{ work.meta.author }}</span>
            <span>{{ entries.length }} 话</span>
          </div>
          <h1 class="work-title" lang="ja">{{ work.meta.title }}</h1>
          <p v-if="catalogStatus" class="catalog-notice" role="status">{{ catalogStatus }}</p>

          <div v-if="current" class="chapter-content">
            <p class="chapter-count">{{ current.index ? `第 ${current.index} / ${entries.length} 话` : '当前章节' }}</p>
            <h2 class="episode-title" lang="ja">{{ current.episode.title || '未命名章节' }}</h2>
            <p v-if="status" class="chapter-status" role="status">{{ status }}</p>
            <div v-if="text" class="episode-text" lang="ja">{{ text }}</div>
            <p v-else-if="!status" class="reader-placeholder">正在准备正文…</p>
          </div>
          <div v-else class="chapter-content select-chapter">
            <h2>{{ entries.length ? '选择一话开始阅读' : '暂无可读章节' }}</h2>
            <p v-if="status" class="chapter-status" role="status">{{ status }}</p>
            <button v-if="entries.length && !chaptersOpen" class="control" type="button"
              aria-controls="chapter-panel" @click="$emit('toggle-chapters')">打开目录</button>
          </div>

          <div v-if="batchStatus" class="batch-note" role="status">
            <progress :value="batchProgress" max="100" aria-label="音频导出进度"></progress>
            <p>{{ batchStatus }}</p>
          </div>
        </article>
      </section>
    </div>
  </main>
</template>

<style scoped>
.reader-page { flex: 1; min-height: 0; position: relative; }
.reader-layout {
  height: 100%;
  padding-block: clamp(12px, 2.2vh, 24px) 8px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}
.reader-layout.with-chapters { grid-template-columns: clamp(220px, 24vw, 285px) minmax(0, 1fr); }
.reader-scroll { min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; border-radius: var(--radius); }
.reader-scroll:focus-visible { outline-offset: -2px; }
.reading-paper {
  width: min(100%, 820px);
  min-height: 100%;
  margin-inline: auto;
  padding: clamp(22px, 4vw, 48px);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
}
.work-details { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; color: var(--muted); font-size: 13px; }
.work-source { color: var(--accent); font-weight: 600; }
.work-title { margin-top: 8px; font-size: clamp(24px, 3vw, 41px); line-height: 1.3; overflow-wrap: anywhere; }
.catalog-notice { margin-top: 8px; font-size: 13px; color: var(--muted); }
.chapter-content { margin-top: clamp(20px, 4.2vh, 38px); padding-top: 21px; border-top: 1px solid var(--line); }
.chapter-count { color: var(--accent); font-size: 13px; font-variant-numeric: tabular-nums; }
.episode-title { margin-top: 5px; font-size: clamp(19px, 2.4vw, 27px); line-height: 1.42; overflow-wrap: anywhere; }
.chapter-status, .reader-placeholder { margin-top: 7px; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.episode-text {
  margin-top: 25px;
  color: var(--ink);
  font-family: 'Yu Mincho', 'Hiragino Mincho ProN', 'Noto Serif CJK JP', serif;
  font-size: clamp(16px, 1.6vw, 19px);
  line-height: 1.95;
  letter-spacing: 0.025em;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-break: strict;
}
.select-chapter h2 { font-size: 20px; }
.select-chapter .control { margin-top: 16px; }
.batch-note { margin-top: 28px; padding-top: 14px; border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; }
.batch-note progress { width: 100%; accent-color: var(--accent); }

@media (max-width: 760px) {
  .reader-layout.with-chapters { grid-template-columns: minmax(0, 1fr); }
  .reader-layout { padding-inline: max(12px, calc(var(--gutter) * 0.75)); }
  .with-chapters .reader-scroll { display: none; }
  .reading-paper { padding: 19px 17px; }
  .chapter-content { margin-top: 18px; padding-top: 15px; }
  .episode-text { margin-top: 17px; }
}
</style>
