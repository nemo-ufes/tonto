// `npm run dev [folder]`: builds what the extension runs, keeps rebuilding it
// as the sources change, and opens a VS Code Extension Development Host on a
// folder of models -- the F5 loop, from a terminal. Stop with Ctrl+C.
//
// The folder defaults to the documentation's university example, which has
// several packages and a real taxonomy. Reload the host window ("Developer:
// Reload Window") to pick up a rebuilt extension or language server.
//
// `code` is VS Code's launcher; TONTO_VSCODE_CLI names another, as for
// `npm run dev:install`.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const language = join(root, 'packages/language');
const extension = join(root, 'packages/extension');
const windows = process.platform === 'win32';
const npm = windows ? 'npm.cmd' : 'npm';
const npx = windows ? 'npx.cmd' : 'npx';

const folder = resolve(process.argv[2] ?? join(root, 'packages/documentation/examples/university'));
if (!existsSync(folder)) {
    console.error(`${folder} does not exist. Name a folder of .tonto files: npm run dev -- <folder>`);
    process.exit(1);
}

function run(command, args, cwd = root) {
    const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: windows });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Object.assign(new Error(`${command} ${args.join(' ')} failed`), { exitCode: result.status ?? 1 });
}

/** Newest modification time of the files under a directory. */
function newest(directory) {
    return readdirSync(directory, { withFileTypes: true, recursive: true })
        .filter(entry => entry.isFile())
        .reduce((latest, entry) => Math.max(latest, statSync(join(entry.parentPath, entry.name)).mtimeMs), 0);
}

try {
    // The generated parser is checked in, so a grammar nobody touched need
    // not be generated again -- which also keeps a Node release whose URL
    // parser the generator's schema check trips on from blocking a launch.
    const generated = join(language, 'src/generated/ast.ts');
    const grammarChanged = !existsSync(generated)
        || Math.max(newest(join(language, 'src/grammar')), statSync(join(language, 'src/tonto.langium')).mtimeMs) > statSync(generated).mtimeMs;
    if (grammarChanged) {
        console.log('The grammar changed; generating the parser...');
        try {
            run(npm, ['run', 'langium:generate']);
        } catch (error) {
            if (Number(process.versions.node.split('.')[0]) >= 24) {
                console.error(`langium generate fails on Node ${process.versions.node}; CI uses Node 22. Run "nvm use" (the repository's .nvmrc) and try again.`);
            }
            throw error;
        }
    }
    console.log('Building tonto-language...');
    run(npx, ['tsc', '-b', 'tsconfig.json'], language);
    console.log('Bundling the extension...');
    run(npx, ['tsc', '--noEmit'], extension);
    run(process.execPath, ['esbuild.mjs'], extension);
} catch (error) {
    console.error(error.message);
    process.exit(error.exitCode ?? 1);
}

// The language package compiles to out/, which the extension's bundle reads
// through its package exports; the server is bundled from the sources. So
// both watchers are needed for an edit anywhere to reach the host.
const watchers = [
    spawn(npx, ['tsc', '-b', 'tsconfig.json', '--watch', '--preserveWatchOutput'], { cwd: language, stdio: 'inherit', shell: windows }),
    spawn(process.execPath, ['esbuild.mjs', '--watch'], { cwd: extension, stdio: 'inherit' })
];

const cli = process.env.TONTO_VSCODE_CLI || 'code';
const args = ['--new-window', `--extensionDevelopmentPath=${extension}`, folder];
const host = spawnSync(cli, windows ? args.map(argument => `"${argument}"`) : args, { stdio: 'inherit', shell: windows });
if (host.error || host.status !== 0) {
    console.error(`Could not run "${cli}"${host.error ? ` (${host.error.message})` : ''}. In VS Code, run "Shell Command: Install 'code' command in PATH", or set TONTO_VSCODE_CLI.`);
    for (const watcher of watchers) watcher.kill();
    process.exit(1);
}
console.log(`\nExtension Development Host opened on ${folder}.`);
console.log('Watching for changes; reload the host window to pick them up. Ctrl+C stops watching.\n');

const stop = () => {
    for (const watcher of watchers) watcher.kill();
    process.exit(0);
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
