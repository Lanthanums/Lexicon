import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react'
import { MoreH, ChevronLeft, Check, Sun, Settings, Database, HelpCircle } from '@/components/ui/icons'
import { getAppearance, setAppearance, subscribeAppearance } from '@/platform/preferences'
import { APPEARANCE_CHOICES, SETTINGS, type SettingsSection } from './navigation'
import { toast } from 'sonner'

type Point = { x: number; y: number }
const OPEN_MS = 160
const CLOSE_MS = 280

// Intersect the two rays from the last point on the parent with the pointer's x.
function inCorridor(origin: Point, p: Point, panel: DOMRect) {
  const edge = origin.x >= panel.right ? panel.right : panel.left
  const t = (p.x - origin.x) / (edge - origin.x)
  return t >= 0 && t <= 1 && p.y >= origin.y + t * (panel.top - origin.y)
    && p.y <= origin.y + t * (panel.bottom - origin.y)
}

export default function QuickMenu({ onSettings, onGuide }: {
  onSettings: (section: SettingsSection) => void
  onGuide: () => void
}) {
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearance)
  const [open, setOpen] = useState(false)
  const [branch, setBranch] = useState(-1)
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const origin = useRef<Point | null>(null)
  const pending = useRef<number | null>(null)
  const items = [
    { label: '外观', icon: Sun, children: APPEARANCE_CHOICES.map(({ value, label }) => ({
      label, checked: appearance === value,
      action: () => { if (!setAppearance(value)) toast.error('外观设置未保存') },
    })) },
    { label: '词库设置', icon: Settings, children: [SETTINGS.shape, SETTINGS.synonym, SETTINGS.dictionary]
      .map(section => ({ label: section.label, action: () => onSettings(section) })) },
    { label: SETTINGS.backup.label, icon: Database, action: () => onSettings(SETTINGS.backup) },
    { label: '互动使用教学', icon: HelpCircle, action: onGuide },
  ]

  function cancel() {
    window.clearTimeout(timer.current)
    pending.current = null
  }
  const close = useCallback(() => {
    cancel()
    origin.current = null
    setBranch(-1)
    setOpen(false)
  }, [])
  function select(action: () => void) {
    close()
    trigger.current?.focus()
    action()
  }
  function reveal(i: number) {
    cancel()
    setBranch(i)
    requestAnimationFrame(() => panel.current?.querySelector('button')?.focus())
  }

  useEffect(() => {
    if (!open) return
    const root = host.current!
    function outside(e: Event) {
      if (!root.contains(e.target as Node)) close()
    }
    function move(e: PointerEvent) {
      if (e.pointerType === 'touch') return
      const el = e.target as Element
      if (panel.current?.contains(el)) {
        origin.current = null
        return cancel()
      }
      const row = el.closest<HTMLElement>('[data-parent]')
      const i = row && root.contains(row) ? Number(row.dataset.parent) : -1
      const point = {x:e.clientX, y:e.clientY}
      if (i >= 0 && i === branch) {
        origin.current = point
        return cancel()
      }
      if (panel.current && origin.current && inCorridor(origin.current, point, panel.current.getBoundingClientRect())) {
        return cancel()
      }
      const next = row?.hasAttribute('aria-haspopup') ? i : -1
      if (next === branch) return cancel()
      if (pending.current === next) {
        if (next >= 0) origin.current = point
        return
      }
      cancel()
      pending.current = next
      origin.current = next >= 0 ? point : null
      timer.current = window.setTimeout(() => {
        pending.current = null
        setBranch(next)
      }, next < 0 ? CLOSE_MS : OPEN_MS)
    }
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('blur', close)
    return () => {
      cancel()
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('blur', close)
    }
  }, [open, branch, close])

  function keydown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLButtonElement
    const sub = panel.current?.contains(target)
    const siblings = Array.from(target.parentElement!.querySelectorAll<HTMLButtonElement>(':scope > button'))
    const i = siblings.indexOf(target)
    if (e.key === 'Escape' || (sub && e.key === 'ArrowRight')) {
      if (sub) {
        host.current?.querySelector<HTMLButtonElement>('[data-parent="' + branch + '"]')?.focus()
        setBranch(-1)
      } else select(() => {})
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!sub) setBranch(-1)
      siblings[(i + (e.key === 'ArrowDown' ? 1 : -1) + siblings.length) % siblings.length]?.focus()
    } else if (!sub && ['ArrowLeft','ArrowRight'].includes(e.key) && items[i]?.children) {
      reveal(i)
    } else return
    cancel()
    e.preventDefault()
  }

  return <div className="quick" ref={host}>
    <button aria-label="更多操作" data-hint="更多操作" ref={trigger} aria-haspopup="menu" aria-expanded={open} data-state={open ? "open" : "closed"}
      onClick={() => {
        if (open) return close()
        setOpen(true)
        requestAnimationFrame(() => host.current?.querySelector<HTMLButtonElement>('[data-parent]')?.focus())
      }}><MoreH /></button>
    {open && <div className="menu-sheet" role="menu" data-state="open" aria-label="更多操作" onKeyDown={keydown}>
      {items.map(({label,icon: Icon,children,action},i) =>
        <button role="menuitem" data-parent={i} key={label}
          aria-haspopup={children ? 'menu' : undefined} aria-expanded={children ? branch === i : undefined}
          onClick={() => action ? select(action) : reveal(i)}>
          <Icon />{label}{children && <ChevronLeft className="ml-auto" />}
        </button>)}
      {items[branch]?.children && <div ref={panel} className="menu-sheet submenu" role="menu"
        aria-label={items[branch].label} style={{ '--menu-branch': branch } as CSSProperties}>
        {items[branch].children.map(child =>
          <button key={child.label} role={'checked' in child ? 'menuitemradio' : 'menuitem'}
            aria-checked={'checked' in child ? child.checked : undefined} onClick={() => select(child.action)}>
            {child.label}{'checked' in child && child.checked && <Check className="ml-auto" />}
          </button>)}
      </div>}
    </div>}
  </div>
}
