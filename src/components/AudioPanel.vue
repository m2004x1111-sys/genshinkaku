<script setup>
import ReaderSheet from './ReaderSheet.vue'
import { CONFIG } from '../lib/config.js'
import { GEMINI_VOICES } from '../lib/gemini-tts.js'

const provider = defineModel('provider', { type: String })
const voice = defineModel('voice', { type: String })
const geminiVoice = defineModel('geminiVoice', { type: String })
const rate = defineModel('rate', { type: String })
const pitch = defineModel('pitch', { type: String })
const playbackRate = defineModel('playbackRate', { type: String })
const volume = defineModel('volume', { type: Number })
const autoNext = defineModel('autoNext', { type: Boolean })
const saveAudio = defineModel('saveAudio', { type: Boolean })
defineProps({ format: { type: String, required: true } })
defineEmits(['close'])

const playbackRates = ['0.5', '0.75', '1', '1.25', '1.5', '2']
</script>

<template>
  <ReaderSheet title="声音与播放" @close="$emit('close')">
    <div class="audio-fields">
      <label class="field">语音服务
        <select v-model="provider" class="text-input">
          <option value="edge">Microsoft Edge</option>
          <option value="gemini">Gemini</option>
        </select>
      </label>
      <label v-if="provider === 'gemini'" class="field">Gemini 声线
        <select v-model="geminiVoice" class="text-input">
          <option v-for="option in GEMINI_VOICES" :key="option.value" :value="option.value">{{ option.text }}</option>
        </select>
      </label>
      <template v-else>
        <label class="field">发音人
          <select v-model="voice" class="text-input">
            <option value="nanami">Nanami（女声）</option>
            <option value="keita">Keita（男声）</option>
          </select>
        </label>
        <label class="field">语速
          <select v-model="rate" class="text-input">
            <option v-for="choice in CONFIG.RATES" :key="choice" :value="choice">{{ choice }}</option>
          </select>
        </label>
        <label class="field">音调
          <select v-model="pitch" class="text-input">
            <option v-for="choice in CONFIG.PITCHES" :key="choice" :value="choice">{{ choice }}</option>
          </select>
        </label>
      </template>
      <label class="field">播放倍速
        <select v-model="playbackRate" class="text-input">
          <option v-for="choice in playbackRates" :key="choice" :value="choice">{{ choice }}×</option>
        </select>
      </label>
      <label class="field volume-field">
        <span>音量 <span class="field-hint">{{ Math.round(volume * 100) }}%</span></span>
        <input v-model.number="volume" type="range" min="0" max="1" step="0.05" aria-label="音量" />
      </label>
      <label class="check-field"><input v-model="autoNext" type="checkbox" />自动下一话</label>
      <label class="check-field"><input v-model="saveAudio" type="checkbox" />保存 {{ format }}</label>
    </div>
  </ReaderSheet>
</template>

<style scoped>
.audio-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 166px), 1fr)); gap: 10px 14px; }
.volume-field span { display: flex; justify-content: space-between; gap: 6px; }
.volume-field input { width: 100%; min-height: 44px; accent-color: var(--accent); }
.check-field { display: flex; align-items: center; gap: 9px; min-height: 44px; font-size: 14px; cursor: pointer; }
.check-field input { width: 17px; height: 17px; margin: 0; accent-color: var(--accent); }
@media (max-width: 480px) {
  .audio-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
