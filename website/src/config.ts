import { version } from '../../package.json'

export { version }

export const repoUrl: string | undefined = import.meta.env.REQVANE_REPO || undefined

/** Prefixes a root-relative path with the site's base, e.g. `/reqvane` on GitHub Pages. */
export const link = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, '')}${path}`

/** File names match `artifactName` in electron-builder.yml. */
export const platforms = [
  {
    id: 'windows',
    name: 'Windows',
    detail: 'x64 installer',
    file: 'Reqvane-win-x64.exe',
    steps: [
      'Run the downloaded installer.',
      'The build is unsigned, so SmartScreen may warn. Choose More info, then Run anyway.',
    ],
  },
  {
    id: 'mac',
    name: 'macOS',
    detail: 'Apple Silicon disk image',
    file: 'Reqvane-mac-arm64.dmg',
    steps: [
      'Open the disk image and drag Reqvane to Applications.',
      'The build is not notarized. After the first blocked launch, open System Settings, Privacy & Security, and choose Open Anyway.',
    ],
  },
  {
    id: 'linux',
    name: 'Linux',
    detail: 'x86_64 AppImage',
    file: 'Reqvane-linux-x86_64.AppImage',
    steps: [
      'Make it executable: chmod +x Reqvane-linux-x86_64.AppImage',
      'Run it. If it reports a FUSE error, install your distribution’s FUSE 2 package (libfuse2).',
    ],
  },
]
