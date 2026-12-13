import { RELATION_LABELS } from '@/lib/groupNames'
import type { GroupRef } from '@/types'

export function RelationTag({ kind, also = false }: { kind: GroupRef['kind'], also?: boolean }) {
  return <span data-relation={kind} className="relation-tag inline-flex shrink-0 whitespace-nowrap rounded-lg px-2 py-1 text-sm font-medium">
    {also && '也在'}{RELATION_LABELS[kind]}
  </span>
}
