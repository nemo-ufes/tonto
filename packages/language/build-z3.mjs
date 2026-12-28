import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeThirdPartyNotices } from '../extension/third-party-notices.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/** Build once per distribution, with the upstream loader left unmodified. */
export async function buildZ3(destination) {
    mkdirSync(destination, { recursive: true });
    writeFileSync(join(destination, 'package.json'), JSON.stringify({ private: true, type: 'commonjs' }) + '\n');
    const result = await build({ entryPoints: [join(here, 'src/z3-worker.ts')], outfile: join(destination, 'worker.cjs'),
        bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['./z3-built'], metafile: true });
    const entry = require.resolve('z3-solver'), root = dirname(dirname(entry));
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const copiedInputs = ['z3-built.js', 'z3-built.wasm'].map(name => join(dirname(entry), name));
    for (const source of copiedInputs) cpSync(source, join(destination, basename(source)));
    writeFileSync(join(destination, 'version.json'), JSON.stringify({ name: 'Z3 WASM', version: pkg.version }) + '\n');
    // Copied solver assets are from the same pinned package whose code appears
    // in the metafile. Include its license explicitly alongside those assets.
    cpSync(join(root, 'LICENSE.txt'), join(destination, 'Z3-LICENSE.txt'));
    writeThirdPartyNotices([result.metafile], join(destination, 'THIRD-PARTY-NOTICES.txt'), { copiedInputs });
    return { ...result, copiedInputs };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await buildZ3(join(here, 'out/solvers/z3'));
