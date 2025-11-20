# pure-request-to-curl

A pure, non-mutating library for converting Node.js HTTP request objects (and similar object shapes) into a curl command.

## Quick start

```bash
npm install pure-request-to-curl
```

```javascript
const http = require('http');
const { requestToCurl, requestToCurlWithData } = require('pure-request-to-curl');

// Simple GET request
const req = http.request('https://api.example.com/users', (res) => {
  console.log(requestToCurl(req));
  // Output: curl 'https://api.example.com/users' --compressed
});

req.end();
```

## Motivation

Module [`request-to-curl`](https://github.com/jmealo/node-request-to-curl) is a pretty handy way to get copy-pastable curl commands to debug network issues.

But it comes with 2 problems:

1. It shims `http.ClientRequest.prototype`, which is yucky
2. It buffers all requests, which can lead to memory pressure and leaks in cases like HTTP streaming (SSE) or big file uploads.

This library takes the best parts of `request-to-curl` but avoids these issues by staying pure. By default, it will make the best effort to extract something from request data synchronously, if available (eg. JSON). Request buffering is still available, but is opt-in and scoped to individual requests - no prototypes are modified.

## Documentation

### Synchronous usage: `requestToCurl`

Use `requestToCurl` when you have immediate access to the request body data (string or Buffer).

```javascript
import { requestToCurl } from 'pure-request-to-curl';

// With explicit body data
const curl = requestToCurl(requestObject, 'request body data');

// With body from request.data property
const curl = requestToCurl(requestObject);

// Returns a string like:
// curl 'https://example.com/api' -X POST -H 'content-type: application/json' --data-binary '{"key":"value"}' --compressed
```

**When to use:**
- You have the body data as a string or Buffer
- The request has already been sent
- You don't need to capture streaming data

### Asynchronous usage: `requestToCurlWithData`

Use `requestToCurlWithData` when you need to capture body data from a streaming request (like `http.ClientRequest`).

```javascript
import { requestToCurlWithData } from 'pure-request-to-curl';

// Basic usage - waits for request to finish (default 30s timeout)
const curl = await requestToCurlWithData(requestObject);

// With explicit timeout in milliseconds
const curl = await requestToCurlWithData(requestObject, undefined, 10000);

// With timeout disabled (waits indefinitely)
const curl = await requestToCurlWithData(requestObject, undefined, false);

// With explicit body data (behaves like requestToCurl)
const curl = await requestToCurlWithData(requestObject, 'body data');
```

**Timeout options:**
- `undefined` or not provided: Uses default timeout of 30s
- `number`: Custom timeout in milliseconds
- `true`: Uses default timeout of 30s
- `false`: No timeout, waits until request finishes

**When to use:**
- You're working with a live `http.ClientRequest` object
- The request body is being streamed (written via `write()`)
- You need to capture the actual data sent over the wire

### Request object format

The library accepts objects that implement the `IHttpRequestObject` interface, which includes:

- Node.js `http.ClientRequest` objects
- Compatible request objects from libraries like `axios`, `node-fetch`, etc.
- Plain objects with the required properties

**Required/recognized properties:**
- `url` or `href` - Full request URL
- `method` - HTTP method (defaults to GET or POST based on body)
- `headers` or `getHeaders()` - Request headers
- `protocol`, `host`, `hostname`, `port`, `path` - URL components
- `write()`, `end()` - For streaming requests
- `data` - Optional body data

### Working with different HTTP libraries

#### Native `http` module

```javascript
const http = require('http');
const { requestToCurlWithData } = require('pure-request-to-curl');

const req = http.request({
  hostname: 'example.com',
  path: '/api',
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
}, (res) => {
  // Request sent, can now get curl command
});

req.write('{"key":"value"}');
req.end();

// Capture curl command
const curl = await requestToCurlWithData(req);
```

#### With `axios`

```javascript
const axios = require('axios');
const { requestToCurl } = require('pure-request-to-curl');

const config = {
  url: 'https://api.example.com/data',
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  data: { name: 'John' },
};

// Convert before sending
const curl = requestToCurl(config, JSON.stringify(config.data));
console.log(curl);

// Or intercept the actual request
axios.interceptors.request.use((config) => {
  const curl = requestToCurl(config, config.data);
  console.log('Request:', curl);
  return config;
});
```

#### With `node-fetch`

```javascript
const fetch = require('node-fetch');
const { requestToCurl } = require('pure-request-to-curl');

const body = JSON.stringify({ name: 'John' });
const curl = requestToCurl({
  url: 'https://api.example.com/users',
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
}, body);

console.log(curl);
```

## Changelog

### 0.0.1

- Initial release

## License

MIT - See [MIT.md](./MIT.md) for full license text.
