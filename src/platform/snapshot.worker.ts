import { chooseSnapshot } from './decodeSnapshot'

self.onmessage = ({data}) => self.postMessage(chooseSnapshot(data.mirror, data.disk))
