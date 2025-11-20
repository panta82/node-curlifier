import { IHttpRequestObject, coerceBodyInput } from './common';
import { buildCurlCommand } from './parsing';
import { captureBodyFromRequest } from './streaming';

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

export type { IHttpRequestObject } from './common';
