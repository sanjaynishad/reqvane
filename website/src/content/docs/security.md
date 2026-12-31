---
title: Security
description: The trust model for collections and the known dependency advisories.
---

## Trust model

Run only collections you trust. Reqvane executes collection scripts with Newman, which uses
Node's `vm` module. That is **not** a security boundary: a hostile script can run code with your
user permissions, and `pm.sendRequest` can reach the network. Each run gets its own process, which
contains crashes and hangs but not hostile code.

Reqvane does restrict what a collection can do declaratively:

- Collections cannot upload files from outside Reqvane's working directory.
- The UI has no Node.js access, runs sandboxed, and cannot navigate or open windows.

## Your data

- Reqvane has no account, sync service or telemetry. It sends the requests you run, including any
  your scripts make.
- Workspaces and environment values are stored in local app data **in plain text**. Masking a
  secret hides it on screen; it does not encrypt it.
- Exports blank values you marked as secret unless you include them. Unmarked values, and
  credentials written into requests or scripts, are exported as they are.

## AI tools (MCP)

The MCP server gives an AI tool the same power as running the shared collections yourself, so
share only collections you trust and review the AI tool's edits.

- **Scope:** the server reads only the collection and environment files listed in its
  configuration, and folders listed there. It refuses paths outside them.
- **Read-only by default:** editing tests and sending requests each need their own flag
  (`--allow-write`, `--allow-run`), set from the **Connect AI tools** dialog. Edits replace a
  request's test script only, and are refused if the file changed since the AI tool read it.
- **What is shared:** request definitions as written in the file, including `{{variable}}`
  placeholders and scripts. Literal values of headers such as `Authorization`, `Cookie`, or
  `*-Api-Key` are hidden, but other headers, URLs, bodies and scripts can still contain literal
  secrets. Remove them before sharing. Environment variable values are not returned directly.
- **Run results:** statuses, timings, sizes, check results, and errors. Resolved URLs and headers
  are left out because they can contain environment values. Response bodies are included only
  with `--share-responses`. Check and error messages are written by scripts and Newman, so they
  can still quote values; keep that in mind when a collection's tests compare secrets.
- **Runs:** each run uses its own process, with the collection's folder as its working directory,
  so file uploads can read files inside that folder.
- **Adding to a client:** Reqvane writes only its own `reqvane` entry when you select **Add to
  Codex** or **Add to Copilot CLI**, and leaves invalid configurations untouched. If a Codex
  configuration uses syntax Reqvane cannot safely edit, use **Copy configuration** instead.
  **Add to VS Code** opens a `vscode:` link, and VS Code asks before installing.
- Everything the server returns is sent to the AI tool and may be sent to its model provider.

## Dependency advisories

Newman pins several dependencies to versions with published advisories. `pnpm-workspace.yaml`
overrides those that have a patched release in the same major version.

These remain, because the fix needs a new major version (`pnpm audit --prod`):

| Package           | Severity | Why it does not affect Reqvane's own features                                 |
| ----------------- | -------- | ----------------------------------------------------------------------------- |
| `@faker-js/faker` | High     | The vulnerable `helpers.fake` is not called by Newman or its libraries.       |
| `csv-parse`       | Moderate | Only parses iteration data files, which Reqvane does not pass to Newman.      |
| `uuid`            | Moderate | The affected v3, v5 and v6 functions are not used by Newman or its libraries. |

Review this list whenever Newman is upgraded.
