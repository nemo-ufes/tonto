import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { workspaceRootOf, TontoSession } from '../api.js';
import { collectFiles, collectStandaloneFiles } from '../utils/collect.js';
import type { ProofReport } from '../proofs.js';
import { writeBeside, writeInto, writeSingleExport, type WrittenFile } from '../exports.js';
import type { GufoDiagnostic, GufoResult } from '../gufo.js';
import { URI } from 'langium';
import { formatStandalone } from '../state/format.js';
import { parseInput } from '../state/parse.js';
import { selected, StateSelectionError, statesOf, type StateDocument } from '../state/states.js';
import { StateError } from '../state/syntax.js';
import type { StateResult } from '../state/evaluate.js';
import { UnsupportedProofScope } from '../proof-scope.js';
import { ProveError } from '../prove.js';
import { isAllShown, renderExamples } from '../example-report.js';
import { isAllProved, renderProofs } from '../proof-report.js';
import { standaloneFormat, unprovedIn, unprovedText } from '../standalone-check.js';
import { isTranslation, TRANSLATIONS, type TranslationName } from '../translations.js';
import { article } from '../validation/wording.js';
import { fetchSummary, parseLocations } from '../publication/workspace.js';
import { renderDifference } from '../model-diff.js';
import { reasoningCapabilities, renderReasoningCapabilities } from '../reasoning.js';
import packageJson from '../../package.json' with { type: 'json' };

const SEVERITY = ['error', 'warning', 'information', 'hint'] as const;
let VERSION = packageJson.version;
// The marker sits beside a linked checkout's own files. Bundled as CommonJS
// into the extension, this module has no URL of its own -- import.meta is
// empty -- and resolving against it would fail the extension's activation.
if (import.meta.url) {
    try {
        const developmentVersion = readFileSync(new URL('../../.tonto-dev-version', import.meta.url), 'utf8').trim();
        if (developmentVersion) VERSION = developmentVersion;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
}

export interface CheckOptions {
    locations?: Record<string, string>;
    publication?: boolean;
    json: boolean;
    fix: boolean;
    /** Load this directory as the model instead of deriving it from the paths. */
    workspace?: string;
    /** Load only the files named, whatever else the model contains. */
    isolated?: boolean;
    /** When set, only these diagnostic codes are repaired. */
    only?: ReadonlySet<string>;
    antiPatterns: boolean;
}

/**
 * Validation without an editor.
 *
 * Everything the language server knows is otherwise reachable only over LSP,
 * which is fine for a person and useless for anything else -- a script, a CI
 * job, an agent writing a model and wanting to know whether it holds. This is
 * the same services, the same checks and the same repairs, over files.
 */

/** Everything on stdin, for `-` where a path would go. */
async function readStdin(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
}

export async function check(paths: string[], options: CheckOptions): Promise<number> {
    if (paths.includes('-')) {
        return checkStdin(options);
    }
    // No path means this directory, and it has to mean that to everything
    // below: naming the files but leaving the workspace empty loaded nothing,
    // and the report then said `0 error` about files it had never read.
    const targets = paths.length > 0 ? paths : ['.'];
    const models = collectFiles(targets), files = [...models, ...collectStandaloneFiles(targets)];
    if (files.length === 0) {
        process.stderr.write('no .tonto, .axioms or .state files found\n');
        return 1;
    }
    // The model a file belongs to, not the file alone: half the checks read
    // what points at a class, and the relation carrying that is usually in
    // another file. `--isolated` asks for the file and nothing else.
    const session = new TontoSession({
        // `--isolated` means the files named and nothing else, which is no
        // workspace at all: loading the directory each file sits in was
        // loading its neighbors, so an isolated check of one file still
        // reported what the file beside it declares.
        // `--workspace=<dir>` is that directory, taken at its word. Passing it
        // through `workspaceRootOf` walked *up* out of it whenever the parent
        // happened to hold `.tonto` files of its own, which is not what
        // naming a directory means.
        workspace: options.isolated ? undefined
            : options.workspace ? [resolve(options.workspace)]
                : [...new Set(targets.map(target => workspaceRootOf(target)))],
        antiPatterns: options.antiPatterns, locations: options.locations, publication: options.publication
    });
    let repaired: string[] = [];
    if (options.fix) {
        try {
            repaired = await session.fixFiles(targets, options.only);
        } catch (error) {
            process.stderr.write('tonto: could not apply repairs. ' + (error instanceof Error ? error.message : String(error)) + '\n');
            return 2;
        }
    }
    const { diagnostics: reported, checked, ...unproved } = await session.validateSavedFiles(targets);

    const root = process.cwd();
    const near = (path: string): string => {
        const shorter = relative(root, path);
        return /^https?:/.test(path) || shorter.startsWith('..') ? path : shorter;
    };
    const counts = Object.fromEntries(SEVERITY
        .map(name => [name, reported.filter(entry => entry.severity === name).length]));
    if (options.json) {
        process.stdout.write(JSON.stringify({
            diagnostics: reported.map(entry => ({ ...entry, file: near(entry.file) })),
            checked: checked.map(one => ({ ...one, file: near(one.file) })),
            repaired,
            summary: { files: files.length, ...counts, ...unproved }
        }, undefined, 2) + '\n');
    } else {
        for (const entry of reported) {
            const fixes = entry.fixes.length > 0 ? `  [${entry.fixes.map(fix => fix.title).join(' | ')}]` : '';
            process.stdout.write(`${near(entry.file)}:${entry.line}:${entry.column}  `
                + `${entry.severity.padEnd(11)} ${entry.code.padEnd(34)} ${entry.message}${fixes}\n`);
        }
        const summary = SEVERITY.map(name => `${counts[name]} ${name}`).join(', ');
        process.stdout.write(`\n${files.length} file${files.length === 1 ? '' : 's'}: ${summary}`
            + (options.fix ? `, ${repaired.length} repaired` : '') + '\n' + (unprovedText(unproved) && `${unprovedText(unproved)}\n`));
    }
    return counts.error > 0 ? 1 : 0;
}

/** Validates whatever is piped in, which is what a caller with no file has. */
async function checkStdin(options: CheckOptions): Promise<number> {
    const source = await readStdin();
    // The same workspace the path form reads, since a draft on stdin is the
    // case `--workspace` exists for: it has no file of its own, so nothing
    // else can say which model its uses and imports resolve against. Ignoring
    // the flag here answered a resolvable use with a linking error.
    const session = new TontoSession({
        workspace: options.isolated || !options.workspace ? undefined : [resolve(options.workspace)],
        antiPatterns: options.antiPatterns, locations: options.locations, publication: options.publication
    });
    // One pass, not two: the repaired text and what is left of the
    // diagnostics come out of the same run. What is left still decides the
    // exit status -- repairing a model does not make an error it could not
    // repair go away, and returning 0 regardless said it did.
    const fixed = options.fix ? await session.fixText(source, 'stdin', options.only) : undefined;
    const reported = (fixed?.left ?? await session.validateText(source)).map(entry => entry.code !== 'unknown-ontology' || options.workspace ? entry
        : { ...entry, message: `${entry.message} Text from stdin is in no folder, so name the one of its ontology with --workspace=<dir>.` });
    if (options.json) {
        const counts = Object.fromEntries(SEVERITY
            .map(name => [name, reported.filter(entry => entry.severity === name).length]));
        process.stdout.write(JSON.stringify({ ...(fixed ? { text: fixed.text } : {}),
            diagnostics: reported, summary: { files: 1, ...counts, ...unprovedIn(standaloneFormat(source) === 'axioms' ? [source] : []) } }, undefined, 2) + '\n');
    } else if (fixed) {
        process.stdout.write(fixed.text);
    } else {
        // Not beside the repaired model: that goes to stdout to be piped on,
        // and a diagnostic in the middle of it is not a model any more.
        for (const entry of reported) {
            process.stdout.write(`-:${entry.line}:${entry.column}  ${entry.severity.padEnd(11)} `
                + `${entry.code.padEnd(34)} ${entry.message}\n`);
        }
    }
    return reported.some(entry => entry.severity === 'error') ? 1 : 0;
}

export interface GufoCliOptions {
    locations?: Record<string, string>;
    publication?: boolean;
    json: boolean;
    namespaceIri?: string;
    /** Write each ontology's Turtle beside its ontology file. */
    write?: boolean;
    out?: string;
    workspace?: string;
    isolated?: boolean;
    directSpecializations?: boolean;
    snapshot?: boolean;
    outDir?: string;
    /** The plain OWL export (docs/owl-mapping.md) rather than the gUFO export. */
    plain?: boolean;
}

/**
 * Exports a checked model as the deterministic Turtle mapping in
 * docs/gufo-mapping.md, or -- `tonto owl` -- as plain OWL, docs/owl-mapping.md.
 */
export async function gufo(paths: string[], options: GufoCliOptions): Promise<number> {
    const stdin = paths.includes('-');
    const targets = paths.length > 0 ? paths : ['.'];
    const roots = options.isolated ? [] : options.workspace
        ? [resolve(options.workspace)]
        : stdin ? [] : [...new Set(targets.map(target => workspaceRootOf(target)))];
    const session = new TontoSession({ workspace: roots.length > 0 ? roots : undefined,
        locations: options.locations, publication: options.publication });
    let result: GufoResult;
    const inputs = stdin ? [] : collectFiles(targets);
    const exportOptions = {
        namespaceIri: options.namespaceIri, directSpecializations: options.directSpecializations, snapshot: options.snapshot,
        alignment: options.plain ? 'plain-owl' as const : 'gufo' as const
    };
    if (stdin) {
        result = await session.gufoText(await readStdin(), exportOptions, 'stdin');
    } else {
        if (inputs.length === 0) {
            process.stderr.write('no .tonto files found\n');
            return 1;
        }
        result = await session.gufoFiles(inputs, exportOptions);
    }

    const root = process.cwd();
    const diagnostics = result.diagnostics.map(entry => ({
        ...entry,
        file: entry.file && !relative(root, entry.file).startsWith('..') ? relative(root, entry.file) : entry.file
    }));
    const failed = diagnostics.some(entry => entry.severity === 'error');
    // Several ontologies are several documents: one stream or one file cannot
    // hold them apart, so they need a directory (section 4).
    const several = !failed && result.files.length > 1 && !options.outDir && !options.write && (options.out !== undefined || !options.json);
    if (several) {
        process.stderr.write(`The export is ${result.files.length} documents (${result.files.map(file => file.file).join(', ')}); write each beside its ontology file with --write, or into a directory with --out-dir=<dir>.\n`);
        writeGufoDiagnostics(diagnostics);
        return 1;
    }
    let outputPath: string | undefined;
    const outputs: Array<{ ontology: string; path: string }> = [];
    try {
        if (!failed && options.write) {
            outputs.push(...writeBeside(result.files));
        } else if (!failed && options.outDir) {
            const directory = resolve(options.outDir);
            mkdirSync(directory, { recursive: true });
            outputs.push(...writeInto(directory, '.', result.files));
        } else if (!failed && options.out) {
            outputPath = resolve(options.out);
            writeSingleExport(outputPath, result.turtle, inputs);
        }
    } catch (error) {
        process.stderr.write('tonto: could not write export. ' + (error instanceof Error ? error.message : String(error)) + '\n');
        return 2;
    }
    if (options.json) {
        const written = options.outDir || options.write ? { outputs }
            : outputPath ? { output: outputPath }
                : !options.out ? { turtle: result.turtle, files: result.files } : {};
        process.stdout.write(JSON.stringify({ ...written, publicationVerified: result.publicationVerified ?? false, diagnostics }, undefined, 2) + '\n');
    } else {
        if (!options.out && !options.outDir && !options.write && !failed) process.stdout.write(result.turtle);
        for (const { path } of outputs) process.stderr.write(`wrote ${relative(root, path) || path}\n`);
        writeGufoDiagnostics(diagnostics);
    }
    return failed ? 1 : 0;
}

function writeGufoDiagnostics(diagnostics: readonly GufoDiagnostic[]): void {
    for (const entry of diagnostics) {
        const place = entry.file ? `${entry.file}:${entry.line}:${entry.column}  ` : '';
        process.stderr.write(`${place}${entry.severity.padEnd(11)} ${entry.code.padEnd(42)} ${entry.message}\n`);
    }
}

/** Lays a model, a document of axioms or a state out canonically. Reads a file or stdin, writes stdout. */
export async function format(paths: string[]): Promise<number> {
    const source = paths[0] === undefined || paths[0] === '-'
        ? await readStdin()
        : readFileSync(paths[0], 'utf8');
    const kind = /\.(axioms|state)$/.exec(paths[0] ?? '')?.[1] as 'axioms' | 'state' | undefined;
    if (kind) {
        const formatted = formatStandalone(kind, source);
        if (formatted !== undefined) {
            process.stdout.write(formatted);
            return 0;
        }
        try {
            // Only a syntax error leaves the layout undecided, and reading the document again says where it is.
            for (const { text } of kind === 'state' ? statesOf({ source: paths[0], text: source }) : [{ text: source }]) parseInput(kind, text, paths[0]);
        } catch (error) {
            if (!(error instanceof StateError)) throw error;
            const { line, column } = error.diagnostic;
            process.stderr.write(`${paths[0]}:${line}:${column}  ${error.message}\n`);
        }
        return 1;
    }
    process.stdout.write(await new TontoSession().formatText(source));
    return 0;
}

/** The parsed model as JSON, for a caller reading structure rather than text. */
export async function ast(paths: string[]): Promise<number> {
    const source = paths[0] === undefined || paths[0] === '-'
        ? await readStdin()
        : readFileSync(paths[0], 'utf8');
    if (standaloneFormat(source) || /\.(axioms|state)$/.test(paths[0] ?? '')) {
        process.stderr.write('tonto: expected a model, as a .tonto file holds it. The syntax tree of axioms and states is not available.\n');
        return 2;
    }
    process.stdout.write(JSON.stringify(await new TontoSession().astOf(source), undefined, 2) + '\n');
    return 0;
}

async function diffCommand(args: string[]): Promise<number> {
    const usage = () => {
        process.stderr.write('Usage: tonto diff <before.tonto> <after.tonto> [--workspace=<dir>] [--json]\n');
        return 2;
    };
    let parsed;
    try {
        parsed = parseArgs({ args, allowPositionals: true, options: { workspace: { type: 'string' }, json: { type: 'boolean' } } });
    } catch { return usage(); }
    const { positionals, values } = parsed;
    if (positionals.length !== 2 || positionals.some(path => !path.endsWith('.tonto') || !statSync(path, { throwIfNoEntry: false })?.isFile())
        || values.workspace !== undefined && (!values.workspace || !statSync(values.workspace, { throwIfNoEntry: false })?.isDirectory())) return usage();
    const [before, after] = positionals;
    const difference = await TontoSession.compareFiles(before, after, values.workspace);
    const text = values.json ? JSON.stringify(difference, undefined, 2) : renderDifference(difference, reports => reports.map(d =>
        `${isAbsolute(d.file) ? relative(process.cwd(), d.file) : d.file}:${d.line}:${d.column} ${d.severity} [${d.code}] ${d.message}`).join('\n'));
    process.stdout.write(text + '\n');
    return difference.changes === null ? 1 : 0;
}

/**
 * Answers a question about the language directly, so a caller does not have to
 * write a model to find out. Two class stereotypes ask whether one may
 * specialize the other; a stereotype and two natures ask whether an
 * association may run between them.
 */
export interface Explanation {
    /** The answer, for whoever asked. */
    text: string;
    /** Set instead when the question itself was wrong. */
    problem?: string;
    /** 0 yes, 1 no, 2 the question could not be read. */
    code: number;
}

/**
 * The answer as text, written nowhere.
 *
 * The command prints it; the MCP server returns it. That server speaks its
 * protocol over stdout, so a tool that answered by writing there had to
 * borrow the stream back from the transport -- and anything the transport
 * wrote meanwhile went into the answer instead of to the client.
 */
export async function explainText(words: string[]): Promise<Explanation> {
    const { STEREOTYPES, canSpecializeByStereotype, whyNotSpecialize } =
        await import('../validation/stereotype-model.js');
    const { pairGroups, RELATION_NATURE_TABLE, TABLE_NATURE_NAMES } = await import('../validation/relation-nature-table.js');

    const [first, second, third] = words;
    if (first?.startsWith('@')) {
        const stereotype = first.slice(1);
        const pairs = RELATION_NATURE_TABLE[stereotype];
        if (!pairs) {
            return { text: '', problem: `no association stereotype "@${stereotype}"\n`, code: 2 };
        }
        const natures = (given: string | undefined): string | undefined =>
            given === undefined ? undefined : TABLE_NATURE_NAMES[given] ?? given;
        const from = natures(second);
        const to = natures(third);
        // A word that is not a nature is not an answer of "no". Asked whether
        // "@mediation" runs to a "kind" -- a stereotype, not a nature -- it
        // used to say no, which reads as a fact about mediation.
        const known = new Set([...Object.keys(TABLE_NATURE_NAMES), ...Object.values(TABLE_NATURE_NAMES)]);
        const strange = [from, to].filter((nature): nature is string =>
            nature !== undefined && !known.has(nature));
        if (strange.length > 0) {
            return {
                text: '',
                problem: `no ontological nature ${strange.map(nature => `"${nature}"`).join(', ')}`
                    + ` -- the natures are ${[...new Set(Object.values(TABLE_NATURE_NAMES))].join(', ')}\n`,
                code: 2
            };
        }
        // What each group of first natures reaches, not the two margins: the
        // union of firsts and the union of seconds says "@characterization"
        // runs from an extrinsic mode to a process, which its pairs deny.
        const groups = pairGroups(stereotype);
        const written = (group: { from: string[]; to: string[] }): string =>
            `  from ${[...group.from].sort().join(', ')}\n    to ${[...group.to].sort().join(', ')}\n`;
        if (from === undefined || to === undefined) {
            return { text: `@${stereotype} runs\n${groups.map(written).join('')}`, code: 0 };
        }
        const admitted = pairs.includes(`${from}:${to}`);
        const reaching = groups.find(group => group.from.includes(from));
        return {
            text: admitted
                ? `Yes. "@${stereotype}" may run from ${article(from)} ${from} to ${article(to)} ${to}.\n`
                : `No. "@${stereotype}" does not run from ${article(from)} ${from} to ${article(to)} ${to}.\n`
                    + (reaching
                        ? `  From ${article(from)} ${from} it runs to ${[...reaching.to].sort().join(', ')}.\n`
                        : `  It runs from ${groups.flatMap(group => group.from).sort().join(', ')}.\n`),
            code: admitted ? 0 : 1
        };
    }
    if (first === undefined || second === undefined || !(first in STEREOTYPES) || !(second in STEREOTYPES)) {
        return { text: '', problem: 'usage: tonto explain <stereotype> <stereotype>   -- may the first specialize the second?\n'
            + '       tonto explain @<stereotype> [<nature> <nature>]  -- what an association relates\n', code: 2 };
    }
    const allowed = canSpecializeByStereotype(first, second);
    return {
        text: allowed
            ? `Yes. A "${first}" may specialize a "${second}".\n`
            : `No. ${whyNotSpecialize(first, second)}.\n`,
        code: allowed ? 0 : 1
    };
}

/** The same answer, printed. */
export async function explain(words: string[]): Promise<number> {
    const { text, problem, code } = await explainText(words);
    if (problem !== undefined) {
        process.stderr.write(problem);
    }
    if (text.length > 0) {
        process.stdout.write(text);
    }
    return code;
}

/** The reference tables, as the checks hold them. */
export async function tables(): Promise<number> {
    const { tablesJson } = await import('./tables.js');
    process.stdout.write(JSON.stringify(await tablesJson(), undefined, 2) + '\n');
    return 0;
}

/** Every rule, with the example that trips it and the repairs it offers. */
export async function printRules(json: boolean, code?: string): Promise<number> {
    const { catalog } = await import('./rules.js');
    const rules = await catalog(code);
    if (rules.length === 0) {
        process.stderr.write(`no rule "${code}" -- run without an argument for the list\n`);
        return 2;
    }
    if (json) {
        process.stdout.write(JSON.stringify({ rules }, undefined, 2) + '\n');
        return 0;
    }
    for (const rule of rules) {
        process.stdout.write(`${rule.code}  [${rule.group}, ${rule.severity ?? 'not reported'}]\n`
            + `  ${rule.rationale}\n`
            + rule.example.split('\n').map(line => `      ${line}`).join('\n') + '\n'
            + (rule.message ? `  -> ${rule.message}\n` : '')
            + (rule.fixes.length > 0
                ? `  fixes: ${rule.fixes.join(' | ')}${rule.batchSafe ? '' : '   (not applied by --fix: it decides something)'}\n`
                : '') + '\n');
    }
    if (code === undefined) {
        process.stdout.write(`${rules.length} rules\n`);
    }
    return 0;
}

/**
 * The modeling patterns: what to write, where the rules say what not to.
 *
 * Every entry is validated on the way out, so a pattern that stopped being
 * clean is reported here rather than recommended in silence.
 */
export async function printPatterns(json: boolean, name?: string): Promise<number> {
    const { missingPattern } = await import('./patterns.js'), { patternCatalog } = await import('./pattern-catalog.js');
    const all = await patternCatalog();
    const patterns = name === undefined ? all : all.filter(pattern => pattern.name === name);
    if (patterns.length === 0) {
        process.stderr.write(`${missingPattern(name ?? '', all)}\n`);
        return 2;
    }
    if (json) {
        process.stdout.write(JSON.stringify({ patterns }, undefined, 2) + '\n');
        return 0;
    }
    for (const pattern of patterns) {
        process.stdout.write(`${pattern.name}  [${pattern.group}]\n`
            + `  ${pattern.title}\n`
            + `  ${pattern.intent}\n`
            + pattern.example.split('\n').map(line => `      ${line}`).join('\n') + '\n'
            + `  ! ${pattern.note}\n`
            + `  source: ${pattern.source}\n`
            + (pattern.diagnostics.length > 0 ? `  UNCLEAN: ${pattern.diagnostics.join(' | ')}\n` : '')
            + '\n');
    }
    if (name === undefined) {
        process.stdout.write(`${patterns.length} patterns\n`);
    }
    return 0;
}

/** The language in one page, for a reader that needs it before writing. */
/** The ontologies a workspace authors: what the editor's export lists. */
export async function ontologies(paths: string[], json: boolean): Promise<number> {
    const root = workspaceRootOf(paths[0] ?? '.');
    const listed = await new TontoSession({ workspace: [root] }).ontologies();
    if (json) {
        process.stdout.write(JSON.stringify(listed, undefined, 2) + '\n');
    } else if (!listed.length) {
        process.stderr.write(`No ontology header in ${relative(process.cwd(), root) || '.'}.\n`);
    } else {
        for (const ontology of listed) {
            const where = relative(process.cwd(), ontology.file) || ontology.file;
            const errors = ontology.errors ? `, ${ontology.errors} error${ontology.errors === 1 ? '' : 's'}` : '';
            process.stdout.write(`${ontology.name}  ${where}  ${ontology.namespace ?? '(no namespace)'}${errors}\n`);
        }
    }
    return listed.some(ontology => ontology.errors > 0) ? 1 : 0;
}

/** Split a saved one-file ontology using the same file layout as the editor refactoring. */
async function splitOntology(paths: string[], workspace?: string, json = false): Promise<number> {
    if (paths.length !== 1) {
        process.stderr.write('tonto split needs exactly one ontology file path\n');
        return 2;
    }
    try {
        const file = resolve(paths[0]);
        const root = workspace ? resolve(workspace) : workspaceRootOf(file);
        const result = await new TontoSession({ workspace: [root] }).splitOntologyFile(file);
        const output = {
            ...result,
            ontologyFile: relative(process.cwd(), result.ontologyFile) || result.ontologyFile,
            packageFile: relative(process.cwd(), result.packageFile) || result.packageFile
        };
        process.stdout.write(json ? JSON.stringify(output, undefined, 2) + '\n'
            : `Split ontology "${result.ontology}" into:\n  ontology file: ${output.ontologyFile}\n  package file: ${output.packageFile}\n`);
        return 0;
    } catch (error) {
        process.stderr.write(`tonto split: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}

/** The nearest directory of a path that exists, which is where workspace discovery can start. */
function existingAncestor(path: string): string {
    let existing = path;
    while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
    return existing;
}

/**
 * `tonto new ontology <name> [folder]` and `tonto new package <name> [folder]`:
 * the editor's New Ontology... and New Package..., written to disk.
 */
async function newFile(rest: string[]): Promise<number> {
    const flags = rest.filter(argument => argument.startsWith('--'));
    const [what, name, folder, ...extra] = rest.filter(argument => !argument.startsWith('--'));
    const inFlag = flags.find(flag => flag.startsWith('--in='));
    const workspaceFlag = flags.find(flag => flag.startsWith('--workspace='));
    const unknown = flags.filter(flag => flag !== '--json' && flag !== inFlag && flag !== workspaceFlag);
    if (unknown.length > 0) {
        process.stderr.write(`unknown option ${unknown.join(', ')}\n`);
        return 2;
    }
    if ((what !== 'ontology' && what !== 'package') || !name || extra.length > 0) {
        process.stderr.write('usage: tonto new ontology <name> [folder]\n       tonto new package <name> [folder] [--in=<ontology>]\n');
        return 2;
    }
    if (what === 'ontology' && inFlag) {
        process.stderr.write('--in names the ontology a package joins; a new ontology joins none\n');
        return 2;
    }
    if (inFlag === '--in=' || workspaceFlag === '--workspace=') {
        process.stderr.write('options --in and --workspace require a value\n');
        return 2;
    }
    const target = resolve(folder ?? '.');
    // A new ontology's workspace is where it goes; a package's is the one its
    // ontology is in, which is here -- its folder decides nothing about that,
    // and taking the workspace from it let a package land outside.
    const workspace = workspaceFlag ? resolve(workspaceFlag.slice('--workspace='.length))
        : workspaceRootOf(existingAncestor(what === 'ontology' ? target : process.cwd()));
    const session = new TontoSession({ workspace: [workspace] });
    const near = (path: string): string => relative(process.cwd(), path) || path;
    try {
        if (what === 'ontology') {
            // Here, unless told otherwise: the workspace's root may be well above.
            const result = await session.newOntology(name, target);
            process.stdout.write(flags.includes('--json') ? JSON.stringify({ ...result, file: near(result.file) }, undefined, 2) + '\n'
                : `Created ${near(result.file)}, the one-file ontology "${result.ontology}".\n`);
            return 0;
        }
        const result = await session.newPackage(name, { ontology: inFlag?.slice('--in='.length), folder: folder === undefined ? undefined : target });
        const output = {
            ...result, packageFile: near(result.packageFile), ontologyFile: near(result.ontologyFile),
            ...(result.split ? { split: { ...result.split, packageFile: near(result.split.packageFile) } } : {})
        };
        process.stdout.write(flags.includes('--json') ? JSON.stringify(output, undefined, 2) + '\n'
            : (output.split ? `"${result.ontology}" was a one-file ontology: its declarations are now package "${output.split.packageName}", `
                + `in ${output.split.packageFile}.\n` : '')
            + `Created ${output.packageFile}, package "${result.packageName}" of "${result.ontology}", bundled in ${output.ontologyFile}.\n`);
        return 0;
    } catch (error) {
        process.stderr.write(`tonto new: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}

/** `tonto init [folder]`: the folder set up for agents using the installed CLI. */
async function init(rest: string[]): Promise<number> {
    const flags = rest.filter(argument => argument.startsWith('--'));
    const paths = rest.filter(argument => !argument.startsWith('--'));
    const ontologyFlag = flags.find(flag => flag.startsWith('--ontology='));
    const unknown = flags.filter(flag => !['--json', '--no-ontology'].includes(flag) && flag !== ontologyFlag);
    if (unknown.length > 0) {
        process.stderr.write(`unknown option ${unknown.join(', ')}\n`);
        return 2;
    }
    if (paths.length > 1 || ontologyFlag === '--ontology=' || (ontologyFlag && flags.includes('--no-ontology'))) {
        process.stderr.write('usage: tonto init [folder] [--ontology=<name> | --no-ontology]\n');
        return 2;
    }
    const { initWorkspace } = await import('./init.js');
    let result;
    try {
        result = await initWorkspace(paths[0] ?? '.', {
            ontology: flags.includes('--no-ontology') ? false : ontologyFlag?.slice('--ontology='.length)
        });
    } catch (error) {
        process.stderr.write(`tonto init: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
    const installed = cliInstalled(result.folder);
    const near = (path: string): string => relative(process.cwd(), path) || '.';
    if (flags.includes('--json')) {
        process.stdout.write(JSON.stringify({
            ...result, folder: near(result.folder),
            ...(result.ontology ? { ontology: { ...result.ontology, file: near(result.ontology.file) } } : {}),
            cliInstalled: installed
        }, undefined, 2) + '\n');
        return 0;
    }
    const lines = [
        result.ontology ? `Created ${near(result.ontology.file)}, the one-file ontology "${result.ontology.ontology}".` : '',
        result.changed.length ? `Wrote ${result.changed.join(', ')}.` : '',
        result.kept.length ? `Kept ${result.kept.join(', ')}: the editor's setup is there already.` : '',
        result.changed.length === 0 ? 'Nothing to change: the folder is set up already.'
            : 'Codex and Claude Code read AGENTS.md'
                + (result.changed.includes('.claude/settings.json') ? ', and Claude Code checks each .tonto file it edits with `tonto hook`' : '')
                + '. Start a new agent session to load the setup.',
        installed ? '' : 'No installed tonto was found for this folder, and the instructions and the hook run '
            + '`npx --no -- tonto`, which does not download one. Install it with `npm install --global tonto-language`, '
            + 'or in the project with `npm install --save-dev tonto-language`.'
    ].filter(Boolean);
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
}

/** Whether `npx --no -- tonto` will find a CLI from this folder: on the path, or installed in it or above it. */
function cliInstalled(folder: string): boolean {
    const names = process.platform === 'win32' ? ['tonto.cmd', 'tonto.exe', 'tonto'] : ['tonto'];
    const onPath = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
    const local: string[] = [];
    for (let directory = folder; ; directory = dirname(directory)) {
        local.push(join(directory, 'node_modules', '.bin'));
        if (dirname(directory) === directory) break;
    }
    return [...local, ...onPath].some(directory => names.some(name => existsSync(join(directory, name))));
}

/** Claude Code's PostToolUse hook, as `tonto init` installs it. */
async function hook(): Promise<number> {
    const { runClaudeHook } = await import('../agent-hook.js');
    try {
        await runClaudeHook('cli');
        return 0;
    } catch (error) {
        // The hook's failure, not the edit's: said to the user, never blocking Claude.
        process.stderr.write(`tonto's validation hook failed: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}

export async function printGuide(): Promise<number> {
    const { guide } = await import('./guide.js');
    process.stdout.write(guide());
    return 0;
}

const USAGE = `tonto -- static analysis for the tonto modeling language

  tonto --version             print the installed CLI version
  tonto --help                show this help

  tonto init [folder]        set up a folder for Codex and Claude Code with
                             this CLI: the instructions in AGENTS.md, CLAUDE.md
                             importing them, and Claude Code's hook checking
                             each edited .tonto file; and, in a folder with no
                             model yet, a one-file ontology named after it
    --ontology=<name>        the ontology to start, whatever the folder holds
    --no-ontology            start none
    --json                   report what was written
  tonto new ontology <name> [folder]
                             write <name>.tonto, a one-file ontology; the
                             workspace's first starts with a sample class
  tonto new package <name> [folder]
                             write a package file and its bundle entry, beside
                             the ontology file unless a folder is given; a
                             one-file ontology is split first
    --in=<ontology>          the ontology it joins, where there are several
    --workspace=<dir>        load this directory as the workspace
    --json                   report the files written
  tonto hook                 Claude Code's PostToolUse hook, as init installs
                             it: reads the event on stdin

  tonto fetch [paths...]     explicitly retrieve missing remote dependencies
    --refresh                atomically refresh the full retrieval closure
    --publication            retrieve original URLs, ignoring all mappings
    --workspace=<dir>        workspace cache/configuration root
    --json                   report retrieved and reused locations

  check/gufo/owl options:
    --publication            check/export the unmapped publication model
    --locations=<json>       URL-to-location mappings overriding tonto.json

  tonto evaluate <ontology.tonto> <file.state>
                             check a standalone state (experimental)
  tonto evaluate <ontology.tonto> <history.json> --at=<position>
                             check simulator states through a zero-based position
    --axioms=<file.axioms>   definitions, invariants, claims and facts
                             (repeatable); without one, those that the ontology
                             declares. Those of its imports
                             are read either way
    --state=<name>           the state that is meant, if the file has several
    --query=<expression>     evaluate a query (repeatable)
    --json                   machine-readable answers and diagnostics

  tonto check [paths...]     validate .tonto, .axioms and .state files (a
                             directory is searched, "-" reads one from stdin);
                             the axioms that an ontology declares
                             are checked together; each state is evaluated, and
                             what it violates is an error unless it says
                             "expect violation of" it
    --json                   machine-readable diagnostics, with every repair
                             (stdin --fix returns repaired text in "text")
    --fix[=<code,...>]       apply the repairs a rule forces; those that decide
                             something are reported, not written, unless their
                             code is named here
    --anti-patterns          include the advisory anti-pattern rules
    --workspace=<dir>        load this directory as the workspace; by default
                             the workspace is the nearest directory above the
                             paths holding tonto.json, or else the highest one
                             that still holds .tonto files
    --isolated               load only the files named, so a check that reads
                             what points at a class sees nothing else
  tonto ontologies [path]    the ontologies the workspace authors: name,
                             ontology file, namespace and error count
    --json                   the same as JSON
  tonto split <ontology-file> split a one-file ontology into its header and
                             package file, using the editor's refactoring
    --workspace=<dir>        load this directory as the workspace
    --json                   return the ontology and package file paths
  tonto format [path]        lay a .tonto, .axioms or .state file out
                             canonically (stdin if no path)
  tonto ast [path]           the parsed model as JSON
  tonto diff <before.tonto> <after.tonto>
                             compare resolved declarations and diagnostics
    --workspace=<dir>        use a common workspace instead of each file's own
    --json                   report changes and diagnostic differences as JSON
  tonto gufo [paths...]      export the ontologies of these files as
                             gUFO-aligned Turtle, to stdout unless written
    --write                  write each ontology as <name>.ttl beside its
                             ontology file, as the editor's export does
    --namespace-iri=<iri>    exact namespace for the one ontology whose header
                             has none; as /// @namespace, ends in # or /
    --out=<file>             write one ontology's Turtle to this file
    --out-dir=<dir>          write each ontology as its own file in <dir>
    --json                   return Turtle/output paths and diagnostics as JSON
    --workspace=<dir>        load this directory as the workspace
    --isolated               load only the files named
    --direct-specializations also write the direct rdfs:subClassOf triples
                             gufoshapes reads without inference
    --snapshot               also write the snapshot layer: beside each
                             ontology, a module with the upper bounds and the
                             disjointness that hold at one instant, and SHACL
                             shapes that check a graph of current state
                             (needs --write, --out-dir or --json)
  tonto owl [paths...]       export the same ontologies as plain OWL, with no
                             reference to gUFO: <name>.owl.ttl beside each
                             ontology file with --write; takes the options
                             of tonto gufo but --direct-specializations
  Proofs, examples and logic exports use --scope=standalone (the only supported scope).
  tonto datalog [paths...]   export the ontologies of these files, together with
                             the axioms that their headers list, as a
                             Datalog program for Soufflé. For a .state file, the
                             program has its facts, and lists what they violate
    --write                  write <name>.dl beside each ontology file or state
    --out=<file>             write the one program to this file
    --out-dir=<dir>          write each program into <dir>
    --axioms=<file.axioms>   use these axioms instead of the listed ones
                             (repeatable)
    --state=<name>           only this state of a .state file with several, each
                             of which has a program of its own otherwise
    --query=<expression>     output the answer to a query as well (repeatable)
    --workspace=<dir>        load this directory as the workspace
    --json                   the programs or output paths, and diagnostics
  tonto alloy [paths...]     export them as a model for the Alloy Analyzer, which
                             finds situations that the axioms admit, or tests a
                             .state file: <name>.als with --write; takes the
                             options of tonto datalog
  tonto tptp [paths...]      export them as axioms for a theorem prover, which
                             shows what holds in every state: <name>.p with
                             --write; --query=<formula> is what to prove
  tonto smtlib [paths...]    export a finite-set problem for cvc5 as <name>.smt2
                             with --write. Use --query=<formula> to test a claim
  tonto prove [paths...]     ask available provers whether conjectures follow
                             from the axioms: each is proved, refuted, with a state in
                             which it is false, or undecided. An independence
                             claim is independent, with a state in which it is
                             true and one in which it is false, or the axioms
                             settle it. A saved state that satisfies the axioms
                             settles what it shows. Vampire and Z3 help with
                             the rest when installed, especially where
                             the axioms calculate, and cvc5 for sets if installed.
                             Reports types that
                             the axioms leave without any possible instance,
                             and relations and attributes without a value.
                             A .axioms file stands for its own claims.
                             Exits 0 if every conjecture is proved, every
                             independence claim holds and nothing is impossible
    --conjecture=<name>      only this one, or this independence claim (repeatable)
    --query=<formula>        prove this instead (repeatable)
    --invariants             also list the invariants that follow from the others,
                             with what each follows from and which can go together
    --time=<seconds>         how long to try each, 10 unless given
    --axioms=<file.axioms>   use these axioms instead of the listed ones
                             (repeatable)
    --workspace=<dir>        load this directory as the workspace
    --json                   the verdicts, with the axioms of each proof
  tonto prove --capabilities [--json]
                             report available and missing provers without a model
  tonto examples [paths...]  show what the axioms say: for each invariant, a state
                             that they allow and the smallest change to it that
                             this one forbids, and for each definition, a state
                             with an instance or a value of it. The states are
                             found with available provers, and each is evaluated.
                             A .axioms file stands for its own axioms. Exits 0 if every state was found
    --axiom=<name>           only this one: an invariant, or what a definition is
                             of (repeatable)
    --where=<formula>        a state in which this is true instead (repeatable)
    --construct              build a state for one positive --where target
                             without a prover
    --write                  save each as a .state file beside the axioms, if
                             there is none of that name
    --time=<seconds>         how long to look for each, 10 unless given
    --axioms=<file.axioms>   use these axioms instead of the listed ones
                             (repeatable)
    --workspace=<dir>        load this directory as the workspace
    --json                   the states, and why there is none
  tonto explore <ontology.tonto | file.axioms>
                             enumerate verified states, one search per run
    --engine=<engine>        z3 (default), alloy, or tonto (declaration tour)
    --where=<formula>        only states that satisfy this Tonto formula
    --scope=<bounds>         finite scope, e.g. 10 or, in Z3, 10, Person<=3, Loan=1
    --vary=<member>          distinguish states by this type or member (repeatable)
    --limit=<count>          stop after this many verified states (default 5)
    --time=<seconds>         time budget for the search (default 15)
    --workspace=<dir>        load this directory as the workspace
    --json                   states, scope, and why the search stopped
  tonto explain <a> <b>      may a stereotype specialize another? what does an
                             association relate? -- answered from the tables
  tonto patterns [name]      the patterns for models, each a model that validates,
                             and for axioms, each with a state that satisfies
                             them and one that does not
    --json                   the catalog as JSON
  tonto tables               the reference tables the checks consult, as JSON
  tonto guide                the language in one page; catalogs from the tables
  tonto rules [code] [--json]  every rule, or one: why it exists, the smallest
                             model that trips it, its message and its repairs

Exits 1 when anything is reported as an error.
`;

/**
 * A path that is not there is the caller's slip, not a crash.
 *
 * Every command reads files, and an unhandled `ENOENT` reached the terminal as
 * a Node stack trace -- which is noise for a person and unparseable for an
 * agent expecting a diagnostic.
 */
function isMissingFile(error: unknown): error is NodeJS.ErrnoException {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return code === 'ENOENT' || code === 'EACCES' || code === 'EISDIR' || code === 'ENOTDIR';
}

export async function run(argv: string[]): Promise<number> {
    try {
        return await dispatch(argv);
    } catch (error) {
        if (error instanceof Error && error.message.startsWith('--locations')) {
            process.stderr.write(`tonto: ${error.message}\n`);
            return 2;
        }
        if (!isMissingFile(error)) {
            throw error;
        }
        process.stderr.write(`tonto: cannot read ${error.path ?? 'the path given'}\n`);
        return 2;
    }
}

/** The codes in `--fix=` that no rule answers to. */
async function unknownCodes(only: ReadonlySet<string>): Promise<string[]> {
    const { RULES } = await import('./rules.js');
    const known = new Set(RULES.map(rule => rule.code));
    return [...only].filter(code => !known.has(code));
}

/** The shortest path of a file that is named by its URI. */
const near = (source: string): string => source.startsWith('file:') ? relative(process.cwd(), URI.parse(source).fsPath) : source;

async function evaluateCommand(args: string[]): Promise<number> {
    const files = args.filter(x => !x.startsWith('-'));
    const axioms = args.filter(x => x.startsWith('--axioms=')).map(x => x.slice(9));
    const queries = args.filter(x => x.startsWith('--query=')).map(x => x.slice(8));
    const at = args.filter(x => x.startsWith('--at=')).map(x => x.slice(5)), names = args.filter(x => x.startsWith('--state=')).map(x => x.slice(8));
    const json = args.includes('--json');
    // A position is one of a history, whose states have no names.
    if (files.length !== 2 || axioms.includes('') || queries.includes('') || names.includes('') ||
        at.length + names.length > 1 || at.some(x => !/^\d+$/.test(x)) ||
        args.length !== files.length + axioms.length + queries.length + at.length + names.length + Number(json)) {
        process.stderr.write('Usage: tonto evaluate <ontology.tonto> <file.state [--state=<name>] | history.json --at=N> [--axioms=<file.axioms> ...] [--query=<expression> ...] [--json]\n');
        return 2;
    }
    if (!files[0].endsWith('.tonto')) {
        process.stderr.write(`tonto: expected the ontology in a .tonto file, found ${files[0]}\n`);
        return 2;
    }
    if (files[1].endsWith('.tonto') || files[1].endsWith('.axioms')) {
        process.stderr.write(`tonto: expected a state in a .state file, found ${files[1]}\n`);
        return 2;
    }
    const { evaluateHistory, evaluateState } = await import('../state/evaluate.js');
    const input = readFileSync(files[1], 'utf8'), ontology = readFileSync(files[0], 'utf8');
    const request = {
        ontology, ontologyPath: files[0],
        axioms: axioms.length ? axioms.map(source => ({ source, text: readFileSync(source, 'utf8') })) : undefined, queries
    };
    let history;
    if (at.length) {
        try {
            history = JSON.parse(input);
        } catch {
            process.stderr.write(`tonto: expected a JSON history in ${files[1]}\n`);
            return 2;
        }
    }
    let state: StateDocument | undefined;
    try {
        if (!at.length) state = selected({ source: 'state', text: input }, names[0]);
    } catch (error) {
        if (!(error instanceof StateSelectionError)) throw error;
        process.stderr.write(`tonto: ${error.message} Name one with --state=<name>.\n`);
        return 2;
    }
    const found: StateResult = at.length
        ? await evaluateHistory({ ...request, history, position: Number(at[0]) })
        : await evaluateState({ ...request, state: input, stateName: names[0] });
    const name = state?.isOneOfSeveral ? state.name : undefined;
    // The axioms that an import brings along are found by the evaluation itself, which names files by their URIs.
    const located = (key: 'diagnostics' | 'expected' | 'warnings' | 'information' | 'hints') =>
        found[key] && { [key]: found[key].map(d => ({ ...d, source: near(d.source) })) };
    const result: StateResult = { ...found, ...located('diagnostics'), ...located('expected'), ...located('warnings'), ...located('information'), ...located('hints'),
        ...found.imported && { imported: found.imported.map(near) } };
    if (json) process.stdout.write(JSON.stringify({ ...name && { state: name }, ...result }, undefined, 2) + '\n');
    else {
        const { warnings = [], information = [], hints = [], expected = [], tested } = result;
        for (const d of [...hints, ...information, ...warnings, ...expected, ...result.diagnostics]) {
            const file = d.source === 'ontology' ? files[0] : d.source === 'state' ? files[1] : d.source;
            const prefix = warnings.includes(d) ? 'warning ' : information.includes(d) ? 'information ' : hints.includes(d) ? 'hint ' : expected.includes(d) ? 'expected ' : '';
            process.stderr.write(`${file}:${d.line}:${d.column} ${prefix}[${d.code}] ${d.message}\n`);
        }
        for (const answer of result.answers) process.stdout.write(`${answer.query} = ${answer.result}\n`);
        if (!queries.length && !result.diagnostics.length) {
            const holds = tested ? tested === 1 ? ' Its expectation holds.' : ` Its ${tested} expectations hold.` : '';
            process.stdout.write(`State ${name ? `${name} ` : ''}${expected.length ? 'invalid, as expected.' : 'valid.'}${holds}\n`);
        }
    }
    return result.diagnostics.length ? 1 : 0;
}

/** `tonto datalog` and the other exports to a language of logic. */
async function translateCommand(format: TranslationName, args: string[]): Promise<number> {
    const { name, extension } = TRANSLATIONS[format];
    const valued = (flag: string) => args.filter(x => x.startsWith(flag + '=')).map(x => x.slice(flag.length + 1));
    const paths = args.filter(x => !x.startsWith('-') || x === '-');
    const axioms = valued('--axioms'), queries = valued('--query'), out = valued('--out'), outDir = valued('--out-dir'), workspace = valued('--workspace'), names = valued('--state'), scopes = valued('--scope');
    const json = args.includes('--json'), write = args.includes('--write');
    const known = paths.length + axioms.length + queries.length + out.length + outDir.length + workspace.length + names.length + scopes.length + Number(json) + Number(write);
    const isStdin = paths.includes('-');
    if (args.length !== known || [axioms, queries, out, outDir, workspace, names, scopes].some(all => all.includes('')) || workspace.length > 1 || out.length + outDir.length + Number(write) > 1 ||
        scopes.length > 1 || names.length > 1 || names.length && (paths.length !== 1 || !isStdin && !paths[0].endsWith('.state')) ||
        isStdin && (paths.length > 1 || write) || paths.some(path => path.endsWith('.axioms'))) {
        process.stderr.write(`Usage: tonto ${format} [<ontology.tonto> ... | <file.state> ... | <file.state> --state=<name> | -] [--axioms=<file.axioms> ...] [--query=<expression> ...] ` +
            '[--scope=standalone] [--write | --out=<file> | --out-dir=<dir>] [--workspace=<dir>] [--json]\n');
        return 2;
    }
    const targets = paths.length ? paths : ['.'];
    const session = new TontoSession({ workspace: workspace.length ? resolve(workspace[0]) : isStdin ? undefined : [...new Set(targets.map(target => workspaceRootOf(target)))] });
    let translated: Awaited<ReturnType<TontoSession['translate']>>;
    try {
        translated = await session.translate(format, isStdin ? { source: await readStdin() } : { files: targets }, { axioms: axioms.length ? axioms : undefined, queries, state: names[0], scope: scopes[0] });
    } catch (error) {
        if (!(error instanceof StateSelectionError || error instanceof UnsupportedProofScope)) throw error;
        process.stderr.write(`tonto: ${error.message}\n`);
        return 2;
    }
    const { files, diagnostics } = translated;
    const isFailed = diagnostics.some(d => d.severity === 'error'), root = process.cwd();
    const located = diagnostics.map(d => ({ ...d, file: isAbsolute(d.file) && !relative(root, d.file).startsWith('..') ? relative(root, d.file) : d.file }));
    if (!isFailed && !files.length) {
        process.stderr.write('no ontology found\n');
        return 1;
    }
    const isPrinted = !write && !out.length && !outDir.length;
    if (!isFailed && files.length > 1 && (out.length || isPrinted && !json)) {
        process.stderr.write(`The ${name} export is ${files.length} files (${files.map(f => f.file).join(', ')}). Write them with --write, or into a directory with --out-dir=<dir>.\n`);
        return 1;
    }
    let outputs: WrittenFile[] = [];
    try {
        if (!isFailed && write) outputs = writeBeside(files);
        else if (!isFailed && outDir.length) {
            mkdirSync(resolve(outDir[0]), { recursive: true });
            outputs = writeInto(resolve(outDir[0]), '.', files);
        } else if (!isFailed && out.length) {
            writeSingleExport(resolve(out[0]), files[0].content, isStdin ? [] : targets.filter(path => /\.\w+$/.test(path)));
            outputs = [{ ontology: files[0].ontology, path: resolve(out[0]) }];
        }
    } catch (error) {
        process.stderr.write(`tonto: could not write the .${extension} file. ${error instanceof Error ? error.message : String(error)}\n`);
        return 2;
    }
    if (json) process.stdout.write(JSON.stringify({ scope: translated.scope, ...isPrinted ? { files } : { outputs }, diagnostics: located }, undefined, 2) + '\n');
    else {
        if (isPrinted && !isFailed) process.stdout.write(files[0].content);
        if (outputs.length) process.stderr.write(`Scope: ${translated.scope} states.\n`);
        for (const { path } of outputs) process.stderr.write(`wrote ${relative(root, path) || path}\n`);
        for (const d of located) process.stderr.write(`${d.file}:${d.line}:${d.column} ${d.severity} [${d.code}] ${d.message}\n`);
    }
    return isFailed ? 1 : 0;
}

async function proveCapabilities(args: string[]): Promise<number> {
    if (args.some(flag => flag !== '--capabilities' && flag !== '--json')) {
        process.stderr.write('Usage: tonto prove --capabilities [--json]\n');
        return 2;
    }
    const capabilities = await reasoningCapabilities();
    process.stdout.write((args.includes('--json') ? JSON.stringify(capabilities, undefined, 2)
        : renderReasoningCapabilities(capabilities)) + '\n');
    return 0;
}

/** What the commands that ask a theorem prover have in common. The usage is shown for anything else. */
async function askProver(args: string[], { usage, lists, switches }: { usage: string; lists: readonly string[]; switches: readonly string[] },
    ask: (session: TontoSession, paths: string[], given: (list: string) => string[] | undefined, isOn: (flag: string) => boolean, seconds: number) => Promise<ProofReport>,
    say: (report: ProofReport, display: (file: string) => string, isOn: (flag: string) => boolean, seconds: number) => number): Promise<number> {
    const valued = (flag: string) => args.filter(x => x.startsWith(`--${flag}=`)).map(x => x.slice(flag.length + 3)), isOn = (flag: string) => args.includes(`--${flag}`);
    const paths = args.filter(x => !x.startsWith('-')), given = new Map([...lists, 'axioms', 'time', 'workspace', 'scope'].map(flag => [flag, valued(flag)])), workspace = given.get('workspace')!, time = given.get('time')!;
    const known = [...given.values()].reduce((sum, all) => sum + all.length, 0) + [...switches, 'json'].filter(isOn).length, seconds = Number(time[0] ?? 10);
    if (args.length !== paths.length + known || given.get('scope')!.length > 1 || time.length > 1 || workspace.length > 1 || [...given.values()].some(all => all.includes('')) || !Number.isInteger(seconds) || seconds < 1 ||
        paths.some(path => path.endsWith('.state')) || given.get('axioms')!.length && paths.some(path => path.endsWith('.axioms'))) {
        process.stderr.write(`Usage: ${usage}\n`);
        return 2;
    }
    const targets = paths.length ? paths : ['.'], root = process.cwd();
    const session = new TontoSession({ workspace: workspace.length ? resolve(workspace[0]) : [...new Set(targets.map(target => workspaceRootOf(target)))] });
    const display = (file: string) => isAbsolute(file) && !relative(root, file).startsWith('..') ? relative(root, file) : file;
    let report: ProofReport;
    // An interrupted command ends in the usual way, which stops the prover with it.
    const interrupted = () => process.exit(130), signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    for (const signal of signals) process.once(signal, interrupted);
    try {
        report = await ask(session, targets, list => given.get(list)!.length ? given.get(list) : undefined, isOn, seconds);
    } catch (error) {
        if (!(error instanceof ProveError || error instanceof UnsupportedProofScope)) throw error;
        process.stderr.write(`tonto: ${error.message}\n`);
        return 2;
    } finally {
        for (const signal of signals) process.off(signal, interrupted);
    }
    if (isOn('json')) process.stdout.write(JSON.stringify(report, undefined, 2) + '\n');
    else {
        for (const d of report.diagnostics) process.stderr.write(`${display(d.file)}:${d.line}:${d.column} ${d.severity} [${d.code}] ${d.message}\n`);
        if (!report.ontologies.length && !report.diagnostics.length) process.stderr.write('no ontology found\n');
    }
    return say(report, display, isOn, seconds);
}

const proveCommand = (args: string[]): Promise<number> => askProver(args, {
    usage: 'tonto prove [<ontology.tonto> | <file.axioms> ...] [--conjecture=<name> ...] [--query=<formula> ...] [--axioms=<file.axioms> ...] [--invariants] [--scope=standalone] [--time=<seconds>] [--workspace=<dir>] [--json]',
    lists: ['conjecture', 'query'], switches: ['invariants']
}, (session, paths, given, isOn, seconds) => session.prove(paths, { scope: given('scope')?.[0], axioms: given('axioms'), queries: given('query'), conjectures: given('conjecture'), invariants: isOn('invariants'), seconds }),
(report, display, isOn, seconds) => {
    if (!isOn('json') && report.ontologies.length) process.stdout.write(renderProofs(report, display, seconds) + '\n');
    return isAllProved(report) ? 0 : 1;
});

const examplesCommand = (args: string[]): Promise<number> => askProver(args, {
    usage: 'tonto examples [<ontology.tonto> | <file.axioms> ...] [--axiom=<name> ...] [--where=<formula> ...] [--construct] [--axioms=<file.axioms> ...] [--write] [--scope=standalone] [--time=<seconds>] [--workspace=<dir>] [--json]',
    lists: ['axiom', 'where'], switches: ['write', 'construct']
}, (session, paths, given, isOn, seconds) => session.examples(paths, { scope: given('scope')?.[0], axioms: given('axioms'), names: given('axiom'), where: given('where'), seconds, construct: isOn('construct') }),
(report, display, isOn, seconds) => {
    if (!isOn('json') && report.ontologies.length) process.stdout.write(renderExamples(report, display, seconds) + '\n');
    let isWritten = true;
    if (isOn('write')) for (const { file, examples = [], situations = [] } of report.ontologies) {
        const states = [...examples.flatMap(({ file: beside, satisfied, broken }) => [satisfied, broken].map(shown => ({ ...shown, beside }))), ...situations.map(one => ({ ...one, beside: file }))];
        for (const { beside, state, unsaid } of states) if (state !== undefined) {
            if (!unsaid) isWritten = saveState(state, dirname(beside), display) && isWritten;
            else {
                process.stderr.write(`${/^state\s+(\S+)/m.exec(state)![1]} was not saved, since every check would report what it lacks\n`);
                isWritten = false;
            }
        }
    }
    return isWritten && isAllShown(report) ? 0 : 1;
});

/** Save a state under its name. One that is there already can have become a test of its own, so it stays. */
function saveState(text: string, folder: string, display: (file: string) => string): boolean {
    const file = join(folder, `${/^state\s+(\S+)/m.exec(text)![1]}.state`);
    try {
        writeFileSync(file, text, { flag: 'wx' });
        process.stderr.write(`wrote ${display(file)}\n`);
        return true;
    } catch (error) {
        const isThere = (error as NodeJS.ErrnoException).code === 'EEXIST';
        process.stderr.write(isThere ? `${display(file)} is there already and was left as it is\n` : `tonto: ${display(file)} could not be written: ${(error as Error).message}\n`);
        return isThere;
    }
}

async function dispatch(argv: string[]): Promise<number> {
    const [command, ...rest] = argv;
    if (command === '--version' || command === '-V') {
        process.stdout.write(`tonto ${VERSION}\n`);
        return 0;
    }
    // Help after a command is help, not a file: `tonto format --help` was
    // read as a model called "--help" and answered that it could not be read.
    if (rest.includes('--help') || rest.includes('-h')) {
        process.stdout.write(USAGE);
        return 0;
    }
    if (command === 'evaluate') return evaluateCommand(rest);
    if (command === 'prove') return rest.includes('--capabilities') ? proveCapabilities(rest) : proveCommand(rest);
    if (command === 'examples') return examplesCommand(rest);
    if (command === 'explore') return (await import('./explore.js')).exploreCommand(rest);
    if (command !== undefined && isTranslation(command)) return translateCommand(command, rest);
    if (command === 'fetch') {
        const flags = rest.filter(argument => argument.startsWith('--'));
        const workspace = flags.find(flag => flag.startsWith('--workspace='))?.slice('--workspace='.length) ?? process.cwd();
        const unknown = flags.filter(flag => !['--refresh', '--publication', '--json'].includes(flag)
            && !flag.startsWith('--workspace=') && !flag.startsWith('--locations='));
        if (unknown.length) { process.stderr.write(`unknown option ${unknown.join(', ')}\n`); return 2; }
        try {
            const session = new TontoSession({ workspace, publication: flags.includes('--publication'), locations: locationFlags(flags) });
            const paths = rest.filter(argument => !argument.startsWith('--'));
            const result = await session.fetch(paths.length ? paths : [workspace], { refresh: flags.includes('--refresh') });
            process.stdout.write(flags.includes('--json') ? JSON.stringify(result, undefined, 2) + '\n'
                : `${fetchSummary(result)}\n`);
            return 0;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            process.stderr.write(`tonto fetch: ${message}\n`);
            return message.startsWith('--locations') ? 2 : 1;
        }
    }
    if (command === 'tables') {
        return tables();
    }
    if (command === 'guide') {
        return printGuide();
    }
    if (command === 'format') {
        return format(rest);
    }
    if (command === 'ast') {
        return ast(rest);
    }
    if (command === 'diff') return diffCommand(rest);
    if (command === 'gufo' || command === 'owl') {
        const flags = new Set(rest.filter(argument => argument.startsWith('--')));
        const namespaceFlag = [...flags].find(flag => flag.startsWith('--namespace-iri='));
        const outFlag = [...flags].find(flag => flag.startsWith('--out='));
        const outDirFlag = [...flags].find(flag => flag.startsWith('--out-dir='));
        const workspaceFlag = [...flags].find(flag => flag.startsWith('--workspace='));
        // gufoshapes reads only the gUFO export.
        const known = ['--json', '--isolated', '--snapshot', '--publication', '--write',
            ...command === 'gufo' ? ['--direct-specializations'] : []];
        const unknown = [...flags].filter(flag => !known.includes(flag)
            && !flag.startsWith('--locations=')
            && flag !== namespaceFlag && flag !== outFlag
            && flag !== outDirFlag && flag !== workspaceFlag);
        if (unknown.length > 0) {
            process.stderr.write(`unknown option ${unknown.join(', ')}\n\n${USAGE}`);
            return 2;
        }
        if (namespaceFlag === '--namespace-iri=' || outFlag === '--out='
            || workspaceFlag === '--workspace=' || outDirFlag === '--out-dir=') {
            process.stderr.write('options --namespace-iri, --out, --out-dir and --workspace require a value\n');
            return 2;
        }
        if ([outFlag, outDirFlag, flags.has('--write') || undefined].filter(Boolean).length > 1) {
            process.stderr.write('give one of --write, --out and --out-dir\n');
            return 2;
        }
        if (flags.has('--write') && rest.includes('-')) {
            process.stderr.write('--write needs ontology files: text from stdin has none to be written beside\n');
            return 2;
        }
        return gufo(rest.filter(argument => !argument.startsWith('--')), {
            publication: flags.has('--publication'), locations: locationFlags([...flags]),
            json: flags.has('--json'), isolated: flags.has('--isolated'),
            directSpecializations: flags.has('--direct-specializations'),
            snapshot: flags.has('--snapshot'),
            namespaceIri: namespaceFlag?.slice('--namespace-iri='.length),
            write: flags.has('--write'),
            out: outFlag?.slice('--out='.length),
            outDir: outDirFlag?.slice('--out-dir='.length),
            workspace: workspaceFlag?.slice('--workspace='.length),
            plain: command === 'owl'
        });
    }
    if (command === 'ontologies') {
        return ontologies(rest.filter(argument => !argument.startsWith('--')), rest.includes('--json'));
    }
    if (command === 'new') {
        return newFile(rest);
    }
    if (command === 'init') {
        return init(rest);
    }
    if (command === 'hook') {
        return hook();
    }
    if (command === 'split') {
        const flags = rest.filter(argument => argument.startsWith('--'));
        const workspaceFlag = flags.find(flag => flag.startsWith('--workspace='));
        const unknown = flags.filter(flag => flag !== '--json' && flag !== workspaceFlag);
        if (unknown.length > 0) {
            process.stderr.write(`unknown option ${unknown.join(', ')}\n`);
            return 2;
        }
        if (workspaceFlag === '--workspace=') {
            process.stderr.write('--workspace needs a directory\n');
            return 2;
        }
        return splitOntology(rest.filter(argument => !argument.startsWith('--')),
            workspaceFlag?.slice('--workspace='.length), flags.includes('--json'));
    }
    if (command === 'explain') {
        return explain(rest);
    }
    if (command === 'rules') {
        return printRules(rest.includes('--json'), rest.find(argument => !argument.startsWith('--')));
    }
    if (command === 'patterns') {
        return printPatterns(rest.includes('--json'), rest.find(argument => !argument.startsWith('--')));
    }
    if (command === 'check') {
        const flags = new Set(rest.filter(argument => argument.startsWith('--')));
        const fixFlag = [...flags].find(flag => flag === '--fix' || flag.startsWith('--fix='));
        const workspaceFlag = [...flags].find(flag => flag.startsWith('--workspace='));
        const unknown = [...flags].filter(flag =>
            !['--json', '--anti-patterns', '--isolated', '--publication'].includes(flag)
            && !flag.startsWith('--locations=')
            && flag !== fixFlag && flag !== workspaceFlag);
        if (unknown.length > 0) {
            process.stderr.write(`unknown option ${unknown.join(', ')}\n\n${USAGE}`);
            return 2;
        }
        const only = fixFlag?.startsWith('--fix=')
            ? new Set(fixFlag.slice('--fix='.length).split(',').filter(code => code.length > 0))
            : undefined;
        const wrong = only && await unknownCodes(only);
        if (wrong && wrong.length > 0) {
            // A code with a typo in it matches no diagnostic, so the run
            // repairs nothing and says so in the same words as a model with
            // nothing to repair. Better to say which code no rule has.
            process.stderr.write(`no rule ${wrong.map(code => `"${code}"`).join(', ')}`
                + ' -- run `tonto rules` for the list\n');
            return 2;
        }
        if (only?.size === 0) {
            process.stderr.write('--fix= needs at least one rule code, or use --fix for all of them\n');
            return 2;
        }
        return check(rest.filter(argument => !argument.startsWith('--')), {
            publication: flags.has('--publication'), locations: locationFlags([...flags]),
            json: flags.has('--json'),
            fix: fixFlag !== undefined,
            only,
            antiPatterns: flags.has('--anti-patterns'),
            isolated: flags.has('--isolated'),
            workspace: workspaceFlag?.slice('--workspace='.length)
        });
    }
    process.stdout.write(USAGE);
    return command === undefined || command === '--help' || command === '-h' ? 0 : 2;
}

function locationFlags(flags: string[]): Record<string, string> | undefined {
    const value = flags.find(flag => flag.startsWith('--locations='));
    return value ? parseLocations(value.slice('--locations='.length)) : undefined;
}
