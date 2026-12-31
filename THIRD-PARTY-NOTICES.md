# Third-party notices

Reqvane ships with [Electron](https://www.electronjs.org/), including Chromium and Node.js,
and uses [Newman](https://github.com/postmanlabs/newman) to execute Postman collections.
Its interface also includes [React](https://react.dev/), [CodeMirror](https://codemirror.net/),
and styles from [Tailwind CSS](https://tailwindcss.com/).

`pnpm package` and `pnpm dist` generate `out/THIRD-PARTY-NOTICES.txt` from the installed
production dependency tree, Vite's bundled UI license report, and Tailwind's license.
The generated file and Reqvane's own MIT license are included in the packaged application's
resources directory. Electron supplies its own license and Chromium notices separately
in the distribution.
