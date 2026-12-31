import { PROOF_SCOPE, checkProofRequest, type ProofScope } from './proof-scope.js';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CodeAction, Diagnostic, TextEdit, WorkspaceEdit } from 'vscode-languageserver';
import { CodeActionKind } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { isAstNode } from 'langium';
import type { TontoDocumentationProvider } from './documentation/tonto-documentation-provider.js';
import type { LangiumDocument } from 'langium';
import { AstUtils, GrammarUtils, DocumentState, EmptyFileSystem, URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { createTontoServices } from './tonto-module.js';
import { claimLines, isBatchSafe } from './lsp/edit-batch.js';
import type { ClassDeclaration, Model, Relation } from './generated/ast.js';
import {
    isClassDeclaration, isDatatype, isEnumeration, isExternalRelation, isGeneralizationSet, isModel, isOntologyBody, isPackage
} from './generated/ast.js';
import { collectAncestors } from './utils/generalizations.js';
import { getRelationSource, isParthood } from './utils/relations.js';
import { classifiesOnly } from './utils/nature-reasoning.js';
import { isUltimateSortal } from './validation/stereotype-model.js';
import { exportCode, generateGufo } from './gufo.js';
import type { GufoDiagnostic, GufoOptions, GufoResult, GufoSeverity } from './gufo.js';
import { publicationWorkspace, closureOf } from './publication/workspace.js';
import { diagnosticCode } from './utils/diagnostic-code.js';
import { declaredNamespace } from './utils/namespaces.js';
import type { FetchResult, OntologyUnit } from './publication/workspace.js';
import { changedFacts, modelFacts } from './model-diff.js';
import type { ModelFacts, ModelChange } from './model-diff.js';
import { createReverseLookup } from './validation/incoming-relations.js';
import { resetDerivedCaches } from './utils/derived-cache.js';
import { collectExplorationFiles, collectFiles, collectStandaloneFiles } from './utils/collect.js';
import { canonicalPath, canonicalRealPath, pathOf } from './utils/paths.js';
import { ontologyNamed, standaloneOntology } from './lsp/standalone.js';
import { standaloneSymbols } from './lsp/standalone-completion.js';
import { stateContents, type StateContents, type StateContentsRequest } from './state-contents.js';
import { checkStandaloneDocuments, evaluateStandaloneState, standaloneFormat, theoryOf, translateStandalone, unprovedIn, type StandaloneFinding, type StandaloneTranslation, type Unproved } from './standalone-check.js';
import { formatStandalone } from './state/format.js';
import { constructWitness } from './witness.js';
import { tokenize } from './state/parse.js';
import type { Format } from './state/recovery.js';
import { validAxiomName } from './publication/workspace.js';
import { problemsFor, readSelections, rootOf, selectionFor, type AxiomSelections } from './state/selection.js';
import { selected, stateAt, statesOf, type StateDocument } from './state/states.js';
import type { StateDiagnostic } from './state/syntax.js';
import type { Statement } from './state/examples.js';
import type { Claim } from './state/questions.js';
import type { Theory } from './state/theory.js';
import { premisesOf, proofsOf, type Inquiry, type Place, type Premises, type ProofReport, type ProvedOntology } from './proofs.js';
import { findCvc5, optionalVampire, selectZ3, ProveError } from './prove.js';
import { ProofMemory } from './proof-memory.js';
import { TRANSLATIONS, type TranslationName } from './translations.js';
import { replaceModelFiles, writeWorkspaceFiles } from './exports.js';
import type { ExportedFile, WorkspaceFileChange } from './exports.js';
import { authoredOntologies, newPackageEdit, splitOneFileOntologyFiles } from './lsp/ontology-actions.js';
import type { AuthoredOntology } from './lsp/ontology-actions.js';
import { ONTOLOGY_NAME_HINT, starterOntology, validOntologyName } from './onboarding.js';
import { StateExploration, type ExploreStatesRequest, type ExploreStatesResult } from './lsp/explore-states.js';

/** LSP completion kinds, named rather than numbered, since a reader is reading. */
const KINDS: Record<number, string> = {
    14: 'keyword', 15: 'snippet', 17: 'file', 18: 'reference', 20: 'enum member'
};

/**
 * Validation as a library: the same checks and repairs the editor runs, over
 * text or over files.
 *
 * A caller that has a model in hand and no file for it -- something drafting
 * one, rather than editing a repository -- is the common case for everything
 * except the editor, and it is the one the language server cannot serve. The
 * session keeps a workspace open so imports resolve and so the built-in
 * datatypes are parsed once.
 */

const SEVERITY = ['', 'error', 'warning', 'information', 'hint'] as const;

const validationChannel = channel('tonto.validateFiles');

export interface ProveRequest {
    /** Defaults to standalone. Other scopes are unsupported. */
    scope?: string;
    /** Used in place of the axioms that the ontologies declare. */
    axioms?: readonly string[];
    /** Formulas to prove as well. */
    queries?: readonly string[];
    /** Only the conjectures and the independence claims with these names. Without any, all of them, or none if there are queries. */
    conjectures?: readonly string[];
    /** Whether to look for invariants that follow from everything else as well. */
    invariants?: boolean;
    /** How long to look at each. */
    seconds?: number;
}

export interface ExampleRequest extends Pick<ProveRequest, 'axioms' | 'seconds' | 'scope'> {
    /** Only the axioms with these names: an invariant, or the type, attribute or relation that a definition is of. Without any, all of them, or none if there are formulas. */
    names?: readonly string[];
    /** Formulas, for each of which a state is wanted in which it is true. */
    where?: readonly string[];
    /** Construct one state for a positive existence target. */
    construct?: boolean;
}

type SavedExplorationRequest = Omit<ExploreStatesRequest, 'id' | 'source' | 'unsaved' | 'jar'> & { milliseconds?: number };
type SavedExplorationAnswer = ExploreStatesResult | { status: 'stale' };
let nextExploration = 0;

/** With how many conjectures and independence claims the checked axioms state. A check can refute a conjecture, and settles nothing else. */
export interface SavedValidation extends Unproved {
    diagnostics: Reported[];
    checked: Array<{ file: string; sha256: string }>;
}

/** The files of an export to a language of logic: one for each ontology, or for each state that was asked for. */
export interface TranslatedModel {
    scope: ProofScope;
    files: ExportedFile[];
    diagnostics: Reported[];
}

/** What a state says under the axioms of its ontology. */
export interface EvaluatedState {
    /** Its name, if the file has others. */
    state?: string;
    diagnostics: Reported[];
    /** One for each query, in order. None if the state has an error. */
    answers: Array<{ query: string; result: string }>;
    /** The violations that the state says it is an example of. They are not among the diagnostics. */
    expected: Reported[];
    /** How many formulas the state expects to hold and conjectures to be refuted, once each of them is. */
    tested: number;
    /** The files of axioms that the state was evaluated with, those of imported ontologies among them. */
    axioms: string[];
}

export interface Reported {
    file: string;
    line: number;
    column: number;
    endLine: number;
    endColumn: number;
    severity: string;
    code: string;
    message: string;
    /**
     * The repairs offered.
     *
     * `batchSafe` says whether applying one without reading the diagnostic
     * decides nothing: `--fix` applies those and leaves the rest, which are
     * one click away in an editor instead.
     *
     * `changes` is every file the repair writes to, and they go together or
     * not at all -- renaming a class edits its declaration and each reference
     * to it, wherever those are written. It was one entry per file once, which
     * made a rename look like two repairs with the same title and no way to
     * tell they were one.
     */
    fixes: Array<{
        title: string;
        batchSafe: boolean;
        changes: Array<{ file: string; edits: TextEdit[] }>;
    }>;
}

export interface SessionOptions {
    /** Directories whose `.tonto` files are loaded, so imports resolve. */
    workspace?: string | string[];
    /** The advisory anti-pattern rules, off unless asked for. */
    antiPatterns?: boolean;
    locations?: Record<string, string>;
    publication?: boolean;
}

export interface SplitOntologyResult {
    ontology: string;
    packageName: string;
    ontologyFile: string;
    packageFile: string;
}

export interface NewOntologyResult {
    ontology: string;
    /** Its ontology file, `<ontology>.tonto`. */
    file: string;
    /** Whether it starts with the sample class, as the first ontology of a workspace does. */
    sample: boolean;
}

export interface NewPackageResult {
    ontology: string;
    packageName: string;
    packageFile: string;
    ontologyFile: string;
    /** Where a one-file ontology's declarations went, when it was split to bundle the package. */
    split?: { packageName: string; packageFile: string };
}

/** Every `.tonto` file under the given paths; files are taken as given. */
/**
 * The directory to load as the workspace for a given path.
 *
 * A model is a set of files that import one another by package name, and the
 * checks that read what points *at* a class need all of them: check one file
 * of a model on its own and a relator two directories up is not there to be
 * found. So the root is the highest ancestor still holding `.tonto` files --
 * walked up from the file, stopping at the first directory that holds none,
 * which is the boundary of the model as laid out on disk. A `tonto.json`
 * overrides that walk: the nearest ancestor holding one is the workspace its
 * author configured, whether or not the directories between hold models. A
 * caller that already knows its workspace supplies `boundary`: an unrelated
 * `.tonto` file beside that workspace must not make discovery walk into the
 * parent.
 */
export function workspaceRootOf(path: string, boundary?: string): string {
    let directory = canonicalPath(statSync(path).isDirectory() ? path : dirname(canonicalPath(path)));
    const limit = boundary === undefined ? undefined : canonicalPath(boundary);
    if (limit !== undefined && directory !== limit && !directory.startsWith(`${limit}${sep}`)) {
        throw new Error(`Model path "${path}" is outside workspace boundary "${boundary}".`);
    }
    for (let configured = directory; ; configured = dirname(configured)) {
        if (existsSync(join(configured, 'tonto.json'))) return configured;
        if (configured === limit || dirname(configured) === configured) break;
    }
    for (;;) {
        if (directory === limit) return directory;
        const parent = dirname(directory);
        if (parent === directory || (limit !== undefined && parent !== limit && !parent.startsWith(`${limit}${sep}`))
            || !holdsModels(parent)) {
            return directory;
        }
        directory = parent;
    }
}

/** Whether a directory holds `.tonto` files of its own, ignoring what is below. */
function holdsModels(directory: string): boolean {
    try {
        return readdirSync(directory).some(entry => entry.endsWith('.tonto'));
    } catch {
        return false;
    }
}

/**
 * Whether this repair may be written without anyone choosing it.
 *
 * Mechanical by its own account, or named: `--fix=lone-phase` is somebody
 * saying which decision they want made, and a rule asked for by name is not
 * being applied behind their back.
 */
function mayApply(only: ReadonlySet<string> | undefined, diagnostic: Diagnostic, action: CodeAction): boolean {
    return isBatchSafe(action) || only?.has(String(diagnostic.code)) === true;
}

/**
 * Whether a diagnostic is one the caller asked to repair.
 *
 * A repair is a change to someone's model, and a caller fixing one thing
 * rarely means "and everything else you can reach": `--fix legacy-text-block`
 * converts the documentation and leaves the modeling decisions alone.
 */
function isWanted(only: ReadonlySet<string> | undefined, diagnostic: Diagnostic): boolean {
    return only === undefined || only.has(String(diagnostic.code ?? ''));
}

/** The one document a repair writes into, when it is one this run may write. */
function targets(action: CodeAction, known: ReadonlyMap<string, LangiumDocument>): Array<[string, TextEdit[]]> {
    const changes = Object.entries(action.edit?.changes ?? {}).filter(([, edits]) => edits.length > 0);
    // A repair reported on one file may be an edit to another -- a
    // generalization set restereotyping a class declared elsewhere. It is
    // applied where it belongs, and only where this run is already looking.
    return changes.length > 0 && changes.every(([uri]) => known.has(uri)) ? changes : [];
}

/**
 * The repairs of axioms and states that one round applies, by the files that
 * they write to: those that leave nothing to choose, and reach no file that
 * this run was not asked about.
 */
function forcedRepairs(reported: readonly Reported[], only: ReadonlySet<string> | undefined, isKnown: (file: string) => boolean): { titles: string[]; edits: Map<string, TextEdit[]> } {
    const titles: string[] = [], edits = new Map<string, TextEdit[]>(), taken = new Map<string, Set<number>>();
    for (const { code, fixes } of reported) {
        // As for a model, a rule asked for by name has been chosen.
        if (fixes.length !== 1 || (only ? !only.has(code) : !fixes[0].batchSafe)) continue;
        const [{ title, changes }] = fixes;
        if (!changes.every(({ file }) => isKnown(file)) || !claimLines(taken, changes.map(({ file, edits }) => [file, edits]))) continue;
        for (const { file, edits: written } of changes) edits.set(file, [...edits.get(file) ?? [], ...written]);
        titles.push(title);
    }
    return { titles, edits };
}

/** Text that no document holds, for the positions of its edits. */
const asWritten = (text: string) => ({ textDocument: TextDocument.create('', 'tonto', 0, text) });

/** Applies edits back to front, skipping any that overlap one already made. */
export function applyEdits(text: string, document: Pick<LangiumDocument, 'textDocument'>, edits: TextEdit[]): string {
    const ordered = edits
        .map(edit => ({
            start: document.textDocument.offsetAt(edit.range.start),
            end: document.textDocument.offsetAt(edit.range.end),
            newText: edit.newText
        }))
        .sort((a, b) => b.start - a.start);
    let out = text;
    let barrier = Number.MAX_SAFE_INTEGER;
    for (const edit of ordered) {
        if (edit.end > barrier) {
            continue;
        }
        out = out.slice(0, edit.start) + edit.newText + out.slice(edit.end);
        barrier = edit.start;
    }
    return out;
}

/**
 * A workspace edit as the files it writes, in order: a file the edit creates
 * is written whole and must not be there already; a file it edits must still
 * be, and is written with the edits applied to what was read of it.
 */
function fileChanges(edit: WorkspaceEdit, documentOf: (uri: string) => LangiumDocument | undefined): Array<WorkspaceFileChange & { path: string }> {
    const files = new Map<string, { document: TextDocument; created: boolean }>();
    for (const change of edit.documentChanges ?? []) {
        if ('kind' in change) {
            if (change.kind !== 'create') throw new Error(`An edit that ${change.kind}s a file is not written here.`);
            if (files.has(change.uri)) throw new Error('The edit creates the same file twice.');
            files.set(change.uri, { document: TextDocument.create(change.uri, 'tonto', 0, ''), created: true });
            continue;
        }
        const uri = change.textDocument.uri;
        let file = files.get(uri);
        if (!file) {
            const document = documentOf(uri);
            if (!document) throw new Error(`${URI.parse(uri).fsPath} is not loaded.`);
            file = { document: TextDocument.create(uri, 'tonto', 0, document.textDocument.getText()), created: false };
            files.set(uri, file);
        }
        const text = TextDocument.applyEdits(file.document, change.edits.filter((one): one is TextEdit => 'range' in one));
        file.document = TextDocument.create(uri, 'tonto', file.document.version + 1, text);
    }
    return [...files.entries()].map(([uri, file]) => ({
        path: URI.parse(uri).fsPath, content: file.document.getText(), ...(file.created ? { createOnly: true } : { mustExist: true })
    }));
}

/** Edit only the selection in the ontology header, keeping the rest of the document intact. */
export function withSelection(text: string, ontology: string, files: readonly string[]): string {
    headerParser ??= createTontoServices(EmptyFileSystem).Tonto.parser.LangiumParser;
    const parsed = headerParser.parse<Model>(text);
    const header = parsed.value.ontologies.find(o => o.name === ontology);
    if (!header?.$cstNode || parsed.parserErrors.length || parsed.lexerErrors.length) throw new Error('Repair the ontology file first.');
    const names = files.map(file => file.replace(/\.axioms$/, ''));
    const after = header.bundles.at(-1)?.$cstNode ?? GrammarUtils.findNodeForProperty(header.$cstNode, 'name')!;
    if (!names.every(validAxiomName)) throw new Error('Choose files beside the ontology file without a path or fragment.');
    const previous = text.slice(after.end, header.$cstNode.end);
    if (/\/[*\/]/.test(previous)) throw new Error('Edit the axioms clause by hand to preserve its comments.');
    const separator = header.bundled ? (text.includes('\r\n') ? '\r\n' : '\n') : ' ';
    const next = text.slice(0, after.end) + (names.length ? separator + 'axioms ' + names.join(', ') : '') + text.slice(header.$cstNode.end);
    const check = headerParser.parse<Model>(next);
    if (check.parserErrors.length || check.lexerErrors.length || check.value.ontologies.find(o => o.name === ontology)?.axioms.join('\0') !== names.join('\0')) {
        throw new Error('Each file name before .axioms must be a Tonto name.');
    }
    return next;
}

let headerParser: ReturnType<typeof createTontoServices>['Tonto']['parser']['LangiumParser'] | undefined;

/**
 * What is wrong with a name for a new ontology, or nothing when it will do.
 * A keyword has the shape of a name, but a header written with it does not
 * parse -- `ontology event` -- and a file that fails on its first line is
 * worse than a refusal. So the header is read, by the parser that will read
 * the file, rather than checked against a list of words that would drift.
 */
export function ontologyNameProblem(name: string): string | undefined {
    if (!validOntologyName(name)) return `"${name}" is not an ontology name. ${ONTOLOGY_NAME_HINT}`;
    headerParser ??= createTontoServices(EmptyFileSystem).Tonto.parser.LangiumParser;
    const parsed = headerParser.parse(`ontology ${name}\n`);
    return parsed.lexerErrors.length > 0 || parsed.parserErrors.length > 0
        ? `"${name}" cannot be an ontology's name: it is a word of the language, and the header does not read with it.`
        : undefined;
}

/** One repair, chosen by name, and what applying it left behind. */
/** An ontology a workspace authors, as `ontologies()` lists it. */
export interface WorkspaceOntology {
    /** Its authoring name, such as `shop`. */
    name: string;
    /** Its ontology file: the one holding its header, which may bundle packages. */
    file: string;
    /** Every document it is written in, the entry first. */
    files: string[];
    /** The namespace its header declares, if it declares one. */
    namespace?: string;
    /** The errors in it and in what it imports, any one of which stops its export. */
    errors: number;
}

export interface Applied {
    text: string;
    applied: string;
    left: Reported[];
}

/** What an edit did to a model, in the terms a reviewer asks about. */
export interface Difference {
    /** Null when either model has errors, since a partial tree would report spurious deletions. */
    changes: ModelChange[] | null;
    introduced: Reported[];
    resolved: Reported[];
    left: Reported[];
}

interface ModelAnalysis { diagnostics: Reported[]; facts?: ModelFacts }

/** What a model declares, read for review rather than for text. */
export interface Digest {
    /**
     * Whether the model parses and validates, and how badly not.
     *
     * A digest of a model with errors read like a digest of a model without
     * them: the tree is partial, the counts are of what survived, and nothing
     * said so. A reviewer reading this needs to know it is reading wreckage.
     */
    errors: number;
    warnings: number;
    packages: string[];
    stereotypes: Record<string, number>;
    ultimateSortals: Array<{ name: string; stereotype: string; under: string[] }>;
    relators: Array<{ name: string; mediates: string[] }>;
    relations: Record<string, number>;
    gensets: Array<{ name: string; general?: string; specifics: string[]; disjoint: boolean; complete: boolean }>;
    values: string[];
    /** What the model leaves unsaid -- the hints, which are the review notes. */
    unsaid: Array<{ code: string; message: string }>;
}

/** A proposal at a position: what may be written there, and what it means. */
export interface Proposal {
    label: string;
    kind?: string;
    detail?: string;
    insertText?: string;
    additionalTextEdits?: TextEdit[];
}

export class TontoSession {

    private readonly services: ReturnType<typeof createTontoServices>;
    private ready: Promise<void> | undefined;
    /** An author asks again after each change, and most of what was asked is still the same. */
    private readonly proofs = new ProofMemory();
    private exploration?: { id: number; file: string; basis: string; explorer: StateExploration };
    private explorationWorkspace?: TontoSession;

    constructor(private readonly options: SessionOptions = {}) {
        // Always the real one. This file reads and writes files itself, so
        // there is no browser to keep out; giving a session with no configured
        // workspace an empty file system only meant that `fixFiles` wrote a
        // repair and then threw on re-reading what it had just written.
        this.services = createTontoServices(NodeFileSystem);
        publicationWorkspace(this.services.shared).configure(this.folders(), options);
        if (options.antiPatterns) {
            this.services.shared.workspace.ConfigurationProvider.updateConfiguration(
                { settings: { tonto: { antiPatterns: options.antiPatterns } } });
        }
    }

    /**
     * One question at a time.
     *
     * Every call here works in a document store the whole session shares, and
     * a draft joins the workspace for as long as it takes to answer. Two
     * answered at once are two drafts of the same package in the store
     * together, and each was reported as a duplicate of the other -- an error
     * about a file that exists for a few milliseconds, in a model that has
     * nothing wrong with it. A server holding one session and a client that
     * asks two things at once is the ordinary case, so the calls queue.
     */
    private queue: Promise<unknown> = Promise.resolve();

    private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
        const next = this.queue.then(work, work);
        // The queue must survive a failed call, and must not be the failure.
        this.queue = next.then(() => undefined, () => undefined);
        return next;
    }

    /**
     * Documents the session holds in memory, beside whatever is on disk.
     *
     * A model being drafted is several files before it is finished, and until
     * they exist on disk nothing resolves across them: `use parties` in the
     * draft reaches a package no one has written down. A caller holding a
     * session -- a server, an agent's loop -- can put the neighbors here and
     * have every later question answered against them.
     *
     * They are ordinary workspace documents while they are held: exported,
     * indexed, and reported on if asked about. The scratch draft each call
     * makes still comes and goes; these stay until removed.
     */
    private readonly held = new Map<string, string>();

    async hold(name: string, source: string): Promise<Reported[]> {
        // A name is a file name here, and an empty one leaves `.tonto` with
        // nothing in front of it -- which Langium reads as a file with no
        // extension and no language, and answers with an error about its
        // service registry rather than about the name.
        if (name.trim() === '') {
            throw new Error('A held file needs a name.');
        }
        if (standaloneFormat(source)) {
            throw new Error('Only .tonto files are held, since no file imports axioms or a state. Validate the text itself.');
        }
        return this.oneAtATime(async () => {
            await this.open();
            const uri = this.heldUri(name);
            const document = this.services.shared.workspace.LangiumDocumentFactory.fromString(source, uri);
            // Replace rather than add: a second draft of one name is an edit
            // to it, and adding it twice leaves the first in the index.
            await this.forget(uri);
            this.services.shared.workspace.LangiumDocuments.addDocument(document);
            this.held.set(name, source);
            await this.rebuildHeld();
            // Reported from the held document itself -- the one the rebuild
            // left in the store. Validating the same text as a draft would put
            // two copies of its package there, and answer that each is a
            // duplicate of the other.
            const built = this.services.shared.workspace.LangiumDocuments.getDocument(uri) ?? document;
            return this.report([built], name);
        });
    }

    async release(name?: string): Promise<boolean> {
        return this.oneAtATime(async () => {
            const going = name === undefined ? [...this.held.keys()] : [name];
            // Whether anything went. Releasing a name never held said
            // "released" and meant nothing, which reads as a typo repaired.
            const held = going.filter(one => this.held.has(one));
            for (const one of held) {
                await this.forget(this.heldUri(one));
                this.held.delete(one);
            }
            await this.rebuildHeld();
            return held.length > 0;
        });
    }

    /**
     * Every held document, relinked and revalidated together.
     *
     * Building only the one just held made the order matter: hold `Billing`,
     * which imports a `Parties` nobody has written yet, and its references
     * fail; hold `Parties` after it, and nothing tells `Billing` to look
     * again. Langium rebuilds the documents that *reference* a changed one,
     * and a reference that failed to resolve is not one -- so the dependent
     * kept its failed links, and every later question about it was answered
     * from them.
     *
     * Passing all of them as changed relinks each. They are a draft's
     * neighbors, so there are a handful; the workspace on disk is not
     * touched.
     */
    private async rebuildHeld(): Promise<void> {
        if (this.held.size === 0) {
            return;
        }
        // Reset rather than re-read: `DocumentBuilder.update` goes to disk for
        // the files it is told changed, and a held document has none. Back to
        // `Parsed`, which keeps the tree and drops everything derived from it
        // -- exports, scopes, links, diagnostics -- so building them together
        // links every one against the whole set. `Changed` would be one state
        // too far: it means the text itself is stale, and the builder goes
        // looking for the file to read it again.
        const documents: LangiumDocument[] = [];
        for (const name of this.held.keys()) {
            const document = this.services.shared.workspace.LangiumDocuments
                .getDocument(this.heldUri(name));
            if (document) {
                this.services.shared.workspace.DocumentBuilder.resetToState(document, DocumentState.Parsed);
                documents.push(document);
            }
        }
        await this.services.shared.workspace.DocumentBuilder.build(documents, { validation: true });
    }

    /** What is held, and how long each is -- enough to see what a session has. */
    holding(): Array<{ name: string; lines: number }> {
        return [...this.held].map(([name, source]) => ({ name, lines: source.split('\n').length }));
    }

    /** Held drafts whose ontology or package identity is already saved. */
    async heldSavedCollisions(): Promise<Array<{ name: string; file: string }>> {
        return this.oneAtATime(async () => {
            await this.open();
            await this.syncWorkspace(new Set());
            return [...this.held].flatMap(([name, source]) => {
                const saved = this.standsFor(source);
                return saved ? [{ name, file: saved.fsPath }] : [];
            });
        });
    }

    /**
     * A file name for a held document that no two names share.
     *
     * Replacing everything unsafe with `_` gave `a/b` and `a?b` one URI, so
     * holding both left one document under two names and releasing either
     * took the other with it. Each unsafe character is written as its code
     * instead -- `_` included, or the escape would collide with a literal
     * one.
     *
     * A `/` is kept, as a folder: an ontology file bundles `sales/orders.tonto`, and
     * the member held as `sales/orders` is that file. A segment that would
     * move between folders, `.` or `..`, is written as its codes.
     */
    private heldUri(name: string): URI {
        const escape = (character: string): string => `_${character.codePointAt(0)!.toString(16)}_`;
        const encoded = name.split('/')
            .map(segment => segment === '.' || segment === '..' ? [...segment].map(escape).join('')
                : [...segment].map(character => /[A-Za-z0-9.-]/.test(character) ? character : escape(character)).join(''))
            .join('/');
        return URI.parse(`file:///held/${encoded}.tonto`);
    }

    /** Loads the workspace once, whatever asks for it first. */
    private async open(): Promise<void> {
        const folders = this.folders();
        this.ready ??= this.services.shared.workspace.WorkspaceManager.initializeWorkspace(
            folders.map(folder => ({ name: folder, uri: URI.file(folder).toString() })));
        return this.ready;
    }

    /** The workspace directories, resolved. */
    private folders(): string[] {
        return this.options.workspace === undefined ? []
            : [this.options.workspace].flat().map(folder => canonicalPath(folder));
    }

    /**
     * A path in the spelling the workspace was configured under. A folder
     * reached through a link has two spellings, and a caller may give the
     * workspace in one and a file in the other -- the MCP server resolves the
     * files it is given and not its workspace. Read as two paths, the file
     * was loaded a second time beside itself, and a model with nothing wrong
     * with it was answered with an "ontology-name-clash" against itself.
     */
    private spelled(path: string): string {
        const folders = this.folders();
        if (folders.some(folder => path === folder || path.startsWith(`${folder}${sep}`))) return path;
        const real = canonicalRealPath(path);
        for (const folder of folders) {
            const fromRoot = relative(canonicalRealPath(folder), real);
            if (fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot)) return join(folder, fromRoot);
        }
        return path;
    }

    /** The `.tonto` files under the paths a caller named, as the workspace spells them. */
    private collect(paths: string[]): string[] {
        return [...new Set(collectFiles(paths).map(path => this.spelled(path)))].sort();
    }

    /**
     * Where a draft stands while it is asked about: in the workspace's root,
     * so its relative locations resolve as a file's there would, under a name
     * nothing else has. The plain name first, and the same one each time: a
     * repair is taken by the title validation gave it, and a title quoting a
     * name that counted the calls -- `Write "ontology draft_54" above the
     * package` -- could never be named again. A file of the workspace that
     * really is `draft.tonto` moves the draft aside rather than failing the
     * call on a document already present.
     */
    private draftUri(name: string): URI {
        const store = this.services.shared.workspace.LangiumDocuments;
        const root = this.folders()[0] ?? '/';
        for (let suffix = 1; ; suffix++) {
            const path = resolve(root, `${name}${suffix === 1 ? '' : `-${suffix}`}.tonto`);
            const uri = URI.file(path);
            if (!store.hasDocument(uri) && !existsSync(path)) return uri;
        }
    }

    /**
     * Puts unsaved text into the workspace, and says how to take it out again.
     *
     * Text is usually a file of the workspace as it is being edited, and was
     * added beside that file: `ontology hiring` twice, and an
     * `ontology-name-clash` with itself -- an error in every draft of every
     * saved ontology file, which a model as it stands does not have. So text
     * that declares the same ontology, or the same package in the same
     * ontology, as exactly one saved file takes that file's place for as long
     * as it is asked about: its siblings link to it rather than to the saved
     * text, and its locations resolve from the file's folder. The file is
     * read back from disk afterward. Text that is no saved file -- a new
     * package, a model with no header -- joins under a scratch name, as
     * before.
     */
    private async enter(source: string, name: string): Promise<{ document: LangiumDocument; leave(): Promise<void> }> {
        await this.open();
        await this.syncWorkspace(new Set());
        const workspace = this.services.shared.workspace;
        const saved = this.standsFor(source);
        if (!saved || !workspace.TextDocuments) {
            const uri = this.draftUri(name);
            const document = workspace.LangiumDocumentFactory.fromString(source, uri);
            workspace.LangiumDocuments.addDocument(document);
            return { document, leave: () => this.forget(uri) };
        }
        const texts = workspace.TextDocuments;
        texts.set(TextDocument.create(saved.toString(), 'tonto', 0, source));
        await workspace.DocumentBuilder.update([saved], []);
        return {
            document: workspace.LangiumDocuments.getDocument(saved)!,
            leave: async () => {
                texts.delete(saved);
                await workspace.DocumentBuilder.update([saved], []);
            }
        };
    }

    /** The one saved file the text is a version of, by the ontology or package it declares. */
    private standsFor(source: string): URI | undefined {
        const identity = (model: Model): string | undefined => {
            const ontology = model.ontologies[0]?.name;
            if (ontology) return `ontology ${ontology}`;
            const pkg = model.packages.find(one => isPackage(one) && one.name);
            return pkg && isPackage(pkg) ? `package ${pkg.name} in ${pkg.owner ?? ''}` : undefined;
        };
        const wanted = identity(this.services.Tonto.parser.LangiumParser.parse<Model>(source).value);
        if (!wanted) return undefined;
        const publication = publicationWorkspace(this.services.shared);
        const matches = this.services.shared.workspace.LangiumDocuments.all
            .filter(document => document.uri.scheme === 'file' && existsSync(document.uri.fsPath)
                && !publication.isReadOnly(document)
                && identity(document.parseResult.value as Model) === wanted)
            .toArray();
        return matches.length === 1 ? matches[0].uri : undefined;
    }

    /**
     * Validates a model held as text. It joins the workspace for as long as it
     * takes to answer, so its imports resolve, and leaves no trace after --
     * two drafts of the same package must not collide with each other.
     */
    async validateText(source: string, name = 'draft'): Promise<Reported[]> {
        return this.oneAtATime(() => this.readText(source, name));
    }

    private async readText(source: string, name: string): Promise<Reported[]> {
        const format = standaloneFormat(source);
        return format ? this.readStandaloneText(source, name, format) : (await this.analyzeText(source, name, false)).diagnostics;
    }

    private async analyzeText(source: string, name: string, compare: boolean): Promise<ModelAnalysis> {
        const { document, leave } = await this.enter(source, name);
        try {
            return await this.analyzeModel(document, compare, name);
        } finally {
            await leave();
        }
    }

    private async analyzeModel(document: LangiumDocument, compare: boolean, name = pathOf(document.uri.toString())): Promise<ModelAnalysis> {
        const workspace = this.services.shared.workspace;
        await workspace.DocumentBuilder.build([document], { validation: true });
        const selected = publicationWorkspace(this.services.shared).selected([document]);
        const diagnostics = await this.report(selected.documents, name,
            new Set([...selected.units].flatMap(unit => [...closureOf(unit)].map(unit => unit.id))));
        if ((document.parseResult.value as Model).ontologies.some(o => o.axioms.length)) {
            const own = document.uri.toString();
            diagnostics.push(...(await this.readStandaloneFiles([], selected.units, one => one === own ? name : pathOf(one))).diagnostics);
        }
        if (!compare || diagnostics.some(one => one.severity === 'error')) return { diagnostics };
        const lookup = createReverseLookup(workspace.IndexManager, workspace.LangiumDocuments,
            this.services.Tonto.workspace.AstNodeLocator);
        return { diagnostics, facts: modelFacts(selected.units, lookup) };
    }

    /**
     * Removes a scratch document from the index as well as from the document
     * store. Dropping it from the store alone leaves its exported symbols
     * behind, and the next draft of the same package is then reported as a
     * duplicate of a document that no longer exists.
     */
    private async forget(uri: URI): Promise<void> {
        await this.services.shared.workspace.DocumentBuilder.update([], [uri]);
    }

    /** Validates files on disk, which is what the command line does. */
    async validateFiles(paths: string[]): Promise<Reported[]> {
        return (await this.validateSavedFiles(paths)).diagnostics;
    }

    /** Fingerprint the text that was actually checked. A second disk read could see a later edit. */
    async validateSavedFiles(paths: string[]): Promise<SavedValidation> {
        return this.oneAtATime(async () => {
            const { diagnostics, checked, units } = await this.readFiles(paths), standalone = await this.readStandaloneFiles(paths, units);
            const all = { ...standalone, diagnostics: sorted([...diagnostics, ...standalone.diagnostics]), checked: [...checked, ...standalone.checked] };
            // Some agent hosts omit tool results from their event streams.
            if (validationChannel.hasSubscribers) validationChannel.publish(all.checked);
            return all;
        });
    }

    /** The axioms that each workspace of this session checks together. */
    private selections(): AxiomSelections {
        return readSelections(publicationWorkspace(this.services.shared));
    }

    /** The documents of axioms and the states among some files, once the ontologies are up to date. */
    private async readStandaloneFiles(paths: string[], units: Set<OntologyUnit> = new Set(), nameOf = pathOf): Promise<SavedValidation> {
        const files = [...new Set(collectStandaloneFiles(paths).map(path => this.spelled(path)))].sort();
        const selections = this.selections();
        const targets = new Set([...units].map(unit => unit.root?.uri.toString()));
        const selected = new Set(files.map(file => URI.file(file).toString()));
        for (const s of selections.selected) if (targets.has(s.at.source)) {
            for (const uri of s.files) selected.add(uri);
        }
        const sources = [...selected];
        const { findings, texts } = await checkStandaloneDocuments(this.services.shared, sources, selections, readSource);
        // An ontology with no companions can still depend on an invalid imported theory.
        for (const unit of units) {
            if (!unit.root || unit.declaration?.axioms.length || !hasImportedAxioms(unit)) continue;
            const checked = await theoryOf(this.services.shared, unit.root, []);
            findings.push(...checked.findings.filter(d => d.code === 'imported-axioms-invalid'));
        }
        const problems = selections.problems.filter(p => targets.has(p.source) || sources.some(source =>
            ontologiesOf(source, texts.get(source)!).some(ontology => selectionFor(selections, source, ontology)?.at.source === p.source)));
        return {
            diagnostics: [...findings, ...problems.map(asError)].map(d => reportedAs(d, nameOf)),
            checked: [...texts].map(([source, text]) => ({ file: pathOf(source), sha256: fingerprint(text) })),
            ...unprovedIn([...texts].flatMap(([source, text]) => source.endsWith('.axioms') ? [text] : []))
        };
    }

    /**
     * Axioms or a state held as text. Under the header of a listed document,
     * the text takes its place among the others.
     */
    private async draftOf(text: string, name: string, format: Format): Promise<{ source: string; root: string; ontology: string | undefined; selections: AxiomSelections }> {
        await this.open();
        await this.syncWorkspace(new Set());
        const selections = this.selections();
        const title = tokenize('', text)[1]?.text, ontology = standaloneOntology(text), { root, scratch } = this.placeOf(ontology, `${name}.${format}`, selections);
        const listed = format === 'state' ? [] : selections.selected.filter(s => s.root === root && s.ontology === ontology)
            .flatMap(s => s.files).filter(file => tokenize('', readSource(file))[1]?.text === title);
        return { source: listed.length === 1 ? listed[0] : scratch, root, ontology, selections };
    }

    private async readStandaloneText(text: string, name: string, format: Format): Promise<Reported[]> {
        const { source, root, selections } = await this.draftOf(text, name, format);
        const { findings } = await checkStandaloneDocuments(this.services.shared, [source], selections, one => one === source ? text : readSource(one));
        // With a listed file missing, the text was checked with fewer axioms than its ontology has.
        const problems = ontologiesOf(source, text).flatMap(ontology => problemsFor(selections, root, ontology)).map(asError);
        return sorted([...findings, ...problems].map(d => reportedAs(d, one => one === source ? name : pathOf(one))));
    }

    /** Where a text without a file stands. Of several workspaces, it is about the one that has its ontology. */
    private placeOf(ontology: string | undefined, name: string, { roots }: AxiomSelections): { root: string; scratch: string } {
        const workspace = publicationWorkspace(this.services.shared), scratchIn = (root: string) => `${root}/${encodeURIComponent(name)}`;
        const root = roots.find(r => ontology && ontologyNamed(workspace, ontology, scratchIn(r)).unit) ?? roots[0] ?? 'file://';
        return { root, scratch: scratchIn(root) };
    }

    /**
     * Evaluates one state, saved or held as text, and answers queries about it.
     * It is evaluated with the axioms that its ontology declares,
     * unless others are given. Of several states in one file, `state` names the one that is meant.
     */
    async evaluateState({ queries = [], state: name, ...given }: ({ file: string } | { source: string }) & { state?: string; axioms?: readonly string[]; queries?: readonly string[] }): Promise<EvaluatedState> {
        return this.oneAtATime(async () => {
            await this.open();
            await this.syncWorkspace(new Set());
            const selections = this.selections(), uri = (path: string) => URI.file(this.spelled(canonicalPath(path))).toString();
            const file = 'file' in given ? uri(given.file) : undefined, text = 'source' in given ? given.source : readSource(file!);
            const { ontology } = selected({ source: '', text }, name), source = file ?? this.placeOf(ontology, 'draft.state', selections).scratch, state = selected({ source, text }, name);
            const axioms = given.axioms?.map(uri) ?? selectionFor(selections, source, ontology)?.files ?? [];
            const reported = (d: StandaloneFinding) => reportedAs(d, one => one === source && !file ? 'draft' : one.startsWith('query ') ? one : pathOf(one));
            // With a listed file missing, a state that breaks its axioms would pass for valid.
            const problems = given.axioms ? [] : problemsFor(selections, rootOf(selections.roots, source), ontology);
            if (problems.length) return { diagnostics: problems.map(asError).map(reported), answers: [], expected: [], tested: 0, axioms: [] };
            const { findings, answers, expected, tested, imported } = await evaluateStandaloneState(this.services.shared, state,
                axioms.map(source => ({ source, text: readSource(source) })), queries);
            return { ...state.isOneOfSeveral && { state: state.name }, diagnostics: sorted(findings.map(reported)), answers, expected: expected.map(reported), tested, axioms: [...axioms, ...imported].map(pathOf) };
        });
    }

    /**
     * What is in each state of a file, or in the one that `state` names, once it is evaluated. In place of the saved
     * text, `text` is read, and `unsaved` holds documents of axioms by their URIs.
     */
    async stateContents({ file, text, ...request }: { file: string; text?: string } & StateContentsRequest): Promise<StateContents[]> {
        return this.oneAtATime(async () => {
            await this.open();
            await this.syncWorkspace(new Set());
            const source = URI.file(this.spelled(canonicalPath(file))).toString();
            return stateContents(this.services.shared, { source, text: text ?? readSource(source) }, request);
        });
    }

    async exploreStates(file: string, request: SavedExplorationRequest | { search: number; close?: boolean },
        signal: AbortSignal): Promise<{ search?: number; result: SavedExplorationAnswer }> {
        return this.oneAtATime(async () => {
            if ('search' in request) {
                if (this.explorationWorkspace) return this.explorationWorkspace.exploreStates(file, request, signal);
                const active = this.exploration;
                if (active?.id !== request.search || active.file !== file) return { result: { status: 'closed' } };
                if (request.close || signal.aborted) {
                    this.closeExploration();
                    return { result: { status: 'closed' } };
                }
                return this.advanceExploration(active, () => active.explorer.next(active.id, signal));
            }
            if (signal.aborted) return { result: { status: 'closed' } };
            this.closeExploration();
            if (!this.folders().length) {
                // A file tool can be called without a configured workspace. Its axioms still need a root.
                this.explorationWorkspace = new TontoSession({ ...this.options, workspace: dirname(file) });
                return this.explorationWorkspace.exploreStates(file, request, signal);
            }
            await this.open();
            const { shared } = this.services;
            const path = this.spelled(canonicalPath(file)), wanted = new Set(path.endsWith('.tonto') ? [path] : []);
            await this.syncWorkspace(wanted);
            // The publication builder also refreshes location mappings and cached imports.
            await shared.workspace.DocumentBuilder.build(this.documents(wanted), { validation: true });
            if (signal.aborted) return { result: { status: 'closed' } };
            const { milliseconds, ...goal } = request;
            const explorer = new StateExploration(shared, milliseconds), id = ++nextExploration;
            const active = this.exploration = { id, file, basis: this.explorationBasis(file), explorer };
            return this.advanceExploration(active, () => explorer.start({ ...goal, id, source: URI.file(path).toString(), unsaved: [] }, signal));
        });
    }

    closeExploration(): void {
        this.exploration?.explorer.close();
        this.exploration = undefined;
        this.explorationWorkspace?.closeExploration();
        this.explorationWorkspace = undefined;
    }

    private async advanceExploration(active: NonNullable<TontoSession['exploration']>, next: () => Promise<ExploreStatesResult>):
        Promise<{ search?: number; result: SavedExplorationAnswer }> {
        const isCurrent = () => active.basis === this.explorationBasis(active.file);
        try {
            if (isCurrent()) {
                const result = await next();
                if (this.exploration !== active) return { result: { status: 'closed' } };
                if (isCurrent()) {
                    if (result.status === 'state' || result.status === 'paused') return { search: active.id, result };
                    this.closeExploration();
                    return { result };
                }
            }
            this.closeExploration();
            return { result: { status: 'stale' } };
        } catch (error) {
            this.closeExploration();
            throw error;
        }
    }

    private explorationBasis(file: string): string {
        const { shared } = this.services, workspace = publicationWorkspace(shared);
        const files = new Set([...collectExplorationFiles(this.folders()), ...workspace.cacheFiles, this.spelled(canonicalPath(file))]);
        for (const { uri } of shared.workspace.LangiumDocuments.all) {
            if (uri.scheme === 'file' && existsSync(uri.fsPath)) files.add(uri.fsPath);
        }
        for (const unit of workspace.units) {
            if (!unit.root) continue;
            // Location mappings can bring in axiom documents outside the workspace tree.
            for (const name of unit.declaration?.axioms ?? []) {
                try {
                    const { source } = workspace.axiomDocument(unit.root, name, new Map());
                    if (source.startsWith('file:')) files.add(pathOf(source));
                } catch { /* The explorer reports unreadable axioms for its ontology. */ }
            }
        }
        const inputs = [...files].sort().map(path => [path, existsSync(path) ? fingerprint(readFileSync(path, 'utf8')) : null]);
        return fingerprint(JSON.stringify({ inputs, held: [...this.held] }));
    }

    /**
     * Exports ontologies to a language of logic together with the axioms that
     * their headers list, unless others are given. Of a state, the
     * export has its facts as well, and answers the queries when it is run.
     */
    async translate(format: TranslationName, given: { files: readonly string[] } | { source: string },
        request: { axioms?: readonly string[]; queries?: readonly string[]; state?: string; scope?: string } = {}): Promise<TranslatedModel> {
        checkProofRequest(request, 'files' in given ? given.files : []);
        const { axioms, queries = [], state } = request;
        if ('source' in given && standaloneFormat(given.source) !== 'state') {
            return this.oneAtATime(async () => {
                const { document, leave } = await this.enter(given.source, 'draft');
                try {
                    // Which ontology a text is of is only known once it is indexed with the others.
                    await this.services.shared.workspace.DocumentBuilder.build(this.generationDocuments([document]), { validation: true });
                    return await this.translated(format, this.ontologyFiles([document]), axioms, queries, document.uri.toString());
                } finally {
                    await leave();
                }
            });
        }
        return this.oneAtATime(async () => {
            await this.open();
            const paths = 'files' in given ? given.files : [], states = paths.filter(path => path.endsWith('.state'));
            const wanted = new Set('files' in given && !states.length ? this.collect([...paths]) : []);
            await this.syncWorkspace(wanted);
            const subjects = (source: string, text: string) => (state === undefined ? statesOf({ source, text }) : [selected({ source, text }, state)]).map((one): Subject => {
                const file = basename(pathOf(source), '.state');
                return { state: one, name: one.isOneOfSeveral && one.name ? `${file}.${one.name}` : file, ontology: one.ontology };
            });
            if ('source' in given) {
                const { scratch } = this.placeOf(standaloneOntology(given.source), 'draft.state', this.selections());
                return this.translated(format, subjects(scratch, given.source), axioms, queries, scratch);
            }
            const sources = states.map(path => URI.file(this.spelled(canonicalPath(path))).toString());
            return this.translated(format, states.length ? sources.flatMap(source => subjects(source, readSource(source))) : this.ontologyFiles(this.documents(wanted)), axioms, queries);
        });
    }

    /**
     * Asks a theorem prover which conjectures follow from the axioms of some
     * ontologies. A document of axioms among the files stands for its own
     * conjectures, with the axioms that are listed beside it.
     */
    async prove(paths: readonly string[], request: ProveRequest = {}): Promise<ProofReport> {
        return this.asked(paths, request, () => this.questions(paths, request));
    }

    /**
     * Looks for states that show what the axioms of some ontologies say: for
     * each axiom one that satisfies all of them, and one that breaks only it.
     */
    async examples(paths: readonly string[], request: ExampleRequest = {}): Promise<ProofReport> {
        const { axioms, names, where = [] } = request;
        if (request.construct) {
            checkProofRequest(request, paths);
            if (where.length !== 1 || names?.length) throw new ProveError('--construct requires one --where formula and takes no --axiom option.');
            return this.oneAtATime(() => this.constructExample(paths, axioms, where[0], request.seconds ?? 10));
        }
        return this.asked(paths, request, () => this.questions(paths, { axioms, queries: where, examples: { names: names ?? (where.length ? [] : undefined) } }));
    }

    private async constructExample(paths: readonly string[], axioms: readonly string[] | undefined, formula: string, seconds: number): Promise<ProofReport> {
        const { subjects, diagnostics } = await this.proofSubjects(paths, axioms);
        if (diagnostics.length || !subjects.length) return { scope: PROOF_SCOPE, ontologies: [], diagnostics: sorted(diagnostics) };
        if (subjects.length !== 1) throw new ProveError('--construct takes one ontology. Name its ontology file.');
        const [subject] = subjects, { root, name } = subject, { shared } = this.services, workspace = publicationWorkspace(shared);
        const documents = subject.axioms.map(source => ({ source, text: readSource(source) }));
        await shared.workspace.DocumentBuilder.build(workspace.selected([root]).documents, { validation: true });
        const { theory, findings } = await theoryOf(shared, root, documents, [formula]);
        if (!theory) return { scope: PROOF_SCOPE, ontologies: [], diagnostics: sorted(findings.map(d => reportedAs(d, pathOf))) };

        type Situation = NonNullable<ProvedOntology['situations']>[number];
        const result = await constructWitness(shared, theory, {
            source: root.uri.toString().replace(/[^/]*$/, 'Witness.state'), axioms: documents, where: formula, deadline: performance.now() + seconds * 1000
        });
        const shown: Situation = result.status === 'constructed'
            ? { verdict: 'found', construction: result.status, formula, state: result.state, uses: [] }
            : { verdict: 'undecided', construction: result.status, formula, message: result.message, uses: [] };
        return { scope: PROOF_SCOPE, diagnostics: [], ontologies: [{
            scope: PROOF_SCOPE, ontology: name, file: pathOf(root.uri.toString()), consistency: shown.state ? 'consistent' : 'undecided',
            conflicts: [], claims: [], situations: [shown]
        }] };
    }

    private async asked(paths: readonly string[], request: ProveRequest, questions: () => ReturnType<TontoSession['questions']>): Promise<ProofReport> {
        checkProofRequest(request, paths);
        const { seconds = 10 } = request;
        const program = optionalVampire(), solver = selectZ3(), cvc5 = findCvc5(), { posed, diagnostics } = await this.oneAtATime(questions);
        if (diagnostics.length) return { scope: PROOF_SCOPE, ontologies: [], diagnostics: sorted(diagnostics) };
        const ontologies: ProvedOntology[] = [];
        // A prover needs nothing but the text of its problems, so other requests go on meanwhile.
        for (const { premises, inquiry } of posed) ontologies.push(await proofsOf(premises, inquiry, { program, solver, cvc5, seconds, memory: this.proofs, exclusive: work => this.oneAtATime(work) }));
        return { scope: PROOF_SCOPE, ontologies, diagnostics: [] };
    }

    /** The ontologies being asked about and the files of axioms that belong to the question. */
    private async proofSubjects(paths: readonly string[], axioms: readonly string[] | undefined) {
        await this.open();
        const { shared } = this.services, workspace = publicationWorkspace(shared), uriOf = (path: string) => URI.file(this.spelled(canonicalPath(path))).toString();
        const isAxioms = (path: string) => path.endsWith('.axioms'), models = paths.filter(path => !isAxioms(path)), wanted = new Set(models.length ? this.collect([...models]) : []);
        await this.syncWorkspace(wanted);
        const selections = this.selections(), given = axioms?.map(uriOf), diagnostics: Reported[] = [];
        const fail = (findings: readonly StandaloneFinding[]) => { diagnostics.push(...findings.filter(d => d.severity === 'error').map(d => reportedAs(d, pathOf))); };

        /** An ontology with its axioms, and the only documents whose conjectures are asked about. */
        const subjects: { root: LangiumDocument; name: string; axioms: readonly string[]; only?: string }[] = [];
        for (const { root, name } of workspace.selected(models.length ? this.documents(wanted) : []).units) if (root) {
            const listed = listedAxioms(selections, root.uri.toString(), name);
            if (!given) fail(listed.problems.map(asError));
            subjects.push({ root, name, axioms: given ?? listed.axioms });
        }
        for (const source of paths.filter(isAxioms).map(uriOf)) {
            // A document without a header is of the ontology that lists it.
            const listed = selectionFor(selections, source), name = listed?.ontology ?? standaloneOntology(readSource(source)), root = name === undefined ? undefined : ontologyNamed(workspace, name, source).unit?.root;
            if (root) subjects.push({ root, name: name!, axioms: given ?? listed?.files ?? [source], only: source });
            else fail((await checkStandaloneDocuments(shared, [source], selections, readSource)).findings);
        }
        return { subjects, diagnostics };
    }

    /** What to ask about each ontology, or the errors that make its axioms unreadable. */
    private async questions(paths: readonly string[], { axioms, queries = [], conjectures, invariants, examples }: ProveRequest & { examples?: Pick<ExampleRequest, 'names'> }) {
        const { subjects, diagnostics } = await this.proofSubjects(paths, axioms);
        const { shared } = this.services, workspace = publicationWorkspace(shared);
        const read: { premises: Premises; only?: string }[] = [];
        for (const { root, name, axioms, only } of subjects) {
            await shared.workspace.DocumentBuilder.build(workspace.selected([root]).documents, { validation: true });
            const { premises, findings } = await premisesOf(shared, root, name, axioms.map(source => ({ source, text: readSource(source) })), queries, { isExemplified: !!examples });
            diagnostics.push(...findings.filter(d => d.severity === 'error').map(d => reportedAs(d, pathOf)));
            if (premises) read.push({ premises, only: only && pathOf(only) });
        }
        if (diagnostics.length) return { posed: [], diagnostics };

        const isHere = (only: string | undefined, { file }: Place) => !only || file === only;
        if (examples) {
            const { names } = examples, statements = read.flatMap(({ premises }) => premises.statements), isMeant = ({ name }: Statement, given: string) => [name, name.slice(name.lastIndexOf('.') + 1)].includes(given);
            const unknown = names?.find(given => !statements.some(s => isMeant(s, given)));
            if (unknown !== undefined) throw new ProveError(`No axiom is named ${unknown}.${statements.length ? ` The names are ${statements.map(s => s.name).join(', ')}.` : ''}`);
            const open = read[0]?.premises.theory.queries.find(query => !query.derived && !query.holds);
            if (open) throw new ProveError(`A state makes a formula true, and ${open.text} gives values. Write what should be the case, as in "some ${open.text}".`);
            return { diagnostics, posed: read.map(({ premises, only }): { premises: Premises; inquiry: Inquiry } => ({ premises, inquiry: {
                isAsked: () => false, isSituation: true, examples: (statement, place) => isHere(only, place) && (!names || names.some(given => isMeant(statement, given)))
            } })) };
        }

        const claims = read.flatMap(({ premises }) => premises.claims), isNamed = (claim: Claim, name: string) => claim.isNamed && [claim.name, claim.name.slice(claim.name.lastIndexOf('.') + 1)].includes(name);
        const unknown = conjectures?.find(name => !claims.some(claim => isNamed(claim, name))), known = claims.filter(c => c.isNamed).map(c => c.name);
        if (unknown !== undefined) throw new ProveError(`No conjecture or independence claim is named ${unknown}.${known.length ? ` The names are ${known.join(', ')}.` : ''}`);
        const open = read[0]?.premises.theory.queries.find(query => !query.derived && !query.holds);
        if (open) throw new ProveError(`Only what is true or false can be proved, and ${open.text} gives values. Ask about them, as in "some ${open.text}".`);
        return {
            diagnostics,
            posed: read.map(({ premises, only }) => {
                const inquiry: Inquiry = {
                    isAsked: (claim, place) => claim.isQuery || isHere(only, place) && (conjectures ? conjectures.some(name => isNamed(claim, name)) : !queries.length),
                    isEverything: !conjectures && !queries.length,
                    ...invariants && { invariants: (place: Place) => isHere(only, place) }
                };
                return { premises, inquiry };
            })
        };
    }

    private ontologyFiles(documents: LangiumDocument[]): Subject[] {
        return [...publicationWorkspace(this.services.shared).selected(documents).units].flatMap(({ root, name }) => root ? [{ root, name, ontology: name }] : []);
    }

    private async translated(format: TranslationName, subjects: readonly Subject[], given: readonly string[] | undefined, queries: readonly string[], draft?: string): Promise<TranslatedModel> {
        const selections = this.selections(), files: ExportedFile[] = [], diagnostics: Reported[] = [];
        const { extension } = TRANSLATIONS[format];
        for (const subject of subjects) {
            const source = 'root' in subject ? subject.root.uri.toString() : subject.state.source, { name, ontology } = subject;
            const { problems, axioms } = given ? { problems: [], axioms: given.map(path => URI.file(this.spelled(canonicalPath(path))).toString()) } : listedAxioms(selections, source, ontology);
            const file = `${name}.${extension}`, result: StandaloneTranslation = problems.length ? { findings: problems.map(asError) }
                : await translateStandalone(this.services.shared, format, subject, axioms.map(source => ({ source, text: readSource(source) })), queries, file);
            diagnostics.push(...result.findings.map(d => reportedAs(d, one => one === draft ? 'draft' : one.startsWith('query ') ? one : pathOf(one))));
            // Unsaved text has no file beside which its export could go.
            if (result.text !== undefined) files.push({ ontology: ontology!, file, content: result.text, source: source === draft ? undefined : pathOf(source) });
        }
        return { scope: PROOF_SCOPE, files, diagnostics: sorted(diagnostics) };
    }

    /** Split a saved one-file ontology into its ontology file and package file. */
    async splitOntologyFile(path: string): Promise<SplitOntologyResult> {
        return this.oneAtATime(async () => {
            await this.open();
            const file = this.spelled(canonicalPath(path));
            const root = this.folders().find(folder => {
                const fromRoot = relative(folder, file);
                return fromRoot === '' || (fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot));
            });
            if (!root) throw new Error(`The ontology file "${path}" is outside the configured workspace.`);
            await this.syncWorkspace(new Set([file]));
            const document = this.documents(new Set([file]))[0];
            if (!document) throw new Error(`Could not read ontology file "${path}".`);
            const split = splitOneFileOntologyFiles(document);
            if (!split) throw new Error(`"${path}" is not a saved one-file ontology that can be split.`);
            writeWorkspaceFiles(root, [
                { path: relative(root, split.packageFile), content: split.packageText, createOnly: true },
                { path: relative(root, split.ontologyFile), content: split.ontologyText, mustExist: true }
            ]);
            await this.services.shared.workspace.DocumentBuilder.update([
                URI.file(split.ontologyFile), URI.file(split.packageFile)
            ], []);
            return {
                ontology: split.ontology,
                packageName: split.packageName,
                ontologyFile: split.ontologyFile,
                packageFile: split.packageFile
            };
        });
    }

    /**
     * A new one-file ontology, `<name>.tonto` in `folder` or the workspace's
     * root: the header, and for the workspace's first ontology a sample class.
     * It grows packages with `newPackage`. Refused for a name that is not an
     * ontology name or that an ontology of the workspace already has, and for
     * a file already there.
     */
    async newOntology(name: string, folder?: string): Promise<NewOntologyResult> {
        return this.oneAtATime(async () => {
            const problem = ontologyNameProblem(name);
            if (problem) throw new Error(problem);
            const { root, directory } = this.placeIn(folder);
            const known = await this.authored();
            if (known.some(ontology => ontology.name === name)) throw new Error(`The workspace already has an ontology "${name}".`);
            const file = join(directory, `${name}.tonto`);
            if (existsSync(file)) throw new Error(`${relative(root, file).split(sep).join('/')} already exists.`);
            const sample = known.length === 0;
            const content = starterOntology(name, sample);
            mkdirSync(directory, { recursive: true });
            writeWorkspaceFiles(root, [{ path: relative(root, file), content, createOnly: true }]);
            await this.services.shared.workspace.DocumentBuilder.update([URI.file(file)], []);
            return { ontology: name, file, sample };
        });
    }

    /**
     * A new package of one of the workspace's ontologies: its package file,
     * starting `package <name> in <ontology>`, in `folder` or beside the
     * ontology file, and its bundle entry in the ontology file -- the edit the
     * editor's New Package... applies, written to disk. A one-file ontology is
     * split first, in the same write. The ontology may go unnamed when the
     * workspace has only one.
     */
    async newPackage(name: string, options: { ontology?: string; folder?: string } = {}): Promise<NewPackageResult> {
        return this.oneAtATime(async () => {
            const known = await this.authored();
            const names = known.map(ontology => `"${ontology.name}"`).join(', ');
            const chosen = options.ontology !== undefined
                ? known.find(ontology => ontology.name === options.ontology)
                : known.length === 1 ? known[0] : undefined;
            if (!chosen) {
                throw new Error(known.length === 0 ? 'The workspace has no ontology yet, and a package belongs to one. Start an ontology first.'
                    : options.ontology !== undefined ? `The workspace has no ontology "${options.ontology}". It has ${names}.`
                        : `Name the ontology the package joins: the workspace has ${names}.`);
            }
            const ontologyFile = URI.parse(chosen.uri).fsPath;
            const { root, directory } = this.placeIn(options.folder ?? dirname(ontologyFile));
            const store = this.services.shared.workspace.LangiumDocuments;
            const document = store.getDocument(URI.parse(chosen.uri));
            if (!document) throw new Error(`Could not read the ontology file of "${chosen.name}".`);
            const result = newPackageEdit(document, name, directory, publicationWorkspace(this.services.shared));
            if ('problem' in result) throw new Error(result.problem);
            const changes = fileChanges(result.edit, uri => store.getDocument(URI.parse(uri)));
            mkdirSync(directory, { recursive: true });
            writeWorkspaceFiles(root, changes.map(change => ({ ...change, path: relative(root, change.path) })));
            await this.services.shared.workspace.DocumentBuilder.update(changes.map(change => URI.file(change.path)), []);
            const packageFile = URI.parse(result.uri).fsPath;
            const moved = changes.find(change => change.createOnly && change.path !== packageFile);
            return {
                ontology: chosen.name, packageName: name, packageFile, ontologyFile,
                ...(result.split && moved ? { split: { packageName: result.split, packageFile: moved.path } } : {})
            };
        });
    }

    /** The workspace's ontologies as they are on disk now, read without validating them. */
    private async authored(): Promise<AuthoredOntology[]> {
        await this.open();
        const wanted = new Set(this.folders().flatMap(folder => collectFiles([folder])));
        await this.syncWorkspace(wanted);
        await this.services.shared.workspace.DocumentBuilder.build(this.documents(wanted), { validation: false });
        return authoredOntologies(publicationWorkspace(this.services.shared));
    }

    /**
     * A directory a new file may go in, and the workspace folder it is in. It
     * need not exist yet. Containment is decided on real paths, so a folder
     * reached through a link is not taken for a place outside; the answer is
     * in the workspace's own form, the one its documents are loaded under,
     * since a file written under another spelling would load a second time.
     */
    private placeIn(folder: string | undefined): { root: string; directory: string } {
        const folders = this.folders();
        if (folders.length === 0) throw new Error('This needs a workspace directory to write in.');
        let existing = folder === undefined ? folders[0] : canonicalPath(folder);
        const missing: string[] = [];
        while (!existsSync(existing) && dirname(existing) !== existing) {
            missing.unshift(basename(existing));
            existing = dirname(existing);
        }
        const real = join(canonicalRealPath(existing), ...missing);
        for (const root of folders) {
            const fromRoot = relative(canonicalRealPath(root), real);
            if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) continue;
            const directory = join(root, fromRoot);
            if (existsSync(directory) && !statSync(directory).isDirectory()) throw new Error(`"${folder}" is not a directory.`);
            return { root, directory };
        }
        throw new Error(`"${folder}" is outside the workspace.`);
    }

    /**
     * The ontologies the workspace authors, which an export can be asked for:
     * each declared by an `ontology` header in a file of the workspace.
     * Dependencies are someone else's, and unbundled packages cannot be published, so
     * neither is listed. Each says what would stop its export.
     */
    async ontologies(): Promise<WorkspaceOntology[]> {
        return this.oneAtATime(async () => {
            await this.open();
            const wanted = new Set(this.folders().flatMap(folder => collectFiles([folder])));
            await this.syncWorkspace(wanted);
            await this.services.shared.workspace.DocumentBuilder.build(this.documents(wanted), { validation: true });
            const workspace = publicationWorkspace(this.services.shared);
            return workspace.units
                .filter(unit => unit.declaration && unit.root?.uri.scheme === 'file' && !unit.unbundled
                    && wanted.has(unit.root.uri.fsPath) && !workspace.isReadOnly(unit.root))
                .map(unit => {
                    const closure = new Set([...closureOf(unit)].map(one => one.id));
                    const { documents } = workspace.selected([unit.root!]);
                    // Counted, not reported: what stops an export is any error
                    // its closure has, and the repairs for each are not asked.
                    const errors = documents.flatMap(document => document.diagnostics ?? []).filter(diagnostic => {
                        const ontology = (diagnostic.data as { ontology?: string } | undefined)?.ontology;
                        return diagnostic.severity === 1 && (!ontology || closure.has(ontology));
                    }).length;
                    const files = [...new Set([unit.root!, ...unit.packages.map(pkg => AstUtils.getDocument(pkg))]
                        .map(document => document.uri.fsPath))];
                    return { name: unit.declaration!.name, file: unit.root!.uri.fsPath, files,
                        namespace: declaredNamespace(unit.declaration!), errors };
                })
                .sort((one, two) => one.name.localeCompare(two.name));
        });
    }

    /** Imported ontology locations replaced by workspace mappings for these files. */
    async substitutedImports(paths: string[]): Promise<string[]> {
        return this.oneAtATime(async () => {
            await this.open();
            const wanted = new Set(this.collect(paths));
            await this.syncWorkspace(wanted);
            const primary = this.documents(wanted);
            await this.services.shared.workspace.DocumentBuilder.build(primary, { validation: false });
            const publication = publicationWorkspace(this.services.shared);
            return publication.substitutedImports(publication.selected(primary).units);
        });
    }

    /** Explicit, atomic retrieval; validation and export themselves never fetch. */
    async fetch(paths: string[], options: { refresh?: boolean } = {}): Promise<FetchResult> {
        return this.oneAtATime(async () => {
            await this.open();
            return publicationWorkspace(this.services.shared).fetch(this.collect(paths), options.refresh);
        });
    }

    /** The plain OWL export of a checked draft: `gufoText` without gUFO (docs/owl-mapping.md). */
    async owlText(source: string, options: GufoOptions = {}, name = 'draft'): Promise<GufoResult> {
        return this.gufoText(source, { ...options, alignment: 'plain-owl' }, name);
    }

    /** The plain OWL export of checked files: `gufoFiles` without gUFO (docs/owl-mapping.md). */
    async owlFiles(paths: string[], options: GufoOptions = {}): Promise<GufoResult> {
        return this.gufoFiles(paths, { ...options, alignment: 'plain-owl' });
    }

    /** Exports a checked draft and every configured/held file in its model. */
    async gufoText(source: string, options: GufoOptions = {}, name = 'draft'): Promise<GufoResult> {
        return this.oneAtATime(async () => {
            const { document, leave } = await this.enter(source, name);
            try {
                const documents = this.generationDocuments([document]);
                publicationWorkspace(this.services.shared).supplyNamespace(options.namespaceIri, [document]);
                await this.services.shared.workspace.DocumentBuilder.build(documents, { validation: true });
                const result = await this.gufoFrom([document], options, new Map([[document.uri.fsPath, name]]));
                // Unsaved text has no file beside which its export could go.
                const unsaved = document.uri.fsPath;
                return { ...result, files: result.files.map(file => file.source === unsaved ? { ...file, source: undefined } : file) };
            } finally {
                publicationWorkspace(this.services.shared).supplyNamespace(undefined);
                await leave();
            }
        });
    }

    /** Exports checked files and the model loaded beside them. */
    async gufoFiles(paths: string[], options: GufoOptions = {}): Promise<GufoResult> {
        return this.oneAtATime(async () => {
            await this.open();
            const wanted = new Set(this.collect(paths));
            await this.syncWorkspace(wanted);
            const primary = this.documents(wanted);
            const documents = this.generationDocuments(primary);
            publicationWorkspace(this.services.shared).supplyNamespace(options.namespaceIri, primary);
            try {
                await this.services.shared.workspace.DocumentBuilder.build(documents, { validation: true });
                return await this.gufoFrom(primary, options);
            } finally {
                publicationWorkspace(this.services.shared).supplyNamespace(undefined);
            }
        });
    }

    private generationDocuments(primary: LangiumDocument[]): LangiumDocument[] {
        const selected = new Map(primary.map(document => [document.uri.toString(), document]));
        const folders = this.folders();
        for (const document of this.services.shared.workspace.LangiumDocuments.all) {
            if (!isModel(document.parseResult.value)) continue;
            const path = document.uri.fsPath;
            const configured = document.uri.scheme === 'file'
                && folders.some(folder => path === folder || path.startsWith(`${folder}${sep}`));
            if (configured || this.knownAs(document.uri.toString()) !== undefined) {
                selected.set(document.uri.toString(), document);
            }
        }
        return [...selected.values()].sort((one, two) => {
            const first = one.uri.toString();
            const second = two.uri.toString();
            return first < second ? -1 : first > second ? 1 : 0;
        });
    }

    private async gufoFrom(
        documents: LangiumDocument[], options: GufoOptions, names = new Map<string, string>()
    ): Promise<GufoResult> {
        const selected = publicationWorkspace(this.services.shared).selected(documents);
        documents = selected.documents;
        const reported = await this.report(documents, undefined, new Set([...selected.units].flatMap(unit => [...closureOf(unit)].map(unit => unit.id))));
        const { theories, problems } = reported.some(entry => entry.severity === 'error') ? { theories: undefined, problems: [] } : await this.theoriesOf(selected.units, options);
        if (!theories || problems.length) {
            const converted = [...problems, ...reported].map(entry => ({
                ...entry,
                file: names.get(entry.file) ?? entry.file,
                severity: entry.severity as GufoSeverity,
                fixes: [] as []
            }));
            const first = converted.find(entry => entry.severity === 'error');
            const stopped: GufoDiagnostic = {
                file: first?.file ?? '', line: first?.line ?? 1, column: first?.column ?? 1,
                endLine: first?.endLine ?? 1, endColumn: first?.endColumn ?? 1,
                severity: 'error', code: exportCode(options.alignment ?? 'gufo', 'model-has-errors'),
                message: `The ${theories ? 'axioms have' : 'tonto model has'} errors; no ontology was written.`, fixes: []
            };
            return { turtle: '', files: [], diagnostics: [stopped, ...converted] };
        }
        const documentation = this.services.Tonto.documentation.DocumentationProvider as TontoDocumentationProvider;
        resetDerivedCaches();
        const generated = generateGufo(
            documents.map(document => document.parseResult.value).filter(isModel) as Model[],
            { ...options, theories, selectedOntologies: selected.units,
                ownedPackages: new Set([...selected.units].flatMap(unit => [...closureOf(unit)].flatMap(unit => unit.packages))),
                documentation: node => documentation.getFromComments(node) });
        generated.diagnostics = generated.diagnostics.map(entry => ({
            ...entry,
            file: names.get(entry.file) ?? entry.file
        }));
        generated.publicationVerified = this.options.publication === true && !generated.diagnostics.some(entry => entry.severity === 'error');
        return generated;
    }

    /**
     * The axioms of the ontologies to export. The shapes compute what a ground
     * or an instantiation determines as well, so an ontology without axioms of
     * its own is read for them, and does without if it cannot be.
     */
    private async theoriesOf(units: ReadonlySet<OntologyUnit>, options: GufoOptions): Promise<{ theories: Map<OntologyUnit, Theory>; problems: Reported[] }> {
        const selections = this.selections(), theories = new Map<OntologyUnit, Theory>(), problems: Reported[] = [];
        for (const unit of units) {
            if (!unit.root) continue;
            const listed = listedAxioms(selections, unit.root.uri.toString(), unit.name);
            const imported = hasImportedAxioms(unit);
            if (!options.snapshot && !listed.axioms.length && !listed.problems.length && !imported) continue;
            const { theory, findings } = listed.problems.length ? { theory: undefined, findings: listed.problems.map(asError) }
                : await theoryOf(this.services.shared, unit.root, listed.axioms.map(source => ({ source, text: readSource(source) })));
            if (theory) theories.set(unit, theory);
            else if (listed.axioms.length || listed.problems.length || findings.some(d => d.code === 'imported-axioms-invalid')) problems.push(...findings.map(d => reportedAs(d, pathOf)));
        }
        return { theories, problems: sorted(problems) };
    }

    private async readFiles(paths: string[]): Promise<Omit<SavedValidation, keyof Unproved> & { units: Set<OntologyUnit> }> {
        await this.open();
        const wanted = new Set(this.collect(paths));
        await this.syncWorkspace(wanted);
        const documents = this.documents(wanted);
        await this.services.shared.workspace.DocumentBuilder.build(documents, { validation: true });
        const selected = publicationWorkspace(this.services.shared).selected(documents);
        const diagnostics = await this.report(selected.documents, undefined,
            new Set([...selected.units].flatMap(unit => [...closureOf(unit)].map(unit => unit.id))));
        const checked = selected.documents
            .filter(one => one.uri.scheme === 'file' && !this.knownAs(one.textDocument.uri))
            .map(one => ({ file: one.uri.fsPath, sha256: fingerprint(one.textDocument.getText()) }));
        return { diagnostics, checked, units: selected.units };
    }

    /**
     * Brings the session's whole view of the workspace in line with the disk.
     *
     * A session outlives the answer it gave. Asked twice with an edit in
     * between -- a server, an agent's loop, anything holding one open -- it
     * answered the second time about the text it had read the first time.
     * Re-reading the files asked about was not enough: half the checks read
     * what points *at* a class, so a mediation written in a sibling file
     * changes the answer about a role without that role's file changing at
     * all. Whatever the workspace holds is what the question is about, so the
     * whole of it is checked: files edited, files that have appeared, files
     * that have gone.
     *
     * Compare the text even when size and mtime match. A restored file or a
     * rapid same-size edit can have the same metadata and different contents.
     */
    private async syncWorkspace(wanted: Set<string>): Promise<void> {
        const folders = this.folders();
        const onDisk = new Set([...folders.flatMap(folder => collectFiles([folder])), ...wanted]);
        const mine = (path: string): boolean =>
            onDisk.has(path) || folders.some(folder => path.startsWith(`${folder}${sep}`));

        const changed: URI[] = [];
        const deleted: URI[] = [];
        const loaded = new Set<string>();
        for (const document of this.services.shared.workspace.LangiumDocuments.all) {
            const path = document.uri.fsPath;
            // A draft joins the store under a `file:` URI of its own and is
            // backed by nothing; the built-in datatypes are not `file:` at
            // all. Neither is the workspace's to reconcile.
            if (document.uri.scheme !== 'file' || !mine(path)) {
                continue;
            }
            loaded.add(path);
            if (!onDisk.has(path)) {
                deleted.push(document.uri);
            } else if (readFileSync(path, 'utf8') !== document.textDocument.getText()) {
                changed.push(document.uri);
            }
        }
        for (const path of onDisk) {
            if (!loaded.has(path)) {
                // A file that has appeared since the workspace was read.
                changed.push(URI.file(path));
            }
        }
        if (changed.length > 0 || deleted.length > 0) {
            await this.services.shared.workspace.DocumentBuilder.update(changed, deleted);
        }
    }

    /**
     * The text with every unambiguous repair applied. Where a rule offers a
     * choice, nothing is written: picking one would be guessing, and the
     * choice belongs to whoever asked.
     */
    async fixText(
        source: string, name = 'draft', only?: ReadonlySet<string>
    ): Promise<{ text: string; applied: string[]; left: Reported[] }> {
        return this.oneAtATime(() => standaloneFormat(source) ? this.repairStandaloneText(source, name, only) : this.repairText(source, name, only));
    }

    private async repairStandaloneText(source: string, name: string, only?: ReadonlySet<string>): Promise<{ text: string; applied: string[]; left: Reported[] }> {
        let text = source, left = await this.readText(text, name);
        const applied: string[] = [];
        for (let round = 0; round < 20; round++) {
            const { titles, edits } = forcedRepairs(left, only, file => file === name);
            const next = applyEdits(text, asWritten(text), edits.get(name) ?? []);
            if (next === text) break;
            text = next;
            applied.push(...titles);
            left = await this.readText(text, name);
        }
        return { text, applied, left };
    }

    /** Header findings come from companion selection, outside the structural document diagnostics. */
    private headerRepairs(known: ReadonlyMap<string, LangiumDocument>, only?: ReadonlySet<string>) {
        const problems = this.selections().problems.filter(p => known.has(p.source));
        return forcedRepairs(problems.map(d => reportedAs(asError(d), uri => uri)), only, uri => known.has(uri));
    }

    private async repairText(
        source: string, name: string, only?: ReadonlySet<string>
    ): Promise<{ text: string; applied: string[]; left: Reported[] }> {
        let text = source;
        const applied: string[] = [];
        for (let round = 0; round < 20; round++) {
            const { document, leave } = await this.enter(text, name);
            let next = text;
            try {
                await this.services.shared.workspace.DocumentBuilder.build([document], { validation: true });
                const edits: TextEdit[] = [];
                const taken = new Map<string, Set<number>>();
                // The draft and nothing else: a repair to a workspace file is
                // not this call's to make, and applying it here would write
                // one file's coordinates into the text being repaired.
                const known = new Map([[document.textDocument.uri, document]]);
                for (const diagnostic of document.diagnostics ?? []) {
                    if (!isWanted(only, diagnostic)) {
                        continue;
                    }
                    const actions = await this.actions(document, diagnostic);
                    const repair = actions.length === 1 && mayApply(only, diagnostic, actions[0])
                        ? targets(actions[0], known)
                        : [];
                    if (repair.length > 0 && claimLines(taken, repair)) {
                        edits.push(...repair.flatMap(([, written]) => written));
                        applied.push(actions[0].title);
                    }
                }
                if (!edits.length) {
                    const header = this.headerRepairs(known, only);
                    edits.push(...header.edits.get(document.textDocument.uri) ?? []);
                    applied.push(...header.titles);
                }
                next = edits.length > 0 ? applyEdits(text, document, edits) : text;
            } finally {
                await leave();
            }
            if (next === text) {
                break;
            }
            text = next;
        }
        return { text, applied, left: await this.readText(text, name) };
    }

    /**
     * Repairs files in place, in rounds: a repair may expose another, and the
     * documents are rebuilt between rounds so the next one sees the new text.
     */
    async fixFiles(paths: string[], only?: ReadonlySet<string>): Promise<string[]> {
        // The axioms are read against the ontologies, so these are repaired first.
        return this.oneAtATime(async () => [...await this.repairFiles(paths, only), ...await this.repairStandaloneFiles(paths, only)]);
    }

    private async repairStandaloneFiles(paths: string[], only?: ReadonlySet<string>): Promise<string[]> {
        const standalone = collectStandaloneFiles(paths).map(path => this.spelled(path)), models = new Set(this.collect(paths));
        const applied: string[] = [];
        // A repair can reach the ontology, where a declaration has to say something else.
        const known = new Set([...standalone, ...models]);
        for (let round = 0; standalone.length && round < 20; round++) {
            await this.syncWorkspace(models);
            const { titles, edits } = forcedRepairs((await this.readStandaloneFiles(paths)).diagnostics, only, file => known.has(file));
            const changes = [...edits].map(([path, written]) => {
                const before = readFileSync(path, 'utf8');
                return { path, before, content: applyEdits(before, asWritten(before), written) };
            }).filter(({ before, content }) => before !== content);
            if (!changes.length) break;
            replaceModelFiles(changes);
            applied.push(...titles);
        }
        return applied;
    }

    private async repairFiles(paths: string[], only?: ReadonlySet<string>): Promise<string[]> {
        await this.open();
        const wanted = new Set(this.collect(paths));
        const applied: string[] = [];
        for (let round = 0; round < 20; round++) {
            await this.syncWorkspace(wanted);
            const documents = this.documents(wanted);
            await this.services.shared.workspace.DocumentBuilder.build(documents, { validation: true });
            const known = new Map(documents.map(document => [document.textDocument.uri, document]));
            const edits = new Map<string, TextEdit[]>();
            const titles: string[] = [];
            const taken = new Map<string, Set<number>>();
            for (const document of documents) {
                for (const diagnostic of document.diagnostics ?? []) {
                    if (!isWanted(only, diagnostic)) {
                        continue;
                    }
                    const actions = await this.actions(document, diagnostic);
                    const repair = actions.length === 1 && mayApply(only, diagnostic, actions[0])
                        ? targets(actions[0], known)
                        : [];
                    if (repair.length > 0 && claimLines(taken, repair)) {
                        for (const [uri, written] of repair) {
                            edits.set(uri, [...edits.get(uri) ?? [], ...written]);
                        }
                        titles.push(actions[0].title);
                    }
                }
            }
            if (!edits.size) {
                const header = this.headerRepairs(known, only);
                for (const [uri, written] of header.edits) edits.set(uri, written);
                titles.push(...header.titles);
            }
            const changes = [];
            for (const [uri, written] of edits) {
                const document = known.get(uri) as LangiumDocument;
                const before = document.textDocument.getText();
                const after = applyEdits(before, document, written);
                if (after !== before) {
                    changes.push({ path: document.uri.fsPath, before, content: after });
                }
            }
            if (!changes.length) return applied;
            replaceModelFiles(changes);
            applied.push(...titles);
            await this.services.shared.workspace.DocumentBuilder.update(
                this.documents(wanted).map(document => document.uri), []);
        }
        return applied;
    }

    /**
     * One repair, chosen by name.
     *
     * `fixText` applies what a rule forces and leaves what it does not, which
     * is right for a batch and useless for a caller that has read the
     * diagnostic and decided. A rule with two readings -- drop the flag or
     * widen the bound, move the multiplicity or drop the word -- offers both
     * and applies neither, so anything wanting the second one had to apply
     * the edits itself: offsets, reverse order, overlaps. That is where an
     * agent corrupts a file.
     *
     * The repair is named by its code and, where the rule offers more than
     * one, by its title. A line and column distinguish repeated occurrences.
     * Only edits to the draft itself are applied: a repair reaching into
     * another file is refused here rather than half-applied.
     */
    async applyFix(source: string, code: string, title?: string, line?: number, name?: string): Promise<Applied>;
    async applyFix(
        source: string, code: string, title: string | undefined, line: number | undefined,
        column: number | undefined, name?: string
    ): Promise<Applied>;
    async applyFix(
        source: string, code: string, title?: string, line?: number,
        columnOrName?: number | string, name = 'draft'
    ): Promise<Applied> {
        // `name` was the fifth argument before positions included a column.
        // Keep that call valid while a numeric fifth argument names a column;
        // callers needing both use the sixth argument for the document name.
        const column = typeof columnOrName === 'number' ? columnOrName : undefined;
        const documentName = typeof columnOrName === 'string' ? columnOrName : name;
        return this.oneAtATime(async () => {
            const before = await this.readText(source, documentName);
            const all = before.filter(one => one.code === code);
            if (all.length === 0) {
                throw new Error(`Nothing reports "${code}" in this model.`);
            }
            if (column !== undefined && line === undefined) {
                throw new Error('A repair column needs its line too.');
            }
            // One line may hold two occurrences -- the two bounds of one
            // relation, for example -- and each has repairs of its own. A line
            // picks the common case; a column distinguishes two on that line.
            // Without enough position, a repeated code is as much a choice as
            // a rule offering two readings, and is refused rather than
            // answered with whichever came first.
            const reported = all.filter(one =>
                (line === undefined || one.line === line)
                && (column === undefined || one.column === column));
            if (reported.length === 0) {
                const position = column === undefined ? `line ${line}` : `${line}:${column}`;
                throw new Error(`"${code}" is not reported at ${position}. It is reported at ${
                    all.map(one => `${one.line}:${one.column}`).join(', ')}.`);
            }
            const offered = reported.flatMap(one => one.fixes.map(fix => ({
                ...fix, line: one.line, column: one.column
            })));
            const wanted = title === undefined ? offered : offered.filter(fix => fix.title === title);
            if (wanted.length === 0) {
                throw new Error(title === undefined
                    ? `"${code}" offers no repair here.`
                    : `"${code}" offers no repair called "${title}". It offers: ${
                        offered.map(fix => `"${fix.title}"`).join(', ') || 'none'}.`);
            }
            if (new Set(wanted.map(fix => fix.title)).size > 1) {
                throw new Error(`"${code}" offers ${wanted.length} repairs here; name one: ${
                    [...new Set(wanted.map(fix => `"${fix.title}"`))].join(', ')}.`);
            }
            if (wanted.length > 1) {
                throw new Error(`"${code}" is reported ${wanted.length} times here, at ${
                    wanted.map(fix => `${fix.line}:${fix.column}`).join(', ')
                }; say which line and column to repair.`);
            }
            const chosen = wanted[0];
            const mine = chosen.changes.filter(change => change.file === documentName);
            if (mine.length !== chosen.changes.length) {
                throw new Error(`"${chosen.title}" edits ${
                    chosen.changes.filter(change => change.file !== documentName).map(c => c.file).join(', ')
                }, which is not this model.`);
            }
            const edits = mine.flatMap(change => change.edits);
            const text = applyEdits(source, asWritten(source), edits);
            return { text, applied: chosen.title, left: await this.readText(text, documentName) };
        });
    }

    /**
     * What an edit did: the diagnostics it introduced, the ones it resolved,
     * and the ones it left alone.
     *
     * The question anything editing a model has to answer about itself, and
     * the one the repair tests ask internally -- a repair may leave a model
     * that parses and still be a step backwards. Matched by code and message,
     * not by position, since an edit moves everything below it.
     */
    async compareText(before: string, after: string, name = 'draft'): Promise<Difference> {
        return this.oneAtATime(async () => compareAnalyses(
            await this.analyzeText(before, name, true), await this.analyzeText(after, name, true)));
    }

    /** Link each saved version at its own location, alongside its own packages and imports. */
    static async compareFiles(before: string, after: string, workspace?: string): Promise<Difference> {
        const read = async (file: string, other: string): Promise<ModelAnalysis> => {
            const session = new TontoSession({ workspace: workspace ?? workspaceRootOf(file) });
            await session.open();
            const path = session.spelled(canonicalRealPath(file)), alternate = session.spelled(canonicalRealPath(other));
            const wanted = new Set([path]);
            await session.syncWorkspace(wanted);
            const { DocumentBuilder, LangiumDocuments } = session.services.shared.workspace;
            const uri = URI.file(alternate);
            // Two snapshots beside one another must each be checked as the sole version.
            if (alternate !== path && LangiumDocuments.hasDocument(uri)) await DocumentBuilder.update([], [uri]);
            return session.analyzeModel(session.documents(wanted)[0], true);
        };
        return compareAnalyses(await read(before, after), await read(after, before));
    }

    /** The model laid out canonically, so two agents writing it agree. */
    async formatText(source: string, name = 'draft'): Promise<string> {
        const format = standaloneFormat(source);
        if (format) return formatStandalone(format, source) ?? source;
        return this.oneAtATime(() => this.withDocument(source, name, async document => {
            const edits = await this.services.Tonto.lsp.Formatter?.formatDocument(document, {
                textDocument: { uri: document.textDocument.uri },
                options: { tabSize: 4, insertSpaces: true }
            });
            return edits && edits.length > 0 ? applyEdits(source, document, edits) : source;
        }));
    }

    /**
     * What may be written at a position.
     *
     * The largest thing this language knows that a caller without an editor
     * cannot ask: which classes may stand at *this* end, given the stereotype
     * and the nature at the other one; which ends this class may subset;
     * which stereotypes it could take. All of it is in the completion
     * provider, and all of it was reachable only by opening the file in an
     * editor. Writing then validating is the alternative, and it is slower
     * and teaches nothing.
     *
     * Line and character are zero-based, as LSP counts them.
     */
    async completionsAt(source: string, line: number, character: number, name = 'draft'): Promise<Proposal[]> {
        const lines = source.split(/\r\n|\r|\n/);
        if (line < 0 || line >= lines.length) {
            throw new Error(`Line ${line} is outside the source; positions are zero-based and it has ${lines.length} line(s).`);
        }
        if (character < 0 || character > lines[line].length) {
            throw new Error(`Character ${character} is outside line ${line}, whose length is ${lines[line].length}.`);
        }
        const format = standaloneFormat(source);
        if (format) return this.oneAtATime(() => this.standaloneCompletions(source, line, character, name, format));
        return this.oneAtATime(() => this.withDocument(source, name, async document => {
            const list = await this.services.Tonto.lsp.CompletionProvider?.getCompletion(document, {
                textDocument: { uri: document.textDocument.uri },
                position: { line, character }
            });
            return (list?.items ?? []).map(item => ({
                label: String(item.label),
                ...(item.kind ? { kind: KINDS[item.kind] ?? String(item.kind) } : {}),
                ...(item.detail ? { detail: item.detail } : {}),
                ...(item.insertText && item.insertText !== item.label ? { insertText: item.insertText } : {}),
                ...(item.additionalTextEdits ? { additionalTextEdits: item.additionalTextEdits } : {})
            }));
        }));
    }

    private async standaloneCompletions(text: string, line: number, character: number, name: string, format: Format): Promise<Proposal[]> {
        const { source, selections } = await this.draftOf(text, name, format);
        const state = format === 'state' ? stateAt(statesOf({ source, text }), { line: line + 1, column: character + 1 }) : undefined;
        const axioms = selectionFor(selections, source, state ? state.ontology : standaloneOntology(text))?.files.filter(file => file !== source) ?? [];
        // What fits is asked for where the word begins that is being written.
        const cursor = asWritten(text).textDocument.offsetAt({ line, character }), [written] = /[\p{L}\p{N}_-]*$/u.exec(text.slice(0, cursor))!;
        const symbols = standaloneSymbols(publicationWorkspace(this.services.shared), { document: { source, text },
            axioms: axioms.map(source => ({ source, text: readSource(source) })), offset: cursor - written.length });
        return symbols.filter(s => s.label.toLowerCase().includes(written.toLowerCase())).map(({ label, kind, detail }) => ({ label, kind, detail }));
    }

    /**
     * What a model declares, for a reader rather than a parser.
     *
     * `astOf` is faithful and unreadable past a few dozen declarations. This
     * is the page a reviewer wants: what the ultimate sortals are and what
     * hangs off them, what each relator binds, how the relations divide by
     * stereotype, what the generalization sets say -- and the hints, which
     * are exactly the model's own list of what it has not said yet.
     */
    async digestOf(source: string, name = 'draft'): Promise<Digest> {
        return this.oneAtATime(() => this.withDocument(source, name, async document => {
            const publication = publicationWorkspace(this.services.shared);
            const { documents } = publication.selected([document]);
            // A digest describes one model, so relink all of its files as
            // one unit. In particular, a held document that could not
            // resolve a later-held neighbor has to be reconsidered here.
            for (const one of documents) {
                this.services.shared.workspace.DocumentBuilder.resetToState(one, DocumentState.Parsed);
            }
            await this.services.shared.workspace.DocumentBuilder.build(documents, { validation: true });
            // Imports provide context for validation, but their declarations belong to their own digest.
            const { units } = publication.selected([document]);
            const members = new Set([...units].flatMap(unit => unit.packages));
            const scope = new Set([...units].flatMap(unit => [...closureOf(unit)].map(one => one.id)));
            const diagnostics = documents.flatMap(one => one.diagnostics ?? []).filter(one => {
                const id = (one.data as { ontology?: string } | undefined)?.ontology;
                return !id || scope.has(id);
            });
            const unsaid = diagnostics
                .filter(one => SEVERITY[one.severity ?? 1] === 'hint')
                .map(one => ({
                    code: diagnosticCode(one),
                    message: this.byName(String(one.message))
                }));
            const classes: ClassDeclaration[] = [];
            const relations: Relation[] = [];
            const digest: Digest = {
                errors: diagnostics.filter(one => SEVERITY[one.severity ?? 1] === 'error').length,
                warnings: diagnostics.filter(one => SEVERITY[one.severity ?? 1] === 'warning').length,
                packages: [], stereotypes: {}, ultimateSortals: [], relators: [],
                relations: {}, gensets: [], values: [], unsaid
            };
            for (const one of documents) {
                const model = one.parseResult.value;
                if (!isModel(model)) {
                    continue;
                }
                for (const pkg of model.packages) {
                    if (!members.has(pkg)) continue;
                    // A one-file ontology's declarations are in no package.
                    digest.packages.push(isOntologyBody(pkg) ? `ontology ${model.ontologies[0]?.name ?? ''}`.trim()
                        : pkg.name ?? '<unnamed>');
                    for (const declaration of pkg.declarations) {
                        if (isClassDeclaration(declaration)) {
                            classes.push(declaration);
                            relations.push(...declaration.relations);
                            digest.stereotypes[declaration.stereotype] =
                                (digest.stereotypes[declaration.stereotype] ?? 0) + 1;
                        } else if (isExternalRelation(declaration)) {
                            relations.push(declaration);
                        } else if (isDatatype(declaration) || isEnumeration(declaration)) {
                            digest.values.push(declaration.name);
                        } else if (isGeneralizationSet(declaration)) {
                            digest.gensets.push({
                                name: declaration.name,
                                ...(declaration.general?.$refText ? { general: declaration.general.$refText } : {}),
                                specifics: declaration.specifics.map(specific => specific.$refText),
                                disjoint: declaration.disjoint,
                                complete: declaration.complete
                            });
                        }
                    }
                }
            }
            for (const relation of relations) {
                const stereotype = relation.stereotype ?? (isParthood(relation) ? 'parthood' : 'unstereotyped');
                digest.relations[stereotype] = (digest.relations[stereotype] ?? 0) + 1;
            }
            for (const classDeclaration of classes) {
                if (isUltimateSortal(classDeclaration.stereotype)) {
                    digest.ultimateSortals.push({
                        name: classDeclaration.name,
                        stereotype: classDeclaration.stereotype,
                        under: classes
                            .filter(other => collectAncestors(other).has(classDeclaration))
                            .map(other => other.name)
                    });
                }
                if (classifiesOnly(classDeclaration, 'relators')) {
                    digest.relators.push({
                        name: classDeclaration.name,
                        mediates: relations
                            .filter(relation => relation.stereotype === 'mediation'
                                && getRelationSource(relation) === classDeclaration)
                            .map(relation => relation.target?.ref?.name ?? relation.target?.$refText ?? '?')
                    });
                }
            }
            return digest;
        }));
    }

    /**
     * The parsed model as JSON: what a consumer reading structure rather than
     * text should look at. Cross-references are written as the text that
     * resolved them, so the tree stays finite.
     *
     * A declaration's documentation comes with it, as `$documentation`:
     * `{ text?, descriptions, labels }`, the prose in no declared language
     * and whatever was written in a named one. Comments are hidden tokens, so
     * without this a reader of the JSON sees the whole model except what it
     * was written to say -- which is the half that says what the names mean.
     * A `label { }` or `description { }` block reads out here too, in the
     * same shape as the comments that replace it.
     */
    async astOf(source: string, name = 'draft'): Promise<unknown> {
        const documentation = this.services.Tonto.documentation.DocumentationProvider as TontoDocumentationProvider;
        return this.oneAtATime(() => this.withDocument(source, name, document => JSON.parse(
            this.services.Tonto.serializer.JsonSerializer.serialize(document.parseResult.value, {
                space: 0,
                replacer: (_key, value, defaultReplacer) => {
                    const replaced = defaultReplacer(_key, value);
                    if (!isAstNode(value) || replaced !== value) {
                        // A replaced value is a reference or a primitive; only
                        // a node passed through unchanged is one to document.
                        return replaced;
                    }
                    const docs = documentation.getStructured(value);
                    if (!docs) {
                        return value;
                    }
                    // Copied rather than assigned: `value` is the live AST
                    // node, and serializing must not write to it. `entries`
                    // and `unknownTags` stay behind -- they are how the run
                    // was read, not what it says.
                    const { text, descriptions, labels } = docs;
                    return {
                        ...value,
                        $documentation: {
                            ...(text ? { text } : {}),
                            ...(Object.keys(descriptions).length > 0 ? { descriptions } : {}),
                            ...(Object.keys(labels).length > 0 ? { labels } : {})
                        }
                    };
                }
            }))));
    }

    /** Builds a scratch document, hands it over, and forgets it afterward. */
    private async withDocument<T>(
        source: string, name: string, use: (document: LangiumDocument) => T | Promise<T>
    ): Promise<T> {
        const { document, leave } = await this.enter(source, name);
        try {
            await this.services.shared.workspace.DocumentBuilder.build([document], { validation: false });
            return await use(document);
        } finally {
            await leave();
        }
    }

    /**
     * The documents for the files asked about, reading any the workspace did
     * not.
     *
     * Selecting from what is loaded is right for a file inside the workspace
     * -- it is already parsed, and its links are the workspace's. It is wrong
     * for everything else: a session with no workspace configured, or a file
     * outside the one it has, would find nothing loaded and answer with an
     * empty list, which reads exactly like a model that holds. A file named to
     * `validateFiles` is a file to validate, so one that is not there yet is
     * read here.
     */
    private documents(wanted: Set<string>): LangiumDocument[] {
        const store = this.services.shared.workspace.LangiumDocuments;
        const found = new Map(store.all
            .filter(document => wanted.has(document.uri.fsPath))
            .map(document => [document.uri.fsPath, document] as const)
            .toArray());
        for (const path of wanted) {
            if (!found.has(path)) {
                const document = this.services.shared.workspace.LangiumDocumentFactory
                    .fromString(readFileSync(path, 'utf8'), URI.file(path));
                store.addDocument(document);
                found.set(path, document);
            }
        }
        return [...found.values()];
    }

    private async actions(document: LangiumDocument, diagnostic: Diagnostic): Promise<CodeAction[]> {
        const found = await this.services.Tonto.lsp.CodeActionProvider?.getCodeActions(document, {
            textDocument: { uri: document.textDocument.uri },
            range: diagnostic.range,
            // The repairs for this diagnostic and nothing else. Asking for
            // everything is answered with the file's source actions too, and
            // `fixText` reads "one action offered" as "nothing to choose
            // between" -- so a second entry in the list stopped every repair
            // it makes.
            context: { diagnostics: [diagnostic], only: [CodeActionKind.QuickFix] }
        });
        return (found ?? []).filter((action): action is CodeAction =>
            typeof action !== 'string' && 'title' in action);
    }

    /**
     * The name a caller knows a document by.
     *
     * A held document has a URI this file invented -- `/held/a_2f_b.tonto` --
     * and a diagnostic about two files naming one package quoted it back.
     * Nothing outside ever saw that path, so it is answered with the name the
     * caller held it under.
     */
    private knownAs(uri: string): string | undefined {
        for (const name of this.held.keys()) {
            if (this.heldUri(name).toString() === uri) {
                return name;
            }
        }
        return undefined;
    }

    /** The same, for a path quoted inside a message rather than reported beside it. */
    private byName(message: string): string {
        let said = message;
        for (const name of this.held.keys()) {
            said = said.split(this.heldUri(name).toString()).join(name).split(this.heldUri(name).fsPath).join(name);
        }
        return said;
    }

    private async report(documents: LangiumDocument[], name?: string, units?: ReadonlySet<string>): Promise<Reported[]> {
        const reported: Reported[] = [];
        for (const document of documents) {
            const localName = document === documents[0] ? name : undefined;
            for (const diagnostic of document.diagnostics ?? []) {
                const ontology = (diagnostic.data as { ontology?: string } | undefined)?.ontology;
                if (ontology && units && !units.has(ontology)) continue;
                reported.push({
                    file: localName ?? this.knownAs(document.textDocument.uri) ?? (document.uri.scheme === 'file' ? document.uri.fsPath : document.uri.toString()),
                    line: diagnostic.range.start.line + 1,
                    column: diagnostic.range.start.character + 1,
                    endLine: diagnostic.range.end.line + 1,
                    endColumn: diagnostic.range.end.character + 1,
                    severity: SEVERITY[diagnostic.severity ?? 1],
                    code: diagnosticCode(diagnostic),
                    message: this.byName(String(diagnostic.message)),
                    fixes: (await this.actions(document, diagnostic)).map(action => ({
                        title: action.title,
                        batchSafe: isBatchSafe(action),
                        changes: Object.entries(action.edit?.changes ?? {})
                            .filter(([, edits]) => edits.length > 0)
                            // The draft is one file among the loaded ones. Its
                            // name belongs to its own URI and not to the
                            // others: a draft naming a workspace class gets
                            // repairs that edit *that* file, and calling them
                            // all "draft" pointed one file's coordinates at
                            // another.
                            .map(([uri, edits]) => ({
                                file: localName !== undefined && uri === document.textDocument.uri
                                    ? localName
                                    : this.knownAs(uri) ?? URI.parse(uri).fsPath,
                                edits
                            }))
                    })).filter(fix => fix.changes.length > 0)
                });
            }
        }
        return sorted(reported);
    }
}

function compareAnalyses({ diagnostics: was, facts: previous }: ModelAnalysis, { diagnostics: is, facts: current }: ModelAnalysis): Difference {
    // Counted, not matched by membership. A model with the same
    // complaint about two attributes has it twice, and repairing one
    // resolves one: sets said the code was still there and nothing had
    // happened. Matched by code and message rather than by position,
    // since an edit moves everything below it.
    const key = (one: Reported): string => `${one.code}\u0000${one.message}`;
    const tally = (reported: Reported[]): Map<string, number> => {
        const counts = new Map<string, number>();
        for (const one of reported) {
            counts.set(key(one), (counts.get(key(one)) ?? 0) + 1);
        }
        return counts;
    };
    const had = tally(was);
    const has = tally(is);
    // Each occurrence beyond what the other side has is the new or the
    // gone one; the rest were there before and are there still.
    const takeExtra = (reported: Reported[], other: Map<string, number>): Reported[] => {
        const spare = new Map(other);
        const extra: Reported[] = [];
        for (const one of reported) {
            const left = spare.get(key(one)) ?? 0;
            if (left > 0) {
                spare.set(key(one), left - 1);
            } else {
                extra.push(one);
            }
        }
        return extra;
    };
    const introduced = takeExtra(is, had);
    return {
        changes: previous && current ? changedFacts(previous, current) : null,
        introduced,
        resolved: takeExtra(was, has),
        left: is.filter(one => !introduced.includes(one))
    };
}

/** What an export is of, with the name of its file. */
type Subject = ({ root: LangiumDocument } | { state: StateDocument }) & { name: string; ontology: string | undefined };

/** The ontologies that a document of axioms or the states of a file are about. */
const ontologiesOf = (source: string, text: string): (string | undefined)[] => source.endsWith('.state') ? [...new Set(statesOf({ source, text }).map(state => state.ontology))] : [standaloneOntology(text)];

const hasImportedAxioms = (unit: OntologyUnit) => [...closureOf(unit)].some(other => other !== unit && other.declaration?.axioms.length);
const sorted = (reported: Reported[]) => reported.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex');
const readSource = (source: string) => readFileSync(pathOf(source), 'utf8');
/** The axioms that an ontology declares. With one of them missing, an export would lack it and not say so. */
function listedAxioms({ roots, selected, problems }: AxiomSelections, source: string, ontology: string | undefined): { axioms: readonly string[]; problems: readonly StateDiagnostic[] } {
    const root = rootOf(roots, source);
    return { axioms: selected.find(s => s.root === root && s.ontology === ontology)?.files ?? [], problems: problemsFor({ roots, selected, problems }, root, ontology) };
}

const asError = (d: StateDiagnostic): StandaloneFinding => ({ ...d, severity: 'error', endLine: d.line, endColumn: d.column + 1 });
const reportedAs = ({ source, line, column, endLine, endColumn, severity, code, message, repairs = [] }: StandaloneFinding, nameOf: (source: string) => string): Reported => ({
    file: nameOf(source), line, column, endLine, endColumn, severity, code, message,
    fixes: repairs.map(({ title, batchSafe, edits }) => ({
        title, batchSafe,
        changes: [...new Set(edits.map(e => e.source))].map(source => ({
            file: nameOf(source), edits: edits.filter(e => e.source === source).map(({ range, newText }) => ({ range, newText }))
        }))
    }))
});
