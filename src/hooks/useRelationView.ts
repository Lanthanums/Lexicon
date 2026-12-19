import { useMemo } from 'react'
import type { RelationData } from '@/lib/relations'

/** Retain expensive membership indexes when only reviews or preferences change. */
export function useRelationView<T>(
  { words, groups, synonymSets, customSets }: RelationData,
  derive: (data: RelationData) => T,
) {
  return useMemo(() => derive({ words, groups, synonymSets, customSets }),
    [derive, words, groups, synonymSets, customSets])
}
