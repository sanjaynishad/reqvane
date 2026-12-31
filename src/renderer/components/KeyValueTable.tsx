import { useState } from 'react'
import { toast } from '../store'
import { Icon } from './Icon'

export interface Row {
  key: string
  value: string
  disabled?: boolean
  description?: string
  file?: boolean
  upload?: string
  secret?: boolean
}

export function KeyValueTable({
  rows,
  onChange,
  keyLabel = 'Key',
  description,
  secret,
  files,
}: {
  rows: Row[]
  onChange: (rows: Row[]) => void
  keyLabel?: string
  description?: boolean
  secret?: boolean
  files?: boolean
}) {
  const [revealed, setRevealed] = useState<Set<number>>(new Set())
  // The last row is a blank "ghost" row; typing into it adds a real one.
  const shown = [...rows, { key: '', value: '' } as Row]
  const change = (index: number, patch: Partial<Row>) =>
    onChange(
      index < rows.length
        ? rows.map((row, position) => (position === index ? { ...row, ...patch } : row))
        : [...rows, { key: '', value: '', ...patch }],
    )

  async function pickFile(index: number) {
    try {
      const file = await window.reqvane.chooseUploadFile()
      if (file) change(index, { value: file.path, upload: file.upload })
    } catch (error) {
      toast(`Could not read the file: ${error instanceof Error ? error.message : error}`, 'bad')
    }
  }

  return (
    <table className="kv">
      <thead>
        <tr>
          <th className="check" />
          <th>{keyLabel}</th>
          {files && <th style={{ width: 80 }}>Type</th>}
          <th>Value</th>
          {description && <th>Description</th>}
          {secret && <th style={{ width: 92 }}>Secret</th>}
          <th className="tools" />
        </tr>
      </thead>
      <tbody>
        {shown.map((row, index) => {
          const ghost = index === rows.length
          const number = index + 1
          return (
            <tr key={index} className={row.disabled ? 'off' : ''}>
              <td className="check">
                {!ghost && (
                  <input
                    type="checkbox"
                    checked={!row.disabled}
                    aria-label={`Enable ${keyLabel.toLowerCase()} ${number}`}
                    onChange={(event) => change(index, { disabled: !event.target.checked })}
                  />
                )}
              </td>
              <td>
                <input
                  type="text"
                  value={row.key}
                  placeholder={keyLabel}
                  aria-label={`${keyLabel} ${number}`}
                  spellCheck={false}
                  onChange={(event) => change(index, { key: event.target.value })}
                />
              </td>
              {files && (
                <td>
                  <select
                    className="select bare"
                    aria-label={`Field type ${number}`}
                    value={row.file ? 'file' : 'text'}
                    onChange={(event) =>
                      change(index, {
                        file: event.target.value === 'file',
                        value: '',
                        upload: undefined,
                      })
                    }
                  >
                    <option value="text">Text</option>
                    <option value="file">File</option>
                  </select>
                </td>
              )}
              <td>
                {row.file ? (
                  <div className="file-cell">
                    <Icon name="file" />
                    <span title={row.value}>
                      {row.value.split(/[\\/]/).pop() || 'No file chosen'}
                      {row.value && !row.upload ? ' (choose again)' : ''}
                    </span>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void pickFile(index)}
                    >
                      Choose file
                    </button>
                  </div>
                ) : (
                  <input
                    type={row.secret && !revealed.has(index) ? 'password' : 'text'}
                    value={row.value}
                    placeholder="Value"
                    aria-label={`Value ${number}`}
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => change(index, { value: event.target.value })}
                  />
                )}
              </td>
              {description && (
                <td>
                  <input
                    type="text"
                    value={row.description ?? ''}
                    placeholder="Description"
                    aria-label={`Description ${number}`}
                    onChange={(event) => change(index, { description: event.target.value })}
                  />
                </td>
              )}
              {secret && (
                <td className="secret-cell">
                  {!ghost && (
                    <>
                      <button
                        type="button"
                        className={`icon-btn ${row.secret ? 'on' : ''}`}
                        title={row.secret ? 'Secret: masked in the app' : 'Mark as secret'}
                        aria-label={`Secret ${row.key || number}`}
                        aria-pressed={!!row.secret}
                        onClick={() => change(index, { secret: !row.secret })}
                      >
                        <Icon name="lock" />
                      </button>
                      {row.secret && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Show or hide"
                          aria-label={`Show or hide ${row.key || number}`}
                          onClick={() =>
                            setRevealed((current) => {
                              const next = new Set(current)
                              if (!next.delete(index)) next.add(index)
                              return next
                            })
                          }
                        >
                          <Icon name="eye" />
                        </button>
                      )}
                    </>
                  )}
                </td>
              )}
              <td className="tools">
                {!ghost && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Delete ${keyLabel.toLowerCase()} ${number}`}
                    onClick={() => {
                      setRevealed(new Set())
                      onChange(rows.filter((_, position) => position !== index))
                    }}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
