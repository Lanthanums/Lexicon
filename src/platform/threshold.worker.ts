import { suggestThreshold, type ThresholdRequest } from '../lib/learn'

self.onmessage = (event: MessageEvent<ThresholdRequest>) => {
  const { words, threshold } = event.data
  self.postMessage(suggestThreshold(words, threshold))
}
