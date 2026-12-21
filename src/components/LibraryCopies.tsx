import { memo } from 'react'
import type { LibrarySnapshot } from '@/types'
import { downloadBackup } from '@/platform/librarySnapshots'
import { Button } from './ui/button'

const sections = {
  words: '词条', groups: '形近组', synonymSets: '近义组', customSets: '自定义组',
  stats: '复习记录', settings: '设置', learning: '归组建议', activity: '每日记录', relationArchive: '关系归档',
} satisfies Record<keyof LibrarySnapshot, string>

type Source = 'mirror' | 'disk'
const labels = { mirror: '浏览器副本', disk: '桌面副本' }
type Copies = Record<Source, LibrarySnapshot>

function sampleWord({ mirror, disk }: Copies) {
  for (const id of Object.keys(mirror.words)) {
    if (JSON.stringify(mirror.words[id]) !== JSON.stringify(disk.words[id])) return id
  }
  return Object.keys(disk.words).find(id => !mirror.words[id])
}

// Show which sections differ, without rendering provider names, URLs or keys.
export const LibraryCopies = memo(function LibraryCopies({ copies, action, onChoose }: {
  copies: Copies
  action: '恢复' | '查看'
  onChoose: (source: Source) => void
}) {
  const keys = Object.keys(sections) as (keyof LibrarySnapshot)[]
  const changes = keys.filter(key => JSON.stringify(copies.mirror[key]) !== JSON.stringify(copies.disk[key]))
  const sample = sampleWord(copies)
  return (
    <div className="grid min-w-0 gap-3">
      <p className="text-sm text-muted-foreground">差异涉及{changes.map(key => sections[key]).join('、')}</p>
      {(['mirror', 'disk'] as const).map(source => {
        const library = copies[source]
        const word = sample && library.words[sample]
        const label = labels[source]
        return (
          <div key={source} className="grid min-w-0 gap-2 rounded-xl bg-muted p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <strong className="font-medium">{label}</strong>
              <span className="text-muted-foreground">{Object.keys(library.words).length} 词 · {Object.keys(library.stats).length} 词有记录</span>
            </div>
            {sample && <p className="line-clamp-2 [overflow-wrap:anywhere]">{word ? word.text + ' · ' + word.gloss : '未收录此词'}</p>}
            <div className="flex flex-wrap justify-end gap-1">
              <Button size="sm" variant="ghost" aria-label={'导出' + label} onClick={() => downloadBackup(library, 'portable')}>导出</Button>
              <Button size="sm" onClick={() => onChoose(source)}>{action}{label}</Button>
            </div>
          </div>
        )
      })}
      <p className="text-xs text-muted-foreground">此处导出不含服务配置和密钥。</p>
    </div>
  )
})
