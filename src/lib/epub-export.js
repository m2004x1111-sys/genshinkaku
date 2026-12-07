// Keep completed chapters when a request fails, wait for all in-flight requests,
// and retry only the failed chapters before declaring a whole-book failure.
export async function collectEpubParagraphs(entries, load, { onProgress, concurrency = 2 } = {}) {
  if (!entries.length) throw new Error('目录中没有可导出的章节')
  const paragraphs = new Map()
  let completed = 0
  async function attempt(list) {
    const failed = []
    let next = 0
    async function run() {
      while (next < list.length) {
        const entry = list[next++]
        try {
          const content = await load(entry)
          if (!Array.isArray(content) || !content.some(p => typeof p === 'string' && p.trim())) throw new Error('未抓取到正文')
          paragraphs.set(entry.episodeId, content)
          onProgress?.({ completed: ++completed, total: entries.length, entry })
        } catch (error) { failed.push({ entry, error }) }
      }
    }
    await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), list.length) }, run))
    return failed
  }
  let failed = await attempt(entries)
  if (failed.length) failed = await attempt(failed.map(item => item.entry))
  if (failed.length) {
    const { entry, error } = failed[0]
    throw new Error(`${failed.length}/${entries.length} 话正文获取失败（${entry.title || entry.episodeId}）：${error.message}。已获取的正文会保留在缓存中，可以重试。`)
  }
  return paragraphs
}
