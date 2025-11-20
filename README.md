# pure-request-to-curl

A pure, non-mutating library for converting Node.js `http.ClientRequest` objects into a curl command.

## Quick start

```bash
npm install pure-request-to-curl
```

```javascript
const http = require('http');
const { requestToCurl } = require('pure-request-to-curl');

const req = http.request('https://api.example.com/users', res => {
  // Handle response...
});

requestToCurl(req).then(curl => {
  console.log(curl);
  // Output: curl 'https://api.example.com/users' --compressed
});

// Write body...

req.end();
```

## Motivation

Module [`request-to-curl`](https://github.com/jmealo/node-request-to-curl) is a pretty handy way to get copy-pastable curl commands to debug network issues.

But it comes with 2 problems:

1. It shims `http.ClientRequest.prototype`, which is yucky
2. It buffers all requests, which can lead to memory pressure and leaks in cases like HTTP streaming (SSE) or big file uploads.

This library takes the best parts of `request-to-curl` but avoids these issues by staying pure. It attaches lightweight shims to the provided `http.ClientRequest` object so it can buffer anything written through `write()` or `end()`, and resolves as soon as the caller invokes `req.end()`. No prototypes are modified.

## Documentation

### API: `requestToCurl(req, callback?, timeout?)`

`requestToCurl` now always operates asynchronously. It attaches lightweight shims to the provided request object so it can buffer anything written through `write()` or `end()`, and resolves as soon as the caller invokes `req.end()`. A Node-style callback can be supplied if you prefer that interface.

```javascript
import { requestToCurl } from 'pure-request-to-curl';

const req = http.request('https://api.example.com/widgets');
const curlPromise = requestToCurl(req);

req.write('hello');
req.end(' world');

const curl = await curlPromise;
// curl 'https://api.example.com/widgets' -X POST -H 'content-type: text/plain' --data-binary 'hello world' --compressed
```

**Parameters**

- `req`: A Node.js `http.ClientRequest` object.
- `callback? (error, curl?)`: Optional Node-style callback invoked when the request finishes or when the timeout fires.
- `timeout?`: Controls how long to wait for `req.end()`:
  - `number`: Custom timeout in milliseconds.
  - `true` or `undefined`: Use `requestToCurl.DEFAULT_TIMEOUT_MS` (30s by default).
  - `false`: Disable the timeout and wait indefinitely.

When the timeout triggers, the returned promise rejects with `{ code: 'ETIMEDOUT' }` and the callback receives the same error as its first argument.

```javascript
// Using a callback
requestToCurl(req, (err, curl) => {
  if (err) {
    console.error('Failed to capture curl', err);
    return;
  }
  console.log(curl);
});

// Custom timeout (5 seconds)
const curl = await requestToCurl(req, undefined, 5000);

// Disable timeout
const slowCurl = await requestToCurl(req, undefined, false);
```

Best-effort behavior: if you call `requestToCurl` after the request has already finished, the library will use any buffered output (for example Node's `outputData` queue) so you still get a useful command without throwing.

### Usage example

```javascript
const http = require('http');
const { requestToCurl } = require('pure-request-to-curl');

const req = http.request(
  {
    hostname: 'example.com',
    path: '/api',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  },
  res => {
    // Request sent, can now get curl command
  }
);

const capture = requestToCurl(req);
req.write('{"key":"value"}');
req.end();

const curl = await capture;
console.log(curl);
```

## Changelog

### 0.0.1

- Initial release

## License

MIT - See [MIT.md](./MIT.md) for full license text.
