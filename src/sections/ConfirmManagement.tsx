import { useState, type ReactNode } from 'react'
import { useManagementConfirmation, type ManagementUndo } from './managementFeedback'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export interface ConfirmManagementProps {
  children: ReactNode
  title: string
  successMessage: string
  description: ReactNode
  confirmText?: string
  onConfirm: () => ManagementUndo
  disabled?: boolean
  align?: 'start' | 'center' | 'end'
  className?: string
}

export default function ConfirmManagement({
  children,
  title,
  successMessage,
  description,
  confirmText = '确认',
  onConfirm,
  disabled = false,
  align = 'end',
  className,
}: ConfirmManagementProps) {
  const [open, setOpen] = useState(false)
  const { busy, confirm } = useManagementConfirmation()

  if (disabled) {
    return (
      <span className={className} aria-disabled="true" data-disabled="true">
        {children}
      </span>
    )
  }

  return (
    <Popover open={open} onOpenChange={next => { if (!busy) setOpen(next) }}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className={className ? `w-80 max-w-[calc(100vw-2rem)] ${className}` : 'w-80 max-w-[calc(100vw-2rem)]'}>
        <p className="break-words font-medium">{title}</p>
        <div className="mt-2 text-sm leading-5 text-muted-foreground">{description}</div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setOpen(false)} disabled={busy}>取消</Button>
          <Button size="sm" variant="destructive" onClick={() => confirm(successMessage, onConfirm, () => setOpen(false))} disabled={busy}>{confirmText}</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
