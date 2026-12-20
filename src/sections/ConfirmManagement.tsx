import { useState, type ReactNode } from 'react'
import { useManagementConfirmation, type ManagementUndo } from './managementFeedback'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

interface ConfirmManagementProps {
  children: ReactNode
  title: string
  successMessage: string
  description: string
  confirmText?: string
  onConfirm: () => ManagementUndo
}

export default function ConfirmManagement({
  children,
  title,
  successMessage,
  description,
  confirmText = '确认',
  onConfirm,
}: ConfirmManagementProps) {
  const [open, setOpen] = useState(false)
  const confirm = useManagementConfirmation(open, () => setOpen(false))

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <p className="break-words font-medium">{title}</p>
        <div className="mt-2 text-sm leading-5 text-muted-foreground">{description}</div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setOpen(false)}>取消</Button>
          <Button size="sm" variant="destructive" onClick={() => confirm(successMessage, onConfirm)}>{confirmText}</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
