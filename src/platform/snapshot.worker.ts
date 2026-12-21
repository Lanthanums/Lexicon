import { chooseSnapshot } from '../lib/state'

self.onmessage = ({ data }: MessageEvent<Parameters<typeof chooseSnapshot>>) => {
  // A completed negative result must be distinct from an empty message.
  self.postMessage(chooseSnapshot(...data) ?? 'unreadable')
}
