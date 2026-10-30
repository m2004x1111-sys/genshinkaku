<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import spriteUrl from '../assets/companion/maliya.png'
import { COMPANION, COMPANION_MOTIONS, companionLookFrame, clampCompanionOffset } from '../lib/companion.js'

const props = defineProps({ playing: Boolean, busy: Boolean, failed: Boolean, reader: Boolean, obstructed: Boolean })
const emit = defineEmits(['audio-settings', 'connection-settings', 'downloads'])
const root = ref(null)
const sprite = ref(null)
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

const compact = computed(() => !viewportWide.value || props.obstructed)
const active = computed(() => imageReady.value && !hidden.value && !reducedMotion.value)
const motion = computed(() => gesture.value || (props.failed ? 'error' : props.playing ? 'reading' : props.busy ? 'working' : 'idle'))
const cell = computed(() => !gesture.value && !props.failed && !props.busy && !props.playing && gaze.value
  ? gaze.value : { row: COMPANION_MOTIONS[motion.value].row, frame: frame.value })
const spriteStyle = computed(() => ({
  backgroundImage: `url(${spriteUrl})`,
  backgroundPosition: `${cell.value.frame / (COMPANION.columns - 1) * 100}% ${cell.value.row / (COMPANION.rows - 1) * 100}%`,
}))
const mood = computed(() => props.failed ? '陪你稍等一下' : props.playing ? '陪你听故事' : props.busy ? '故事准备中' : '阅读伙伴')
const message = computed(() => {
  if (gesture.value === 'jump') return '给今天的故事加一点活力！'
  if (gesture.value === 'wave') return '嗨，我是 maliya，一起读故事吧。'
  if (props.failed) return '先别着急，休息一下再试试。'
  if (props.playing) return '你听故事，我就在这里陪你。'
  if (props.busy) return '在等故事准备好，我陪你一起等。'
  return props.reader ? '慢慢读，声音和设置都交给我。' : '今天想读什么？点我可以打开设置。'
})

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
  menuOpen.value = !menuOpen.value
}
function chooseAction(action) {
  menuOpen.value = false
  emit(action)
}
function jumpFromSprite() { menuOpen.value = false; react('jump') }
function onOutsidePointer(event) {
  if (menuOpen.value && root.value && !root.value.contains(event.target)) menuOpen.value = false
}
function onEscape(event) {
  if (event.key === 'Escape') menuOpen.value = false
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
watch([() => props.reader, compact], () => nextTick(onResize))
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
    <div class="companion-heading"><span><i />{{ mood }}</span></div>
    <p class="companion-bubble" :class="{ 'is-speaking': gesture }">{{ message }}</p>
    <button ref="sprite" type="button" class="companion-sprite" aria-label="打开 maliya 设置菜单" :aria-expanded="menuOpen" aria-controls="companion-settings-menu" title="点击打开设置 · 双击跳跃 · 上下拖动"
      @click="toggleMenu" @dblclick="jumpFromSprite" @pointerdown="startDrag" @pointermove="moveDrag" @pointerup="endDrag" @pointercancel="endDrag"
      @keydown.space.stop @keydown.enter.stop>
      <span v-if="imageReady" class="companion-frames" :style="spriteStyle" aria-hidden="true" />
      <span v-else class="companion-image-status">{{ imageFailed ? 'maliya' : '…' }}</span>
    </button>
    <button type="button" class="companion-mini-copy" :aria-expanded="menuOpen" aria-controls="companion-settings-menu" @click="toggleMenu" @keydown.space.stop @keydown.enter.stop>maliya<small>点我打开设置</small></button>
    <div class="companion-name">maliya <span>陪你读一会儿</span></div>
    <div class="companion-actions"><button type="button" class="companion-settings-button" :aria-expanded="menuOpen" aria-controls="companion-settings-menu" @click="toggleMenu" @keydown.space.stop @keydown.enter.stop>设置</button><button type="button" @click="react('wave')" @keydown.space.stop @keydown.enter.stop>挥手</button><button type="button" @click="react('jump')" @keydown.space.stop @keydown.enter.stop>跳跃</button></div>
    <span class="companion-hint">设置交给我 · 也可以上下拖动</span>
    <section v-if="menuOpen" id="companion-settings-menu" class="companion-menu" aria-label="maliya 设置菜单">
      <div class="companion-menu-heading"><span>maliya 帮你设置</span><button type="button" aria-label="关闭设置菜单" @click="menuOpen = false" @keydown.space.stop @keydown.enter.stop>×</button></div>
      <button v-if="reader" type="button" class="companion-menu-item" @click="chooseAction('audio-settings')" @keydown.space.stop @keydown.enter.stop><span>声音与播放</span><small>声线、语速、音量与自动下一话</small></button>
      <button type="button" class="companion-menu-item" @click="chooseAction('connection-settings')" @keydown.space.stop @keydown.enter.stop><span>API 与连接设置</span><small>语音服务、API Key、代理与声线试听</small></button>
      <button v-if="reader" type="button" class="companion-menu-item" @click="chooseAction('downloads')" @keydown.space.stop @keydown.enter.stop><span>下载与导出</span><small>保存 EPUB 或生成全话音频</small></button>
    </section>
  </aside>
</template>

<style scoped>
.reading-companion { position: relative; z-index: 40; order: -1; flex: 0 0 68px; display: flex; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; height: 68px; padding: 4px 16px; border-bottom: 1px solid #c9ac751a; background: #0c192b99; }
button { color: inherit; font: inherit; cursor: pointer; }
.companion-heading, .companion-bubble, .companion-name, .companion-actions, .companion-hint { display: none; }
.companion-sprite { display: block; flex: 0 0 auto; width: 52px; height: 56.333px; padding: 0; border: 0; border-radius: 12px; background: transparent; user-select: none; }
.companion-frames { display: block; width: 100%; height: 100%; background-repeat: no-repeat; background-size: 800% 1100%; pointer-events: none; }
.companion-image-status { display: grid; place-items: center; height: 100%; color: #f0d69b; font-size: 12px; }
.companion-mini-copy { display: block; padding: 6px 0; border: 0; background: transparent; color: #e7cea0; font-size: 12px; text-align: left; }
.companion-mini-copy small { display: block; margin-top: 4px; color: #8f9fb7; font-size: 10px; }
.companion-menu { position: absolute; z-index: 1; top: calc(100% + 8px); right: 12px; width: min(280px, calc(100vw - 24px)); max-height: calc(100dvh - 92px); overflow-y: auto; overscroll-behavior: contain; padding: 12px; border: 1px solid #c9ac7555; border-radius: 14px; background: #101e31; color: #e7d4ad; box-shadow: 0 12px 40px #0008; }
.companion-menu-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; padding-left: 5px; font-size: 12px; }
.companion-menu-heading button { flex: 0 0 auto; width: 28px; height: 28px; border: 0; border-radius: 50%; background: #ffffff09; color: #a9b8cc; font-size: 20px; }
.companion-menu-item { display: flex; flex-direction: column; gap: 5px; width: 100%; min-height: 60px; margin-top: 6px; padding: 12px; border: 1px solid #b7c5de18; border-radius: 9px; background: #ffffff03; text-align: left; }
.companion-menu-item > span { color: #eed6a5; font-size: 12px; }
.companion-menu-item small { color: #94a6c0; font-size: 10px; line-height: 1.6; }
.companion-menu-item:hover { background: #d8b77510; border-color: #d8b77566; }
button:focus-visible { outline: 2px solid #f0d69b; outline-offset: 3px; }
@media (min-width: 1200px) and (min-height: 640px) {
  .reading-companion:not(.is-compact) { position: fixed; top: 50%; right: clamp(16px, 2vw, 32px); flex-direction: column; justify-content: initial; gap: 0; width: 176px; height: auto; padding: 0; border: 0; background: transparent; transform: translateY(calc(-50% + var(--pet-offset, 0px))); }
  .reading-companion:not(.is-compact) .companion-mini-copy { display: none; }
  .reading-companion:not(.is-compact) .companion-heading { display: flex; justify-content: space-between; align-items: center; width: 100%; min-height: 24px; padding: 0 4px; margin-bottom: 10px; }
  .companion-heading > span { display: inline-flex; align-items: center; gap: 6px; font-size: 10px; letter-spacing: 1px; color: #9caac0; }
  .companion-heading i { width: 4px; height: 4px; border-radius: 50%; background: #e4c583; box-shadow: 0 0 7px #e4c58344; }
  .reading-companion:not(.is-compact) .companion-bubble { display: block; width: 100%; min-height: 56px; margin: 0 0 12px; padding: 11px 12px; border: 1px solid #d6b57526; border-radius: 12px 12px 4px 12px; background: linear-gradient(135deg, #1e3044e6, #142136e6); color: #adbbd0; font-size: 11px; line-height: 1.7; box-shadow: 0 6px 20px #00000010; }
  .companion-bubble.is-speaking { color: #f0d9a7; border-color: #d6b57555; }
  .reading-companion:not(.is-compact) .companion-sprite { width: 164px; height: 177.667px; border-radius: 24px; cursor: grab; touch-action: none; }
  .reading-companion.is-dragging .companion-sprite { cursor: grabbing; }
  .reading-companion:not(.is-compact) .companion-name { display: block; margin-top: 5px; color: #f0d6a2; font-size: 13px; letter-spacing: 0.5px; }
  .companion-name > span { display: block; margin-top: 4px; color: #8697af; font-size: 10px; letter-spacing: 1px; text-align: center; }
  .reading-companion:not(.is-compact) .companion-actions { display: flex; gap: 5px; margin-top: 13px; }
  .companion-actions button { min-width: 48px; padding: 6px 9px; border: 1px solid #c9ac7529; border-radius: 20px; background: #d8b77508; color: #b7c3d3; font-size: 10px; }
  .companion-actions button:hover { border-color: #e4c58388; color: #f3d69c; background: #d8b77516; }
  .companion-actions .companion-settings-button { color: #f0d69b; border-color: #d8b77577; background: #d8b77512; }
  .reading-companion:not(.is-compact) .companion-hint { display: block; margin-top: 9px; color: #697c96; font-size: 9px; }
  .reading-companion:not(.is-compact) .companion-menu { top: 50%; right: calc(100% + 14px); width: 260px; max-height: calc(100dvh - 80px); transform: translateY(-50%); }
}
</style>
