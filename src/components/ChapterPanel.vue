<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import ChapterNode from './ChapterNode.vue'

const props = defineProps({
  root: { type: Object, required: true },
  entries: { type: Array, required: true },
  indexMap: { type: Object, required: true },
  activeId: { type: String, default: '' },
  disabled: Boolean,
})
defineEmits(['close', 'select'])

const list = ref(null)
const closeButton = ref(null)
const query = ref('')
const term = computed(() => query.value.trim().toLocaleLowerCase())
const results = computed(() => {
  if (!term.value) return []
  if (/^\d+$/.test(term.value)) {
    return props.entries.filter(episode => props.indexMap[episode.episodeId] === Number(term.value))
  }
  return props.entries.filter(episode => (
    episode.title?.toLocaleLowerCase().includes(term.value)
    || episode.chapterPath?.some(part => part.toLocaleLowerCase().includes(term.value))
  ))
})

onMounted(() => closeButton.value?.focus({ preventScroll: true }))

watch(() => props.activeId, async () => {
  await nextTick()
  const selected = list.value?.querySelector('[aria-current="true"]')
  if (!selected) return
  const bounds = list.value.getBoundingClientRect()
  const item = selected.getBoundingClientRect()
  if (item.top < bounds.top || item.bottom > bounds.bottom) {
    list.value.scrollTop += item.top - bounds.top - (bounds.height - item.height) * 0.35
  }
}, { immediate: true, flush: 'post' })

watch(term, () => { if (list.value) list.value.scrollTop = 0 })
</script>

<template>
  <aside id="chapter-panel" class="chapter-panel" aria-labelledby="chapter-panel-title">
    <div class="chapter-heading">
      <div>
        <h2 id="chapter-panel-title">章节目录</h2>
        <p>{{ entries.length }} 话</p>
      </div>
      <button ref="closeButton" class="control quiet icon-control" type="button" aria-label="关闭目录" @click="$emit('close')">×</button>
    </div>
    <input v-if="entries.length" v-model="query" class="text-input chapter-search" type="search"
      aria-label="搜索章节" placeholder="按标题或序号查找" />
    <nav ref="list" class="chapter-list" aria-label="章节列表">
      <template v-if="term">
        <button v-for="ep in results" :key="ep.episodeId" class="cnode-episode"
          type="button" :aria-current="ep.episodeId === activeId ? 'true' : undefined" :disabled="disabled"
          @click="$emit('select', ep)">
          <span class="cnode-idx">{{ indexMap[ep.episodeId] }}</span>
          <span lang="ja">{{ ep.title || '未命名章节' }}</span>
        </button>
        <p v-if="!results.length" class="empty-list" role="status">没有匹配的章节</p>
      </template>
      <ChapterNode v-else-if="entries.length" :node="root" :index-map="indexMap"
        :active-id="activeId" :disabled="disabled" @select="$emit('select', $event)" />
      <p v-else class="empty-list">目录中没有可读章节</p>
    </nav>
  </aside>
</template>

<style scoped>
.chapter-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow);
}
.chapter-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; padding: 3px 0 8px 5px; }
h2 { font-size: 17px; }
.chapter-heading p, .empty-list { color: var(--muted); font-size: 13px; }
.chapter-search { flex: 0 0 auto; margin-bottom: 8px; }
.chapter-list { min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.empty-list { padding: 12px 6px; }
</style>
