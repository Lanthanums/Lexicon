import { clusterWords, type ReclusterRequest } from '../lib/similarity'

self.onmessage = (event: MessageEvent<ReclusterRequest>) => {
  const { words, threshold, locked } = event.data
  self.postMessage(clusterWords(words, threshold, locked))
}
