import type { GroupRef } from '@/types'

export const RELATION_BADGES: Record<GroupRef['kind'], string> = {
  shape: 'text-muted-foreground',
  synonym: 'text-muted-foreground',
  custom: 'text-muted-foreground',
  isolated: 'text-muted-foreground',
}
