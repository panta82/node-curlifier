import { OutgoingHttpHeaders } from 'http';

export type IHeaderValue = string | number | string[];
export type IBodySource = string | Buffer | undefined;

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

export type NormalizedHeader = { originalName: string; value: string };
export type NormalizedHeaderMap = Record<string, NormalizedHeader>;

export type NodeLikeClientRequest = IHttpRequestObject & {
  write: (chunk: any, encoding?: any, cb?: any) => any;
  end: (chunk?: any, encoding?: any, cb?: any) => any;
};

export const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';
export const CURL_IGNORED_HEADER_NAMES = ['host', 'method', 'path', 'scheme', 'version'];
export const BODY_CAPTURE_PROMISE = Symbol('pure-request-to-curl:body-promise');
export const BODY_CAPTURE_RESULT = Symbol('pure-request-to-curl:body-result');

export const defer =
  typeof setImmediate === 'function'
    ? setImmediate
    : (fn: () => void) => {
        setTimeout(fn, 0);
      };

export const escapeForPlatform = (() => {
  const isWindows =
    typeof process !== 'undefined' && !!process.platform && process.platform.startsWith('win');
  return isWindows ? escapeStringWindows : escapeStringPosix;
})();

export function escapeStringWindows(str: string): string {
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

export function escapeStringPosix(str: string): string {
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

export function coerceBodyInput(value: any): IBodySource {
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

