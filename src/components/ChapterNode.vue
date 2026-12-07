<script setup>
import { ref } from 'vue'

defineProps({
  node: { type: Object, required: true },
  depth: { type: Number, default: 0 },
  indexMap: { type: Object, default: () => ({}) },
  activeId: { type: String, default: '' },
  disabled: Boolean,
})
const emit = defineEmits(['select'])

const open = ref(true)
</script>

<template>
  <div class="cnode">
    <button v-if="depth" class="cnode-chapter" type="button"
      :style="{ paddingInlineStart: Math.min(depth, 4) * 8 + 5 + 'px' }"
      :aria-expanded="open" @click="open = !open">
      <span class="toggle" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
      <span lang="ja">{{ node.title || '分卷' }}</span>
    </button>
    <div v-if="open">
      <button v-for="ep in node.episodes" :key="ep.episodeId" class="cnode-episode" type="button"
        :aria-current="ep.episodeId === activeId ? 'true' : undefined" :disabled="disabled"
        :style="{ paddingInlineStart: Math.min(depth, 4) * 8 + 8 + 'px' }"
        @click="emit('select', ep)">
        <span class="cnode-idx">{{ indexMap[ep.episodeId] }}</span>
        <span lang="ja">{{ ep.title || '未命名章节' }}</span>
      </button>
      <ChapterNode
        v-for="(c, index) in node.children"
        :key="index"
        :node="c"
        :depth="depth + 1"
        :index-map="indexMap"
        :active-id="activeId"
        :disabled="disabled"
        @select="emit('select', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.cnode-chapter {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-height: 44px;
  padding-block: 8px;
  padding-inline-end: 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
  text-align: start;
  overflow-wrap: anywhere;
}
.cnode-chapter:hover { background: var(--wash); }
.toggle { color: var(--accent); }
</style>
