export type IHeaderValue = string | number | string[];
export type IBodySource = string | Buffer | undefined;

export type INormalizedHeader = { originalName: string; value: string };
export type INormalizedHeaderMap = Record<string, INormalizedHeader>;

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

export function createTimeoutError(timeoutMs: number): NodeJS.ErrnoException {
  const error = new Error(`requestToCurl timed out after ${timeoutMs}ms`) as NodeJS.ErrnoException;
  error.code = 'ETIMEDOUT';
  return error;
}
