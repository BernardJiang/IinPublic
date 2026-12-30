// Run several sweep steps at once, each on its own phone(s) and host ports. Every output line is
// prefixed with the step's tag so the interleaved log stays readable.

import { spawn } from 'node:child_process';

function prefixLines(stream, tag, out, onLine = () => {}) {
  let pending = '';
  stream.on('data', (chunk) => {
    pending += chunk.toString();
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      out.write(`[${tag}] ${line}\n`);
      onLine(line);
    }
  });
  stream.on('end', () => {
    if (pending) out.write(`[${tag}] ${pending}\n`);
  });
}

/**
 * steps: [{ tag, command, args, env, cwd, timeoutMs, onLine }]. Resolves to
 * [{ tag, ok, status, error, durationMs, startedAt, skipped }] in the same order once every step has exited;
 * `skipped` counts the Playwright tests that skipped themselves ("  2 skipped" in its summary).
 */
export function runParallel(steps) {
  return Promise.all(steps.map((step) => new Promise((resolve) => {
    const startedAt = Date.now();
    const start = performance.now();
    const child = spawn(step.command, step.args, {
      cwd: step.cwd,
      env: step.env || process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let skipped = 0;
    prefixLines(child.stdout, step.tag, process.stdout, (line) => {
      const count = /^ {2}(\d+) skipped$/.exec(line.replace(/\x1b\[[0-9;]*m/g, ''))?.[1];
      if (count) skipped = Number(count);
      step.onLine?.(line);
    });
    prefixLines(child.stderr, step.tag, process.stderr);
    const timer = step.timeoutMs ? setTimeout(() => child.kill('SIGTERM'), step.timeoutMs) : null;
    const finish = (status, error) => {
      if (timer) clearTimeout(timer);
      resolve({ tag: step.tag, ok: status === 0, status, error, startedAt, durationMs: performance.now() - start, skipped });
    };
    child.once('error', (error) => finish(null, error.message));
    child.once('close', (status, signal) => finish(status, signal ? `killed by ${signal}` : ''));
  })));
}
