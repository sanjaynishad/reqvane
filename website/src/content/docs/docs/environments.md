---
title: Environments and variables
description: Switch servers safely with per-project environments.
---

An environment is a set of `{{variables}}`, such as `baseUrl`. Each project has its own
environments, so a request never uses another project's values. Pick the active one in the top bar.

## Colours and Production

Give an environment a colour. The window is tinted with the active environment's colour, and
**red** environments ask for confirmation before a run.

## Secrets

Mark a variable as secret to mask it on screen and blank it on export.

:::caution
Values are stored on your computer in plain text. Masking is not encryption.
:::

## Certificates

For test servers, each environment can:

- trust an extra **CA certificate** (PEM file), or
- **skip TLS certificate verification**. Keep this off unless a test server uses a self-signed
  certificate. The status bar warns while it is on.

These two settings belong to Reqvane and are not written to Postman files.
