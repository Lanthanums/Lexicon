import { chooseSnapshot } from '../lib/state'

self.onmessage = ({data}) => self.postMessage(chooseSnapshot(data.mirror, data.disk))
