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
});
