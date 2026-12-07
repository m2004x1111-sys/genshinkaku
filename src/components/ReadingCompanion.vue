<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import spriteUrl from '../assets/companion/maliya.png'
import { COMPANION, COMPANION_MOTIONS, companionLookFrame, clampCompanionOffset } from '../lib/companion.js'

const props = defineProps({ playing: Boolean, busy: Boolean, failed: Boolean, reader: Boolean, theme: String })
const emit = defineEmits(['audio-settings', 'connection-settings', 'downloads', 'toggle-theme'])
const root = ref(null)
const sprite = ref(null)
const menu = ref(null)
const imageReady = ref(false)
const imageFailed = ref(false)
const reducedMotion = ref(false)
const hidden = ref(false)
const viewportWide = ref(false)
const gesture = ref('wave')
const gaze = ref(null)
const frame = ref(0)
const offset = ref(0)
const dragging = ref(false)
const menuOpen = ref(false)
let animationTimer, gestureTimer, gazeTimer, motionQuery, widthQuery, dragStart, image
let suppressClickUntil = 0

const compact = computed(() => !viewportWide.value)
const active = computed(() => imageReady.value && !hidden.value && !reducedMotion.value)
const motion = computed(() => gesture.value || (props.failed ? 'error' : props.playing ? 'reading' : props.busy ? 'working' : 'idle'))
const cell = computed(() => !gesture.value && !props.failed && !props.busy && !props.playing && gaze.value
  ? gaze.value : { row: COMPANION_MOTIONS[motion.value].row, frame: frame.value })
const spriteStyle = computed(() => ({
  backgroundImage: `url(${spriteUrl})`,
  backgroundPosition: `${cell.value.frame / (COMPANION.columns - 1) * 100}% ${cell.value.row / (COMPANION.rows - 1) * 100}%`,
}))
const mood = computed(() => {
  if (props.failed) return '陪你稍等一下'
  if (props.playing) return '陪你听故事'
  return props.busy ? '' : '阅读伙伴'
})
const message = computed(() => {
  if (gesture.value === 'jump') return '我跳起来了！'
  if (gesture.value === 'wave') return '嗨，我是 maliya'
  if (props.failed) return '我遇到了一点问题，稍后再试吧。'
  if (props.playing) return '你听故事，我就在这喵'
  if (props.busy) return ''
  return props.reader ? '声音和设置都交给我。' : '今天想读什么？点我可以打开设置。'
})

defineExpose({ focusMenuButton: () => sprite.value?.focus({ preventScroll: true }) })

function clearAnimation() { clearInterval(animationTimer); animationTimer = null }
watch([motion, active], () => {
  clearAnimation()
  frame.value = 0
  if (!active.value) return
  const spec = COMPANION_MOTIONS[motion.value]
  animationTimer = setInterval(() => { frame.value = (frame.value + 1) % spec.frames }, spec.delay)
}, { immediate: true })

function react(kind) {
  if (Date.now() < suppressClickUntil) return
  clearTimeout(gestureTimer)
  clearTimeout(gazeTimer)
  gaze.value = null
  gesture.value = kind
  frame.value = 0
  const spec = COMPANION_MOTIONS[kind]
  gestureTimer = setTimeout(() => { gesture.value = '' }, spec.frames * spec.delay * (kind === 'wave' ? 2 : 1))
}
function toggleMenu() {
  if (Date.now() < suppressClickUntil) return
  if (menuOpen.value) {
    closeMenu()
    return
  }
  menuOpen.value = true
  nextTick(() => menu.value?.querySelector('.theme-choice')?.focus({ preventScroll: true }))
}
function chooseAction(action) {
  menuOpen.value = false
  emit(action)
}
function closeMenu() {
  const focusWasInMenu = menu.value?.contains(document.activeElement)
  menuOpen.value = false
  if (focusWasInMenu) sprite.value?.focus({ preventScroll: true })
}
function jumpFromSprite() { menuOpen.value = false; react('jump') }
function onOutsidePointer(event) {
  if (menuOpen.value && root.value && !root.value.contains(event.target)) menuOpen.value = false
}
function onEscape(event) {
  if (event.key === 'Escape' && menuOpen.value) {
    event.preventDefault()
    closeMenu()
  }
}
function lookAtPointer(event) {
  if (!active.value || compact.value || menuOpen.value || event.pointerType === 'touch' || dragging.value || !sprite.value || gesture.value || props.busy || props.playing) return
  const rect = sprite.value.getBoundingClientRect()
  const dx = event.clientX - (rect.left + rect.width / 2)
  const dy = event.clientY - (rect.top + rect.height * 0.28)
  if (Math.hypot(dx, dy) > 380) { gaze.value = null; return }
  gaze.value = companionLookFrame(dx, dy)
  clearTimeout(gazeTimer)
  gazeTimer = setTimeout(() => { gaze.value = null }, 1000)
}
function constrainOffset(value) {
  if (compact.value) return 0
  if (!root.value) return value
  const rect = root.value.getBoundingClientRect()
  return clampCompanionOffset(value, rect.top - offset.value, rect.height, window.innerHeight, props.reader ? 84 : 24, props.reader ? 156 : 24)
}
function startDrag(event) {
  if (compact.value || event.button !== 0) return
  dragStart = { y: event.clientY, offset: offset.value, target: event.currentTarget, id: event.pointerId }
  event.currentTarget.setPointerCapture(event.pointerId)
}
function moveDrag(event) {
  if (!dragStart || event.pointerId !== dragStart.id) return
  const distance = event.clientY - dragStart.y
  if (Math.abs(distance) > 5) dragging.value = true
  if (dragging.value) offset.value = constrainOffset(dragStart.offset + distance)
}
function endDrag(event) {
  if (!dragStart || event.pointerId !== dragStart.id) return
  if (dragging.value) suppressClickUntil = Date.now() + 300
  if (dragStart.target.hasPointerCapture(event.pointerId)) dragStart.target.releasePointerCapture(event.pointerId)
  dragStart = null
  dragging.value = false
}
function onVisibilityChange() { hidden.value = document.hidden }
function onMotionChange(event) { reducedMotion.value = event.matches; gaze.value = null }
function onWidthChange(event) { viewportWide.value = event.matches; nextTick(onResize) }
function onResize() { offset.value = constrainOffset(offset.value) }
watch([
  () => props.reader,
  compact,
  () => Boolean(mood.value),
  () => Boolean(message.value),
], () => nextTick(onResize))
function loadImage() {
  if (image) return
  image = new Image()
  image.onload = () => { imageReady.value = true }
  image.onerror = () => { imageFailed.value = true }
  image.src = spriteUrl
}

onMounted(() => {
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  widthQuery = window.matchMedia('(min-width: 1200px) and (min-height: 640px)')
  reducedMotion.value = motionQuery.matches
  viewportWide.value = widthQuery.matches
  loadImage()
  motionQuery.addEventListener('change', onMotionChange)
  widthQuery.addEventListener('change', onWidthChange)
  document.addEventListener('visibilitychange', onVisibilityChange)
  document.addEventListener('pointerdown', onOutsidePointer)
  document.addEventListener('keydown', onEscape)
  window.addEventListener('pointermove', lookAtPointer, { passive: true })
  window.addEventListener('resize', onResize, { passive: true })
  onVisibilityChange()
  nextTick(onResize)
  gestureTimer = setTimeout(() => { gesture.value = '' }, 1500)
})
onBeforeUnmount(() => {
  clearAnimation()
  for (const timer of [gestureTimer, gazeTimer]) clearTimeout(timer)
  motionQuery?.removeEventListener('change', onMotionChange)
  widthQuery?.removeEventListener('change', onWidthChange)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  document.removeEventListener('pointerdown', onOutsidePointer)
  document.removeEventListener('keydown', onEscape)
  window.removeEventListener('pointermove', lookAtPointer)
  window.removeEventListener('resize', onResize)
  if (image) { image.onload = null; image.onerror = null }
})
</script>

<template>
  <aside ref="root" class="reading-companion" :class="{ 'is-ready': imageReady, 'is-dragging': dragging, 'is-compact': compact }"
    aria-label="maliya 阅读桌宠" :style="{ '--pet-offset': offset + 'px' }">
    <div v-if="mood" class="companion-heading">{{ mood }}</div>
    <p v-if="message" class="companion-bubble" :class="{ 'is-speaking': gesture }">{{ message }}</p>
    <button ref="sprite" type="button" class="companion-sprite" aria-label="打开 maliya 设置菜单" :aria-expanded="menuOpen" aria-controls="companion-settings-menu" title="点击打开设置 · 双击跳跃 · 上下拖动"
      @click="toggleMenu" @dblclick="jumpFromSprite" @pointerdown="startDrag" @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="endDrag"
      @keydown.space.stop @keydown.enter.stop>
      <span class="companion-portrait" aria-hidden="true">
        <span v-if="imageReady" class="companion-frames" :style="spriteStyle" />
        <span v-else class="companion-image-status">{{ imageFailed ? 'maliya' : '…' }}</span>
      </span>
      <span class="companion-mini-copy">maliya<small>设置</small></span>
    </button>
    <div class="companion-name">maliya</div>
    <div class="companion-actions"><button type="button" class="companion-settings-button" :aria-expanded="menuOpen" aria-controls="companion-settings-menu" @click="toggleMenu" @keydown.space.stop @keydown.enter.stop>设置</button><button type="button" @click="react('wave')" @keydown.space.stop @keydown.enter.stop>挥手</button><button type="button" @click="react('jump')" @keydown.space.stop @keydown.enter.stop>跳跃</button></div>
    <section v-if="menuOpen" id="companion-settings-menu" ref="menu" class="companion-menu" aria-label="maliya 设置菜单">
      <div class="companion-menu-heading"><strong>maliya 的设置</strong><button class="control quiet icon-control" type="button" aria-label="关闭设置菜单" @click="closeMenu">×</button></div>
      <button type="button" class="companion-menu-item theme-choice" @click="emit('toggle-theme')">
        <span>界面主题</span><small>{{ theme === 'night' ? '切换到浅色' : '切换到深色' }}</small>
      </button>
      <button v-if="reader" type="button" class="companion-menu-item" @click="chooseAction('audio-settings')" @keydown.space.stop @keydown.enter.stop><span>声音与播放</span><small>声线、语速、音量与自动下一话</small></button>
      <button type="button" class="companion-menu-item" @click="chooseAction('connection-settings')" @keydown.space.stop @keydown.enter.stop><span>API 与连接设置</span><small>语音服务、API Key、代理与声线试听</small></button>
      <button v-if="reader" type="button" class="companion-menu-item" @click="chooseAction('downloads')" @keydown.space.stop @keydown.enter.stop><span>下载与导出</span><small>保存 EPUB 或生成全话音频</small></button>
    </section>
  </aside>
</template>

<style scoped>
.reading-companion {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
  height: 100%;
}
button { color: inherit; }
.companion-heading, .companion-bubble, .companion-name, .companion-actions { display: none; }
.companion-sprite {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  min-height: 44px;
  padding: 0 6px 0 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  user-select: none;
}
.companion-sprite:hover { background: var(--accent-wash); }
.companion-portrait { display: block; flex: 0 0 48px; width: 48px; height: 52px; }
.companion-frames { display: block; width: 100%; height: 100%; background-repeat: no-repeat; background-size: 800% 1100%; pointer-events: none; }
.companion-image-status { display: grid; place-items: center; height: 100%; color: var(--accent); font-size: 12px; }
.companion-mini-copy { color: var(--ink); font-size: 13px; font-weight: 600; text-align: start; line-height: 1.25; }
.companion-mini-copy small { display: block; margin-top: 2px; color: var(--accent); font-size: 11px; font-weight: 400; }
.companion-menu {
  position: absolute;
  z-index: 12;
  top: calc(100% + 6px);
  inset-inline-end: 0;
  width: min(285px, calc(100vw - 2 * var(--gutter)));
  max-height: calc(100dvh - var(--masthead) - 16px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow);
}
.companion-menu-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-inline-start: 7px; font-size: 14px; }
.companion-menu-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  min-height: 51px;
  margin-top: 5px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  text-align: start;
}
.companion-menu-item > span { font-size: 14px; font-weight: 600; }
.companion-menu-item small { color: var(--muted); font-size: 12px; }
.companion-menu-item:hover { background: var(--accent-wash); border-color: var(--line); }
.theme-choice { flex-direction: row; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; }

@media (min-width: 1200px) and (min-height: 640px) {
  .reading-companion:not(.is-compact) {
    position: fixed;
    top: 50%;
    right: max(var(--gutter), calc((100vw - var(--measure)) / 2 + var(--gutter)));
    flex-direction: column;
    justify-content: start;
    gap: 0;
    width: var(--companion-width);
    height: auto;
    padding: 13px 8px 11px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow);
    transform: translateY(calc(-50% + var(--pet-offset, 0px)));
  }
  .reading-companion:not(.is-compact) .companion-mini-copy { display: none; }
  .reading-companion:not(.is-compact) .companion-heading { display: block; align-self: start; margin: 0 5px 7px; color: var(--accent); font-size: 12px; font-weight: 600; }
  .reading-companion:not(.is-compact) .companion-bubble { display: block; min-height: 49px; margin-inline: 4px; padding-block: 6px; border-block: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 1.5; }
  .companion-bubble.is-speaking { color: var(--accent); }
  .reading-companion:not(.is-compact) .companion-sprite { display: block; padding: 0; cursor: grab; touch-action: none; }
  .reading-companion:not(.is-compact) .companion-portrait { width: 132px; height: 143px; }
  .reading-companion.is-dragging .companion-sprite { cursor: grabbing; }
  .reading-companion:not(.is-compact) .companion-name { display: block; margin-top: 2px; font-size: 14px; font-weight: 650; }
  .reading-companion:not(.is-compact) .companion-actions { display: flex; gap: 3px; margin-top: 10px; }
  .companion-actions button { min-width: 44px; min-height: 44px; padding: 4px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--muted); font-size: 12px; }
  .companion-actions button:hover, .companion-actions .companion-settings-button { background: var(--accent-wash); color: var(--accent); }
  .reading-companion:not(.is-compact) .companion-menu { top: 50%; inset-inline-end: calc(100% + 11px); width: 275px; max-height: calc(100dvh - 86px); transform: translateY(-50%); }
}
</style>
