<script setup>
import { ref } from 'vue'
import ReaderSheet from './ReaderSheet.vue'

defineProps({
  epub: { type: Object, default: null },
  epubError: { type: String, default: '' },
  format: { type: String, required: true },
  preparing: Boolean,
  busy: Boolean,
  batchRunning: Boolean,
})
defineEmits(['close', 'export-epub', 'export-audio', 'stop-batch'])
const downloadLink = ref(null)
defineExpose({
  download: () => downloadLink.value?.click(),
  focusSave: () => downloadLink.value?.focus(),
})
</script>

<template>
  <ReaderSheet title="下载与导出" @close="$emit('close')">
    <div class="export-controls">
      <button class="control primary" type="button" :disabled="preparing || batchRunning" @click="$emit('export-epub')">
        {{ epub ? '重新生成 EPUB' : '下载 EPUB' }}
      </button>
      <button class="control" type="button" :disabled="busy || preparing || batchRunning" @click="$emit('export-audio')">
        生成全话 {{ format }}
      </button>
      <button v-if="batchRunning" class="control" type="button" @click="$emit('stop-batch')">停止生成</button>
    </div>
    <div v-if="epub" class="epub-result" role="status">
      <span>EPUB 已生成 · {{ epub.size }}</span>
      <a ref="downloadLink" class="control" :href="epub.url" :download="epub.filename">保存 EPUB 文件</a>
    </div>
    <p v-if="epubError" class="field-error" role="alert">{{ epubError }}</p>
  </ReaderSheet>
</template>

<style scoped>
.export-controls { display: flex; flex-wrap: wrap; gap: 8px; }
.epub-result { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); color: var(--muted); font-size: 14px; }
.epub-result .control { color: var(--accent); }
.field-error { margin-top: 10px; font-size: 14px; }
</style>
