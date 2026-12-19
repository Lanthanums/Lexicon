import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { toast } from 'sonner'
import { showNotice } from '../src/components/ui/actionNotice'
import { createEntrySession } from '../src/sections/entrySession'

interface Captured {
  action: { onClick: () => void }
  onDismiss: () => void
  onAutoClose: () => void
}

test('a retained notice cannot invoke a dismissed, expired, consumed or invalidated action', t => {
  const history: Captured[] = []
  t.mock.method(toast, 'success', (_message: string, item: Captured) => history.push(item))
  const dismiss = t.mock.method(toast, 'dismiss', () => undefined)
  const library = new AbortController()
  const run = mock.fn()
  const show = () => showNotice(library.signal, 'success', '已保存', { action: { label: '撤销', onClick: run } })
  show()
  history[0].onDismiss()
  show()
  history[1].onAutoClose()
  show()?.()
  show()
  history[3].action.onClick()
  show()
  library.abort()
  show()
  assert.equal(history.length, 5)
  for (const notice of history) notice.action.onClick()
  assert.equal(run.mock.callCount(), 1)
  assert.deepEqual(dismiss.mock.calls.map(call => call.arguments[0]), [3, 5])
})

test('stale entry completions cannot cancel the newest library’s locate notice', t => {
  const history: Captured[] = []
  t.mock.method(toast, 'info', (_message: string, item: Captured) => history.push(item))
  const dismiss = t.mock.method(toast, 'dismiss', () => undefined)
  const session = createEntrySession()
  const old = new AbortController()
  const current = new AbortController()
  const locate = mock.fn()
  const options = { action: { label: '查看', onClick: locate } }
  session.notify(old.signal, 'info', 'first', options)
  session.notify(old.signal, 'info', 'second', options)
  old.abort()
  session.notify(current.signal, 'info', 'new', options)
  session.notify(old.signal, 'info', 'late', options)
  assert.deepEqual(dismiss.mock.calls.map(call => call.arguments[0]), [1, 2])
  assert.equal(history.length, 3)
  for (const notice of history) notice.action.onClick()
  assert.equal(locate.mock.callCount(), 1)
})
