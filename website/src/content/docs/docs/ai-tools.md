---
title: AI tools
description: Connect GitHub Copilot or Codex to Reqvane to inspect, run and edit Postman tests.
---

Reqvane includes a [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server. Your AI
tool starts it from the Reqvane executable. You don't need a separate Node.js install, and the
Reqvane window doesn't have to be open.

## Connect a client

1. Import your Postman files with **Keep imported files in sync on disk** checked. Only
   [linked files](../linked-files/) can be shared.
2. In **Settings**, select **Connect AI tools**, or search for it with `Ctrl+K` / `Cmd+K`.
3. Choose the collections and environments to share. **Edit tests** lets the client replace
   request-level post-response scripts. **Send requests** lets it run requests with Newman,
   including collection scripts. **Share response bodies** adds up to 8 KB of each response body
   to run results and is off by default. Review the [security notes](../../security/#ai-tools-mcp)
   before sharing.
4. Choose your client and add Reqvane to it with one click:
   - **VS Code:** select **Add to VS Code**. VS Code opens and asks you to install the `reqvane`
     server. Then use Copilot in agent mode.
   - **Codex:** select **Add to Codex**. Reqvane adds its server to `~/.codex/config.toml`
     (`%USERPROFILE%\.codex\config.toml` on Windows, or `$CODEX_HOME`) and keeps your other
     settings. Then restart Codex.
   - **Copilot CLI:** select **Add to Copilot CLI**. Reqvane adds its server to
     `~/.copilot/mcp-config.json` (or `$COPILOT_HOME`) and keeps your other servers. Then start a
     new Copilot session.
   - **Other:** select **Copy configuration** and paste it into your client's MCP settings.

   **Copy configuration** is available for every client if you'd rather add the server by hand.

Add Reqvane again and restart the server in your client after changing shared files or
permissions, or if you move the Reqvane executable.

## Try it

Ask the client to list your shared Reqvane collections and show one request's test script. When
you're ready to enable edits and runs, start with a trusted test collection. For example: "Run
the List Orders request, explain the failing check, and show me the proposed fix before editing."
Edits go to the Postman file and appear in Reqvane automatically. If a file has changed since the
client read it, the edit is rejected. Review and track edits with Git.

| Tool                  | What it does                                                   |
| --------------------- | -------------------------------------------------------------- |
| `list_collections`    | Lists collections, folders and requests with IDs such as `2.1` |
| `list_environments`   | Lists environment and variable names without values            |
| `get_request`         | Shows a request with its own and inherited scripts             |
| `validate_script`     | Checks a script's syntax without running it                    |
| `update_tests`        | Replaces a request's test script with **Edit tests** enabled   |
| `run`, `get_last_run` | Runs and reads test results with **Send requests** enabled     |
