---
title: Build and send requests
description: Edit a request, send it and read the response.
---

Open a request from the sidebar, or press **+** for a new draft.

| Part        | What you can set                                                          |
| ----------- | ------------------------------------------------------------------------- |
| Method      | GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS                              |
| **Params**  | Query parameters, with descriptions; untick one to leave it out           |
| **Auth**    | Inherit from collection, none, bearer token, basic auth or API key        |
| **Headers** | Request headers                                                           |
| **Body**    | None, form-data (text and files), URL-encoded, raw or GraphQL             |
| **Checks**  | Assertions without code. See [Checks and scripts](../checks-and-scripts/) |
| **Scripts** | Pre-request and test scripts                                              |

Other auth types in an imported collection are kept and applied by the run engine.

Reqvane underlines variables it cannot resolve; you can still send. Variables set by pre-request
scripts get their values when the request is sent.

## Send and read the response

Choose **Send**. The response starts with a verdict, followed by **Body**, **Headers**, **Cookies**
and **Checks**. Use the layout button to put the response below or beside the request.

Open **Console** in the bottom bar to see request logs. **Clear console** removes the log entries
without changing results.

## Save a draft

Press <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>S</kbd> to save a draft into a collection. Saved
requests save every change automatically.
