<script setup>
import { computed, ref, watch } from 'vue'
import { homeSlides } from '../config/homeCarousel'

const props = defineProps({
  modelValue: { type: String, required: true },
  recent: { type: Object, default: null },
  modeLabel: { type: String, required: true },
  error: { type: String, default: '' },
  disabled: Boolean,
})
defineEmits(['update:modelValue', 'open', 'resume'])

const coverFailed = ref(false)
const cover = computed(() => coverFailed.value ? '' : homeSlides.find(slide => slide.src)?.src)
const urlField = ref(null)
watch(() => props.error, error => { if (error) urlField.value?.focus() }, { flush: 'post' })
</script>

<template>
  <main id="main-content" class="home-page" tabindex="-1">
    <section class="hero home-hero" aria-labelledby="home-title" data-enter>
      <img v-if="cover" class="hero-image" :src="cover" alt="" fetchpriority="high" @error="coverFailed = true" />
      <div class="hero-shade" aria-hidden="true"></div>
      <div class="layout-frame hero-inner has-companion-rail">
        <div class="hero-copy">
          <h1 id="home-title"><br />阅读机</h1>
          <p class="hero-lead">从カクヨム或成为小说家打开小说。</p>
        </div>
      </div>
    </section>

    <div class="layout-frame home-content has-companion-rail">
      <section class="home-card open-card" aria-labelledby="open-title">
        <h2 id="open-title">打开小说</h2>
        <form class="open-form" @submit.prevent="$emit('open')">
          <label for="novel-url" class="url-label">url:</label>
          <div class="open-row">
            <input
              id="novel-url"
              ref="urlField"
              class="text-input"
              type="text"
              :value="modelValue"
              aria-label="小说链接"
              :aria-invalid="error ? 'true' : undefined"
              :aria-describedby="error ? 'novel-help novel-error' : 'novel-help'"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              placeholder="粘贴作品或章节链接"
              @input="$emit('update:modelValue', $event.target.value)"
            />
            <button class="control primary" :disabled="disabled" type="submit">解析作品</button>
          </div>
          <p id="novel-help" class="field-hint">也可以输入作品 ID 或 N 码。</p>
          <p v-if="error" id="novel-error" class="field-error" role="alert">{{ error }}</p>
        </form>
      </section>

      <section v-if="recent" class="home-card recent-card" aria-labelledby="recent-title">
        <div class="recent-copy">
          <h2 id="recent-title">继续阅读</h2>
          <p v-if="recent.title" class="recent-title" lang="ja">{{ recent.title }}</p>
          <p class="recent-detail">
            <span>{{ recent.sourceName }}</span>
            <span v-if="recent.episodeTitle" lang="ja">{{ recent.episodeTitle }}</span>
          </p>
        </div>
        <button class="control" type="button" :disabled="disabled" @click="$emit('resume')">
          打开上次的小说 <span aria-hidden="true">↗</span>
        </button>
      </section>

      <footer class="home-footer">
        <span role="status">{{ modeLabel }}</span>
      </footer>
    </div>
  </main>
</template>

<style scoped>
.home-page {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}

.home-hero {
  position: relative;
  display: flex;
  min-height: clamp(284px, 37vh, 402px);
  min-height: clamp(284px, 37svh, 402px);
  overflow: hidden;
  isolation: isolate;
  background: #4b3d4c;
  color: #fff9f4;
}

.hero-image, .hero-shade { position: absolute; inset: 0; width: 100%; height: 100%; }
.hero-image { z-index: -2; object-fit: cover; object-position: 50% 25%; animation: settle-cover 800ms ease-out both; }
.hero-shade {
  z-index: -1;
  background: linear-gradient(100deg, #281d2cf0 0%, #281d2cd4 28%, #3121337a 51%, #3121332b 72%),
    linear-gradient(0deg, #35233880, transparent 45%);
}
.home-hero::after {
  position: absolute;
  inset: auto -1px -1px;
  height: clamp(14px, 2.3vw, 32px);
  background: var(--paper);
  clip-path: polygon(0 68%, 100% 0, 100% 100%, 0 100%);
  content: '';
  pointer-events: none;
}
.hero-inner { display: flex; align-items: center; padding-block: 32px 51px; }
.hero-copy { max-width: 380px; animation: settle-copy 450ms ease-out both; }
h1 {
  font-family: 'Songti SC', 'STSong', 'SimSun', serif;
  font-size: clamp(48px, 5.9vw, 85px);
  font-weight: 700;
  line-height: 1.08;
  letter-spacing: 0.025em;
}
.hero-lead { max-width: 27em; margin-top: 16px; color: #fff2ed; font-size: 15px; line-height: 1.65; }
.home-content { position: relative; display: grid; gap: 14px; margin-top: -24px; padding-bottom: 26px; }
.home-card { min-width: 0; padding: 21px clamp(16px, 2.5vw, 30px); border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); }
.open-card { box-shadow: var(--shadow); }
h2 { font-size: 19px; font-weight: 650; }
.open-form { display: grid; gap: 8px; margin-top: 12px; }
.url-label { color: var(--muted); font: 13px ui-monospace, Consolas, monospace; }
.open-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(114px, auto); gap: 10px; }
.open-row .text-input { min-height: 48px; }
.open-row .control { min-height: 48px; }
.open-row input[aria-invalid='true'] { border-color: var(--error); }
.recent-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px; align-items: center; }
.recent-copy { min-width: 0; }
.recent-copy h2 { color: var(--accent); font-size: 14px; }
.recent-title { margin-top: 5px; font-size: 17px; font-weight: 650; overflow-wrap: anywhere; }
.recent-detail { display: flex; flex-wrap: wrap; gap: 2px 11px; margin-top: 4px; color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.recent-card .control { align-self: center; }
.home-footer { color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }

@keyframes settle-cover { from { transform: scale(1.025); } to { transform: scale(1); } }
@keyframes settle-copy { from { transform: translateY(9px); } to { transform: translateY(0); } }

@media (max-width: 640px) {
  .home-hero { min-height: 248px; }
  .hero-inner { padding-block: 26px 48px; }
  .hero-image { object-position: 52% 36%; }
  .hero-shade { background: linear-gradient(93deg, #291d2de8, #291d2da6 52%, #31213345); }
  .hero-lead { max-width: 18em; font-size: 14px; margin-top: 12px; }
  h1 { font-size: clamp(40px, 9.7vw, 56px); }
  .home-card { padding-block: 17px; }
  .home-content { gap: 12px; }
}

@media (max-width: 475px) {
  .open-row, .recent-card { grid-template-columns: minmax(0, 1fr); }
  .recent-card { gap: 11px; }
  .recent-card .control { justify-self: stretch; }
}

@media (max-height: 520px) {
  .home-hero { min-height: 218px; }
  h1 { font-size: clamp(38px, 8vh, 54px); }
}

@media (prefers-reduced-motion: reduce) {
  .hero-image, .hero-copy { animation: none; }
}
</style>
