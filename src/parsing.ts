import {
  IHttpRequestObject,
  IBodySource,
  NormalizedHeaderMap,
  FORM_CONTENT_TYPE,
  CURL_IGNORED_HEADER_NAMES,
  escapeForPlatform,
} from './common';
import { OutgoingHttpHeaders } from 'http';

function getHeaderValue(headers: NormalizedHeaderMap, name: string): string | undefined {
  const entry = headers[name.toLowerCase()];
  return entry ? entry.value : undefined;
}

export function buildCurlCommand(req: IHttpRequestObject, body?: IBodySource): string {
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

export function stringifyBody(body?: IBodySource): string {
  if (body === undefined) {
    return '';
  }
  return typeof body === 'string' ? body : body.toString();
}

export function normalizeHeaders(req: IHttpRequestObject): NormalizedHeaderMap {
  const normalized: NormalizedHeaderMap = {};
  const nodeHeaders =
    req._headers || (typeof req.getHeaders === 'function' ? req.getHeaders() : undefined);
  const sources: Array<Record<string, any> | OutgoingHttpHeaders | undefined> = [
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

export function resolveRequestUrl(req: IHttpRequestObject, headers: NormalizedHeaderMap): string {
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

export function determineProtocol(req: IHttpRequestObject, headers: NormalizedHeaderMap): string {
  const candidate =
    req.protocol ||
    req.agent?.protocol ||
    req.agent?.options?.protocol ||
    getHeaderValue(headers, ':scheme') ||
    (req as any).scheme;
  return normalizeProtocol(candidate);
}

export function normalizeProtocol(protocol?: string | null): string {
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

export function getAbsoluteUrl(req: IHttpRequestObject, protocol: string): string | undefined {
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

export function isAbsoluteUrl(value: string): boolean {
  return /^[a-z][a-z\d+\-.]*:\/\//i.test(value);
}

export function resolvePath(req: IHttpRequestObject, headers: NormalizedHeaderMap): string {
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

export function ensureAbsolutePath(path: string): string {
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

export function determineExplicitPort(req: IHttpRequestObject): string | undefined {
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

export function includePortIfNeeded(host: string, port: string | undefined, protocol: string): string {
  const normalizedHost = host || 'localhost';
  if (!port || hostHasPort(normalizedHost) || isDefaultPort(port, protocol)) {
    return normalizedHost;
  }

  if (normalizedHost.startsWith('[')) {
    return `${normalizedHost}:${port}`;
  }

  return `${normalizedHost}:${port}`;
}

export function hostHasPort(host: string): boolean {
  if (!host) {
    return false;
  }

  if (host.startsWith('[')) {
    return host.includes(']:');
  }

  return host.includes(':');
}

export function isDefaultPort(port: string, protocol: string): boolean {
  return (protocol === 'https:' && port === '443') || (protocol === 'http:' && port === '80');
}

export function escapeUrlCharacters(url: string): string {
  return url.replace(/[[{}\]]/g, '\\$&');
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

