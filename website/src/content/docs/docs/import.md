---
title: Import collections
description: Bring Postman collections and environments into Reqvane.
---

Reqvane imports **Postman v2.1** collections and Postman environment files.

1. Choose **Import** (<kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>O</kbd>), or drop the JSON files onto
   the window.
2. Check the preview. It lists each collection and environment, and warns about scripts.
3. Choose a project, create one, or choose no project.
4. Leave **Keep imported files in sync on disk** checked to edit the files in place, or clear it to
   import a local copy. See [Linked files](../linked-files/).

Files without a filesystem path are imported as local copies.

A collection in **No project** has no environment, so `{{variables}}` cannot resolve there. Import
it into a project, or use **Move…** later.

## Organise

Use **New** and the **⋯** menus to add, rename, move, duplicate or delete projects, collections,
folders and requests.

In the Collections tree:

- <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + click or <kbd>Space</kbd> toggles a row.
- <kbd>Shift</kbd> + click or <kbd>Shift</kbd> + <kbd>↑</kbd>/<kbd>↓</kbd> selects a range.
- <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>A</kbd> selects all visible rows; <kbd>Esc</kbd> clears.
- <kbd>Delete</kbd> removes the selection with one confirmation and one Undo.
- **Move…**, or dragging selected collections onto a project, moves them together. Folders and
  requests stay with their collections.
