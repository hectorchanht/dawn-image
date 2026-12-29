/**
 * Coverage burn (2026-12-28): the library in a real browser. Every other
 * suite runs in Node, where src/codecs.ts preloads the WASM itself; browsers
 * take the other path (each codec fetches its own .wasm from the bundle),
 * which until now only ran against mocks.
 *
 * Needs Chrome: set CHROME_PATH, or have it in a usual place. Without one
 * the suite is reported as skipped, not passed.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p): p is string => !!p && existsSync(p));

const PAGE = `
import { convert, decode } from ${JSON.stringify(path.join(root, 'src/index.ts'))};
const canvas = new OffscreenCanvas(32, 16);
const ctx = canvas.getContext('2d');
ctx.fillStyle = 'rgb(200, 40, 40)';
ctx.fillRect(0, 0, 32, 16);
const out = {};
for (const format of ['webp', 'jpeg', 'png', 'avif']) {
  try {
    const file = await convert(ctx.getImageData(0, 0, 32, 16), { format, width: 16 });
    const blob = new Blob([file.data], { type: file.mimeType });
    // The browser's own decoder is an independent check on our bytes.
    const native = await createImageBitmap(blob);
    const ours = await decode(blob);
    out[format] = { native: [native.width, native.height], ours: [ours.width, ours.height], rgba: [...ours.data.slice(0, 4)] };
  } catch (e) { out[format] = String(e); }
}
await fetch('/result', { method: 'POST', body: JSON.stringify(out) });
`;
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html' };

describe.skipIf(!chrome)('real browser (headless Chrome, Vite bundle)', () => {
  let dir: string | undefined;
  let server: Server | undefined;
  let browser: ChildProcess | undefined;
  let result: Record<string, unknown>;

  beforeAll(async () => {
    mkdirSync(path.join(root, 'scratch'), { recursive: true });
    dir = mkdtempSync(path.join(root, 'scratch', 'browser-test-'));
    writeFileSync(path.join(dir, 'index.html'), '<script type="module" src="./main.js"></script>');
    writeFileSync(path.join(dir, 'main.js'), PAGE);
    await build({
      root: dir, configFile: false, logLevel: 'silent', worker: { format: 'es' }, build: { target: 'esnext' },
    });
    const dist = path.join(dir, 'dist');
    let report!: (body: string) => void;
    const reported = new Promise<string>((resolve) => { report = resolve; });
    server = createServer((req, res) => {
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => { body += chunk; }).on('end', () => { res.end(); report(body); });
        return;
      }
      const file = path.join(dist, req.url === '/' ? 'index.html' : req.url!);
      if (!existsSync(file)) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    });
    await new Promise<void>((resolve) => { server!.listen(0, '127.0.0.1', resolve); });
    const { port } = server.address() as AddressInfo;
    browser = spawn(chrome!, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${path.join(dir, 'profile')}`, `http://127.0.0.1:${port}/`,
    ], { stdio: 'ignore' });
    const died = new Promise<never>((_, reject) => {
      browser!.once('error', reject);
      browser!.once('exit', (code) => reject(new Error(`Chrome exited early (${code})`)));
    });
    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('no result from the page after 40 s')), 40_000).unref();
    });
    result = JSON.parse(await Promise.race([reported, died, timeout]));
  }, 60_000);

  afterAll(async () => {
    if (browser && browser.exitCode === null) {
      const gone = new Promise((resolve) => { browser!.once('exit', resolve); });
      browser.kill();
      await gone;
    }
    server?.closeAllConnections();
    server?.close();
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it.each(['webp', 'jpeg', 'png', 'avif'])('%s encodes, resizes and decodes; Chrome reads the file too', (format) => {
    expect(result[format]).toMatchObject({ native: [16, 8], ours: [16, 8] });
    const { rgba } = result[format] as { rgba: number[] };
    [200, 40, 40, 255].forEach((v, i) => expect(Math.abs(rgba[i]! - v), `channel ${i} of ${rgba}`).toBeLessThanOrEqual(6));
  });
});
