import { lazy, type ComponentType } from 'react'

/** A rejected import belongs to this view. Keep sibling drafts mounted and never reload on their behalf. */
export function lazySection<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  unavailable: ComponentType<NoInfer<Props>>,
) {
  return lazy(() => load().catch(() => ({ default: unavailable })))
}
