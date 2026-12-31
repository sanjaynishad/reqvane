import { useState, type InputHTMLAttributes } from 'react'

/** A name that saves as you type; leaving it blank keeps the previous name. */
export function NameInput({
  name,
  onRename,
  minSize,
  ...rest
}: {
  name: string
  onRename: (name: string) => void
  minSize: number
} & InputHTMLAttributes<HTMLInputElement>) {
  const [draft, setDraft] = useState<string>()
  const value = draft ?? name
  return (
    <input
      {...rest}
      value={value}
      size={Math.max(minSize, value.length)}
      onChange={(event) => {
        setDraft(event.target.value)
        if (event.target.value.trim()) onRename(event.target.value)
      }}
      onBlur={() => setDraft(undefined)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}
