<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watchEffect } from 'vue'
import { homeCarousel, homeSlides as slides } from '../config/homeCarousel'

const activeIndex = ref(0)
const paused = ref(false)
const hovered = ref(false)
const focused = ref(false)
const hidden = ref(false)
const reducedMotion = ref(false)
const mounted = ref(false)
const failedImages = ref(new Set())
const canRotate = computed(() => mounted.value && slides.length > 1 && homeCarousel.interval > 0
  && !paused.value && !hovered.value && !focused.value && !hidden.value && !reducedMotion.value)
let motionQuery
let touchStart = null

function goTo(index) {
  activeIndex.value = (index + slides.length) % slides.length
}

function onTouchStart(event) {
  const touch = event.touches.length === 1 ? event.touches[0] : null
  touchStart = touch ? { x: touch.clientX, y: touch.clientY } : null
}

function onTouchEnd(event) {
  const touch = event.changedTouches[0]
  if (touchStart && touch) {
    const dx = touch.clientX - touchStart.x
    const dy = touch.clientY - touchStart.y
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) goTo(activeIndex.value + (dx < 0 ? 1 : -1))
  }
  touchStart = null
}

function onFocusOut(event) {
  focused.value = event.currentTarget.contains(event.relatedTarget)
}

function onVisibilityChange() { hidden.value = document.hidden }
function onMotionChange(event) { reducedMotion.value = event.matches }

watchEffect((onCleanup) => {
  if (!canRotate.value) return
  const timer = window.setInterval(() => goTo(activeIndex.value + 1), Math.max(1000, homeCarousel.interval))
  onCleanup(() => window.clearInterval(timer))
})

onMounted(() => {
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion.value = motionQuery.matches
  motionQuery.addEventListener('change', onMotionChange)
  document.addEventListener('visibilitychange', onVisibilityChange)
  onVisibilityChange()
  mounted.value = true
})

onBeforeUnmount(() => {
  motionQuery?.removeEventListener('change', onMotionChange)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<template>
  <section
    class="home-carousel" role="region" aria-roledescription="轮播" aria-label="首页图片" tabindex="0"
    :style="{ '--carousel-ratio': homeCarousel.aspectRatio, '--carousel-fit': homeCarousel.objectFit }"
    @mouseenter="hovered = true" @mouseleave="hovered = false"
    @focusin="focused = true" @focusout="onFocusOut"
    @keydown.left.stop.prevent="goTo(activeIndex - 1)" @keydown.right.stop.prevent="goTo(activeIndex + 1)"
    @keydown.space.stop @touchstart.passive="onTouchStart" @touchend.passive="onTouchEnd" @touchcancel="touchStart = null"
  >
    <div class="carousel-viewport">
      <div class="carousel-track" :style="{ transform: `translateX(-${activeIndex * 100}%)` }">
        <div
          v-for="(slide, index) in slides" :key="slide.src || index" class="carousel-slide"
          role="group" aria-roledescription="幻灯片" :aria-label="`${index + 1} / ${slides.length}`" :aria-hidden="index !== activeIndex"
        >
          <img
            v-if="slide.src && !failedImages.has(slide.src)" :src="slide.src" :alt="slide.alt" draggable="false"
            @error="failedImages.add(slide.src)"
          />
          <div v-else class="carousel-placeholder" :class="`placeholder-${index % 3}`">
            <span class="placeholder-star" aria-hidden="true">✦</span>
            <span class="placeholder-title">{{ slide.demo ? slide.alt : '图片未能加载' }}</span>
            <span class="placeholder-caption">{{ slide.demo ? '等待你的风景' : slide.alt }}</span>
          </div>
        </div>
      </div>
    </div>
    <template v-if="slides.length > 1">
      <button type="button" class="carousel-arrow previous" aria-label="上一张图片" @click="goTo(activeIndex - 1)">‹</button>
      <button type="button" class="carousel-arrow next" aria-label="下一张图片" @click="goTo(activeIndex + 1)">›</button>
      <div class="carousel-controls">
        <span class="carousel-count">{{ activeIndex + 1 }} / {{ slides.length }}</span>
        <div class="carousel-dots" aria-label="选择图片">
          <button
            v-for="(_, index) in slides" :key="index" type="button" class="carousel-dot"
            :class="{ active: index === activeIndex }" :aria-label="`查看第 ${index + 1} 张图片`"
            :aria-current="index === activeIndex ? 'true' : undefined" @click="goTo(index)"
          ><span></span></button>
        </div>
        <button
          v-if="homeCarousel.interval > 0 && !reducedMotion" type="button" class="carousel-pause"
          :aria-label="paused ? '开启自动轮播' : '暂停自动轮播'" :title="paused ? '开启自动轮播' : '暂停自动轮播'"
          @click="paused = !paused"
        >{{ paused ? '▶' : 'Ⅱ' }}</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.home-carousel { position: relative; width: 100%; margin-top: 20px; border: 1px solid rgba(180, 148, 96, 0.4); border-radius: 12px; overflow: hidden; background: #0b1626; touch-action: pan-y pinch-zoom; }
.carousel-viewport { aspect-ratio: var(--carousel-ratio); max-height: min(38vh, 280px); overflow: hidden; }
@media (max-height: 640px) { .carousel-viewport { max-height: min(28vh, 180px); } .home-carousel { margin-top: 12px; } }
.carousel-track { display: flex; height: 100%; transition: transform 0.45s ease; }
.carousel-slide { flex: 0 0 100%; min-width: 0; height: 100%; }
.carousel-slide img { display: block; width: 100%; height: 100%; object-fit: var(--carousel-fit); }
.carousel-placeholder { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; height: 100%; padding: 20px 48px 48px; text-align: center; color: #f6e3b4; }
.placeholder-0 { background: radial-gradient(ellipse at 85% 10%, #48798980, transparent 65%), linear-gradient(145deg, #162b42, #203c4a); }
.placeholder-1 { background: radial-gradient(ellipse at 20% 15%, #b0896080, transparent 65%), linear-gradient(145deg, #453143, #29253b); }
.placeholder-2 { background: radial-gradient(ellipse at 75% 20%, #6b809880, transparent 65%), linear-gradient(145deg, #1f2546, #35375b); }
.placeholder-star { font-size: clamp(24px, 5vw, 38px); }
.placeholder-title { font-size: 17px; letter-spacing: 2px; }
.placeholder-caption { font-size: 12px; color: #d7dfeb; }
button { border: 0; color: #f6e3b4; cursor: pointer; font: inherit; }
.carousel-arrow { position: absolute; top: 50%; transform: translateY(-50%); width: 36px; height: 44px; border-radius: 8px; background: rgba(6, 14, 25, 0.65); font-size: 30px; line-height: 1; }
.previous { left: 8px; } .next { right: 8px; }
.carousel-controls { position: absolute; bottom: 0; left: 0; right: 0; display: flex; align-items: center; gap: 4px; min-height: 40px; padding: 0 10px; background: linear-gradient(transparent, rgba(4, 11, 21, 0.85)); }
.carousel-count { min-width: 32px; font-size: 12px; font-variant-numeric: tabular-nums; }
.carousel-dots { flex: 1; display: flex; flex-wrap: wrap; justify-content: center; }
.carousel-dot { display: grid; place-items: center; width: 24px; height: 32px; background: transparent; }
.carousel-dot span { width: 6px; height: 6px; border-radius: 50%; background: #c8d0db; }
.carousel-dot.active span { width: 16px; border-radius: 4px; background: #fed57f; }
.carousel-pause { width: 32px; height: 32px; border-radius: 6px; background: transparent; }
button:hover { background-color: rgba(254, 213, 127, 0.18); }
button:focus-visible, .home-carousel:focus-visible { outline: 2px solid #fed57f; outline-offset: -3px; }
@media (prefers-reduced-motion: reduce) { .carousel-track { transition: none; } }
</style>
