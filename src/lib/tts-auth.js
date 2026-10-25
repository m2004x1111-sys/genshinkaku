/*!
 * SPDX-License-Identifier: LGPL-3.0-only
 * Sec-MS-GEC v2 adapted from edge-tts by rany and HarryXiaoCN:
 * https://github.com/rany2/edge-tts/blob/5f9b7e4/src/edge_tts/drm.py
 * https://github.com/rany2/edge-tts/pull/492
 * Upstream license: https://github.com/rany2/edge-tts/blob/5f9b7e4/LICENSE
 * JavaScript adaptation, 2026. Uses only browser/Node built-ins.
 */
import { EDGE_TTS_TOKEN } from './config.js'

export const SEC_MS_GEC_VERSION = '2-143.0.3650.75'

// This string is protocol input, including its exact punctuation and spacing.
const HASH_PREFIX = 'Copyright (C) Microsoft Corporation. All rights reserved.'
const SHA_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]
const SHA_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]
const rotateRight = (value, bits) => (value >>> bits) | (value << (32 - bits))
const rotate16 = (value) => ((value << 16) | (value >>> 16)) >>> 0
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()

// Synchronous SHA-256 keeps the same API in browsers and Node 20, with no
// dependency on Node crypto or the browser's secure-context-only SubtleCrypto.
function sha256(data) {
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  const bitLength = data.length * 8
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000))
  view.setUint32(padded.length - 4, bitLength >>> 0)
  const state = SHA_INITIAL.slice()
  const words = new Uint32Array(64)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i++) {
      const x = words[i - 15]
      const y = words[i - 2]
      const s0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3)
      const s1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10)
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, h] = state
    for (let i = 0; i < 64; i++) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)
      const choose = (e & f) ^ (~e & g)
      const t1 = (h + sum1 + choose + SHA_CONSTANTS[i] + words[i]) >>> 0
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)
      const majority = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (sum0 + majority) >>> 0
      h = g; g = f; f = e; e = (d + t1) >>> 0
      d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    const working = [a, b, c, d, e, f, g, h]
    for (let i = 0; i < 8; i++) state[i] = (state[i] + working[i]) >>> 0
  }
  const result = new Uint8Array(32)
  const resultView = new DataView(result.buffer)
  for (let i = 0; i < 8; i++) resultView.setUint32(i * 4, state[i])
  return result
}

function cs64(data, digest) {
  const padded = new Uint8Array(Math.ceil(data.length / 8) * 8)
  padded.set(data)
  const words = new DataView(padded.buffer)
  const key = new DataView(digest.buffer, digest.byteOffset, digest.byteLength)
  const a = key.getUint32(0, true) | 1
  const b = key.getUint32(4, true) | 1
  let swapAcc = 0
  let swapLast = 0
  let state = 0
  let acc = 0
  for (let offset = 0; offset < padded.length; offset += 8) {
    const x = words.getUint32(offset, true)
    const y = words.getUint32(offset + 4, true)
    let t = (Math.imul(rotate16(x), 0xef0569fb) + Math.imul(x, a)) >>> 0
    let q = Math.imul(rotate16(t), 0x76f50f34) >>> 0
    q = (Math.imul(rotate16(q), 0xc3efea97) + q) >>> 0
    swapAcc = (swapAcc + q) >>> 0
    t = (Math.imul(rotate16(y), 0xc31713db) + Math.imul(y, b)) >>> 0
    q = Math.imul(rotate16(t), 0x1881ce3c) >>> 0
    swapLast = (Math.imul(rotate16(q), 0x35bd1ec9) + q) >>> 0
    swapAcc = (swapAcc + swapLast) >>> 0

    // imul preserves low 32-bit products that ordinary JS multiplication loses.
    state = Math.imul((state + x) >>> 0, a) >>> 0
    for (const factor of [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83]) {
      state = Math.imul(rotate16(state), factor) >>> 0
    }
    t = Math.imul((y + state) >>> 0, b) >>> 0
    t = Math.imul(rotate16(t), 0xa27416f5) >>> 0
    t = Math.imul(rotate16(t), 0xd38396ff) >>> 0
    t = Math.imul(rotate16(t), 0x7c932b89) >>> 0
    acc = (acc + state) >>> 0
    state = Math.imul(rotate16(t), 0xbfa49f69) >>> 0
    acc = (acc + state) >>> 0
  }
  const result = new Uint8Array(8)
  const view = new DataView(result.buffer)
  view.setUint32(0, (swapLast ^ state) >>> 0, true)
  view.setUint32(4, (swapAcc ^ acc) >>> 0, true)
  return result
}

export function generateSecMsGec(nowMs = Date.now()) {
  let seconds = BigInt(Math.floor(nowMs / 1000)) + 11644473600n
  seconds -= seconds % 300n
  const ticks = seconds * 10000000n
  const data = new TextEncoder().encode(`${HASH_PREFIX}${ticks}${EDGE_TTS_TOKEN}`)
  const digest = sha256(data)
  return `${hex(cs64(data, digest))}-${hex(digest)}`
}
