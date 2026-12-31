---
title: Contributing
description: Build, test and change Reqvane and this website.
---

You need [Node.js](https://nodejs.org) 22.12 or later (22.23.4 or later for the website) and
[pnpm](https://pnpm.io).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## Commands

| Command                 | What it does                                  |
| ----------------------- | --------------------------------------------- |
| `pnpm lint`             | ESLint and Prettier checks                    |
| `pnpm typecheck`        | TypeScript checks                             |
| `pnpm test`             | Unit tests                                    |
| `pnpm package`          | Builds an unpacked app in `release/`          |
| `pnpm test:e2e`         | Smoke tests against the packaged app          |
| `pnpm dist`             | Builds an installer for your operating system |
| `pnpm icons`            | Regenerates the app icons from the logo       |
| `pnpm site:dev`         | Serves the website locally                    |
| `pnpm site:build`       | Builds the website into `website/dist/`       |
| `pnpm site:screenshots` | Recaptures the website screenshots            |

Run `pnpm package` before `pnpm test:e2e`. On macOS, use
`pnpm package --config.mac.identity=- --config.mac.hardenedRuntime=false`. On headless Linux, run
the tests with `xvfb-run --auto-servernum pnpm test:e2e` where Chromium's sandbox is permitted.

`pnpm site:screenshots` uses a fresh profile and serves fixed demo responses at
`http://localhost:8080`. Make sure port 8080 is free before running it. All demo requests stay
local, and no live response data is captured. Check every image before committing it.

## Layout

| Folder         | Contents                                   |
| -------------- | ------------------------------------------ |
| `assets/brand` | Logo source files                          |
| `build`        | App icons used by the installers           |
| `src/core`     | Shared, framework-free TypeScript          |
| `src/mcp`      | MCP server for AI tools (no Electron APIs) |
| `src/runner`   | Utility process that runs Newman           |
| `src/main`     | Electron main process                      |
| `src/preload`  | Bridge between the UI and the main process |
| `src/renderer` | React UI                                   |
| `e2e`          | Playwright tests                           |
| `website`      | This website and documentation             |

## Collection formats

Reqvane uses its own collection, folder, request and environment types. The Postman adapter keeps
format-specific fields alongside them so unchanged documents round-trip. It uses Reqvane IDs for
Newman runs and preserves source IDs on export. Postman v2.1 is the only supported import format.

## Releases

Pushing a `v*` tag that matches the version in `package.json` builds and tests all three installers
and creates a draft GitHub Release with `SHA256SUMS`. Publish it by hand. The website deploys from
`main`.
