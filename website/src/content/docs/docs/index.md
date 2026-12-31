---
title: Getting started
description: Install Reqvane and send your first request.
---

Reqvane is a desktop app for running and testing Postman collections. It tells you what passed,
what failed, and why.

:::caution
Run only collections you trust. Collection scripts can run code with your permissions. See
[Security](../security/).
:::

## Install

Get the installer for your system from the [download page](../download/), which also explains the
warnings your operating system may show for unsigned builds.

## First launch

Reqvane opens with two sample projects, each with its own environments. Their requests go to
[Postman Echo](https://postman-echo.com), and nothing is sent until you choose to.

1. Open **Get a user** in the sidebar.
2. Choose **Send**, or press <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Enter</kbd>.
3. Read the verdict at the top of the response: the checks that passed, the status, time and size.
4. Press the run button beside **Users API** to run the whole collection.

## How your work is organised

A **project** groups collections and environments. A **collection** holds folders and requests.
Projects are optional and belong to Reqvane, so your exported files stay standard Postman files.

Changes save automatically.

## Next

- [Import your Postman files](import/)
- [Build and send requests](requests/)
- [Set up environments](environments/)
