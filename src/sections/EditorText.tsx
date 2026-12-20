import { useState, type ChangeEvent } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

interface EditorTextProps {
  layout: 'group' | 'word'
  label: string
  placeholder?: string
  disabled?: boolean
  value: string
  onChange: (value: string) => void
}

/** Short fields from backups can contain line breaks that a text input would silently discard. */
export default function EditorText({ layout, label, placeholder, disabled, value, onChange }: EditorTextProps) {
  const [editingLines, setEditingLines] = useState(false)
  const multiline = editingLines || /[\r\n]/.test(value)
  const props = {
    'aria-label': label,
    placeholder,
    disabled,
    value,
    onChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
      // Keep the same control and caret when the user removes the last line break.
      if (multiline) setEditingLines(true)
      onChange(event.currentTarget.value)
    },
  }
  if (layout === 'group') return multiline ? <textarea rows={1} {...props} /> : <input {...props} />
  return multiline ? <Textarea rows={2} {...props} /> : <Input {...props} />
}
