<script setup>
import { onMounted, ref } from 'vue'
import { GEMINI_DEFAULTS, GEMINI_VOICES } from '../lib/gemini-tts.js'

const provider = defineModel('provider', { type: String })
const gemini = defineModel('gemini', { type: Object })
const relayBase = defineModel('relayBase', { type: String })
const proxyIndex = defineModel('proxyIndex', { type: String })
const proxyCustom = defineModel('proxyCustom', { type: String })

defineProps({
  proxyOptions: { type: Array, required: true },
  proxyTestResult: { type: String, default: '' },
  previewBusy: Boolean,
  previewStatus: { type: String, default: '' },
  previewUrl: { type: String, default: '' },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'save', 'use-official', 'preview', 'stop-preview', 'test-proxy', 'clear-cache'])
const dialog = ref(null)
const previewAudio = ref(null)

onMounted(() => dialog.value.showModal())

defineExpose({
  playPreview: () => previewAudio.value?.play(),
  pausePreview: () => previewAudio.value?.pause(),
})
</script>

<template>
  <dialog ref="dialog" class="settings-dialog" aria-labelledby="settings-title" @cancel.prevent="emit('close')">
    <form class="settings-form" @submit.prevent="emit('save')">
      <header class="settings-heading">
        <h2 id="settings-title">API 与连接设置</h2>
        <button class="control quiet icon-control" type="button" aria-label="关闭设置" @click="emit('close')">×</button>
      </header>
      <div class="settings-fields">
        <label class="field">语音服务
          <select v-model="provider" class="text-input" autofocus>
            <option value="edge">Microsoft Edge</option>
            <option value="gemini">Gemini</option>
          </select>
        </label>

        <section v-if="provider === 'gemini'" class="gemini-fields" aria-labelledby="gemini-title">
          <div class="setting-actions">
            <h3 id="gemini-title">Gemini 语音</h3>
            <button class="control" type="button" @click="emit('use-official')">使用 Google 官方</button>
          </div>
          <label class="field">API Key
            <input v-model.trim="gemini.apiKey" class="text-input" type="password" autocomplete="off" spellcheck="false" />
            <span class="field-hint">仅在本次浏览器会话保存，发送至所填的 API 地址。</span>
          </label>
          <label class="field">API 地址
            <input v-model.trim="gemini.baseUrl" class="text-input" type="text" inputmode="url" spellcheck="false" :placeholder="GEMINI_DEFAULTS.baseUrl" />
            <span class="field-hint">可填写 Google 官方地址或兼容 Gemini API 的 HTTPS 地址。</span>
          </label>
          <div class="setting-columns">
            <label class="field">模型
              <input v-model.trim="gemini.model" class="text-input" list="gemini-models" spellcheck="false" :placeholder="GEMINI_DEFAULTS.model" />
              <datalist id="gemini-models">
                <option value="gemini-3.8-flash-tts" />
                <option value="gemini-3.8-flash-lite-tts" />
                <option value="gemini-3.1-flash-tts-preview" />
                <option value="gemini-2.5-flash-preview-tts" />
              </datalist>
            </label>
            <label class="field">接口格式
              <select v-model="gemini.format" class="text-input">
                <option value="modern">新版 TTS（Gemini 3.8）</option>
                <option value="classic">经典格式（3.1 / 2.5 / 兼容中转）</option>
              </select>
            </label>
          </div>
          <label class="field">播放声线
            <select v-model="gemini.voice" class="text-input">
              <option v-for="option in GEMINI_VOICES" :key="option.value" :value="option.value">{{ option.text }}</option>
            </select>
          </label>
          <label class="field">朗读风格（选填）
            <input v-model="gemini.style" class="text-input" maxlength="500" placeholder="例如：温柔、平静的语气" />
          </label>
          <div class="setting-actions">
            <button class="control" type="button" :disabled="previewBusy" @click="emit('preview')">{{ previewBusy ? '正在生成试听…' : '试听声线' }}</button>
            <button v-if="previewBusy" class="control" type="button" @click="emit('stop-preview')">停止试听</button>
          </div>
          <p v-if="previewStatus" class="field-hint" role="status">{{ previewStatus }}</p>
          <audio v-if="previewUrl" ref="previewAudio" :src="previewUrl" controls aria-label="声线试听" />
        </section>

        <details class="connection-fields">
          <summary>小说抓取与 Edge 中转</summary>
          <div class="connection-inner">
            <label class="field">中转后端地址
              <input v-model="relayBase" class="text-input" type="text" inputmode="url" spellcheck="false" />
              <span class="field-hint">留空使用与网页同源的中转服务。</span>
            </label>
            <label class="field">CORS 代理
              <select v-model="proxyIndex" class="text-input">
                <option v-for="option in proxyOptions" :key="option.value" :value="option.value">{{ option.text }}</option>
              </select>
            </label>
            <label v-if="proxyIndex === 'custom'" class="field">自定义代理模板
              <input v-model="proxyCustom" class="text-input" type="text" inputmode="url" spellcheck="false" placeholder="https://代理地址/?url={url}" />
            </label>
            <div class="setting-actions">
              <button class="control" type="button" @click="emit('test-proxy')">测试代理</button>
              <button class="control" type="button" @click="emit('clear-cache')">清除本地缓存</button>
            </div>
            <p v-if="proxyTestResult" class="field-hint" role="status">{{ proxyTestResult }}</p>
          </div>
        </details>
      </div>
      <footer class="settings-footer">
        <p v-if="error" class="field-error" role="alert">{{ error }}</p>
        <div class="setting-actions">
          <button class="control" type="button" @click="emit('close')">取消</button>
          <button class="control primary" type="submit">保存设置</button>
        </div>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.settings-dialog {
  width: min(610px, calc(100vw - 24px));
  max-width: none;
  max-height: min(760px, calc(100dvh - 24px));
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 15px 50px #20141f35;
}
.settings-dialog::backdrop { background: #21192382; }
.settings-form { display: flex; flex-direction: column; max-height: min(758px, calc(100dvh - 26px)); }
.settings-heading, .settings-footer { flex: 0 0 auto; padding: 10px clamp(12px, 4vw, 24px); }
.settings-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; border-bottom: 1px solid var(--line); }
h2 { font-size: 20px; }
h3 { font-size: 16px; }
.settings-fields {
  display: grid;
  gap: 17px;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 18px clamp(12px, 4vw, 24px);
}
.gemini-fields, .connection-inner { display: grid; gap: 13px; }
.gemini-fields { padding-block: 14px; border-block: 1px solid var(--line); }
.setting-columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.setting-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.gemini-fields .setting-actions:first-child { justify-content: space-between; }
.gemini-fields audio { width: 100%; max-width: 100%; }
.connection-fields { border: 1px solid var(--line); border-radius: 10px; }
.connection-fields summary { padding: 12px; cursor: pointer; color: var(--accent); }
.connection-inner { padding: 3px 12px 12px; }
.settings-footer { border-top: 1px solid var(--line); }
.settings-footer .setting-actions { justify-content: end; }
.settings-footer .field-error { margin-bottom: 8px; font-size: 14px; }
@media (max-width: 405px) {
  .setting-columns { grid-template-columns: minmax(0, 1fr); }
}
</style>
