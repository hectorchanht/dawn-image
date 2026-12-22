/**
 * Coverage burn (2026-12-21): the package as consumers get it. Every other
 * suite imports src/ through Vite, which forgives things plain Node does not
 * (extensionless imports, missing exports entries). Here the real build runs
 * and a separate Node process imports it by package name.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
