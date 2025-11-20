import {
  IHttpRequestObject,
  NodeLikeClientRequest,
  BODY_CAPTURE_PROMISE,
  BODY_CAPTURE_RESULT,
  defer,
} from './common';

export function isClientRequestLike(req: IHttpRequestObject): req is NodeLikeClientRequest {
  return !!req && typeof req.write === 'function' && typeof req.end === 'function';
}

export function captureBodyFromRequest(
  req: IHttpRequestObject,
  timeoutMs?: number
): Promise<Buffer | undefined> {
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

      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }

      if (typeof originalWrite === 'function') {
        request.write = originalWrite;
      }

      if (typeof originalEnd === 'function') {
        request.end = originalEnd;
      }
    };

    // Set up timeout if provided
    let timeoutId: NodeJS.Timeout | undefined;
    if (timeoutMs !== undefined && timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          const body = chunks.length ? Buffer.concat(chunks) : undefined;
          request[BODY_CAPTURE_RESULT] = body;
          resolve(body);
        }
      }, timeoutMs);
    }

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

export function pushExistingOutputData(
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

export function toBuffer(chunk: any, encoding?: BufferEncoding): Buffer | undefined {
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

export function addOnceListener(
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

export function removeListener(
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
