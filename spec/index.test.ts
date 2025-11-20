import { EventEmitter } from 'events';

import { IHttpRequestObject, requestToCurl, requestToCurlWithData } from '../src/index';

class MockClientRequest extends EventEmitter implements IHttpRequestObject {
  method = 'POST';
  protocol = 'https:';
  path = '/api/resource';
  host = 'cli.example.com';
  headers = {
    host: 'cli.example.com',
    'content-type': 'text/plain',
  };

  getHeaders() {
    return this.headers;
  }

  write(chunk: any) {
    this.emit('wrote', chunk);
    return true;
  }

  end(chunk?: any) {
    if (chunk) {
      this.write(chunk);
    }
    this.emit('finish');
    this.emit('close');
    return this;
  }
}

describe('requestToCurl', () => {
  it('builds curl commands for simple GET requests', () => {
    const curl = requestToCurl({
      url: 'https://example.com/foo?bar=baz',
      method: 'GET',
      headers: {
        host: 'example.com',
        accept: 'application/json',
      },
    });

    expect(curl).toBe("curl 'https://example.com/foo?bar=baz' -H 'accept: application/json' --compressed");
  });

  it('renders form data and omits generated headers', () => {
    const curl = requestToCurl(
      {
        protocol: 'https:',
        host: 'api.example.com',
        path: '/submit',
        method: 'POST',
        headers: {
          host: 'api.example.com',
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': '13',
        },
      },
      'msg=Hello',
    );

    expect(curl).toBe(
      "curl 'https://api.example.com/submit' -H 'content-type: application/x-www-form-urlencoded' --data 'msg=Hello' --compressed",
    );
    expect(curl).not.toContain('content-length');
  });
});

describe('requestToCurlWithData', () => {
  it('captures streamed data when no body is provided', async () => {
    const req = new MockClientRequest();
    const curlPromise = requestToCurlWithData(req);

    req.write('hello');
    req.end(' world');

    await expect(curlPromise).resolves.toContain("--data-binary 'hello world'");
  });

  it('times out and returns captured data for streaming requests', async () => {
    // Create a request that doesn't finish naturally (like SSE)
    const req = new MockClientRequest();
    // Override end to not emit finish/close events
    req.end = function (chunk?: any) {
      if (chunk) {
        this.write(chunk);
      }
      return this;
    };

    const startTime = Date.now();
    const curlPromise = requestToCurlWithData(req, undefined, 100); // 100ms timeout

    // Write some data but don't finish the request
    req.write('partial');
    req.write(' data');

    const curl = await curlPromise;
    const elapsed = Date.now() - startTime;

    // Should resolve after timeout with captured data
    expect(curl).toContain("--data-binary 'partial data'");
    expect(elapsed).toBeGreaterThanOrEqual(90); // Allow some margin for timing
    expect(elapsed).toBeLessThan(200); // Should not take too long
  });

  it(
    'uses DEFAULT_TIMEOUT_MS when timeout is true',
    async () => {
      const req = new MockClientRequest();
      req.end = function (chunk?: any) {
        if (chunk) {
          this.write(chunk);
        }
        return this;
      };

      const startTime = Date.now();
      const curlPromise = requestToCurlWithData(req, undefined, true);

      req.write('test');

      const curl = await curlPromise;
      const elapsed = Date.now() - startTime;

      expect(curl).toContain("--data-binary 'test'");
      expect(elapsed).toBeGreaterThanOrEqual(4900); // DEFAULT_TIMEOUT_MS is 5000
      expect(elapsed).toBeLessThan(5100);
    },
    6000
  ); // Increase Jest timeout to 6 seconds

  it('does not timeout when timeout is false', async () => {
    const req = new MockClientRequest();
    req.end = function (chunk?: any) {
      if (chunk) {
        this.write(chunk);
      }
      return this;
    };

    const curlPromise = requestToCurlWithData(req, undefined, false);
    req.write('test');

    // Wait a bit to ensure it doesn't timeout
    await new Promise(resolve => setTimeout(resolve, 100));

    // Manually finish the request
    req.emit('finish');
    req.emit('close');

    const curl = await curlPromise;
    expect(curl).toContain("--data-binary 'test'");
  });
});
