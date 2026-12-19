interface RadioGroupProps<T extends string> {
  label: string
  className: string
  options: readonly T[]
  labels: Record<T, string>
  value: T
  disabled?: boolean
  onSelect: (value: T) => void
}

/** A single tab stop. Arrow keys wrap and activate the same choice as a click. */
export function RadioGroup<T extends string>({
  label,
  className,
  options,
  labels,
  value,
  disabled,
  onSelect,
}: RadioGroupProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className={className}>
      {options.map((option, index) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          tabIndex={value === option ? 0 : -1}
          disabled={disabled}
          onClick={() => onSelect(option)}
          onKeyDown={(event) => {
            const { key, currentTarget } = event
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return
            event.preventDefault()
            const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1
            const next = (index + step + options.length) % options.length
            const button = currentTarget.parentElement?.querySelectorAll('button')[next]
            button?.click()
            button?.focus()
          }}
        >
          {labels[option]}
        </button>
      ))}
    </div>
  )
}
