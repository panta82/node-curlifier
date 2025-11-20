import {
  IBodySource,
  INormalizedHeaderMap,
  FORM_CONTENT_TYPE,
  CURL_IGNORED_HEADER_NAMES,
  escapeForPlatform,
} from './common';
import { ClientRequest } from 'http';
import { format } from 'url';

function getHeaderValue(headers: INormalizedHeaderMap, name: string): string | undefined {
  const entry = headers[name.toLowerCase()];
  return entry ? entry.value : undefined;
}

export function buildCurlCommand(req: ClientRequest, body?: IBodySource): string {
  const headers = normalizeHeaders(req);
  const bodyString = stringifyBody(body);
  const command: string[] = ['curl'];

  // Build URL exactly like the original: url.format({ protocol, port, host }) + path
  const agent = (req as any).agent || {};
  const urlString =
    format({
      protocol: agent.protocol,
      port: agent.port,
      host: getHeaderValue(headers, 'host'),
    }) + (req as any).path;
  const escapedUrl = escapeForPlatform(urlString.replace(/[[{}\]]/g, '\\$&'));
  command.push(escapedUrl);

  const defaultMethod = bodyString ? 'POST' : 'GET';
  const actualMethod = req.method || defaultMethod;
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

export function stringifyBody(body?: IBodySource): string {
  if (body === undefined) {
    return '';
  }
  return typeof body === 'string' ? body : body.toString();
}

export function normalizeHeaders(req: ClientRequest): INormalizedHeaderMap {
  const normalized: INormalizedHeaderMap = {};
  const nodeHeaders =
    (req as any)._headers || (typeof req.getHeaders === 'function' ? req.getHeaders() : undefined);

  if (!nodeHeaders) {
    return normalized;
  }

  for (const [rawName, rawValue] of Object.entries(nodeHeaders)) {
    if (rawValue === undefined || rawValue === null) {
      continue;
    }

    const value = Array.isArray(rawValue) ? rawValue.join(', ') : String(rawValue);
    const lowerName = rawName.toLowerCase();
    normalized[lowerName] = { originalName: rawName, value };
  }

  return normalized;
}

export function trimHeaderPseudoName(name: string): string {
  return name.replace(/^:/, '');
}

export function shouldAddInsecureFlag(): boolean {
  if (typeof process === 'undefined' || !process.env) {
    return false;
  }
  return process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0';
}
