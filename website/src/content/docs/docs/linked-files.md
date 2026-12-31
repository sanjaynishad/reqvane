---
title: Linked files
description: Keep Postman files on disk in sync with Reqvane.
---

A linked collection or environment is written back to its original file when you edit it in
Reqvane. Opening it never reformats the file.

- Changes made outside Reqvane load automatically while the app is open, and at startup.
- If the file changes while a Reqvane edit is waiting to sync, both copies are left alone and the
  item is marked as a **conflict**. Use its options to load the disk version or keep your changes.
- A dot beside a linked item shows its sync state. Its options can locate a moved file, reveal it,
  or unlink it.

Deleting a linked item in Reqvane leaves the file on disk and removes the link. Undo restores the
item, not the link.

Reqvane keeps no version history. Use Git for that.
