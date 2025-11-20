import { OutgoingHttpHeaders } from 'http';

type IHeaderValue = string | number | string[];
type IBodySource = string | Buffer | undefined;

export interface IHttpRequestObject {
  /** Full request URL. It will be parsed to fill in other fields if they are missing. */
  url?: string | URL | { href?: string };

  /** Alternative URL-style prop used by some libraries. */
  href?: string;

  /** Request host (hostname and optional port). */
  host?: string;
  /** Request hostname. */
  hostname?: string;
  /** Explicit port if available. */
  port?: number | string;

  /** Request path, eg. /a/b/c?d=f#test */
  path?: string;
  pathname?: string;
  search?: string;

  /** Request protocol, eg. http: or https: */
  protocol?: string;

  /** HTTP method. */
  method?: string;

  /** Agent metadata from Node's ClientRequest. */
  agent?: {
    protocol?: string;
    port?: number | string;
    options?: {
      protocol?: string;
      port?: number | string;
      host?: string;
      hostname?: string;
    };
  } | null;

  /** Node's internal headers cache. */
  _headers?: Record<string, IHeaderValue>;

  /** Present on node's ClientRequest, creates a shallow copy of headers, so we will use the _headers if available */
  getHeaders?: () => OutgoingHttpHeaders;

  /** Simple headers object. Overrides ClientRequest's own headers */
  headers?: Record<string, IHeaderValue>;

  /** Request data. A stream or stringified body */
  data?: any;

  /** Stream/event-style methods exposed by Node's ClientRequest. */
  write?: (chunk: any, encoding?: BufferEncoding, cb?: () => void) => boolean;
  end?: (chunk?: any, encoding?: BufferEncoding, cb?: () => void) => void;
  on?: (event: string, listener: (...args: any[]) => void) => any;
  once?: (event: string, listener: (...args: any[]) => void) => any;
  addListener?: (event: string, listener: (...args: any[]) => void) => any;
  removeListener?: (event: string, listener: (...args: any[]) => void) => any;
  removeEventListener?: (event: string, listener: (...args: any[]) => void) => any;
  off?: (event: string, listener: (...args: any[]) => void) => any;

  /** Node internal buffers that may already contain queued data. */
  outputData?: Array<{ data: string | Buffer; encoding?: BufferEncoding }>;

  /** Writable stream completion flags. */
  writableFinished?: boolean;
  finished?: boolean;
}

type NormalizedHeader = { originalName: string; value: string };
type NormalizedHeaderMap = Record<string, NormalizedHeader>;

type NodeLikeClientRequest = IHttpRequestObject & {
  write: (chunk: any, encoding?: any, cb?: any) => any;
  end: (chunk?: any, encoding?: any, cb?: any) => any;
};

const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';
const CURL_IGNORED_HEADER_NAMES = ['host', 'method', 'path', 'scheme', 'version'];
const BODY_CAPTURE_PROMISE = Symbol('pure-request-to-curl:body-promise');
const BODY_CAPTURE_RESULT = Symbol('pure-request-to-curl:body-result');
const defer =
  typeof setImmediate === 'function'
    ? setImmediate
    : (fn: () => void) => {
        setTimeout(fn, 0);
      };

const escapeForPlatform = (() => {
  const isWindows =
    typeof process !== 'undefined' && !!process.platform && process.platform.startsWith('win');
  return isWindows ? escapeStringWindows : escapeStringPosix;
})();

/**
 * Simple synchronous version of the requestToCurl. We will only process data if it's a string or Buffer. We will not process streams.
 */
export function requestToCurl(req: IHttpRequestObject, data?: any): string {
  const body = coerceBodyInput(data ?? (req as any)?.data);
  return buildCurlCommand(req, body);
}

/**
 * The same as requestToCurl, but async to allow processing streams in the data field.
 */
export async function requestToCurlWithData(req: IHttpRequestObject, data?: any): Promise<string> {
  const provided = data ?? (req as any)?.data;
  const immediate = coerceBodyInput(provided);

  if (immediate !== undefined) {
    return requestToCurl(req, immediate);
  }

  const captured = await captureBodyFromRequest(req);
  return requestToCurl(req, captured);
}

function buildCurlCommand(req: IHttpRequestObject, body?: IBodySource): string {
  const headers = normalizeHeaders(req);
  const targetUrl = resolveRequestUrl(req, headers);
  const escapedUrl = escapeForPlatform(escapeUrlCharacters(targetUrl));
  const command: string[] = ['curl', escapedUrl];
  const bodyString = stringifyBody(body);

  const defaultMethod = bodyString ? 'POST' : 'GET';
  const actualMethod =
    (req.method ? String(req.method).toUpperCase() : defaultMethod) || defaultMethod;
  if (actualMethod !== defaultMethod) {
    command.push('-X', actualMethod);
  }

  const ignored = new Set(CURL_IGNORED_HEADER_NAMES);
  if (bodyString) {
    ignored.add('content-length');
  }

  Object.keys(headers).forEach(headerName => {
    if (ignored.has(headerName)) {
      return;
    }
    const header = headers[headerName];
    command.push(
      '-H',
      escapeForPlatform(`${trimHeaderPseudoName(header.originalName)}: ${header.value}`)
    );
  });

  if (bodyString) {
    const contentType = getHeaderValue(headers, 'content-type');
    const option =
      contentType && contentType.toLowerCase().startsWith(FORM_CONTENT_TYPE)
        ? '--data'
        : '--data-binary';
    command.push(option, escapeForPlatform(bodyString));
  }

  command.push('--compressed');

  if (shouldAddInsecureFlag()) {
    command.push('--insecure');
  }

  return command.join(' ');
}

function stringifyBody(body?: IBodySource): string {
  if (body === undefined) {
    return '';
  }
  return typeof body === 'string' ? body : body.toString();
}

function normalizeHeaders(req: IHttpRequestObject): NormalizedHeaderMap {
  const normalized: NormalizedHeaderMap = {};
  const nodeHeaders =
    req._headers || (typeof req.getHeaders === 'function' ? req.getHeaders() : undefined);
  const sources: Array<Record<string, IHeaderValue> | OutgoingHttpHeaders | undefined> = [
    nodeHeaders,
    req.headers,
  ];

  for (const source of sources) {
    if (!source) {
      continue;
    }

    for (const [rawName, rawValue] of Object.entries(source)) {
      if (rawValue === undefined || rawValue === null) {
        continue;
      }

      const value = Array.isArray(rawValue) ? rawValue.join(', ') : String(rawValue);
      const lowerName = rawName.toLowerCase();
      normalized[lowerName] = { originalName: rawName, value };
    }
  }

  return normalized;
}

function resolveRequestUrl(req: IHttpRequestObject, headers: NormalizedHeaderMap): string {
  const protocol = determineProtocol(req, headers);
  const absolute = getAbsoluteUrl(req, protocol);
  if (absolute) {
    return absolute;
  }

  const hostHeader = getHeaderValue(headers, 'host') || getHeaderValue(headers, ':authority');
  const agentHost =
    req.agent?.options?.host ||
    req.agent?.options?.hostname ||
    (req.agent as any)?.host ||
    (req.agent as any)?.hostname;
  const baseHost = hostHeader || req.host || req.hostname || agentHost || 'localhost';
  const authority = includePortIfNeeded(baseHost, determineExplicitPort(req), protocol);
  const path = resolvePath(req, headers);

  return `${protocol}//${authority}${path}`;
}

function determineProtocol(req: IHttpRequestObject, headers: NormalizedHeaderMap): string {
  const candidate =
    req.protocol ||
    req.agent?.protocol ||
    req.agent?.options?.protocol ||
    getHeaderValue(headers, ':scheme') ||
    (req as any).scheme;
  return normalizeProtocol(candidate);
}

function normalizeProtocol(protocol?: string | null): string {
  const fallback = 'http:';
  if (!protocol) {
    return fallback;
  }
  const normalized = protocol.toLowerCase().trim();
  if (!normalized) {
    return fallback;
  }
  return normalized.endsWith(':') ? normalized : `${normalized}:`;
}

function getAbsoluteUrl(req: IHttpRequestObject, protocol: string): string | undefined {
  const candidates = [req.url, req.href];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }

    if (candidate instanceof URL) {
      if (candidate.protocol) {
        return candidate.toString();
      }
      continue;
    }

    if (typeof candidate === 'object' && candidate !== null && 'href' in candidate) {
      const href = (candidate as { href?: string }).href;
      if (href && isAbsoluteUrl(href)) {
        return href;
      }
    }

    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (!trimmed) {
        continue;
      }

      if (isAbsoluteUrl(trimmed)) {
        return trimmed;
      }

      if (trimmed.startsWith('//')) {
        return `${protocol}${trimmed}`;
      }
    }
  }

  return undefined;
}

function isAbsoluteUrl(value: string): boolean {
  return /^[a-z][a-z\d+\-.]*:\/\//i.test(value);
}

function resolvePath(req: IHttpRequestObject, headers: NormalizedHeaderMap): string {
  const candidates = [
    getHeaderValue(headers, ':path'),
    req.path,
    (req as any).pathname ? `${(req as any).pathname}${(req as any).search ?? ''}` : undefined,
    typeof req.url === 'string' ? req.url : undefined,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') {
      continue;
    }

    const sanitized = ensureAbsolutePath(candidate);
    if (sanitized) {
      return sanitized;
    }
  }

  return '/';
}

function ensureAbsolutePath(path: string): string {
  if (!path) {
    return '/';
  }

  if (isAbsoluteUrl(path)) {
    try {
      const parsed = new URL(path);
      const result = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      return result || '/';
    } catch {
      return '/';
    }
  }

  if (path.startsWith('/')) {
    return path;
  }

  if (path.startsWith('?') || path.startsWith('#')) {
    return `/${path}`;
  }

  return `/${path}`;
}

function determineExplicitPort(req: IHttpRequestObject): string | undefined {
  const candidates = [
    req.port,
    req.agent?.options?.port,
    (req.agent as any)?.port,
    (req as any).port,
  ];

  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === '') {
      continue;
    }
    return String(candidate);
  }

  return undefined;
}

function includePortIfNeeded(host: string, port: string | undefined, protocol: string): string {
  const normalizedHost = host || 'localhost';
  if (!port || hostHasPort(normalizedHost) || isDefaultPort(port, protocol)) {
    return normalizedHost;
  }

  if (normalizedHost.startsWith('[')) {
    return `${normalizedHost}:${port}`;
  }

  return `${normalizedHost}:${port}`;
}

function hostHasPort(host: string): boolean {
  if (!host) {
    return false;
  }

  if (host.startsWith('[')) {
    return host.includes(']:');
  }

  return host.includes(':');
}

function isDefaultPort(port: string, protocol: string): boolean {
  return (protocol === 'https:' && port === '443') || (protocol === 'http:' && port === '80');
}

function escapeUrlCharacters(url: string): string {
  return url.replace(/[[{}\]]/g, '\\$&');
}

function trimHeaderPseudoName(name: string): string {
  return name.replace(/^:/, '');
}

function getHeaderValue(headers: NormalizedHeaderMap, name: string): string | undefined {
  const entry = headers[name.toLowerCase()];
  return entry ? entry.value : undefined;
}

function shouldAddInsecureFlag(): boolean {
  if (typeof process === 'undefined' || !process.env) {
    return false;
  }
  return process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0';
}

function coerceBodyInput(value: any): IBodySource {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value;
  }
  return undefined;
}

function isClientRequestLike(req: IHttpRequestObject): req is NodeLikeClientRequest {
  return !!req && typeof req.write === 'function' && typeof req.end === 'function';
}

function captureBodyFromRequest(req: IHttpRequestObject): Promise<Buffer | undefined> {
  if (!isClientRequestLike(req)) {
    return Promise.resolve(undefined);
  }

  const request = req as NodeLikeClientRequest & {
    [BODY_CAPTURE_PROMISE]?: Promise<Buffer | undefined>;
    [BODY_CAPTURE_RESULT]?: Buffer | undefined;
  };

  if (request[BODY_CAPTURE_RESULT] !== undefined) {
    return Promise.resolve(request[BODY_CAPTURE_RESULT]);
  }

  if (request[BODY_CAPTURE_PROMISE]) {
    return request[BODY_CAPTURE_PROMISE] as Promise<Buffer | undefined>;
  }

  const promise = new Promise<Buffer | undefined>(resolve => {
    const chunks: Buffer[] = [];

    const pushChunk = (chunk: any, encoding?: BufferEncoding) => {
      const buffer = toBuffer(chunk, encoding);
      if (buffer) {
        chunks.push(buffer);
      }
    };

    pushExistingOutputData(request, pushChunk);

    const originalWrite = request.write;
    const originalEnd = request.end;

    if (typeof originalWrite === 'function') {
      request.write = function interceptedWrite(
        this: unknown,
        chunk: any,
        encoding?: any,
        cb?: any
      ) {
        if (chunk !== undefined && chunk !== null) {
          pushChunk(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined);
        }
        return originalWrite.apply(this, arguments as any);
      };
    }

    if (typeof originalEnd === 'function') {
      request.end = function interceptedEnd(this: unknown, chunk?: any, encoding?: any, cb?: any) {
        return originalEnd.apply(this, arguments as any);
      };
    }

    let settled = false;
    const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

    const finalize = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      request[BODY_CAPTURE_RESULT] = body;
      resolve(body);
    };

    const cleanup = () => {
      listeners.forEach(({ event, handler }) => removeListener(request, event, handler));
      listeners.length = 0;

      if (typeof originalWrite === 'function') {
        request.write = originalWrite;
      }

      if (typeof originalEnd === 'function') {
        request.end = originalEnd;
      }
    };

    const trackedEvents: Array<'finish' | 'close' | 'error'> = ['finish', 'close', 'error'];
    trackedEvents.forEach(event => {
      const listener = addOnceListener(request, event, finalize);
      if (listener) {
        listeners.push({ event, handler: listener });
      }
    });

    if (!listeners.length) {
      defer(finalize);
    } else if (request.writableFinished || request.finished) {
      defer(finalize);
    }
  });

  request[BODY_CAPTURE_PROMISE] = promise;
  promise.finally(() => {
    delete request[BODY_CAPTURE_PROMISE];
  });

  return promise;
}

function pushExistingOutputData(
  req: NodeLikeClientRequest & {
    outputData?: Array<{ data: string | Buffer; encoding?: BufferEncoding }>;
  },
  sink: (chunk: Buffer) => void
): void {
  if (!Array.isArray(req.outputData)) {
    return;
  }

  req.outputData.forEach(entry => {
    const buffer = toBuffer(entry.data, entry.encoding);
    if (buffer) {
      sink(buffer);
    }
  });
}

function toBuffer(chunk: any, encoding?: BufferEncoding): Buffer | undefined {
  if (chunk === undefined || chunk === null) {
    return undefined;
  }

  if (Buffer.isBuffer(chunk)) {
    return chunk;
  }

  if (typeof chunk === 'string') {
    return Buffer.from(chunk, encoding);
  }

  if (ArrayBuffer.isView(chunk)) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }

  if (chunk instanceof ArrayBuffer) {
    return Buffer.from(chunk);
  }

  return Buffer.from(String(chunk));
}

function addOnceListener(
  target: IHttpRequestObject,
  event: string,
  listener: (...args: any[]) => void
): ((...args: any[]) => void) | null {
  if (typeof target.once === 'function') {
    target.once(event, listener);
    return listener;
  }

  if (typeof target.on === 'function') {
    const wrapped = (...args: any[]) => {
      removeListener(target, event, wrapped);
      listener(...args);
    };
    target.on(event, wrapped);
    return wrapped;
  }

  if (typeof target.addListener === 'function') {
    const wrapped = (...args: any[]) => {
      removeListener(target, event, wrapped);
      listener(...args);
    };
    target.addListener(event, wrapped);
    return wrapped;
  }

  return null;
}

function removeListener(
  target: IHttpRequestObject,
  event: string,
  listener: (...args: any[]) => void
): void {
  if (typeof target.removeListener === 'function') {
    target.removeListener(event, listener);
    return;
  }

  if (typeof target.off === 'function') {
    target.off(event, listener);
    return;
  }

  if (typeof target.removeEventListener === 'function') {
    target.removeEventListener(event, listener);
  }
}

function escapeStringWindows(str: string): string {
  return (
    '"' +
    str
      .replace(/"/g, '""')
      .replace(/%/g, '"%"')
      .replace(/\\/g, '\\\\')
      .replace(/[\r\n]+/g, '"^$&"') +
    '"'
  );
}

function escapeStringPosix(str: string): string {
  function escapeCharacter(x: string): string {
    const code = x.charCodeAt(0);
    if (code < 256) {
      return code < 16 ? `\\x0${code.toString(16)}` : `\\x${code.toString(16)}`;
    }
    const hex = code.toString(16);
    return `\\u${`0000${hex}`.slice(-4)}`;
  }

  if (/[^\x20-\x7E]|'/.test(str)) {
    return `$'${str
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/[^\x20-\x7E]/g, escapeCharacter)}'`;
  }

  return `'${str}'`;
}
