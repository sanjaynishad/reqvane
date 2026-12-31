import { useRef } from 'react'

const variable = /(\{\{\s*[^{}]+?\s*\}\})/

/** The URL input with `{{variables}}` coloured, and undefined ones underlined. */
export function UrlField({
  url,
  missing,
  onChange,
  onSend,
}: {
  url: string
  missing: string[]
  onChange: (url: string) => void
  onSend: () => void
}) {
  const highlight = useRef<HTMLDivElement>(null)
  return (
    <div className="url-field">
      <div className="url-highlight" ref={highlight} aria-hidden="true">
        {url.split(variable).map((part, index) =>
          index % 2 ? (
            <span
              key={index}
              className={`var ${missing.includes(part.slice(2, -2).trim()) ? 'missing' : ''}`}
            >
              {part}
            </span>
          ) : (
            part
          ),
        )}
      </div>
      <input
        aria-label="Request URL"
        value={url}
        spellCheck={false}
        autoFocus={!url}
        placeholder="Enter a URL, or paste one. Use {{variables}}."
        onChange={(event) => onChange(event.target.value)}
        onScroll={(event) => {
          if (highlight.current) highlight.current.scrollLeft = event.currentTarget.scrollLeft
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) onSend()
        }}
      />
    </div>
  )
}
