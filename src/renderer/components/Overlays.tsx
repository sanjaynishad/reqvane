import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { dismissToast, set, useStore, type MenuItem } from '../store'
import { Icon } from './Icon'

const closeMenu = () => set({ menu: undefined })

export function Menu() {
  const menu = useStore((state) => state.menu)
  const element = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(null)
  const [position, setPosition] = useState({ top: 0, left: 0 })

  useLayoutEffect(() => {
    const box = element.current
    if (!menu || !box) return
    opener.current = document.activeElement
    setPosition({
      top: Math.min(menu.anchor.bottom + 4, innerHeight - box.offsetHeight - 8),
      left: Math.min(menu.anchor.left, innerWidth - box.offsetWidth - 8),
    })
    box.querySelector('button')?.focus()
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const outside = (event: PointerEvent) => {
      if (!element.current?.contains(event.target as Node)) closeMenu()
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [menu])

  if (!menu) return null

  const choose = (item: MenuItem) => {
    closeMenu()
    item.run?.()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      ;(opener.current as HTMLElement | null)?.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = [...element.current!.querySelectorAll('button')]
    const step = event.key === 'ArrowDown' ? 1 : -1
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(index + step + items.length) % items.length]?.focus()
  }

  return (
    <div id="menu">
      <div className="menu" role="menu" ref={element} style={position} onKeyDown={onKeyDown}>
        {menu.items.map((item, index) =>
          item.separator ? (
            <hr key={index} />
          ) : item.header !== undefined ? (
            <div className="menu-title" key={index}>
              {item.lead}
              {item.header}
            </div>
          ) : (
            <button
              type="button"
              role="menuitem"
              key={index}
              className={item.danger ? 'danger' : ''}
              onClick={() => choose(item)}
            >
              {item.lead}
              <span className="label">{item.label}</span>
              {item.checked && <Icon name="check" />}
            </button>
          ),
        )}
      </div>
    </div>
  )
}

export function Toasts() {
  const toasts = useStore((state) => state.toasts)
  return (
    <div id="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div className={`toast ${toast.kind}`} key={toast.id}>
          <Icon name={toast.kind === 'ok' ? 'ok' : 'error'} className="lead" />
          <span className="grow">{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              className="link"
              onClick={() => {
                dismissToast(toast.id)
                toast.action!.run()
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
