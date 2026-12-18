/**
 * Validates every tonto block in the written pages, the way `tonto check`
 * would: a page whose example does not parse teaches the wrong thing, and the
 * pages this site replaced had several -- written for a grammar that had
 * since changed, and never run.
 *
 * A fenced block opened with ```tonto is checked. Words after the language
 * say how:
 *
 *   ```tonto                    must report nothing at all
 *   ```tonto warns              must report no error; the warnings, hints or
 *                               notes it draws are the point
 *   ```tonto invalid            must report an error (an example of what not
 *                               to write, or of the legacy syntax)
 *   ```tonto fragment           not checked: a piece of a declaration, shown
 *                               to name its parts
 *   ```tonto group=clinic       one piece of a model built over several
 *                               blocks; a group's blocks on one page are
 *                               joined in order and checked together
 *   ```tonto group=shop file=core.tonto
 *                               a piece of one file of a workspace
 *
 * A block with no `ontology` or `package` header is read as the body of a
 * one-file ontology, so a page can show three lines without the ceremony.
 *
 * Each folder under examples/ is a whole workspace, which pages embed with
 * <ModelFile>; it must validate with nothing reported at all.
 *
 *   node scripts/check-examples.mjs
 */
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TontoSession } from 'tonto-language';

const content = join(dirname(fileURLToPath(import.meta.url)), '..', 'content');

async function pages(folder) {
    const entries = await readdir(folder, { withFileTypes: true });
    const found = await Promise.all(entries.map(entry => entry.isDirectory()
        ? pages(join(folder, entry.name))
        : entry.name.endsWith('.mdx') ? [join(folder, entry.name)] : []));
    return found.flat();
}

/** The ```tonto blocks of a page, with the line each starts on. */
function blocks(text) {
    const found = [];
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++) {
        const open = /^(\s*)```tonto\b(.*)$/.exec(lines[index]);
        if (!open) continue;
        const start = index + 1;
        const body = [];
        while (++index < lines.length && !/^\s*```\s*$/.test(lines[index])) body.push(lines[index].slice(open[1].length));
        const meta = Object.fromEntries(open[2].trim().split(/\s+/).filter(Boolean)
            .map(word => word.includes('=') ? word.split('=', 2) : [word, true]));
        found.push({ line: start, source: body.join('\n') + '\n', meta });
    }
    return found;
}

const HEADER = /^\s*(ontology|package)\s/m;

const failures = [];
let checked = 0;

for (const page of (await pages(content)).sort()) {
    const name = relative(content, page);
    const groups = new Map();
    for (const block of blocks(await readFile(page, 'utf8'))) {
        if (block.meta.fragment) continue;
        const key = block.meta.group ? `group:${block.meta.group}` : `line:${block.line}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(block);
    }

    for (const group of groups.values()) {
        checked++;
        const folder = await mkdtemp(join(tmpdir(), 'tonto-docs-'));
        try {
            // Blocks of one group naming the same file, or none, are that file
            // in pieces: a tutorial's steps, each adding to the model before it.
            const sources = new Map();
            for (const block of group) {
                const file = join(folder, block.meta.file ?? 'model.tonto');
                sources.set(file, (sources.get(file) ?? '') + block.source + '\n');
            }
            const files = [];
            for (const [file, text] of sources) {
                await mkdir(dirname(file), { recursive: true });
                await writeFile(file, HEADER.test(text) ? text : `ontology example\n${text}`);
                files.push(file);
            }
            const reported = await new TontoSession({ workspace: folder }).validateFiles(files);
            const errors = reported.filter(item => item.severity === 'error');
            const warnings = reported.filter(item => item.severity !== 'error');
            const first = group[0];
            const where = `${name}:${first.line}`;
            const describe = items => items.map(item => `    ${relative(folder, item.file)}:${item.line} ${item.code}: ${item.message}`).join('\n');
            if (first.meta.invalid) {
                if (errors.length === 0) failures.push(`${where} is marked invalid, but validates`);
            } else if (errors.length > 0) {
                failures.push(`${where} has errors\n${describe(errors)}`);
            } else if (warnings.length > 0 && !first.meta.warns) {
                failures.push(`${where} reports something (mark it "warns" if that is the point)\n${describe(warnings)}`);
            }
        } finally {
            await rm(folder, { recursive: true, force: true });
        }
    }
}

// The example workspaces are whole ontologies the pages show file by file:
// each must validate with nothing reported at all.
const examples = join(content, '..', 'examples');
for (const example of (await readdir(examples, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isDirectory())) {
    checked++;
    const folder = join(examples, example.name);
    const files = (await readdir(folder)).filter(name => name.endsWith('.tonto')).map(name => join(folder, name));
    const reported = await new TontoSession({ workspace: folder }).validateFiles(files);
    if (reported.length > 0) {
        failures.push(`examples/${example.name} reports something\n${reported.map(item => `    ${relative(folder, item.file)}:${item.line} ${item.code}: ${item.message}`).join('\n')}`);
    }
}

if (failures.length > 0) {
    console.error(failures.join('\n\n'));
    console.error(`\n${failures.length} of ${checked} examples failed.`);
    process.exit(1);
}
console.log(`examples: ${checked} checked, all as marked`);
