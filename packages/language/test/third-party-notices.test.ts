import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, expect, test } from 'vitest';
import { writeThirdPartyNotices } from '../../extension/third-party-notices.mjs';

const folders: string[] = [];
const folder = () => { const root = mkdtempSync(join(tmpdir(), 'tonto-notices-')); folders.push(root); return root; };
afterEach(() => folders.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function library(root: string, name: string, license?: string) {
    const path = join(root, 'node_modules', name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name, version: '1.0.0', license }));
    writeFileSync(join(path, 'LICENSE.txt'), name + ' license text');
    writeFileSync(join(path, 'asset.wasm'), 'wasm placeholder');
    return path;
}

test('copied assets contribute full notices even without an esbuild import', () => {
    const root = folder(), pkg = library(root, 'copied', 'MIT'), out = join(root, 'NOTICES.txt');
    writeFileSync(join(pkg, 'CopyrightNotice.txt'), 'Additional attribution');
    const input = join(pkg, 'asset.wasm');
    expect(writeThirdPartyNotices([], out, { copiedInputs: [input] })).toBe(1);
    const text = readFileSync(out, 'utf8');
    for (const expected of ['copied@1.0.0', 'License: MIT', 'Copied runtime assets: asset.wasm', 'copied license text', 'Additional attribution']) expect(text).toContain(expected);
    expect(text).not.toContain('tonto extension');
});

test('combining solver and application metadata deduplicates packages and excludes build-only dependencies', () => {
    const root = folder(), pkg = library(root, 'shared', 'MIT'), out = join(root, 'NOTICES.txt');
    library(root, 'build-only', 'MIT');
    const input = join(pkg, 'asset.wasm'), metafile = { inputs: { [input]: { bytes: 1, imports: [] } }, outputs: {} };
    expect(writeThirdPartyNotices([metafile, metafile], out, { copiedInputs: [input] })).toBe(1);
    const text = readFileSync(out, 'utf8');
    expect(text.match(/shared@1\.0\.0/g)).toHaveLength(1);
    expect(text).not.toContain('build-only');
});

test('copied assets remain subject to the license checks', () => {
    for (const license of [undefined, 'GPL-3.0-only']) {
        const root = folder(), pkg = library(root, 'copied', license);
        expect(() => writeThirdPartyNotices([], join(root, 'NOTICES.txt'), { copiedInputs: [join(pkg, 'asset.wasm')] })).toThrow('Third-party licenses need a decision');
    }
});

test('the installed Z3 loader and WASM carry the exact upstream license', () => {
    const root = folder(), require = createRequire(import.meta.url), entry = require.resolve('z3-solver');
    const copiedInputs = ['z3-built.js', 'z3-built.wasm'].map(name => join(entry, '..', name));
    const out = join(root, 'NOTICES.txt');
    writeThirdPartyNotices([], out, { copiedInputs });
    expect(readFileSync(out, 'utf8')).toContain(readFileSync(join(entry, '..', '..', 'LICENSE.txt'), 'utf8').trim());
    expect(readFileSync(out, 'utf8')).toContain('Copied runtime assets: z3-built.js, z3-built.wasm');
});
