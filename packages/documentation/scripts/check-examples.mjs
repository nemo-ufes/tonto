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
 * A block of ```axioms or ```state takes the same words, and is part of the
 * workspace of its group. Each state is evaluated too, with the axioms that
 * the ontology declares: "invalid" on a state says that it breaks one, and
 * "warns" that something else is said of it, such as a conjecture it refutes.
 * What the page shows of an evaluation is compared with what it gives:
 *
 *   ```json group=shop file=tonto.json
 *                               a file of the workspace, written as it is
 *   ```text group=shop evaluates=monday.state state=Later
 *                               each line is "<query> = <result>", or an error
 *                               or a warning as `tonto evaluate` prints it.
 *                               Without "state=" it is about the first state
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
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statesOf, TontoSession } from 'tonto-language';

const content = join(dirname(fileURLToPath(import.meta.url)), '..', 'content');

async function pages(folder) {
    const entries = await readdir(folder, { withFileTypes: true });
    const found = await Promise.all(entries.map(entry => entry.isDirectory()
        ? pages(join(folder, entry.name))
        : entry.name.endsWith('.mdx') ? [join(folder, entry.name)] : []));
    return found.flat();
}

const FILES = { tonto: 'model.tonto', axioms: 'rules.axioms', state: 'example.state', json: 'tonto.json' };

/** The blocks of a page that are checked, with the line each starts on. */
function blocks(text) {
    const found = [];
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++) {
        const open = /^(\s*)```(tonto|axioms|state|json|text)\b(.*)$/.exec(lines[index]);
        if (!open) continue;
        const start = index + 1;
        const body = [];
        while (++index < lines.length && !/^\s*```\s*$/.test(lines[index])) body.push(lines[index].slice(open[1].length));
        const meta = Object.fromEntries(open[3].trim().split(/\s+/).filter(Boolean)
            .map(word => word.includes('=') ? word.split('=', 2) : [word, true]));
        // Other JSON and text is not about an example.
        if (['json', 'text'].includes(open[2]) && !meta.group) continue;
        found.push({ line: start, language: open[2], source: body.join('\n') + '\n', meta });
    }
    return found;
}

/** What is wrong with the states of a file of a page, or with what the page says of them. */
async function evaluation(session, folder, { meta, source }, results) {
    const file = meta.file ?? FILES.state, states = statesOf({ source: file, text: source });
    for (const { name } of states) {
        // A file with several states says which one it shows, as in `evaluates=monday.state state=Later`.
        const shown = results.filter(one => one.meta.evaluates === file && (one.meta.state ?? states[0].name) === name).flatMap(one => one.source.split('\n').filter(Boolean));
        const problem = await evaluated(session, folder, { file: join(folder, file), state: name }, meta, shown);
        if (problem) return states.length > 1 ? `${name} ${problem}` : problem;
    }
}

async function evaluated(session, folder, state, meta, shown) {
    const isFinding = line => /^\S+:\d+:\d+ (warning )?\[/.test(line), [findings, answers] = [shown.filter(isFinding), shown.filter(line => !isFinding(line))];
    const { diagnostics, answers: given } = await session.evaluateState({ ...state, queries: answers.map(line => line.slice(0, line.lastIndexOf(' = '))) });
    const said = (severity, word) => diagnostics.filter(one => one.severity === severity)
        .map(one => `${isAbsolute(one.file) ? relative(folder, one.file) : one.file}:${one.line}:${one.column} ${word}[${one.code}] ${one.message}`);
    const found = said('error', ''), all = [...found, ...said('warning', 'warning ')];
    if (meta.invalid ? !found.length : found.length) return meta.invalid ? 'is marked invalid, but the state is valid' : `is not a valid state\n    ${found.join('\n    ')}`;
    const missing = [...findings.filter(line => !all.includes(line)), ...answers.filter(line => !given.some(one => `${one.query} = ${one.result}` === line))];
    if (missing.length) return `is shown with results it does not have\n    ${missing.join('\n    ')}\n  but gives\n    ${[...all, ...given.map(one => `${one.query} = ${one.result}`)].join('\n    ')}`;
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
            const results = group.filter(block => block.meta.evaluates), written = group.filter(block => !block.meta.evaluates);
            for (const block of written) {
                const file = join(folder, block.meta.file ?? FILES[block.language]);
                sources.set(file, (sources.get(file) ?? '') + block.source + (block.language === 'tonto' ? '\n' : ''));
            }
            const files = [];
            for (const [file, text] of sources) {
                await mkdir(dirname(file), { recursive: true });
                await writeFile(file, !file.endsWith('.tonto') || HEADER.test(text) ? text : `ontology example\n${text}`);
                if (!file.endsWith('.json')) files.push(file);
            }
            const session = new TontoSession({ workspace: folder });
            for (const block of written.filter(one => one.language === 'state')) {
                const problem = await evaluation(session, folder, block, results);
                if (problem) failures.push(`${name}:${block.line} ${problem}`);
            }
            for (const { line, meta } of results) {
                if (!sources.has(join(folder, meta.evaluates))) failures.push(`${name}:${line} evaluates ${meta.evaluates}, which the page does not show`);
            }
            const reported = await session.validateFiles(files);
            // A check reports what a state breaks. "invalid" and "warns" have said so already, and what exactly it is was compared above.
            const isMeant = (item, word) => written.some(one => one.language === 'state' && one.meta[word] && join(folder, one.meta.file ?? FILES.state) === item.file);
            const errors = reported.filter(item => item.severity === 'error' && !isMeant(item, 'invalid'));
            // The conjecture that such a state refutes is reported where it is written too.
            const isRefuted = item => item.code === 'conjecture-refuted' && written.some(one => one.language === 'state' && one.meta.warns);
            const warnings = reported.filter(item => item.severity !== 'error' && !isMeant(item, 'warns') && !isRefuted(item));
            const first = group[0];
            const where = `${name}:${first.line}`;
            const describe = items => items.map(item => `    ${relative(folder, item.file)}:${item.line} ${item.code}: ${item.message}`).join('\n');
            if (first.meta.invalid && first.language !== 'state') {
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
