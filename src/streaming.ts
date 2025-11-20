import { ClientRequest } from 'http';
import {
  IBodySource,
  BODY_CAPTURE_PROMISE,
  BODY_CAPTURE_RESULT,
  createTimeoutError,
  defer,
} from './common';

export function captureBodyFromRequest(req: ClientRequest): Promise<Buffer | undefined> {
  const request = req as ClientRequest & {
    [BODY_CAPTURE_PROMISE]?: Promise<Buffer | undefined>;
    [BODY_CAPTURE_RESULT]?: Buffer | undefined;
  };

  if (Object.prototype.hasOwnProperty.call(request, BODY_CAPTURE_RESULT)) {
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

    const pushChunkIfPresent = (chunk: any, encoding?: any) => {
      if (chunk === undefined || chunk === null || typeof chunk === 'function') {
        return;
      }
      const actualEncoding =
        typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined;
      pushChunk(chunk, actualEncoding);
    };

    pushExistingOutputData(request, pushChunk);

    const originalWrite = request.write;
    const originalEnd = request.end;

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

    if (typeof originalWrite === 'function') {
      request.write = function interceptedWrite(
        this: unknown,
        chunk: any,
        encoding?: any,
        _cb?: any
      ) {
        pushChunkIfPresent(chunk, encoding);
        return originalWrite.apply(this, arguments as any);
      };
    }

    if (typeof originalEnd === 'function') {
      request.end = function interceptedEnd(this: unknown, chunk?: any, encoding?: any, _cb?: any) {
        pushChunkIfPresent(chunk, encoding);
        const result = originalEnd.apply(this, arguments as any);
        finalize();
        return result;
      };
    }

    const alreadyEnded =
      request.writableFinished || request.finished || (request as any).writableEnded;
    if (alreadyEnded) {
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
  req: ClientRequest & {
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
  target: ClientRequest,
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
  target: ClientRequest,
  event: string,
  listener: (...args: any[]) => void
): void {
  if (typeof target.removeListener === 'function') {
    target.removeListener(event, listener);
    return;
  }

  if (typeof target.off === 'function') {
    target.off(event, listener);
  }
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs?: number): Promise<T> {
  if (timeoutMs === undefined || timeoutMs <= 0) {
    return promise;
  }

  let timeoutId: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timeoutId = undefined;
      reject(createTimeoutError(timeoutMs));
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  });
}

export async function waitForBody(req: ClientRequest, timeoutMs?: number): Promise<IBodySource> {
  return await withTimeout(captureBodyFromRequest(req), timeoutMs);
}
