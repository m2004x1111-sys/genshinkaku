import { Kakuyomu } from './kakuyomu.js'
import { parseNovelInput } from './novel-url.js'
import { fetchNarouWork, fetchNarouEpisode } from './narou.js'
import { novelParagraphsToText } from './novel-html.js'

export const Novel = {
  parseInput: parseNovelInput,
  walk: Kakuyomu.walk,
  paragraphsToText: novelParagraphsToText,
  async fetchWork(request, options) {
    if (request.source === 'narou') return fetchNarouWork(request.workId, options)
    const work = await Kakuyomu.fetchWork(request.workId, options)
    return { ...work, meta: { ...work.meta, source: 'kakuyomu', sourceName: 'カクヨム', sourceUrl: Kakuyomu.WORK_URL(request.workId) } }
  },
  fetchEpisode(entry, options) {
    return entry.source === 'narou' ? fetchNarouEpisode(entry, options) : Kakuyomu.fetchEpisode(entry.workId, entry.episodeId, options)
  },
}
