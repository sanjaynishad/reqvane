---
title: Checks and scripts
description: Assert on responses with or without code.
---

## Checks

Add checks in the request's **Checks** tab. No code is needed.

| Check                | Passes when                             |
| -------------------- | --------------------------------------- |
| Status code is       | The status matches                      |
| Status is successful | The status is a success code            |
| Responds within (ms) | The response arrives in time            |
| Body contains        | The body includes the text              |
| JSON value equals    | A field in the JSON body has that value |
| Header contains      | A response header includes the value    |

Values can use `{{variables}}`. Checks are saved as standard `pm.test` code, so they also work in
Postman and Newman.

## Scripts

Imported pre-request and test scripts run with [Newman](https://github.com/postmanlabs/newman),
Postman's open-source runner, including `pm.test`, `pm.expect` and `require('moment')`. Edit them in
the **Scripts** tab.

```js
pm.test('the server echoes the id', () => {
  pm.expect(pm.response.json().args.userId).to.eql(pm.variables.get('userId'))
})
```

Variables that scripts set in the environment are saved, so chained requests work.

:::caution
Scripts are not sandboxed for security. See [Security](../../security/).
:::
