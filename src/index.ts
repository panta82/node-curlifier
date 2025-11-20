import { IHttpRequestObject, coerceBodyInput } from './common';
import { buildCurlCommand } from './parsing';
import { captureBodyFromRequest } from './streaming';

/**
 * Default timeout in milliseconds for streaming requests.
 */
export const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Simple synchronous version of the requestToCurl. We will only process data if it's a string or Buffer. We will not process streams.
 */
export function requestToCurl(req: IHttpRequestObject, data?: any): string {
  const body = coerceBodyInput(data ?? (req as any)?.data);
  return buildCurlCommand(req, body);
}

/**
 * The same as requestToCurl, but async to allow processing streams in the data field.
 * @param timeout - Timeout in milliseconds. If `true`, uses DEFAULT_TIMEOUT_MS. If `false`, no timeout. If `undefined`, uses DEFAULT_TIMEOUT_MS.
 */
export async function requestToCurlWithData(
  req: IHttpRequestObject,
  data?: any,
  timeout?: number | boolean
): Promise<string> {
  const provided = data ?? (req as any)?.data;
  const immediate = coerceBodyInput(provided);

  if (immediate !== undefined) {
    return requestToCurl(req, immediate);
  }

  const timeoutMs = resolveTimeout(timeout);
  const captured = await captureBodyFromRequest(req, timeoutMs);
  return requestToCurl(req, captured);
}

function resolveTimeout(timeout?: number | boolean): number | undefined {
  if (timeout === false) {
    return undefined; // No timeout
  }
  if (timeout === true) {
    return DEFAULT_TIMEOUT_MS;
  }
  if (typeof timeout === 'number') {
    return timeout;
  }
  // undefined defaults to DEFAULT_TIMEOUT_MS
  return DEFAULT_TIMEOUT_MS;
}

export type { IHttpRequestObject } from './common';
