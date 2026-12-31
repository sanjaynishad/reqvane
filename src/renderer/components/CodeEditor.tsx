import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import CodeMirror, { EditorView, type Extension } from '@uiw/react-codemirror'

const theme = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { fontFamily: 'var(--mono)', caretColor: 'var(--text)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--faint)',
    borderRight: '1px solid var(--border)',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: 'var(--accent-soft) !important',
  },
})

const highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.propertyName, color: 'var(--code-key)' },
    { tag: tags.string, color: 'var(--code-str)' },
    { tag: tags.number, color: 'var(--code-num)' },
    { tag: [tags.bool, tags.null, tags.keyword], color: 'var(--code-lit)' },
    { tag: tags.comment, color: 'var(--faint)', fontStyle: 'italic' },
  ]),
)

const languages: Record<'json' | 'javascript' | 'text', Extension[]> = {
  json: [json()],
  javascript: [javascript()],
  text: [],
}

export function CodeEditor({
  value,
  label,
  language = 'text',
  onChange,
  placeholder,
  wrap,
  minHeight,
}: {
  value: string
  label: string
  language?: keyof typeof languages
  onChange?: (value: string) => void
  placeholder?: string
  wrap?: boolean
  minHeight?: string
}) {
  return (
    <CodeMirror
      className="editor"
      value={value}
      theme="none"
      minHeight={minHeight}
      readOnly={!onChange}
      placeholder={placeholder}
      onChange={onChange}
      basicSetup={{
        foldGutter: false,
        highlightActiveLine: false,
        highlightActiveLineGutter: false,
      }}
      extensions={[
        theme,
        highlight,
        ...languages[language],
        ...(wrap ? [EditorView.lineWrapping] : []),
        EditorView.contentAttributes.of({ 'aria-label': label }),
      ]}
    />
  )
}
