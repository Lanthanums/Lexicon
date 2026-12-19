import { isComposing } from '@/components/ui/keyboard'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { flushSync } from 'react-dom'
import type { GroupRef } from '@/types'
import { createManagementSearch, managementPage, type ManagementView } from '@/lib/managementView'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import PageControls from './PageControls'

function Highlight({ text, needle }: { text: string; needle: string }) {
  if (!needle) return <>{text}</>
  const lower = text.toLocaleLowerCase(),
    parts: ReactNode[] = []
  let from = 0
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
    parts.push(
      text.slice(from, at),
      <mark key={at} className="search-match">
        {text.slice(at, at + needle.length)}
      </mark>,
    )
    from = at + needle.length
  }
  return parts.length ? (
    <>
      {parts}
      {text.slice(from)}
    </>
  ) : (
    <>{text}</>
  )
}

function excerpt(text: string, needle: string) {
  const at = text.toLocaleLowerCase().indexOf(needle)
  if (at > 80) return '…' + text.slice(at - 35, at + 110)
  return text.slice(0, 145) + (text.length > 145 ? '…' : '')
}

// Keep keystrokes and result pagination local to the dialog. The library
// behind it can contain hundreds of measured cards and stays mounted.
export default function LibrarySearch({
  open,
  onClose,
  onCloseAutoFocus,
  model,
  locateWord,
}: {
  open: boolean
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
  model: ManagementView
  locateWord: (id: string, group?: GroupRef) => void
}) {
  const [query, setQuery] = useState('')
  const [resultPage, setResultPage] = useState(0)
  const searchInput = useRef<HTMLInputElement>(null)
  const searchList = useRef<HTMLDivElement>(null)
  // Release the index after the exit fade, keeping the last query for reopening.
  const [exited, setExited] = useState(true)
  const [settled, setSettled] = useState('')
  useEffect(() => {
    if (!open || query === settled) return
    const timer = setTimeout(() => setSettled(query), 150)
    return () => clearTimeout(timer)
  }, [open, query, settled])
  const pending = settled !== query
  const hasQuery = (open || !exited) && !!settled.trim()
  const search = useMemo(() => (hasQuery ? createManagementSearch(model) : null), [model, hasQuery])
  const { needle, words: results } = useMemo(
    () => (search && !pending ? search(settled) : { needle: '', words: [] }),
    [search, settled, pending],
  )
  const matches = managementPage(results, resultPage)
  // A closed dialog releases its index. Only a completed search can invalidate a saved page.
  if (hasQuery && !pending && matches.page !== resultPage) setResultPage(matches.page)
  function searchKeys(event: ReactKeyboardEvent) {
    if (isComposing(event.nativeEvent)) return
    if (pending && (event.key === 'Enter' || event.key === 'ArrowDown')) {
      event.preventDefault()
      flushSync(() => setSettled(query))
    }
    const items = [...(searchList.current?.querySelectorAll<HTMLButtonElement>('[data-search-result]') ?? [])]
    if (!items.length) return
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'Enter' && index < 0) {
      event.preventDefault()
      items[0].click()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (event.key === 'ArrowUp' && index <= 0) {
      searchInput.current?.focus()
      return
    }
    items[Math.min(items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))].focus()
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        className="library-search flex min-w-0 flex-col overflow-hidden sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          setExited(true)
          onCloseAutoFocus(event)
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          setExited(false)
          searchInput.current?.focus()
          searchInput.current?.select()
        }}
      >
        <DialogHeader>
          <DialogTitle>搜索词库</DialogTitle>
          <DialogDescription className="sr-only">
            搜索组名、英文单词或释义。↑↓ 选择，回车定位。
          </DialogDescription>
        </DialogHeader>
        <Input
          ref={searchInput}
          aria-label="搜索关键词"
          placeholder="单词、释义或组名"
          value={query}
          onKeyDown={searchKeys}
          onChange={(event) => {
            setQuery(event.target.value)
            setResultPage(0)
          }}
        />
        {results.length > 0 && (
          <p className="text-sm text-muted-foreground" role="status">
            找到 {results.length} 个单词
          </p>
        )}
        {needle && (
          <div ref={searchList} className="search-results" onKeyDown={searchKeys}>
            {!results.length ? (
              <p className="py-8 text-center text-sm text-muted-foreground">没有找到匹配单词。</p>
            ) : (
              <ul className="space-y-1">
                {matches.items.map((word) => {
                  const groups = model.relations[word.id]
                  const matching = groups.find((group) => group.name.toLocaleLowerCase().includes(needle))
                  const groupText = groups.map((group) => group.name).join(' · ')
                  const groupOnly =
                    matching &&
                    ![word.text, word.gloss].some((value) => value.toLocaleLowerCase().includes(needle))
                  return (
                    <li key={word.id}>
                      <button
                        data-search-result
                        className="w-full min-w-0 text-left"
                        onClick={() => locateWord(word.id, matching)}
                      >
                        <span className="font-word text-lg">
                          <Highlight text={word.text} needle={needle} />
                        </span>
                        <span className="mt-1 block break-words font-word text-sm text-muted-foreground">
                          <Highlight text={excerpt(word.gloss, needle)} needle={needle} />
                        </span>
                        {groups.length > 0 && (
                          <span className="mt-1 block break-words text-sm text-muted-foreground">
                            {groupOnly ? <Highlight text={groupText} needle={needle} /> : groupText}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
        <PageControls
          page={matches.page}
          pages={matches.pages}
          onChange={(next) => {
            setResultPage(next)
            searchList.current?.scrollTo(0, 0)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
