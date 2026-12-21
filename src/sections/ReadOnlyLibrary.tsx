import { useMemo, useState } from 'react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { LibraryCopies } from '@/components/LibraryCopies'
import { Button } from '@/components/ui/button'
import { BookOpen, Download, FolderOpen, RotateCcw } from '@/components/ui/icons'
import { Input } from '@/components/ui/input'
import { isDesktop, openDesktopDataFolder } from '@/platform/desktop'
import { downloadBackup, type LibraryBootstrap, type ProtectedLibrary } from '@/platform/librarySnapshots'
import type { LibrarySnapshot } from '@/types'

const warning = {
  'desktop-unavailable': '未能读取桌面备份。下方是浏览器副本。',
  'browser-unavailable': '未能读取浏览器副本。下方是桌面备份。',
  'desktop-invalid': '桌面备份未通过校验。下方是浏览器副本。',
  'browser-invalid': '浏览器副本未通过校验。下方是桌面备份。',
  conflict: '两份词库的保存版本相同，但内容不同。请对照后选择要使用的词库。',
  unreadable: '未能读取词库。请先重试，或检查之前的备份。',
}

function Preview({ state }: { state: LibrarySnapshot }) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(30)
  const words = useMemo(() => Object.values(state.words), [state])
  const needle = query.trim().toLowerCase()
  const matches = useMemo(() => needle ? words.filter(word =>
    word.text.toLowerCase().includes(needle) || word.gloss.toLowerCase().includes(needle)) : words, [needle, words])
  return (
    <section className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>词库预览 · {words.length} 词</h2>
        <Button variant="outline" size="sm" onClick={() => downloadBackup(state, 'portable')}><Download />导出普通备份</Button>
      </div>
      <p className="text-sm text-muted-foreground">普通备份不含服务配置和密钥。</p>
      {!!words.length && (
        <Input aria-label="搜索只读词库" placeholder="搜索单词或释义" value={query}
          onChange={event => { setQuery(event.target.value); setLimit(30) }} />
      )}
      <ul className="min-w-0 divide-y">
        {matches.slice(0, limit).map(word => (
          <li key={word.id} className="grid gap-1 py-3 [overflow-wrap:anywhere] sm:grid-cols-[2fr_3fr]">
            <strong className="font-word text-lg">{word.text}</strong><span>{word.gloss}</span>
          </li>
        ))}
      </ul>
      {needle && !matches.length && <p className="text-muted-foreground">没有匹配的词条</p>}
      {matches.length > limit && <Button variant="outline" onClick={() => setLimit(limit + 30)}>显示更多</Button>}
    </section>
  )
}

function OriginalActions({ library, selected, busy, resume }: {
  library: ProtectedLibrary
  selected?: string
  busy: boolean
  resume: () => void
}) {
  const empty = library.readIssue === 'unreadable'
  return (
    <div className="flex flex-wrap items-center gap-2">
      {library.preserve && (!library.alternative || selected) && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" disabled={busy}>{empty ? '保留原件并打开空词库' : '保留原件并继续编辑'}</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{empty ? '另存原件后打开空词库？' : selected ? '使用' + selected + '？' : '使用当前预览的词库？'}</AlertDialogTitle>
              <AlertDialogDescription>
                原件将单独保存在{isDesktop() ? '数据文件夹的 backups 目录' : '本机浏览器'}中，可能含有服务密钥。
                {empty ? '随后空词库会替换当前存档，你可以在设置中导入备份。' : '随后自动保存会用预览中的内容替换当前存档。'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={resume}>确认保留并继续</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {library.exportOriginal && (
        <AlertDialog>
          <AlertDialogTrigger asChild><Button variant="ghost">另存浏览器原件</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>另存浏览器原件？</AlertDialogTitle>
              <AlertDialogDescription>原始文件可能已损坏，且可能包含明文密钥，仅供本人恢复时使用。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={library.exportOriginal}>确认另存原件</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  )
}

// This screen runs before a personal session exists. It cannot edit, autosave,
// start a study job, contact a dictionary or open the writable settings panel.
export default function ReadOnlyLibrary({ library, onContinue }: {
  library: ProtectedLibrary
  onContinue: (ready: LibraryBootstrap) => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [choice, setChoice] = useState<'mirror' | 'disk'>()
  const empty = library.readIssue === 'unreadable'
  const copies = useMemo(() => library.alternative ? { mirror: library.state, disk: library.alternative } : null, [library])
  const preview = copies ? choice && copies[choice] : !empty && library.state
  const selected = choice && (choice === 'mirror' ? '浏览器副本' : '桌面副本')
  async function resume() {
    if (!library.preserve || busy) return
    setBusy(true)
    setError('')
    try { onContinue(await library.preserve(choice)) }
    catch {
      setError('原件已变化或未能完整保存。请检查存储空间和文件权限，再重新读取。')
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto grid max-w-2xl gap-8 px-5 py-8 sm:py-16">
      <header className="flex items-center gap-2 font-semibold"><BookOpen />Lexicon</header>
      <section className="grid min-w-0 gap-4 rounded-2xl bg-muted p-5">
        <h1>词库已进入只读模式</h1>
        <p role="status" className="text-sm leading-6">{warning[library.readIssue]}自动保存已暂停，原件不会被覆盖。</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => window.location.reload()}><RotateCcw />重新读取</Button>
          {isDesktop() && <Button variant="ghost" onClick={async () => {
            if (!await openDesktopDataFolder()) setError('无法打开数据文件夹。')
          }}><FolderOpen />打开数据文件夹</Button>}
        </div>
        {!library.preserve && <p className="text-sm text-muted-foreground">有原件暂时无法访问。恢复访问后请重新读取。</p>}
        {error && <p role="alert" className="text-sm">{error}</p>}
      </section>
      {copies && <LibraryCopies copies={copies} action="查看" onChoose={setChoice} />}
      {copies && choice && <p role="status" className="font-medium">正在查看{selected}</p>}
      <OriginalActions library={library} selected={selected} busy={busy} resume={resume} />
      {preview && <Preview key={choice} state={preview} />}
    </main>
  )
}
