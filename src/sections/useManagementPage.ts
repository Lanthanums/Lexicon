import { useEffect, useMemo, useRef, useState } from 'react'
import { preferredScrollBehavior } from '@/hooks/useReducedMotion'
import {
  changeFilters,
  managementListing,
  managementOrder,
  managementWords,
  sortManagementCards,
  type ManagementFilters,
  type ManagementPageRequest,
  type ManagementRows,
  type ManagementView,
  type RelationFilter,
  type WordLocation,
} from '@/lib/managementView'
import { sameGroup } from '@/lib/relations'
import type { GroupRef } from '@/types'

/** Remember the numeric page across libraries. A member or group ID belongs only to its own library. */
export function useManagementPage(model: ManagementView, active: boolean, library: AbortSignal) {
  const [filters, setFilters] = useState<ManagementFilters>([])
  const [order, setOrder] = useState(() => managementOrder())
  const { view, sort } = order
  const rows = useMemo<ManagementRows>(
    () => view === 'cards'
      ? { view, items: sortManagementCards(model.cards, sort, filters) }
      : { view, items: managementWords(model, sort, filters) },
    [view, model, sort, filters],
  )

  const [owner, setOwner] = useState(library)
  const [request, requestPage] = useState<ManagementPageRequest>(0)
  const [location, setLocation] = useState<WordLocation>()
  const [editHint, setEditHint] = useState<GroupRef>()
  const hintShown = useRef(false)
  const locatedRow = useRef<HTMLDivElement>(null)

  const target = owner === library || typeof request === 'number' ? request : 0
  const listing = useMemo(() => managementListing(rows, target), [rows, target])
  if (owner !== library) {
    setOwner(library)
    requestPage(listing.page)
    setLocation(undefined)
    setEditHint(undefined)
  } else if (listing.page !== request) {
    // Resolve jumps once. A subsequent edit can clamp the page but cannot replay a jump.
    requestPage(listing.page)
    if (listing.locate) setLocation(listing.locate)
  }

  useEffect(() => {
    if (!active || !location) return
    // Wait for masonry layout, then scroll the exact highlighted occurrence, even in overlapping groups.
    const scroll = window.setTimeout(() => {
      const row = locatedRow.current
      if (!owner.aborted && row?.getClientRects().length) {
        row.scrollIntoView({ behavior: preferredScrollBehavior(), block: 'center' })
      }
    }, 80)
    const clear = window.setTimeout(() => setLocation(undefined), 2280)
    return () => {
      window.clearTimeout(scroll)
      window.clearTimeout(clear)
    }
  }, [active, location, owner])

  useEffect(() => {
    if (!editHint) return
    const timer = window.setTimeout(() => setEditHint(undefined), 5000)
    return () => window.clearTimeout(timer)
  }, [editHint])

  function orderBy(nextView: typeof view, requested: string = sort) {
    setOrder(managementOrder(nextView, requested))
    requestPage(0)
  }

  function filterBy(kind?: RelationFilter) {
    requestPage(0)
    setFilters(current => changeFilters(current, kind))
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  function locate(id: string, group?: GroupRef) {
    if (library.aborted) return false
    if (group && group.kind !== 'isolated') setOrder(current => managementOrder('cards', current.sort))
    setFilters(current => changeFilters(current))
    requestPage({ id, group })
    return true
  }

  // A drop outside the group can reveal standalone words without targeting a new group.
  function revealDrop(group: GroupRef | null) {
    setFilters(current => changeFilters(current, group?.kind ?? 'isolated', 'reveal'))
    if (!group || view !== 'cards') return
    requestPage({ group, fallback: listing.page })
    if (!hintShown.current) {
      hintShown.current = true
      setEditHint(group)
    }
  }

  function locationProps(id: string, card?: GroupRef) {
    const located = location?.id === id && (!card || (location.group && sameGroup(location.group, card)))
    return located ? { ref: locatedRow, 'data-located': true } : {}
  }

  function changePage(page: number) {
    requestPage(page)
    window.scrollTo({ top: 0, behavior: preferredScrollBehavior() })
  }

  return { listing, order, filters, orderBy, filterBy, locate, locationProps, revealDrop, editHint, changePage }
}
