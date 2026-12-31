# <img src="assets/brand/icon.svg" width="40" height="40" align="top" alt=""> <picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark-dark.svg"><img src="assets/brand/wordmark.svg" height="40" alt="Reqvane"></picture>

A lightweight desktop app for running and testing Postman collections. It tells you what passed,
what failed, and why. No account, no cloud.

**Run only collections you trust.** Collection scripts can run code with your permissions. See
[security notes](website/src/content/docs/security.md).

## Install

Download the Windows, macOS or Linux build from this repository's **Releases** page. Builds are not
code-signed yet, so your operating system may warn before opening them. If there is no release yet,
build an installer yourself with `pnpm dist`.

## Run from source

You need [Node.js](https://nodejs.org) 22.12 or later and [pnpm](https://pnpm.io). Use the pnpm
version pinned in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

On first launch, two sample projects with environments open against
[Postman Echo](https://postman-echo.com); they send requests only when you choose to.

## Documentation

| Guide                                                                     | Covers                              |
| ------------------------------------------------------------------------- | ----------------------------------- |
| [Getting started](website/src/content/docs/docs/index.md)                 | First launch and how work is stored |
| [Import](website/src/content/docs/docs/import.md)                         | Importing and organising            |
| [Requests](website/src/content/docs/docs/requests.md)                     | Building, sending and saving        |
| [Environments](website/src/content/docs/docs/environments.md)             | Variables, secrets and certificates |
| [Checks and scripts](website/src/content/docs/docs/checks-and-scripts.md) | Assertions with or without code     |
| [Running](website/src/content/docs/docs/running.md)                       | Collection runs and results         |
| [Linked files](website/src/content/docs/docs/linked-files.md)             | Sync with files on disk             |
| [AI tools](website/src/content/docs/docs/ai-tools.md)                     | Connect Copilot or Codex via MCP    |
| [Export](website/src/content/docs/docs/export.md)                         | Saving Postman files                |
| [Shortcuts](website/src/content/docs/docs/shortcuts.md)                   | Keyboard shortcuts                  |
| [Troubleshooting](website/src/content/docs/docs/troubleshooting.md)       | Proxies, TLS and data location      |
| [Contributing](website/src/content/docs/contributing.md)                  | Commands, layout and releases       |

To preview the website, run `pnpm site:dev`.

## License

Reqvane is [MIT licensed](LICENSE). See [Third-party notices](THIRD-PARTY-NOTICES.md)
for the licenses included with each build.
