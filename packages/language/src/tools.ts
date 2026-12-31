import { UnsupportedProofScope } from './proof-scope.js';
import type { Reported, TontoSession } from './api.js';
import type { ProofReport } from './proofs.js';
import { explainText } from './cli/index.js';
import { guide } from './cli/guide.js';
import { patternCatalog } from './cli/pattern-catalog.js';
import { missingPattern } from './cli/patterns.js';
import { catalog as ruleCatalog } from './cli/rules.js';
import { tablesJson } from './cli/tables.js';
import { isAbsolute, resolve } from 'node:path';
import { statSync } from 'node:fs';
import { standaloneFormat, unprovedIn, unprovedText } from './standalone-check.js';
import { writeBeside, writeInto } from './exports.js';
import type { ExportedFile, WrittenFile } from './exports.js';
import type { ExportAlignment } from './gufo.js';
import { renderExamples } from './example-report.js';
import { renderProofs } from './proof-report.js';
import { ProveError } from './prove.js';
import { isTranslation, TRANSLATIONS } from './translations.js';
import { StateSelectionError } from './state/states.js';
import { parseExplorationScope } from './state/exploration.js';
import { renderDifference } from './model-diff.js';
import { reasoningCapabilities, renderReasoningCapabilities } from './reasoning.js';

/**
 * The tools agents call, defined once.
 *
 * Two hosts serve them: the MCP server, which Codex and Claude Code use, and
 * VS Code's language-model tools, which agents inside the editor use. Each
 * tool is written here once -- its name, what it is for, its parameters, what
 * it does and how its answer reads -- so the two offer the same tools with
 * the same parameters and the same words, and cannot drift apart. A host
 * supplies only what it alone knows: which files a call means, which
 * session answers it, where a write may go.
 *
 * Answers are compact text, written for a model to read: a diagnostic is a
 * line and its message, with its repairs by title; a repair is taken with
 * `tonto_apply`, by that title. Whatever a model needs is in the text. The full
 * structure, repair edits included, goes in `data`, for a program that asks
 * the host for it.
 */

/** The parameters a tool takes, as the JSON Schema both hosts read. */
export interface ToolInputSchema {
    type: 'object';
    properties: Record<string, ToolParameter>;
    required?: string[];
}

export type ToolParameter =
    | { type: 'string' | 'boolean'; description: string }
    | { type: 'integer'; description: string; minimum: number }
    | { type: 'array'; items: { type: 'string' }; description: string }
    | { type: 'object'; additionalProperties: { type: 'string' }; description: string };

export interface ToolResult {
    text: string;
    /** The answer as data, for a program. The MCP server sends it with `--structured`. */
    data?: Record<string, unknown>;
    isError?: boolean;
}

/** What a host's descriptions say about it: what differs between hosts, and an agent should know. */
export interface ToolCapabilities {
    /** Whether the advisory anti-patterns are checked, or whether a setting decides. */
    readonly antiPatterns: boolean | 'setting';
    /** What a call with neither source nor paths is about, when the host has a default. */
    readonly filesByDefault?: string;
}

/** VS Code's tools: a setting decides the anti-patterns, and a call about nothing is about the active model. */
export const VSCODE_CAPABILITIES: ToolCapabilities = {
    antiPatterns: 'setting',
    filesByDefault: 'it is about the active tonto file, or else the open workspace'
};

/** What a call needs from the host it runs in. */
export interface ToolHost extends ToolCapabilities {
    /** The version of this host's running Tonto implementation. */
    readonly version: string;
    /**
     * The files a call is about. Given paths, the host resolves them; given
     * none, it supplies its default -- the editor's active model -- or
     * refuses with a `ToolError` saying what to give. A tool that reads
     * only models asks for one: the active file can be a state.
     */
    files(paths: string[] | undefined, only?: 'models'): string[];
    /** The session that answers about these files, or about text when there are none. */
    session(files?: string[]): TontoSession;
    /** A session checking the unmapped publication model, or with these mappings. */
    sessionWith(options: { publication?: boolean; locations?: Record<string, string> }, files?: string[]): TontoSession;
    /** The one workspace root a write or a listing may use, or a `ToolError` saying why there is none. */
    workspaceRoot(files?: string[]): string;
    /** How a file is named in an answer: relative to the workspace, as a person would say it. */
    display(file: string): string;
}

/** A problem with a call, said to the caller rather than thrown at it. */
export class ToolError extends Error {}

export interface ToolDefinition {
    name: string;
    /** A title for people: menus, tool pickers, logs. */
    title: string;
    /** What the tool is for, for the model choosing one: when first, then what comes back. */
    description(host: ToolCapabilities): string;
    input: ToolInputSchema;
    /** What a host shows while the tool runs. */
    progress: string;
    run(input: Record<string, unknown>, host: ToolHost, signal: AbortSignal): Promise<ToolResult>;
}

const SOURCE: ToolParameter = { type: 'string', description: 'The model as text.' };
const SCOPE: ToolParameter = { type: 'string', description: 'Only "standalone" (default).' };
const ANY_SOURCE: ToolParameter = { type: 'string', description: 'The model, axioms or state as text.' };
const PATHS: ToolParameter = { type: 'array', items: { type: 'string' }, description: 'Files or directories, relative to the workspace, instead of source.' };
const PUBLICATION: ToolParameter = { type: 'boolean', description: 'Check the unmapped publication closure, offline.' };
const LOCATIONS: ToolParameter = { type: 'object', additionalProperties: { type: 'string' }, description: 'Location mappings, over the workspace\'s tonto.json.' };

/** One diagnostic per line, with its message and its repairs by title. */
export function renderDiagnostics(diagnostics: readonly Reported[], host?: Pick<ToolHost, 'display'>): string {
    if (diagnostics.length === 0) return 'No diagnostics. The model is valid.';
    return diagnostics.map(diagnostic => {
        // A query is no file, and is called by its number.
        const where = diagnostic.file && diagnostic.file !== 'draft' && host
            ? `${isAbsolute(diagnostic.file) ? host.display(diagnostic.file) : diagnostic.file}:` : '';
        const fixes = diagnostic.fixes.length > 0 ? `\n    repairs: ${diagnostic.fixes.map(fix => fix.title).join(' | ')}` : '';
        return `${where}${diagnostic.line}:${diagnostic.column}  ${diagnostic.severity}  ${diagnostic.code}\n    ${diagnostic.message}${fixes}`;
    }).join('\n');
}

/** The longest that one conjecture may take. A host gives up on a call that it hears nothing of. */
const LONGEST = 60;

/** What an export gives as data. The text of a file that was written is on disk, and would only fill the context of whoever reads this. */
function exported(files: readonly ExportedFile[], written: readonly WrittenFile[]): Record<string, unknown> {
    return { files: written.length ? files.map(file => ({ ...file, content: undefined })) : files, written };
}

function heldCollisionWarning(collisions: readonly { name: string; file: string }[], host: Pick<ToolHost, 'display'>): string {
    if (collisions.length === 0) return '';
    return 'Warning: held drafts match saved workspace files:\n'
        + collisions.map(one => `  "${one.name}" matches "${host.display(one.file)}"`).join('\n')
        + '\nRelease each held draft after saving it, so validation reads the saved workspace without temporary copies.';
}

/**
 * Model text inside a fence the text cannot close: one backtick longer than
 * any run in it. Three would end at the first triple backtick in a model,
 * and what followed would read as prose addressed to the reader.
 */
export function fenced(source: string, language = 'tonto'): string {
    const longest = Math.max(0, ...[...source.matchAll(/`+/g)].map(run => run[0].length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    return `${fence}${language}\n${source}\n${fence}`;
}

function string(input: Record<string, unknown>, key: string): string | undefined {
    const value = input[key];
    if (value === undefined) return undefined;
    if (typeof value !== 'string') throw new ToolError(`"${key}" must be a string.`);
    return value;
}

function required(input: Record<string, unknown>, key: string): string {
    const value = string(input, key);
    if (value === undefined) throw new ToolError(`"${key}" is required.`);
    return value;
}

function integer(input: Record<string, unknown>, key: string): number | undefined {
    const value = input[key];
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value)) throw new ToolError(`"${key}" must be an integer.`);
    return value;
}

function flag(input: Record<string, unknown>, key: string): boolean | undefined {
    const value = input[key];
    if (value === undefined) return undefined;
    if (typeof value !== 'boolean') throw new ToolError(`"${key}" must be true or false.`);
    return value;
}

function strings(input: Record<string, unknown>, key: string): string[] | undefined {
    const value = input[key];
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some(one => typeof one !== 'string')) throw new ToolError(`"${key}" must be a list of strings.`);
    return value as string[];
}

function mappings(input: Record<string, unknown>, key: string): Record<string, string> | undefined {
    const value = input[key];
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.values(value).some(one => typeof one !== 'string')) {
        throw new ToolError(`"${key}" must map locations to locations.`);
    }
    return value as Record<string, string>;
}

/** The text of a model. Axioms and states are read by tools of their own, and would look here like a model that is empty or wrong. */
function modelText(input: Record<string, unknown>): string {
    const source = required(input, 'source'), format = standaloneFormat(source);
    if (format) throw new ToolError(`This tool reads a model, and the source is ${format === 'state' ? 'a state' : 'a document of axioms'}. Use tonto_validate or ${format === 'state' ? 'tonto_evaluate' : 'tonto_prove'} for it.`);
    return source;
}

/** Text or files, never both: both is a caller who thinks the answer covers the files too. */
function sourceOrFiles(input: Record<string, unknown>, host: ToolHost, only?: 'models'): { source?: string; files?: string[] } {
    const source = string(input, 'source');
    const paths = strings(input, 'paths');
    if (source !== undefined && paths?.length) {
        throw new ToolError('Give either source or paths, not both: text and files are two questions, and only the text would be answered.');
    }
    return source !== undefined ? { source } : { files: host.files(paths?.length ? paths : undefined, only) };
}

/** The session a call with these options uses: the host's own, unless it asks for publication or mappings. */
function sessionFor(input: Record<string, unknown>, host: ToolHost, files?: string[]): TontoSession {
    const publication = flag(input, 'publication');
    const locations = mappings(input, 'locations');
    return publication || locations ? host.sessionWith({ publication, locations }, files) : host.session(files);
}

function some<T>(all: readonly T[], render: (one: T) => string, limit = 20): string[] {
    return [...all.slice(0, limit).map(render), ...(all.length > limit ? [`... and ${all.length - limit} more`] : [])];
}

export const TOOLS: readonly ToolDefinition[] = [
    {
        name: 'tonto_version',
        title: 'The running Tonto version',
        progress: 'Reading the running Tonto version…',
        description: () => 'Use to identify which Tonto release or local development build this host is running. Returns its version.',
        input: { type: 'object', properties: {} },
        run: async (_input, host) => ({ text: `Tonto ${host.version}`, data: { version: host.version } })
    },
    {
        name: 'tonto_guide',
        title: 'The tonto language in one page',
        progress: 'Reading the tonto language guide…',
        description: () => 'Read before writing tonto, or when unsure which stereotype, nature or association fits. '
            + 'The language in one page: every stereotype and what it classifies, the natures, the principles that '
            + 'decide specialization, every association signature, and ontologies, packages and files. The catalogs '
            + 'are generated from the tables the validator reads; the principles are prose beside them.',
        input: { type: 'object', properties: {} },
        run: async () => ({ text: guide() })
    },
    {
        name: 'tonto_validate',
        title: 'Validate a tonto model',
        progress: 'Validating the tonto model…',
        description: host => 'Run with paths after the last write finishes to verify saved .tonto, .axioms and .state files. Use source for drafts. '
            + 'Returns diagnostics with positions, codes and repair titles, and the names of the files checked. '
            + 'Use tonto_rules for a code and tonto_apply for one local repair. '
            + (host.filesByDefault ? `With neither source nor paths, ${host.filesByDefault}. ` : '')
            + (host.antiPatterns === 'setting' ? 'Anti-patterns (RelOver, RepRel, DepPhase and the rest) are reported when the tonto.antiPatterns setting is on.'
                : `Anti-patterns (RelOver, RepRel, DepPhase and the rest) are ${host.antiPatterns ? '' : 'not '}reported here.`),
        input: { type: 'object', properties: { source: ANY_SOURCE, paths: PATHS, publication: PUBLICATION, locations: LOCATIONS } },
        run: async (input, host) => {
            const { source, files } = sourceOrFiles(input, host);
            const session = sessionFor(input, host, files);
            const { diagnostics, checked, ...unproved } = source !== undefined
                ? { diagnostics: await session.validateText(source), checked: [], ...unprovedIn(standaloneFormat(source) === 'axioms' ? [source] : []) }
                : await session.validateSavedFiles(files!);
            if (source === undefined && checked.length === 0) {
                throw new ToolError('No .tonto, .axioms or .state files found at the requested paths.');
            }
            const collisions = await session.heldSavedCollisions();
            const heldWarnings = heldCollisionWarning(collisions, host);
            return {
                text: [renderDiagnostics(diagnostics, host), checked.length && `Checked ${some(checked, one => host.display(one.file)).join(', ')}.`, unprovedText(unproved) && `${unprovedText(unproved)}. tonto_prove asks one.`, heldWarnings].filter(Boolean).join('\n\n'),
                data: { diagnostics, checked: checked.map(one => ({ ...one, file: host.display(one.file) })), ...unproved, heldSavedCollisions: collisions }
            };
        }
    },
    {
        name: 'tonto_evaluate',
        title: 'Evaluate a state',
        progress: 'Evaluating the state…',
        description: host => 'Use to test axioms on an example, or to ask what holds in one. Evaluates one .state with the axioms that '
            + 'its ontology and its imports declare. Returns what the state violates, with the instances and values involved, or that it '
            + 'is valid, which conjectures it refutes, and a result for each query. tonto_validate evaluates saved states too, and answers no queries.'
            + (host.filesByDefault ? ' With neither source nor path, it is about the active state.' : ''),
        input: {
            type: 'object',
            properties: {
                source: { type: 'string', description: 'The state as text.' },
                path: { type: 'string', description: 'A saved .state file, relative to the workspace, instead of source.' },
                state: { type: 'string', description: 'Which state, by name, if there are several.' },
                axioms: { type: 'array', items: { type: 'string' }, description: 'Saved .axioms files, instead of the listed ones.' },
                queries: { type: 'array', items: { type: 'string' }, description: 'Expressions, e.g. Customer.instances or #Ana.orders > 1.' }
            }
        },
        run: async (input, host) => {
            const source = string(input, 'source'), path = string(input, 'path');
            const given = strings(input, 'axioms'), queries = strings(input, 'queries') ?? [];
            if (source !== undefined && path !== undefined) throw new ToolError('Give either source or path, not both.');
            if (source === undefined && path === undefined && !host.filesByDefault) throw new ToolError('Give a state as source, or the path of a .state file.');
            if (source !== undefined && standaloneFormat(source) !== 'state') {
                throw new ToolError('Begin the state with "state <name> of <ontology> {".');
            }
            const [file] = source !== undefined ? [] : host.files(path === undefined ? undefined : [path]);
            if (file !== undefined && !file.endsWith('.state')) {
                throw new ToolError(`Give the path of one .state file, not ${host.display(file) || 'a folder'}. Other files are checked by tonto_validate.`);
            }
            const files = given?.length ? host.files(given) : given, other = files?.find(one => !one.endsWith('.axioms'));
            if (other !== undefined) throw new ToolError(`Give .axioms files as axioms, not ${host.display(other)}.`);
            const session = host.session(file === undefined ? undefined : [file]);
            const { state, diagnostics, answers, expected, tested, axioms } = await selecting(() => session.evaluateState({ ...source === undefined ? { file: file! } : { source }, state: string(input, 'state'), axioms: files, queries }));
            const collisions = await session.heldSavedCollisions();
            const errors = diagnostics.filter(one => one.severity === 'error').length;
            const named = state === undefined ? 'The state' : `The state ${state}`;
            const verdict = errors ? `${state === undefined ? '' : `${named} has `}${errors} error${errors === 1 ? '' : 's'}${queries.length ? ', so no query is answered' : ''}.`
                : (expected.length ? `${named} is invalid, as it expects to be. ` : `${named} is valid. `)
                    + (tested ? tested === 1 ? 'Its expectation holds. ' : `Its ${tested} expectations hold. ` : '')
                    + 'It was evaluated ' + (axioms.length ? `with ${axioms.map(one => host.display(one)).join(', ')}.`
                    : `without axioms${files ? '' : ', since its ontology lists none'}.`);
            return {
                text: [verdict, answers.map(({ query, result }) => `${query} = ${result}`).join('\n'),
                    expected.length ? `Expected:\n${renderDiagnostics(expected, host)}` : '',
                    diagnostics.length ? renderDiagnostics(diagnostics, host) : '', heldCollisionWarning(collisions, host)].filter(Boolean).join('\n\n'),
                data: { ...state !== undefined && { state }, valid: !errors && !expected.length, asExpected: !errors, expected, answers, axioms: axioms.map(one => host.display(one)), diagnostics, heldSavedCollisions: collisions }
            };
        }
    },
    {
        name: 'tonto_repair',
        title: 'Apply the repairs the rules force',
        progress: 'Computing safe tonto repairs…',
        description: () => 'Use for mechanical repairs confined to the supplied source. Returns revised text and remaining '
            + 'diagnostics. Leaves modeling choices and cross-file repairs for review. Never writes files.',
        input: { type: 'object', properties: { source: ANY_SOURCE }, required: ['source'] },
        run: async (input, host) => {
            const { text, applied, left } = await host.session().fixText(required(input, 'source'));
            const summary = applied.length > 0 ? `Applied: ${applied.join(' | ')}`
                : left.length === 0 ? 'Nothing needed repair.' : 'No automatic repair applies to this source alone.';
            return { text: `${summary}\n\n${fenced(text)}\n\n${renderDiagnostics(left)}`, data: { text, applied, remaining: left } };
        }
    },
    {
        name: 'tonto_apply',
        title: 'Apply one repair, by title',
        progress: 'Applying the chosen tonto repair…',
        description: () => 'Use to take one repair after tonto_validate, above all where a rule offers several: the choice '
            + 'is a modeling decision, so say which and why. Name the code, the repair title, and the line and column '
            + 'where the code is reported more than once, as tonto_validate gives them. Returns revised source and '
            + 'remaining diagnostics. Refuses ambiguous or cross-file repairs. Never writes files.',
        input: {
            type: 'object',
            properties: {
                source: ANY_SOURCE,
                code: { type: 'string', description: 'The diagnostic code, e.g. add-only-with-nothing-to-add.' },
                title: { type: 'string', description: 'The repair title, where the rule offers more than one.' },
                line: { type: 'integer', minimum: 1, description: 'One-based line of the occurrence, where the code is reported more than once.' },
                column: { type: 'integer', minimum: 1, description: 'One-based column, where it is reported twice on one line.' }
            },
            required: ['source', 'code']
        },
        run: async (input, host) => {
            const { text, applied, left } = await host.session().applyFix(required(input, 'source'), required(input, 'code'),
                string(input, 'title'), integer(input, 'line'), integer(input, 'column'));
            return { text: `Applied: ${applied}\n\n${fenced(text)}\n\n${renderDiagnostics(left)}`, data: { text, applied, remaining: left } };
        }
    },
    {
        name: 'tonto_diff',
        title: 'What an edit did to a model',
        progress: 'Comparing the tonto edit…',
        description: () => 'Use to compare resolved declarations and constraints before and after an edit, plus diagnostics introduced, resolved and left. Errors suppress the declaration comparison.',
        input: {
            type: 'object',
            properties: {
                before: { type: 'string', description: 'The model as it was.' },
                after: { type: 'string', description: 'The model as it is now.' }
            },
            required: ['before', 'after']
        },
        run: async (input, host) => {
            const difference = await host.session().compareText(required(input, 'before'), required(input, 'after'));
            return { text: renderDifference(difference, renderDiagnostics, 20), data: { ...difference } };
        }
    },
    {
        name: 'tonto_complete',
        title: 'What may be written here',
        progress: 'Computing tonto completions…',
        description: () => 'Use instead of guessing what belongs at a position: the classes a relation end admits given its '
            + 'stereotype and the other end, the ends a class may subset, the members an axiom may name. Returns the '
            + 'proposals an editor would offer. Line and character count from 0.',
        input: {
            type: 'object',
            properties: {
                source: { type: 'string', description: 'The model, axioms or state as text, as far as it is written.' },
                line: { type: 'integer', minimum: 0, description: 'Zero-based line of the cursor.' },
                character: { type: 'integer', minimum: 0, description: 'Zero-based character of the cursor.' }
            },
            required: ['source', 'line', 'character']
        },
        run: async (input, host) => {
            const line = integer(input, 'line');
            const character = integer(input, 'character');
            if (line === undefined || character === undefined) throw new ToolError('"line" and "character" are required.');
            const proposals = await host.session().completionsAt(required(input, 'source'), line, character);
            const text = proposals.length === 0
                ? 'Nothing belongs here that the language can name: a name of your own, or nothing at all.'
                : proposals.map(one => `${one.label}${one.kind ? `  (${one.kind})` : ''}${one.detail ? `\n    ${one.detail}` : ''}`
                    + `${one.insertText ? `\n    writes: ${one.insertText}` : ''}`).join('\n');
            return { text, data: { proposals } };
        }
    },
    {
        name: 'tonto_digest',
        title: 'A model read for review',
        progress: 'Reading the tonto model…',
        description: () => 'Use to review the source ontology and its packages: the ultimate sortals and what hangs off '
            + 'each, what every relator binds, the relations by stereotype, the generalization sets, and the hints -- '
            + 'what the model has not said yet. Use tonto_ast for the tree itself.',
        input: { type: 'object', properties: { source: SOURCE }, required: ['source'] },
        run: async (input, host) => {
            const digest = await host.session().digestOf(modelText(input));
            const lines = [
                digest.errors > 0 ? `${digest.errors} error${digest.errors === 1 ? '' : 's'}: what follows is read from a model `
                    + 'that does not validate, and may be partial. Call tonto_validate.' : '',
                `packages: ${digest.packages.join(', ') || 'none'}`,
                `stereotypes: ${Object.entries(digest.stereotypes).map(([word, n]) => `${word} ${n}`).join(', ') || 'none'}`,
                `relations: ${Object.entries(digest.relations).map(([word, n]) => `${word} ${n}`).join(', ') || 'none'}`,
                ...some(digest.ultimateSortals, one => `${one.stereotype} ${one.name}`
                    + (one.under.length ? ` <- ${one.under.slice(0, 12).join(', ')}${one.under.length > 12 ? `, and ${one.under.length - 12} more` : ''}`
                        : ' (nothing under it)')),
                ...some(digest.relators, one => `relator ${one.name} binds ${one.mediates.join(', ') || 'nothing'}`),
                ...some(digest.gensets, one => `genset ${one.name}${one.disjoint ? ' disjoint' : ''}${one.complete ? ' complete' : ''}: `
                    + `${one.specifics.join(', ')} under ${one.general ?? '?'}`),
                digest.values.length ? `values: ${digest.values.join(', ')}` : '',
                digest.warnings > 0 ? `${digest.warnings} warning${digest.warnings === 1 ? '' : 's'}, from tonto_validate` : '',
                digest.unsaid.length ? `\nleft unsaid:\n${some(digest.unsaid, one => `  ${one.code}: ${one.message}`).join('\n')}` : ''
            ].filter(Boolean);
            return { text: lines.join('\n'), data: { ...digest } };
        }
    },
    {
        name: 'tonto_hold',
        title: 'Hold a file beside the draft',
        progress: 'Holding a tonto file…',
        description: () => 'Use for unsaved files in a multi-file draft that refer to one another. Holds source in Tonto\'s '
            + 'temporary MCP workspace, not on disk, so later calls resolve cross-file references. Name each file by its '
            + 'path without ".tonto". For example, hold an ontology as "shop" that bundles "sales from '
            + '<sales/orders.tonto>", then hold its package as "sales/orders". Returns diagnostics for that file. '
            + 'After saving, call without source to release a held file; omit name to list held files.',
        input: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'What to call the file. Omit to list what is held.' },
                source: { type: 'string', description: 'The file as text. Omit to release the named one.' }
            }
        },
        run: async (input, host) => {
            const session = host.session();
            const name = string(input, 'name');
            const source = string(input, 'source');
            if (name === undefined) {
                const held = session.holding();
                const collisions = await session.heldSavedCollisions();
                const warning = heldCollisionWarning(collisions, host);
                return {
                    text: [held.length === 0 ? 'Nothing held.' : held.map(one => `${one.name} (${one.lines} lines)`).join('\n'), warning]
                        .filter(Boolean).join('\n\n'),
                    data: { held, heldSavedCollisions: collisions }
                };
            }
            if (source === undefined) {
                const was = await session.release(name);
                return { text: was ? `Released "${name}".` : `Nothing was held under "${name}".`, data: { released: was, held: session.holding() } };
            }
            const reported = await session.hold(name, source);
            const collisions = await session.heldSavedCollisions();
            const warning = heldCollisionWarning(collisions.filter(one => one.name === name), host);
            return {
                text: [`Holding "${name}". Later calls resolve against it.`, warning, renderDiagnostics(reported)].filter(Boolean).join('\n\n'),
                data: { held: session.holding(), diagnostics: reported, heldSavedCollisions: collisions }
            };
        }
    },
    {
        name: 'tonto_format',
        title: 'Lay a model out canonically',
        progress: 'Formatting the tonto source…',
        description: () => 'Use before handing a model back, so its diffs stay small. Returns the model with indented bodies, '
            + 'normalized spacing and one declaration per line, keeping the author\'s blank lines. Never writes files.',
        input: { type: 'object', properties: { source: ANY_SOURCE }, required: ['source'] },
        run: async (input, host) => {
            const text = await host.session().formatText(required(input, 'source'));
            return { text: fenced(text), data: { text } };
        }
    },
    {
        name: 'tonto_ast',
        title: 'The parsed model as JSON',
        progress: 'Parsing the tonto source…',
        description: () => 'Use for exact questions about structure -- counting declarations, finding classes that lack '
            + 'something, checking a convention the validator does not encode. Returns the syntax tree as JSON, each '
            + 'declaration with its /// documentation as $documentation; refused for a model with errors.',
        input: { type: 'object', properties: { source: SOURCE }, required: ['source'] },
        run: async (input, host) => {
            const source = modelText(input);
            const session = host.session();
            const diagnostics = await session.validateText(source);
            const ast = await session.astOf(source);
            const errors = diagnostics.filter(diagnostic => diagnostic.severity === 'error');
            if (errors.length > 0) {
                return { isError: true, text: `The source has errors, so its partial tree is not returned as a model.\n\n${renderDiagnostics(errors)}`, data: { diagnostics } };
            }
            return { text: JSON.stringify(ast), data: { ast, diagnostics } };
        }
    },
    {
        name: 'tonto_rules',
        title: 'What a diagnostic means',
        progress: 'Reading the tonto rules…',
        description: () => 'Use with a diagnostic code before repairing it. Returns the rule: why it exists, the smallest '
            + 'model that trips it, its message and its repairs. Without a code, every rule.',
        input: { type: 'object', properties: { code: { type: 'string', description: 'A diagnostic code, e.g. parthood-crosses-natures.' } } },
        run: async input => {
            const code = string(input, 'code');
            const rules = await ruleCatalog(code);
            if (rules.length === 0) throw new ToolError(`No rule "${code}". Call without a code for the list.`);
            const text = rules.map(rule => `${rule.code}  [${rule.group}, ${rule.severity}]\n  ${rule.rationale}\n`
                + rule.example.split('\n').map(line => `      ${line}`).join('\n')
                + (rule.message ? `\n  -> ${rule.message}` : '')
                + (rule.fixes.length > 0 ? `\n  repairs: ${rule.fixes.join(' | ')}` : '')).join('\n\n');
            return { text, data: { rules } };
        }
    },
    {
        name: 'tonto_patterns',
        title: 'The modeling patterns',
        progress: 'Reading the tonto patterns…',
        description: () => 'Use before inventing the shape of a model or an axiom: a role and the relator that founds it, parthood, '
            + 'multi-level types; a defined role, uniqueness, periods that do not overlap. Returns validated patterns, each '
            + 'with what is easy to get wrong. Name one to get only that one. For axioms, only that gives their text.',
        input: { type: 'object', properties: { name: { type: 'string', description: 'A pattern name, e.g. "role-and-relator". Omit for all.' } } },
        run: async input => {
            const name = string(input, 'name');
            const all = await patternCatalog();
            const patterns = name === undefined ? all : all.filter(pattern => pattern.name === name);
            if (patterns.length === 0) throw new ToolError(missingPattern(name ?? '', all));
            // An agent asks for all of them to choose one, and a pattern for axioms has four files.
            const isBrief = (pattern: typeof all[number]) => name === undefined && 'axioms' in pattern;
            const text = patterns.map(pattern => `${pattern.name}  [${pattern.group}]  ${pattern.title}\n  ${pattern.intent}`
                + (isBrief(pattern) ? '' : `\n  ${pattern.note}\n${pattern.example.split('\n').map(line => `      ${line}`).join('\n')}\n  -- ${pattern.source}`)).join('\n\n');
            return { text, data: { patterns: patterns.map(pattern => isBrief(pattern) ? { name: pattern.name, group: pattern.group, title: pattern.title, intent: pattern.intent } : pattern) } };
        }
    },
    {
        name: 'tonto_explain',
        title: 'Ask the language a question',
        progress: 'Consulting the tonto tables…',
        description: () => 'Use to settle a question without writing a model: may one class stereotype specialize another, '
            + 'and if not which principle refuses it; or, for an association stereotype written with its "@", what it '
            + 'relates and whether it may run between two natures.',
        input: {
            type: 'object',
            properties: {
                subject: { type: 'string', description: 'A class stereotype, or an association stereotype as "@membership".' },
                object: { type: 'string', description: 'The stereotype it would specialize, or the source nature.' },
                target: { type: 'string', description: 'For an association, the target nature.' }
            },
            required: ['subject']
        },
        run: async input => {
            const subject = required(input, 'subject');
            const object = string(input, 'object');
            const target = string(input, 'target');
            const association = subject.startsWith('@');
            if (association && (object === undefined) !== (target === undefined)) {
                throw new ToolError('Give both source and target natures for an association, or neither.');
            }
            if (!association && target !== undefined) {
                throw new ToolError('Target is part of an association question only; class specialization takes subject and object.');
            }
            const words = association && object !== undefined ? [subject, object, target!] : object !== undefined ? [subject, object] : [subject];
            const { text, problem } = await explainText(words);
            if (problem !== undefined) throw new ToolError(problem.trim());
            return { text: text.trim() };
        }
    },
    {
        name: 'tonto_tables',
        title: 'The reference tables',
        progress: 'Reading the tonto reference tables…',
        description: () => 'Use only for a question tonto_explain and tonto_guide do not answer. Returns, as JSON, the '
            + 'tables the checks read: what each class stereotype classifies, which may specialize which, what each '
            + 'association stereotype admits at each end, and the parthood pairs.',
        input: { type: 'object', properties: {} },
        run: async () => {
            const tables = await tablesJson();
            return { text: JSON.stringify(tables), data: tables as unknown as Record<string, unknown> };
        }
    },
    {
        name: 'tonto_ontologies',
        title: 'The ontologies of the workspace',
        progress: 'Listing the workspace\'s ontologies…',
        description: () => 'Use to find out what a workspace holds before exporting or adding to it. Returns each ontology '
            + 'it authors: name, ontology file, namespace if its header gives one, and how many errors it has. '
            + 'Dependencies and unbundled packages are not listed.',
        input: { type: 'object', properties: {} },
        run: async (_input, host) => {
            host.workspaceRoot();
            const ontologies = await host.session().ontologies();
            const text = ontologies.length === 0 ? 'No ontology header in the workspace.'
                : ontologies.map(ontology => `${ontology.name}  ${host.display(ontology.file)}  ${ontology.namespace ?? '(no namespace)'}`
                    + (ontology.errors ? `  ${ontology.errors} error${ontology.errors === 1 ? '' : 's'}` : '')).join('\n');
            return { text, data: { ontologies } };
        }
    },
    {
        name: 'tonto_new',
        title: 'Start an ontology, or add a package',
        progress: 'Writing the new tonto file…',
        description: () => 'Use to start an ontology or add a package to one, instead of writing headers and bundle entries '
            + 'by hand. Without package, writes <ontology>.tonto, a one-file ontology (a workspace\'s first has a sample '
            + 'class); with package, writes its package file and bundle entry, splitting a one-file ontology first. '
            + 'Never replaces a file.',
        input: {
            type: 'object',
            properties: {
                ontology: { type: 'string', description: 'The new ontology\'s name, or the ontology the package joins.' },
                package: { type: 'string', description: 'A package to add to it, e.g. "sales".' },
                folder: { type: 'string', description: 'Workspace-relative folder for the file; by default the root, or for a package its ontology file\'s.' }
            },
            required: ['ontology']
        },
        run: async (input, host) => {
            const ontology = required(input, 'ontology');
            const name = string(input, 'package');
            const folder = string(input, 'folder');
            const root = host.workspaceRoot();
            if (folder !== undefined && isAbsolute(folder)) throw new ToolError('"folder" must be relative to the workspace.');
            const directory = folder === undefined ? undefined : resolve(root, folder);
            const session = host.session();
            try {
                if (name === undefined) {
                    const result = await session.newOntology(ontology, directory ?? root);
                    return {
                        text: `Wrote ${host.display(result.file)}, the one-file ontology "${result.ontology}".`
                            + (result.sample ? ' It starts with a sample class, as a workspace\'s first ontology does.' : ''),
                        data: { ...result }
                    };
                }
                const result = await session.newPackage(name, { ontology, folder: directory });
                return {
                    text: (result.split ? `"${result.ontology}" was a one-file ontology: its declarations are now package `
                        + `"${result.split.packageName}", in ${host.display(result.split.packageFile)}.\n` : '')
                        + `Wrote ${host.display(result.packageFile)}, package "${result.packageName}" of "${result.ontology}", `
                        + `bundled in ${host.display(result.ontologyFile)}.`,
                    data: { ...result }
                };
            } catch (error) {
                throw new ToolError(error instanceof Error ? error.message : String(error));
            }
        }
    },
    {
        name: 'tonto_split',
        title: 'Split a one-file ontology',
        progress: 'Splitting the ontology into its header and package…',
        description: () => 'Use to apply the editor\'s "Split into an ontology file and package" refactoring without an editor. '
            + 'Writes the ontology header and one package file beside the saved ontology file, preserving its public name. '
            + 'Only works on a saved one-file ontology; it refuses existing package-file targets and files outside the workspace.',
        input: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'One ontology file, relative to the workspace.' }
            },
            required: ['path']
        },
        run: async (input, host) => {
            const paths = host.files([required(input, 'path')]);
            if (paths.length !== 1) throw new ToolError('tonto_split needs exactly one ontology file path.');
            host.workspaceRoot(paths);
            try {
                const result = await host.session(paths).splitOntologyFile(paths[0]);
                return {
                    text: `Split ontology "${result.ontology}":\n  ontology file: ${host.display(result.ontologyFile)}\n  package file: ${host.display(result.packageFile)}`,
                    data: { ...result }
                };
            } catch (error) {
                throw new ToolError(`Could not split the ontology: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    },
    exportTool('gufo'),
    exportTool('plain-owl'),
    examplesTool(),
    explorationTool(),
    proveTool(),
    translateTool(),
    {
        name: 'tonto_fetch',
        title: 'Retrieve the imported ontologies',
        progress: 'Retrieving ontology dependencies…',
        description: () => 'Use when validation reports an import that is not cached: checking never goes to the network, '
            + 'and this is the one call that does. Retrieves the ontology files the model imports by location, and the '
            + 'package files they bundle, into the workspace\'s .tonto cache. refresh replaces them all.',
        input: {
            type: 'object',
            properties: {
                paths: { type: 'array', items: { type: 'string' }, description: 'Ontology files or directories whose dependencies to retrieve.' },
                refresh: { type: 'boolean', description: 'Retrieve everything again, replacing the cached copies.' },
                publication: { type: 'boolean', description: 'Retrieve the original locations, ignoring the mappings.' },
                locations: LOCATIONS
            },
            required: ['paths']
        },
        run: async (input, host) => {
            const files = host.files(strings(input, 'paths'));
            host.workspaceRoot(files);
            const session = host.sessionWith({ publication: flag(input, 'publication'), locations: mappings(input, 'locations') }, files);
            try {
                const result = await session.fetch(files, { refresh: flag(input, 'refresh') });
                const list = (title: string, items: readonly string[]): string => items.length ? `\n${title}: ${items.join(', ')}` : '';
                return {
                    text: `Retrieved ${result.retrieved.length}, reused ${result.cached.length} from the cache.`
                        + list('New', result.added) + list('Changed', result.changed) + list('Removed', result.removed),
                    data: { ...result }
                };
            } catch (error) {
                throw new ToolError(error instanceof Error ? error.message : String(error));
            }
        }
    }
];

/** Runs a tool, turning a problem with the call into an answer that says so. */
export async function runTool(name: string, input: Record<string, unknown>, host: ToolHost, signal: AbortSignal = new AbortController().signal): Promise<ToolResult> {
    const tool = TOOLS.find(one => one.name === name);
    if (!tool) return { isError: true, text: `No tonto tool "${name}".` };
    try {
        return await tool.run(input ?? {}, host, signal);
    } catch (error) {
        if (error instanceof ToolError) return { isError: true, text: error.message };
        throw error;
    }
}

/**
 * The tools as VS Code's `languageModelTools` contribution, which the
 * extension's package.json must declare statically. A test keeps the two the
 * same; `npm run tools:sync` in the extension writes it.
 */
export function vscodeToolContributions(capabilities: ToolCapabilities): Array<Record<string, unknown>> {
    return TOOLS.map(tool => ({
        name: tool.name,
        displayName: tool.title,
        toolReferenceName: tool.name.replace(/^tonto_/, 'tonto').replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())
            .replace(/^tonto([a-z])/, (_, letter: string) => `tonto${letter.toUpperCase()}`),
        canBeReferencedInPrompt: true,
        userDescription: tool.title,
        modelDescription: tool.description(capabilities),
        inputSchema: tool.input
    }));
}

function proveTool(): ToolDefinition {
    return {
        name: 'tonto_prove',
        title: 'Prove conjectures',
        progress: 'Checking reasoning…',
        description: host => 'Use to prove conjectures or queries about standalone states, check independence, and find contradictions or impossible declarations. '
            + 'Returns proofs with premises, verified witnesses, or reasons for undecided results. '
            + 'Uses available provers, saved states and cached proofs. Set capabilities to inspect provers without a model.'
            + (host.filesByDefault ? ` Without paths, ${host.filesByDefault}.` : ''),
        input: {
            type: 'object',
            properties: {
                paths: { type: 'array', items: { type: 'string' }, description: 'Saved .tonto files, or .axioms files for their own claims, relative to the workspace.' },
                scope: SCOPE,
                conjectures: { type: 'array', items: { type: 'string' }, description: 'Only the conjectures or independence claims with these names.' },
                queries: { type: 'array', items: { type: 'string' }, description: 'Formulas to prove instead, e.g. all p: Purchase | Customer(p.buyer).' },
                invariants: { type: 'boolean', description: 'Also list each invariant that follows from the others.' },
                capabilities: { type: 'boolean', description: 'Report available provers, versions, and probe failures. Use on its own.' },
                seconds: { type: 'integer', minimum: 1, description: `How long to try each, up to ${LONGEST}. 10 unless given.` }
            }
        },
        async run(input, host) {
            if (flag(input, 'capabilities')) {
                if (Object.entries(input).some(([name, value]) => name !== 'capabilities' && value !== undefined)) {
                    throw new ToolError('Use capabilities on its own to inspect the host’s provers.');
                }
                const capabilities = await reasoningCapabilities();
                return { text: renderReasoningCapabilities(capabilities), data: { ...capabilities } };
            }
            return askProver(input, host, 'Nothing was proved.',
                (session, files, seconds) => session.prove(files, { scope: string(input, 'scope'), conjectures: strings(input, 'conjectures'), queries: strings(input, 'queries'), invariants: flag(input, 'invariants'), seconds }), renderProofs);
        }
    };
}

/** How many axioms one answer shows by examples. Each has some fifty lines. */
const SHOWN = 12;

function examplesTool(): ToolDefinition {
    return {
        name: 'tonto_examples',
        title: 'Show axioms by examples',
        progress: 'Looking for states that show what the axioms say…',
        description: host => 'Use to illustrate axioms with standalone states. For each invariant, finds an allowed state and the smallest change it forbids, '
            + 'and for each definition a state with an instance or a value of it, as .state text to save as a test. Says why if there is none. '
            + 'With where, finds a state in which a formula is true. Uses available provers. Set construct to build one witness without a prover.'
            + (host.filesByDefault ? ` Without paths, ${host.filesByDefault}.` : ''),
        input: {
            type: 'object',
            properties: {
                paths: { type: 'array', items: { type: 'string' }, description: 'Saved .tonto files, or .axioms files for their own axioms.' },
                scope: SCOPE,
                names: { type: 'array', items: { type: 'string' }, description: 'Only these invariants, or what definitions are of.' },
                where: { type: 'array', items: { type: 'string' }, description: 'Formulas instead, e.g. some p: Purchase | p.total = 0.' },
                construct: { type: 'boolean', description: 'Construct one witness. Give one positive where formula and omit names.' },
                seconds: { type: 'integer', minimum: 1, description: `How long to look for each, up to ${LONGEST}.` }
            }
        },
        run: (input, host) => {
            const names = strings(input, 'names'), where = strings(input, 'where'), construct = flag(input, 'construct');
            if (construct && (where?.length !== 1 || !where[0].trim() || names?.length)) {
                throw new ToolError('To construct a witness, give one positive formula in where and omit names.');
            }
            return askProver(input, host, 'Nothing was looked for.', (session, files, seconds) => session.examples(files, {
                scope: string(input, 'scope'), names: names?.length ? names : undefined, where, seconds, construct
            }),
                ({ ontologies }, display, seconds) => {
                    const left = names?.length ? [] : ontologies.flatMap(({ examples = [] }) => examples.slice(SHOWN)).map(e => e.name);
                    const text = renderExamples({ ontologies: left.length ? ontologies.map(o => ({ ...o, examples: o.examples?.slice(0, SHOWN) })) : ontologies }, display, seconds);
                    return left.length ? `${text}\n\nNot shown here, and to be asked for by names: ${left.join(', ')}.` : text;
                });
        }
    };
}

function explorationTool(): ToolDefinition {
    return {
        name: 'tonto_explore',
        title: 'Explore states',
        progress: 'Finding a verified state…',
        description: () => 'Use to browse verified .state examples. Bundled Z3 (default) and Alloy find distinct states within a finite scope. '
            + 'Tonto tours classes and associations, constructing one example for each when possible. '
            + 'Returns one state or search progress. Continue with the same path and returned search number. A new search replaces the previous one in the workspace.',
        input: {
            type: 'object',
            required: ['path'],
            properties: {
                path: { type: 'string', description: 'Workspace-relative .tonto or .axioms file.' },
                engine: { type: 'string', description: 'z3 (default), alloy (requires the configured Alloy JAR), or tonto.' },
                where: { type: 'string', description: 'A Tonto formula the state must satisfy. Solver engines only.' },
                scope: { type: 'string', description: 'Total bound, e.g. 10. Z3 also takes type bounds, e.g. 10, Person<=3, Loan=1.' },
                vary: { type: 'array', items: { type: 'string' }, description: 'Types or members to distinguish states by, e.g. Loan.bike. Default: all.' },
                search: { type: 'integer', minimum: 1, description: 'Continue this search with its original options.' },
                close: { type: 'boolean', description: 'Close the given search and release its solver.' }
            }
        },
        async run(input, host, signal) {
            const [file] = host.files([required(input, 'path')]);
            if (!/\.(?:tonto|axioms)$/.test(file) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
                throw new ToolError('Give the path of one .tonto or .axioms file.');
            }
            const search = integer(input, 'search'), close = flag(input, 'close');
            const engine = string(input, 'engine'), where = string(input, 'where')?.trim(), scope = string(input, 'scope'), vary = strings(input, 'vary');
            if (search !== undefined && [engine, where, scope, vary].some(value => value !== undefined)) {
                throw new ToolError('To continue a search, give its path and search number. Start a new search to change its options.');
            }
            if (close !== undefined && search === undefined) throw new ToolError('Give a search number with close.');
            if (engine !== undefined && engine !== 'z3' && engine !== 'alloy' && engine !== 'tonto') {
                throw new ToolError('Choose z3, alloy, or tonto as the exploration engine.');
            }
            if (engine === 'tonto' && (where || scope?.trim() || vary?.length)) {
                throw new ToolError('Tonto tours the declarations. Choose z3 or alloy to give a formula, scope, or projection.');
            }
            const session = host.session([file]);
            const answer = await session.exploreStates(file, search === undefined
                ? { engine: engine ?? 'z3', where: where ?? '', vary: vary ?? [], ...readExplorationScope(scope, engine !== 'alloy') }
                : { search, close }, signal);
            const { result } = answer, data = { ...result, search: answer.search };
            if (result.status === 'error') return { text: result.message, isError: true, data };
            if (result.status === 'closed') return { text: 'The search is closed.', data };
            if (result.status === 'stale') return { text: 'The ontology, axioms, or workspace settings changed. Start a new search.', data };
            if (result.status === 'timeout') return { text: 'The search timed out. Start a new search to try a different scope or formula.', data };
            const coverage = result.coverage && `Tried ${result.coverage.attempted} of ${result.coverage.total} declarations. Skipped ${result.coverage.skipped}.`;
            const next = answer.search === undefined ? '' : `Call tonto_explore with the same path and search ${answer.search} to continue.`;
            const lines = result.status === 'state' ? [
                `Verified state ${result.number}${result.target ? ` for ${result.target.name}` : ''}${result.maximum === undefined ? '' : ` within scope ${result.maximum}`}.`,
                fenced(result.state.trimEnd(), 'state'),
                result.saveBeside === undefined && 'This state uses an unlisted draft axiom file.'
            ] : result.status === 'end' ? [
                coverage ? 'The Tonto tour is complete.' : `The search is exhausted within scope ${result.maximum}.`,
                !coverage && result.skipped > 0 && `Tonto could not represent or validate ${result.skipped} candidates.`
            ] : ['The Tonto tour paused.'];
            return { text: [...lines, coverage, ...some(result.notes, note => note), next].filter(Boolean).join('\n\n'), data };
        }
    };
}

function readExplorationScope(scope: string | undefined, perType: boolean) {
    try { return parseExplorationScope(scope ?? '', perType); }
    catch (error) { throw new ToolError(error instanceof Error ? error.message : String(error)); }
}

/** What the tools that need a theorem prover have in common. */
async function askProver(input: Record<string, unknown>, host: ToolHost, failure: string, ask: (session: TontoSession, files: string[], seconds: number) => Promise<ProofReport>,
    say: (report: ProofReport, display: (file: string) => string, seconds: number) => string): Promise<ToolResult> {
    const paths = strings(input, 'paths'), seconds = integer(input, 'seconds') ?? 10;
    if (seconds < 1 || seconds > LONGEST) throw new ToolError(`Give seconds as a whole number from 1 to ${LONGEST}.`);
    if (!paths?.length && !host.filesByDefault) throw new ToolError('Give the paths of .tonto or .axioms files, or "." for the workspace.');
    const files = host.files(paths?.length ? paths : undefined), state = files.find(file => file.endsWith('.state'));
    if (state !== undefined) throw new ToolError(`A state is evaluated and not proved. Use tonto_evaluate for ${host.display(state)}.`);
    let report: ProofReport;
    try {
        report = await ask(host.session(files), files, seconds);
    } catch (error) {
        if (error instanceof ProveError || error instanceof UnsupportedProofScope) throw new ToolError(error.message);
        throw error;
    }
    if (report.diagnostics.length) return { isError: true, text: `${failure}\n\n${renderDiagnostics(report.diagnostics, host)}`, data: { ...report } };
    if (!report.ontologies.length) throw new ToolError('No ontology was found at the requested paths.');
    return { text: say(report, file => host.display(file), seconds), data: { ...report } };
}

/** A file can have several states, of which the caller has to name one. */
async function selecting<T>(ask: () => Promise<T>): Promise<T> {
    try {
        return await ask();
    } catch (error) {
        if (error instanceof UnsupportedProofScope) throw new ToolError(error.message);
        if (!(error instanceof StateSelectionError)) throw error;
        throw new ToolError(`${error.message} Name one as state.`);
    }
}

/** The exports to languages of logic, which differ for a caller only in the language. */
function translateTool(): ToolDefinition {
    const formats = Object.entries(TRANSLATIONS), names = formats.map(([format]) => format).join(', ');
    return {
        name: 'tonto_translate',
        title: 'Export to a language of logic',
        progress: 'Translating the ontology and its axioms…',
        description: host => `Use to run an ontology and its axioms in another tool: ${formats.map(([, { purpose }]) => purpose).join('; ')}. `
            + 'Returns one file per ontology with its listed axioms, or per standalone state with its facts. '
            + 'Reports omissions. '
            + 'Use tonto_evaluate to check a state.'
            + (host.filesByDefault ? ` With neither source nor paths, ${host.filesByDefault}.` : ''),
        input: {
            type: 'object',
            properties: {
                format: { type: 'string', description: `One of ${names}.` },
                scope: SCOPE,
                state: { type: 'string', description: 'Export just this state by name.' },
                source: { type: 'string', description: 'The model or the state as text.' },
                paths: { type: 'array', items: { type: 'string' }, description: 'Workspace .tonto or .state paths instead of source.' },
                axioms: { type: 'array', items: { type: 'string' }, description: 'Saved .axioms files, instead of the listed ones.' },
                queries: { type: 'array', items: { type: 'string' }, description: 'Extra queries, e.g. Customer.instances.' },
                write: { type: 'boolean', description: 'Write beside each ontology file or state. Needs paths.' },
                outDir: { type: 'string', description: 'A workspace directory to write into instead. Needs paths.' }
            },
            required: ['format']
        },
        run: async (input, host) => {
            const format = required(input, 'format').toLowerCase(), outDir = string(input, 'outDir'), write = flag(input, 'write') === true;
            if (!isTranslation(format)) throw new ToolError(`There is no export to "${format}". Give one of ${names}.`);
            if (write && outDir !== undefined) throw new ToolError('Give write or outDir, not both.');
            const { source, files } = sourceOrFiles(input, host), isWriting = write || outDir !== undefined;
            if (isWriting && source !== undefined) throw new ToolError('Writing an export needs saved files as paths, not source text.');
            const given = strings(input, 'axioms'), axioms = given?.length ? host.files(given) : undefined;
            const other = axioms?.find(one => !one.endsWith('.axioms')) ?? files?.find(one => one.endsWith('.axioms'));
            if (other !== undefined) throw new ToolError(`An export is of .tonto or .state files, and .axioms files go in axioms. ${host.display(other)} is in the wrong list.`);
            const state = string(input, 'state');
            if (state !== undefined && (source === undefined ? files?.length !== 1 || !files[0].endsWith('.state') : standaloneFormat(source) !== 'state')) {
                throw new ToolError('Selecting a state by name requires one .state file or its text.');
            }
            const result = await selecting(() => host.session(files).translate(format, source !== undefined ? { source } : { files: files! },
                { scope: string(input, 'scope'), state, axioms, queries: strings(input, 'queries') }));
            const { name, comment } = TRANSLATIONS[format], isFailed = result.diagnostics.some(d => d.severity === 'error');
            let written: WrittenFile[] = [];
            if (isWriting && !isFailed) {
                const root = host.workspaceRoot(files);
                try {
                    written = write ? writeBeside(result.files, root) : writeInto(root, outDir!, result.files);
                } catch (error) {
                    throw new ToolError(`Could not write the ${name} export: ${error instanceof Error ? error.message : String(error)}`);
                }
            }
            const notices = result.diagnostics.length ? renderDiagnostics(result.diagnostics, host) : 'Everything was translated.';
            const texts = isFailed ? 'Nothing was exported.' : written.length ? `Scope: ${result.scope} states. Wrote ${written.map(file => host.display(file.path)).join(', ')}.`
                : result.files.map(file => `${comment} ${file.file}\n${fenced(file.content, format)}`).join('\n\n');
            return { ...isFailed ? { isError: true } : {}, text: [texts, notices].join('\n\n'), data: { scope: result.scope, ...exported(result.files, written), diagnostics: result.diagnostics } };
        }
    };
}

/**
 * The two exports' tools: one definition, since the plain OWL export is the
 * gUFO export's generator without gUFO (docs/owl-mapping.md).
 */
function exportTool(alignment: ExportAlignment): ToolDefinition {
    const gufo = alignment === 'gufo';
    return {
        name: gufo ? 'tonto_gufo' : 'tonto_owl',
        title: gufo ? 'Export to gUFO' : 'Export to plain OWL',
        progress: gufo ? 'Mapping tonto to gUFO…' : 'Mapping tonto to plain OWL…',
        description: host => (gufo
            ? 'Use to preview or regenerate an ontology\'s gUFO-aligned OWL: its Turtle, one document per ontology, or '
                + 'nothing when the model has an error. With paths, write puts each <name>.ttl beside its ontology file, '
                + 'as the editor\'s gUFO export does; outDir puts them in one workspace directory.'
            : 'Use to preview or regenerate an ontology as plain OWL, with no reference to gUFO: its Turtle, one '
                + 'document per ontology, or nothing when the model has an error. With paths, write puts each '
                + '<name>.owl.ttl beside its ontology file; outDir puts them in one workspace directory.')
            + ' Edit the .tonto source, never the Turtle.'
            + (host.filesByDefault ? ` With neither source nor paths, ${host.filesByDefault}.` : ''),
        input: {
            type: 'object',
            properties: {
                source: SOURCE,
                paths: PATHS,
                write: { type: 'boolean', description: 'Write beside each ontology file. Needs paths.' },
                outDir: { type: 'string', description: 'A workspace directory to write into instead. Needs paths.' },
                namespaceIri: { type: 'string', description: 'Exact namespace, ending in # or /, for the one ontology whose header has none.' },
                snapshot: { type: 'boolean', description: 'Also write the snapshot layer and its SHACL shapes, which check a graph against the axioms as well.' },
                ...gufo ? { directSpecializations: { type: 'boolean', description: 'Also write the direct rdfs:subClassOf triples gufoshapes reads.' } } : {},
                publication: PUBLICATION,
                locations: LOCATIONS
            }
        },
        run: async (input, host) => {
            const write = flag(input, 'write') === true;
            const outDir = string(input, 'outDir');
            if (write && outDir !== undefined) throw new ToolError('Give write or outDir, not both.');
            const { source, files } = sourceOrFiles(input, host, 'models');
            if (source !== undefined) modelText(input);
            const writing = write || outDir !== undefined;
            if (writing && source !== undefined) throw new ToolError('Writing an export needs saved files as paths, not source text.');
            const root = writing ? host.workspaceRoot(files) : undefined;
            const options = {
                namespaceIri: string(input, 'namespaceIri'),
                snapshot: flag(input, 'snapshot'),
                directSpecializations: gufo ? flag(input, 'directSpecializations') : undefined,
                alignment
            };
            const session = sessionFor(input, host, files);
            const result = source !== undefined ? await session.gufoText(source, options) : await session.gufoFiles(files!, options);
            const errors = result.diagnostics.filter(diagnostic => diagnostic.severity === 'error');
            const notices = result.diagnostics.length === 0 ? result.files.length ? 'No export diagnostics.' : 'Nothing to export: there is no ontology in what was given. Give its ontology file.'
                : result.diagnostics.map(diagnostic => `${diagnostic.file ? `${host.display(diagnostic.file)}:` : ''}${diagnostic.line}:${diagnostic.column}  `
                    + `${diagnostic.severity}  ${diagnostic.code}\n    ${diagnostic.message}`).join('\n');
            let written: WrittenFile[] = [];
            if (errors.length === 0 && writing) {
                try {
                    written = write ? writeBeside(result.files, root) : writeInto(root!, outDir!, result.files);
                } catch (error) {
                    throw new ToolError(`Could not write the ${gufo ? 'gUFO' : 'plain OWL'} export: ${error instanceof Error ? error.message : String(error)}`);
                }
            }
            const documents = written.length > 0
                ? `Wrote ${written.length} file${written.length === 1 ? '' : 's'}:\n${written.map(file => `- ${host.display(file.path)}`).join('\n')}`
                : result.files.map(file => `# ${file.file} -- <${file.ontology}>${file.shapes ? ' (SHACL shapes)' : file.snapshot ? ' (snapshot layer)' : ''}\n`
                    + fenced(file.content, 'turtle')).join('\n\n');
            return {
                ...(errors.length > 0 ? { isError: true } : {}),
                text: documents ? `${documents}\n\n${notices}` : notices,
                data: { ...exported(result.files, written), publicationVerified: result.publicationVerified ?? false, diagnostics: result.diagnostics }
            };
        }
    };
}
