import * as http from 'http';
import * as https from 'https';
import type { Socket } from 'net';

/** Keeps the line for the next request, as Node's agent does, but without its ping every few seconds. */
const quietly = <T extends http.Agent>(agent: T): T => {
  (agent as unknown as { keepSocketAlive: (socket: Socket) => boolean }).keepSocketAlive = (socket) => { socket.unref(); return true; };
  return agent;
};
const plain = quietly(new http.Agent({ keepAlive: true, maxFreeSockets: 1 }));
const secure = quietly(new https.Agent({ keepAlive: true, maxFreeSockets: 1 }));

/**
 * A GET whose answer may take minutes. `fetch` cannot do it: it gives up after five minutes, and it
 * pings an idle connection every minute, which wakes a sleeping phone each time.
 * `onHeld`: the server's first byte is here, so it has the request and is waiting.
 */
export function quietGet(url: string, options: {
  headers?: Record<string, string>; signal?: AbortSignal | undefined; timeoutMs: number; onHeld?: (() => void) | undefined;
}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const safe = url.startsWith('https:');
    const chunks: Buffer[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = (safe ? https : http).get(url, {
      agent: safe ? secure : plain, headers: options.headers ?? {}, ...(options.signal ? { signal: options.signal } : {}),
    }, (response) => {
      response.on('data', (chunk: Buffer) => {
        if (!chunks.length && response.statusCode === 200) options.onHeld?.();
        chunks.push(chunk);
      });
      response.on('end', () => {
        clearTimeout(timer);
        if (response.complete) resolve(new Response(Buffer.concat(chunks), { status: response.statusCode ?? 502 }));
        else reject(new Error('the answer was cut off'));
      });
      response.on('error', failed);
    });
    const failed = (error: Error): void => { clearTimeout(timer); reject(error); };
    request.on('error', failed);
    // After a sleep every timer is due at once, before the answer that came meanwhile is read: look once more.
    timer = setTimeout(() => {
      timer = setTimeout(() => request.destroy(new Error(`no answer in ${options.timeoutMs} ms`)), 1_000);
    }, options.timeoutMs);
  });
}
