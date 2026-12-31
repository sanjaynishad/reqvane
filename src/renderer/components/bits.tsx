import type { Project } from '../../core/model'
import { Icon } from './Icon'

export function ProjectBadge({ project }: { project: Project | { name: string } }) {
  const hue = [...project.name].reduce((sum, c) => sum + c.charCodeAt(0) * 47, 0) % 360
  // Initials of the first two words, or the first two letters, so similar names stay distinct.
  const words = project.name.trim().split(/\s+/)
  const initials = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)
  return (
    <span className="project-badge" style={{ '--hue': hue } as object} aria-hidden="true">
      {initials.toUpperCase()}
    </span>
  )
}

export const EnvDot = ({ color }: { color?: string }) => <span className={`dot ${color ?? ''}`} />

export const MethodTag = ({ method = 'GET' }: { method?: string }) => {
  const name = method.toUpperCase()
  return <span className={`method m-${name}`}>{name === 'DELETE' ? 'DEL' : name}</span>
}

export function Badge({ kind }: { kind: 'pass' | 'fail' | 'none' | 'skip' }) {
  if (kind === 'pass')
    return (
      <span className="badge pass">
        <Icon name="check" />
        Pass
      </span>
    )
  if (kind === 'fail')
    return (
      <span className="badge fail">
        <Icon name="x" />
        Fail
      </span>
    )
  return <span className="badge neutral">{kind === 'skip' ? 'Skipped' : 'No checks'}</span>
}

export const statusClass = (code: number) => (code < 300 ? 'ok' : code < 400 ? 'warn' : 'bad')

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
