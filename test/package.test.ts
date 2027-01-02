/**
 * Coverage burn (2026-12-21): the package as consumers get it. Every other
 * suite imports src/ through Vite, which forgives things plain Node does not
 * (extensionless imports, missing exports entries). Here the real build runs
 * and a separate Node process imports it by package name.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pkg: string;

/** Run an ES module inside the built package; it prints one JSON value. */
function runInPackage(code: string): unknown {
  const file = path.join(pkg, 'consumer.mjs');
  writeFileSync(file, code);
  return JSON.parse(execFileSync(process.execPath, [file], { cwd: pkg, encoding: 'utf8' }));
}

beforeAll(() => {
  // Under the gitignored scratch/ so @jsquash still resolves from the repo's
  // node_modules, and the developer's own dist/ is left alone.
  mkdirSync(path.join(root, 'scratch'), { recursive: true });
  pkg = mkdtempSync(path.join(root, 'scratch', 'package-test-'));
  copyFileSync(path.join(root, 'package.json'), path.join(pkg, 'package.json'));
  execFileSync(process.execPath, [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    '-p', path.join(root, 'tsconfig.json'),
    '--outDir', path.join(pkg, 'dist'),
  ]);
});

afterAll(() => {
  if (pkg) rmSync(pkg, { recursive: true, force: true });
});

describe('built package in plain Node', () => {
  it('encodes, resizes and decodes every format via the package name', () => {
    const out = runInPackage(`
      import { convert, decode } from '@dawn-studio/image';
      const src = { data: new Uint8ClampedArray(16 * 8 * 4).fill(200), width: 16, height: 8 };
      const res = {};
      for (const format of ['webp', 'jpeg', 'png', 'avif']) {
        const file = await convert(src, { format, width: 8 });
        const back = await decode(file.data);
        res[format] = [file.mimeType, back.width, back.height];
      }
      console.log(JSON.stringify(res));
    `);
    expect(out).toEqual({
      webp: ['image/webp', 8, 4],
      jpeg: ['image/jpeg', 8, 4],
      png: ['image/png', 8, 4],
      avif: ['image/avif', 8, 4],
    });
  });

  it("the './presets' entry resolves and shares its constants with the main entry", () => {
    const out = runInPackage(`
      import * as main from '@dawn-studio/image';
      import * as presets from '@dawn-studio/image/presets';
      console.log(JSON.stringify([
        presets.PRESETS === main.PRESETS,
        presets.QUALITY_DEFAULTS === main.QUALITY_DEFAULTS,
        presets.QUALITY_DEFAULTS.webp,
      ]));
    `);
    expect(out).toEqual([true, true, 75]);
  });
});

describe('published tarball', () => {
  it('ships every file the exports map points at, and only dist + docs', () => {
    writeFileSync(path.join(pkg, 'stray.txt'), 'must not ship');
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: pkg, encoding: 'utf8' });
    const files = (JSON.parse(out)[0].files as { path: string }[]).map((f) => f.path);
    const { exports } = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8'));
    const targets = Object.values(exports as Record<string, string | Record<string, string>>)
      .flatMap((e) => (typeof e === 'string' ? [e] : Object.values(e)))
      .map((t) => t.replace(/^\.\//, ''));
    expect(targets.length).toBeGreaterThanOrEqual(5);
    expect(files).toEqual(expect.arrayContaining(targets));
    expect(files.filter((f) => !/^(dist\/|package\.json$|README|LICENSE)/.test(f))).toEqual([]);
  });
});

describe('published types', () => {
  it.each([
    ['NodeNext', 'NodeNext'],
    ['ESNext', 'bundler'],
  ])('a strict TypeScript consumer compiles (module %s, resolution %s)', (module, resolution) => {
    const file = path.join(pkg, 'consumer.mts');
    writeFileSync(file, `
      import { convert, definePreset, thumbnail, type ConvertOptions } from '@dawn-studio/image';
      import { PRESETS, type Preset } from '@dawn-studio/image/presets';
      const options: ConvertOptions = { format: 'avif', encoderOptions: { avif: { speed: 8 } } };
      const preset: Preset = definePreset({ ...PRESETS.avatar, position: 'top' });
      export const bytes: Promise<Uint8Array> = convert(new Uint8Array(), options).then((r) => r.data);
      void thumbnail(new Blob([]), preset, { maxPixels: 1 });
      // @ts-expect-error unknown output format
      void convert(new Uint8Array(), { format: 'gif' });
      // @ts-expect-error unknown preset name
      void thumbnail(new Uint8Array(), 'nope');
    `);
    // Throws, with tsc's output, on any type error.
    execFileSync(process.execPath, [
      path.join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--skipLibCheck',
      '--target', 'ES2022', '--lib', 'ES2022,DOM', '--module', module!, '--moduleResolution', resolution!, file,
    ], { cwd: pkg, encoding: 'utf8' });
  });
});

describe('browser bundle (Vite production build)', () => {
  const bundle = async (worker?: { format: 'es' }) => {
    const app = path.join(pkg, 'app');
    mkdirSync(app, { recursive: true });
    writeFileSync(path.join(app, 'index.html'), '<script type="module" src="./main.js"></script>');
    writeFileSync(path.join(app, 'main.js'), `import { convert } from '@dawn-studio/image'; globalThis.convert = convert;`);
    const result = await build({
      root: app, configFile: false, logLevel: 'silent', worker, build: { write: false, assetsInlineLimit: 0 },
      // Inline, so no config search is still reading the folder when a failed
      // build returns early and afterAll deletes it.
      css: { postcss: {} },
    });
    return (result as Extract<typeof result, { output: unknown }>).output;
  };

  it("with worker.format 'es': every codec's WASM is emitted and none is in the startup graph", async () => {
    const output = await bundle({ format: 'es' });
    const names = output.map((o) => o.fileName);
    for (const wasm of ['webp_enc', 'webp_dec', 'mozjpeg_enc', 'mozjpeg_dec', 'squoosh_png_bg', 'avif_enc', 'avif_dec', 'squoosh_resize_bg']) {
      expect(names.some((n) => n.includes(`${wasm}-`) && n.endsWith('.wasm')), wasm).toBe(true);
    }
    const startup = new Set<string>();
    const visit = (name: string) => {
      const chunk = output.find((o) => o.fileName === name);
      if (chunk?.type !== 'chunk' || startup.has(name)) return;
      startup.add(name);
      chunk.imports.forEach(visit);
    };
    output.forEach((o) => o.type === 'chunk' && o.isEntry && visit(o.fileName));
    expect(startup.size).toBeGreaterThan(0);
    const modules = output.flatMap((o) => (o.type === 'chunk' && startup.has(o.fileName) ? Object.keys(o.modules) : []));
    expect(modules.some((m) => m.endsWith('dist/codecs.js'))).toBe(true);
    expect(modules.filter((m) => /@jsquash\/.*\/(codec|lib)\//.test(m))).toEqual([]);
  });

  // BUG: README says Vite emits the .wasm "automatically", but with Vite's
  // default worker.format ('iife') the build fails outright: @jsquash/avif's
  // multi-threaded encoder spawns a code-split worker. Consumers must set
  // worker: { format: 'es' }; the README does not say so.
  it.fails('with the default Vite config the app builds', async () => {
    expect((await bundle()).length).toBeGreaterThan(0);
  });
});
