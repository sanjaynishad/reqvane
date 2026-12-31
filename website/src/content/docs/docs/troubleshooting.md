---
title: Troubleshooting
description: Certificates, proxies, timeouts and file conflicts.
---

## A variable is underlined or not replaced

Check that the right environment is active for the request's project, that the variable is enabled
and spelled the same, and that the collection is inside a project.

## Certificate errors

Add your private CA certificate to the environment, or for a self-signed test server turn on
**Skip TLS certificate verification**. See [Environments](../environments/#certificates).

## Proxies

Reqvane uses the system proxy. It is resolved once, so per-address proxy auto-config (PAC) rules
and exclusion lists are not applied. SOCKS proxies are not supported.

## Requests time out

The default request timeout is 30 seconds. Change it in **Settings**.

## A linked file shows a conflict, missing or invalid

Use the item's options in the sidebar to load the disk version, keep your changes, or locate a
moved file. See [Linked files](../linked-files/).

## The operating system blocks the app

Builds are not code-signed yet. The [download page](../../download/) lists the steps for each
system.

## Where your data is stored

| System  | Folder                                  |
| ------- | --------------------------------------- |
| Windows | `%APPDATA%\Reqvane`                     |
| macOS   | `~/Library/Application Support/Reqvane` |
| Linux   | `~/.config/Reqvane`                     |

Back up `state.json` to keep your workspace. It contains environment values in plain text.
