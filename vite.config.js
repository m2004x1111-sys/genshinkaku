import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Windows 文件复制/重命名可能暂时锁定图片，轮询避免原生监听 EBUSY 退出。
    watch: process.platform === 'win32' ? {
      usePolling: true,
      interval: 500,
      binaryInterval: 1000,
      awaitWriteFinish: { stabilityThreshold: 1000, pollInterval: 100 },
    } : undefined,
  },
})
