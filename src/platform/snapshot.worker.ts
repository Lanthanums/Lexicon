import { chooseSnapshot } from '../lib/state'

self.onmessage = ({ data }: MessageEvent<Parameters<typeof chooseSnapshot>>) => {
  self.postMessage(chooseSnapshot(...data))
}
