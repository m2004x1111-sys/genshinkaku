<template>
  <div class="layout-frame sheet-frame has-companion-rail">
    <section class="reader-sheet" :aria-label="title">
      <div class="sheet-heading">
        <h2 ref="heading" tabindex="-1">{{ title }}</h2>
        <button class="control quiet icon-control" type="button" :aria-label="`关闭${title}`" @click="$emit('close')">×</button>
      </div>
      <slot />
    </section>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'

defineProps({ title: { type: String, required: true } })
defineEmits(['close'])

const heading = ref(null)
onMounted(() => heading.value?.focus({ preventScroll: true }))
</script>

<style scoped>
.sheet-frame { flex: 0 1 auto; min-height: 0; }
.reader-sheet {
  width: min(100%, 820px);
  max-height: min(42dvh, 390px);
  margin: 0 auto 8px;
  padding: 10px 16px 16px;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--shadow);
}
.sheet-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; }
h2 { font-size: 17px; }
@media (max-height: 440px) {
  .reader-sheet { max-height: 39dvh; }
}
</style>
