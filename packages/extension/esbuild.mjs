// Bundles both the extension host code and the language server into this
// package's out/ directory, so the packaged extension is self-contained
// (no reliance on node_modules/tonto-language being present at runtime).
import * as esbuild from 'esbuild';
import { copyFile } from 'node:fs/promises';
import { buildZ3 } from '../language/build-z3.mjs';
import { join } from 'node:path';
import languagePackage from '../language/package.json' with { type: 'json' };
import { writeThirdPartyNotices } from './third-party-notices.mjs';

const watch = process.argv.includes('--watch');
const minify = process.argv.includes('--minify');
const mcpVersion = process.env.TONTO_VERSION ?? languagePackage.version;

const commonOptions = {
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: true,
    metafile: true,
    minify,
    external: ['vscode']
};

const assets = format => ({ name: 'solver-assets', setup(build) {
    build.onLoad({ filter: /[/\\]solver-assets\.(?:ts|js)$/ }, () => ({
        contents: format === 'cjs' ? 'export const z3Directory = require("node:path").join(__dirname, "solvers/z3"); export const alloySource = require("node:path").join(__dirname, "solvers/ExploreAlloy.java");'
            : 'import {fileURLToPath} from "node:url"; export const z3Directory = fileURLToPath(new URL("./solvers/z3/", import.meta.url)); export const alloySource = fileURLToPath(new URL("./solvers/ExploreAlloy.java", import.meta.url));',
        loader: 'js'
    }));
} });
const solver = await buildZ3(join(process.cwd(), 'out/solvers/z3'));
await copyFile(new URL('../language/src/solvers/ExploreAlloy.java', import.meta.url), 'out/solvers/ExploreAlloy.java');
const contexts = await Promise.all([
    esbuild.context({
        ...commonOptions,
        entryPoints: ['src/extension.ts'],
        outfile: 'out/extension.cjs', plugins: [assets('cjs')]
    }),
    esbuild.context({
        ...commonOptions,
        entryPoints: ['../language/src/main.ts'],
        outfile: 'out/language-server.cjs', plugins: [assets('cjs')]
    }),
    esbuild.context({
        ...commonOptions,
        format: 'esm',
        define: { 'process.env.TONTO_VERSION': JSON.stringify(mcpVersion) },
        entryPoints: ['../mcp/src/index.ts'],
        outfile: 'out/tonto-mcp.mjs', plugins: [assets('esm')]
    }),
    // Claude Code's PostToolUse hook, staged beside the MCP runtime.
    esbuild.context({
        ...commonOptions,
        format: 'esm',
        entryPoints: ['../language/src/claude-hook.ts'],
        outfile: 'out/tonto-hook.mjs', plugins: [assets('esm')]
    })
]);

if (watch) {
    await Promise.all(contexts.map(ctx => ctx.watch()));
    console.log('esbuild watching for changes...');
} else {
    const results = await Promise.all(contexts.map(ctx => ctx.rebuild()));
    await Promise.all(contexts.map(ctx => ctx.dispose()));
    const count = writeThirdPartyNotices([...results.map(result => result.metafile), solver.metafile],
        'out/THIRD-PARTY-NOTICES.txt', { copiedInputs: solver.copiedInputs });
    console.log(`esbuild build complete; notices for ${count} bundled packages.`);
}
