import type { GroupRef } from '@/types'

export const RELATION_BADGES: Record<GroupRef['kind'], string> = {
  shape: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200',
  synonym: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  custom: 'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-200',
  isolated: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
}
