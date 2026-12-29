import { existsSync, readFileSync } from 'node:fs';
import { AstUtils, CstUtils, GrammarUtils, TextDocument, URI, type AstNode, type LangiumDocument } from 'langium';
import type { LangiumServices, LangiumSharedServices } from 'langium/lsp';
import type { Location, Position, Range, TextEdit, WorkspaceEdit } from 'vscode-languageserver';
import { isAttribute, isImport } from '../generated/ast.js';
import { closureOf, publicationWorkspace, type OntologyUnit, type PublicationWorkspace } from '../publication/workspace.js';
import { checkStandalone, type AxiomDocument } from '../state/evaluate.js';
import { importedAxioms } from '../state/imports.js';
import { link, linkedVocabulary, type Vocabulary } from '../state/link.js';
import { Insight, relocated } from '../state/insight.js';
import type { NamedPlace, Place } from '../state/names.js';
import { tokenize, type Token } from '../state/parse.js';
import { conditions, statements } from '../state/recovery.js';
import { selectionFor, type AxiomSelection, type AxiomSelections } from '../state/selection.js';
import { stateAt, statesOf, type StateDocument } from '../state/states.js';
import { declares, identifier, StateError, type StateDiagnostic } from '../state/syntax.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';
import { standaloneSymbols } from './standalone-completion.js';
import { ontologyNamed, standaloneHeader, standaloneOntology, structuralSymbol, type StandaloneMeaning } from './standalone.js';
import type { TontoRenameProvider } from './tonto-rename-provider.js';
import { declarationsOf } from '../utils/attributes.js';

/** Every document of axioms and every state, as the editor holds them. */
export interface StandaloneFiles {
    documents: AxiomDocument[];
    /** Which documents of axioms are checked together. */
    selections: AxiomSelections;
}

export interface StandaloneName extends StandaloneFiles { uri: string; position: Position }

export interface AxiomHighlight {
    range: Range;
    kind: 'property' | 'method' | 'variable';
}

export interface StandaloneRename {
    edit?: WorkspaceEdit;
    /** Why nothing can be renamed. */
    problem?: string;
    /** Places that keep the old name, since an error leaves open what it means there. */
    left?: string[];
}

/** Documents that are checked together. The names of a state are also those of its axioms, which are read once. */
interface Group { ontology: string; axioms: AxiomDocument[]; state?: StateDocument }
export interface Reading extends Group { model: Vocabulary; names: NamedPlace[]; diagnostics: StateDiagnostic[]; imported: string[]; insight?: Insight; incomplete?: string }

// A structural rebuild replaces ontology units. Weak keys release the old ASTs,
// while the bounded entries keep repeated hovers from retaining every edit.
const readingCache = new WeakMap<OntologyUnit, Map<string, Promise<Reading>>>();

export const key = ({ source, line, column }: Place) => [line, column, source].join(' ');
const range = ({ line, column }: Place, length: number): Range =>
    ({ start: { line: line - 1, character: column - 1 }, end: { line: line - 1, character: column - 1 + length } });
const isState = (source: string) => source.endsWith('.state');
const shown = ({ source, line }: Place) => `${decodeURIComponent(source.slice(source.lastIndexOf('/') + 1))}:${line}`;

function groups({ documents, selections }: StandaloneFiles): Group[] {
    const listed = (selection?: AxiomSelection) => documents.filter(d => selection?.files.includes(d.source));
    const together = selections.selected.map(selection => ({ ontology: selection.ontology, axioms: listed(selection) }));
    const alone = documents.flatMap((document): Group[] => {
        if (isState(document.source)) return statesOf(document).flatMap(state => state.ontology ? [{ ontology: state.ontology, axioms: listed(selectionFor(selections, document.source, state.ontology)), state }] : []);
        const ontology = standaloneOntology(document.text);
        return !ontology || selectionFor(selections, document.source, ontology) ? [] : [{ ontology, axioms: [document] }];
    });
    return [...together.filter(g => g.axioms.length), ...alone];
}

/** Whether a group is what one reads to know what a position of a document means. Of a file of states, that is the state around it. */
function isAbout(group: Group, { uri, position: { line, character }, documents }: StandaloneName): boolean {
    const { state } = group, document = documents.find(d => d.source === uri);
    if (!state?.isOneOfSeveral || state.source !== uri || !document) return own(group).some(d => d.source === uri);
    const { at } = stateAt(statesOf(document), { line: line + 1, column: character + 1 });
    return at.line === state.at.line && at.column === state.at.column;
}

const own = ({ axioms, state }: Group) => state ? [state] : axioms;

export function declarationOf(document: LangiumDocument, node: AstNode): Place {
    const name = GrammarUtils.findNodeForProperty(node.$cstNode, isImport(node) ? 'alias' : 'name') ?? node.$cstNode!;
    return { source: document.uri.toString(), line: name.range.start.line + 1, column: name.range.start.character + 1 };
}

/** What the names of a group refer to. A static check says so, in whatever it can read. */
async function read(model: Vocabulary, group: Group, all: readonly AxiomDocument[], insight?: Insight): Promise<Reading> {
    const unsaved = new Map(all.map(d => [d.source, d.text]));
    const dependencies = importedAxioms(model, unsaved).map(({ unit, documents, problem }) => [unit.id, documents, problem]);
    const key = JSON.stringify([group, all, dependencies, !!insight]);
    let cached = readingCache.get(model.root);
    if (!cached) readingCache.set(model.root, cached = new Map());
    const previous = cached.get(key);
    if (previous) return previous;
    const pending = readFresh(model, group, all, insight);
    cached.set(key, pending);
    if (cached.size > 16) cached.delete(cached.keys().next().value!);
    try {
        const reading = await pending;
        if (reading.incomplete && cached.get(key) === pending) cached.delete(key);
        return reading;
    } catch (error) {
        if (cached.get(key) === pending) cached.delete(key);
        throw error;
    }
}

async function readFresh(model: Vocabulary, group: Group, all: readonly AxiomDocument[], insight?: Insight): Promise<Reading> {
    const root = model.root.root!, names: NamedPlace[] = [];
    const { diagnostics, imported = [], incomplete } = await checkStandalone(model, group.axioms, group.state?.text,
        { names, insight, bases: group.state?.bases, unsaved: new Map(all.map(d => [d.source, d.text])), budget: { milliseconds: 100 } });
    const uri = (source: string) => source === 'ontology' ? root.uri.toString() : source === 'state' ? group.state!.source
        : /^\w+:\/\//.test(source) ? source : URI.file(source).toString();
    const located = <T extends Place>(place: T): T => ({ ...place, source: uri(place.source) });
    const documents = own(group), sources = new Set(documents.map(d => d.source));
    const headers = documents.flatMap(({ source, text }) => {
        const tokens = tokenize(source, text), header = standaloneHeader(tokens), base = group.state?.base;
        return base ? [{ ...tokens[1], targets: [tokens[1]] }, { ...base.at, targets: [base.title] }]
            : header ? [{ ...tokens[1], targets: [tokens[1]] }, { ...header, targets: [declarationOf(root, model.root.declaration!)] }] : [];
    });
    if (insight) {
        insight.inferred = insight.inferred.map(located);
        insight.retained = insight.retained.map(located);
        insight.stated = insight.stated.map(s => relocated(s, located));
        insight.classified = insight.classified.map(located);
    }
    return { ...group, model, imported, insight, incomplete, diagnostics: diagnostics.map(located), names: [...headers, ...names]
        .map(name => located({ ...name, targets: name.targets.map(located) })).filter(name => sources.has(name.source)) };
}

/** An ontology with an error has none. The structural editor reports what is wrong with it. */
function modelOf(workspace: PublicationWorkspace, root: LangiumDocument): Vocabulary | undefined {
    try {
        return linkedVocabulary(workspace, root);
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        return undefined;
    }
}

/** What an ontology says in its axioms and in those that its imports bring along. The check of its header reports a file that is missing. */
export async function readingOf(shared: LangiumSharedServices, { name, root, declaration }: OntologyUnit, unsaved: ReadonlyMap<string, string>): Promise<Reading | undefined> {
    const workspace = publicationWorkspace(shared), model = modelOf(workspace, root!);
    const axioms = [...new Set(declaration!.axioms)].flatMap(file => {
        try { return [workspace.axiomDocument(root!, file, unsaved)]; } catch { return []; }
    });
    return model && read(model, { ontology: name, axioms }, [...axioms, ...[...unsaved].map(([source, text]) => ({ source, text }))], new Insight());
}

/** The readings of every document, or of those that are read together with what is at a position of one. */
export async function readings(shared: LangiumSharedServices, files: StandaloneFiles, at?: StandaloneName, isDeep = false): Promise<Reading[]> {
    const workspace = publicationWorkspace(shared), models = new Map<string, Vocabulary | undefined>(), result: Reading[] = [];
    for (const group of groups(files)) {
        if (at && !isAbout(group, at)) continue;
        const { unit } = ontologyNamed(workspace, group.ontology, own(group)[0].source);
        if (!unit) continue;
        const root = unit.root!.uri.toString();
        if (!models.has(root)) models.set(root, modelOf(workspace, unit.root!));
        const model = models.get(root);
        if (model) result.push(await read(model, group, files.documents, isDeep ? new Insight() : undefined));
    }
    return result;
}

/** Retained relations and the variables whose domains can include former individuals. */
export async function axiomHighlights(shared: LangiumSharedServices, request: StandaloneName): Promise<AxiomHighlight[]> {
    if (!request.uri.endsWith('.axioms')) return [];
    const [reading] = await readings(shared, request, request, true);
    if (!reading?.insight) return [];
    const retained = new Map(reading.insight.retained.map(read => [key(read), read]));
    const former = new Set(reading.insight.inferred.filter(i => i.formerBinding).map(key));
    return reading.names.flatMap((name): AxiomHighlight[] => {
        if (name.source !== request.uri) return [];
        const read = retained.get(key(name));
        const kind = read?.name === name.text ? read.kind : name.targets.some(target => former.has(key(target))) ? 'variable' : undefined;
        return kind ? [{ kind, range: range(name, name.text.length) }] : [];
    });
}

/** The name at a position. An axiom that is quoted there is what the state refers to, and only the names in it can be renamed. */
export function nameAt(found: Reading[], uri: string, { line, character }: Position, isRenamed = false): NamedPlace | undefined {
    return found.flatMap(r => r.names).sort((a, b) => Number(!!b.isQuotation) - Number(!!a.isQuotation)).find(n => !(isRenamed && n.isQuotation) && n.source === uri && n.line === line + 1 &&
        n.column - 1 <= character && character <= n.column - 1 + n.text.length);
}

export class Declarations {
    readonly services: LangiumServices;

    constructor(readonly shared: LangiumSharedServices) {
        this.services = shared.ServiceRegistry.getServices(URI.parse('memory:///model.tonto')) as LangiumServices;
    }

    private document(uri: string): LangiumDocument | undefined {
        return this.shared.workspace.LangiumDocuments.getDocument(URI.parse(uri));
    }

    /** What a structural document refers to or declares at a position. */
    nodeAt(uri: string, position: Position): AstNode | undefined {
        const document = this.document(uri), root = document?.parseResult.value.$cstNode;
        const leaf = root && CstUtils.findDeclarationNodeAtOffset(root, document.textDocument.offsetAt(position), this.services.parser.GrammarConfig.nameRegexp);
        return leaf && (this.services.references.References.findDeclarations(leaf)[0] ?? (isImport(leaf.astNode) ? leaf.astNode : undefined));
    }

    placeAt(uri: string, position: Position): Place | undefined {
        const node = this.nodeAt(uri, position);
        return node && declarationOf(AstUtils.getDocument(node), node);
    }

    node({ source, line, column }: Place): AstNode | undefined {
        return this.nodeAt(source, { line: line - 1, character: column - 1 });
    }

    /** These places with every other one that declares the same attribute. */
    withRefinements(places: Map<string, Place>): Map<string, Place> {
        const result = new Map(places);
        for (const place of places.values()) {
            const node = isStructural(place) ? this.node(place) : undefined;
            if (!isAttribute(node)) continue;
            for (const other of declarationsOf(node, this.shared.workspace.LangiumDocuments.all)) {
                const at = declarationOf(AstUtils.getDocument(other), other);
                if (!result.has(key(at))) result.set(key(at), at);
            }
        }
        return result;
    }

    async references({ source, line, column }: Place, includeDeclaration: boolean): Promise<Location[]> {
        const document = this.document(source);
        const found = document && await this.services.lsp.ReferencesProvider?.findReferences(document, {
            textDocument: { uri: source }, position: { line: line - 1, character: column - 1 }, context: { includeDeclaration }
        });
        return found ?? [];
    }

    rename(place: Place, newName: string): WorkspaceEdit | undefined {
        const node = this.node(place);
        return node && (this.services.lsp.RenameProvider as TontoRenameProvider).renameTarget(node, newName)?.edit;
    }
}

export const isStructural = ({ source }: Place) => !/\.(axioms|state)$/.test(source);

/** Inverse declarations of one association can both name an end, which then has two places. */
function together(found: Reading[], targets: Place[]): Map<string, Place> {
    const result = new Map(targets.map(t => [key(t), t]));
    for (const name of found.flatMap(r => r.names)) {
        if (name.targets.some(t => result.has(key(t)))) for (const t of name.targets) result.set(key(t), t);
    }
    return result;
}

export async function standaloneReferences(shared: LangiumSharedServices, request: StandaloneName & { includeDeclaration?: boolean }): Promise<Location[]> {
    const { uri, position, includeDeclaration = false } = request, declarations = new Declarations(shared);
    const structural = isStructural({ source: uri, line: 0, column: 0 });
    const place = structural ? declarations.placeAt(uri, position) : undefined;
    if (structural && !place) return [];
    const found = await readings(shared, request), name = structural ? undefined : nameAt(found, uri, position, true);
    const targets = declarations.withRefinements(together(found, place ? [place] : name?.targets ?? []));
    const uses = found.flatMap(r => r.names).filter(n => n.targets.some(t => targets.has(key(t))) && (includeDeclaration || !targets.has(key(n))));
    // The editor asks for the references in the structural documents itself when the search begins there.
    const others = structural ? [] : await Promise.all([...targets.values()].filter(isStructural).map(t => declarations.references(t, includeDeclaration)));
    // Each declaration of one attribute has the others among its references.
    return [...new Map(others.flat().map(at => [JSON.stringify(at), at])).values(), ...uses.map(n => ({ uri: n.source, range: range(n, n.text.length) }))];
}

/** What the name at a position means. Several places can declare it. */
export async function standaloneMeaning(shared: LangiumSharedServices, request: StandaloneName): Promise<StandaloneMeaning[]> {
    const found = await readings(shared, request, request), name = nameAt(found, request.uri, request.position);
    const declarations = new Declarations(shared);
    if (!name) return namesakes(shared, request);
    return name.targets.flatMap(target => {
        const location = { uri: target.source, line: target.line - 1, character: target.column - 1 };
        if (!isStructural(target)) {
            const document = request.documents.find(d => d.source === target.source) ?? saved(target.source);
            return document ? [{ label: name.text, detail: `${name.isQuotation ? 'axiom' : kindOf(document, target)} ${name.text}`, location }] : [];
        }
        const node = declarations.node(target), model = found[0].model;
        const symbol = node && structuralSymbol(model, node);
        return symbol ? [{ label: symbol.label, detail: symbol.detail, documentation: symbol.documentation, location }] : [];
    });
}

/** Axioms that came with an import, which an editor does not send along. */
export function saved(source: string): AxiomDocument | undefined {
    const path = URI.parse(source).fsPath;
    return existsSync(path) ? { source, text: readFileSync(path, 'utf8') } : undefined;
}

/** Whatever has this name, for a statement or an ontology with an error. */
export function namesakes(shared: LangiumSharedServices, request: StandaloneName): StandaloneMeaning[] {
    const group = groups(request).find(g => isAbout(g, request)), document = request.documents.find(d => d.source === request.uri);
    const { line, character } = request.position;
    const word = document && tokenize('', document.text).find(t => t.line === line + 1 && t.column - 1 <= character && character <= t.column - 1 + t.text.length);
    if (!group || !word || !identifier.test(word.text)) return [];
    return standaloneSymbols(publicationWorkspace(shared), { ...group, document, offset: word.offset }, true).filter(s => s.label === word.text && s.location);
}

export function tokenAt({ source, text }: AxiomDocument, place: Place): { tokens: Token[]; index: number } {
    const tokens = tokenize(source, text);
    return { tokens, index: tokens.findIndex(t => t.line === place.line && t.column === place.column) };
}

/** What a name is that a document of axioms or a state declares. */
export function kindOf(document: AxiomDocument, place: Place): string {
    const { tokens, index } = tokenAt(document, place), before = tokens[index - 1]?.text ?? '';
    if (declares(tokens, index)) return 'individual';
    return ['let', 'individual', ...conditions, 'axioms', 'state'].includes(before) || Object.hasOwn(STEREOTYPES, before) ? before : 'variable';
}

/** An end that goes by its type changes with that, or gets a name of its own. */
const ofType = ({ text }: NamedPlace) => `"${text}" stands for an end without a name and comes from its type. Rename the type, or give the end a name in the ontology.`;
/** The name of a type as a state writes it for an end. */
const asEnd = (name: string) => name[0].toLowerCase() + name.slice(1);

/** The name that would be renamed, or why it cannot be. */
export async function standaloneRenameRange(shared: LangiumSharedServices, request: StandaloneName): Promise<{ range: Range; placeholder: string } | { problem: string }> {
    const found = await readings(shared, request, request), name = nameAt(found, request.uri, request.position, true);
    if (!name) return { problem: 'Nothing that can be renamed was found here. An error in this statement can be the reason.' };
    const problem = refusal(name);
    return problem ? { problem } : { range: range(name, name.text.length), placeholder: name.text };
}

const refusal = (name: NamedPlace) => name.isByType ? ofType(name) : refusalOf(name);
const refusalOf = ({ text, targets }: NamedPlace) => targets.length ? text === 'self' ? '"self" stands for the instance and has no other name.' : undefined
    : `"${text}" is built in and cannot be renamed.`;

/**
 * Rename a declaration with every use of its name in axioms and states. The
 * result is checked before it is offered: each name must still refer to what
 * it did before.
 */
export async function standaloneRename(shared: LangiumSharedServices, request: StandaloneName & { newName: string }): Promise<StandaloneRename> {
    const { uri, position, newName } = request, declarations = new Declarations(shared);
    const structural = isStructural({ source: uri, line: 0, column: 0 });
    const place = structural ? declarations.placeAt(uri, position) : undefined;
    if (structural && !place) return {};
    const found = await readings(shared, request), name = structural ? undefined : nameAt(found, uri, position, true);
    if (!structural && !name) return { problem: 'Nothing that can be renamed was found here. An error in this statement can be the reason.' };
    const refused = name && refusal(name);
    if (refused) return { problem: refused };
    const targets = declarations.withRefinements(together(found, place ? [place] : name!.targets)), changes: Record<string, TextEdit[]> = {};
    const uses = found.flatMap(r => r.names).filter(n => n.targets.some(t => targets.has(key(t))));
    if (structural && !uses.length) return {};
    if (!identifier.test(newName)) return { problem: `"${newName}" is no name. A name has letters, digits and underscores, and begins with a letter or an underscore.` };
    const add = (source: string, edit: TextEdit) => {
        const edits = changes[source] ??= [];
        if (!edits.some(e => JSON.stringify(e.range) === JSON.stringify(edit.range))) edits.push(edit);
    };
    for (const target of targets.values()) {
        if (!isStructural(target)) continue;
        const edit = declarations.rename(target, newName);
        if (!edit) return { problem: `The declaration in ${shown(target)} cannot be renamed.` };
        for (const [source, edits] of Object.entries(edit.changes ?? {})) for (const e of edits) add(source, e);
    }
    for (const use of uses) add(use.source, { range: range(use, use.text.length), newText: use.isByType ? asEnd(newName) : newName });
    const left = unreadable(found, request.documents, (uses.find(u => !u.isByType) ?? name ?? uses[0]).text, [...targets.values()]);
    if (left.length && !structural) {
        return { problem: `An error leaves open what "${uses[0].text}" means in ${left.join(', ')}. Repair it first.` };
    }
    const problem = await changed(found, request.documents, changes, newName);
    return problem ? { problem } : { edit: { changes }, ...left.length ? { left } : {} };
}

/** Where the name is written without a known meaning, which only an error can cause. */
function unreadable(found: Reading[], documents: AxiomDocument[], text: string, targets: Place[]): string[] {
    const [local] = targets.filter(t => !isStructural(t)), document = local && documents.find(d => d.source === local.source);
    // A variable is visible only within the statement that binds it.
    const isBound = document && ['variable', ...conditions, 'axioms', 'state'].includes(kindOf(document, local));
    const places = found.filter(r => r.diagnostics.length && targets.some(t => covers(r, t))).flatMap(reading => {
        const known = new Set(reading.names.map(key));
        return own(reading).flatMap(d => {
            const tokens = tokenize(d.source, d.text).slice(0, -1);
            const scope = !isBound ? undefined : d.source !== document.source ? { from: 0, to: 0 }
                : statements(isState(d.source) ? 'state' : 'axioms', tokens).found.find(s => s.from <= tokenAt(d, local).index && tokenAt(d, local).index < s.to);
            return tokens.filter((t, i) => t.text === text && !known.has(key(t)) && (!scope || scope.from <= i && i < scope.to));
        });
    });
    return [...new Set(places.map(shown))];
}

/** Whether a document could name something. */
function covers({ model, axioms, state, imported }: Reading, place: Place): boolean {
    const { source } = place;
    const structure = [...closureOf(model.root)].flatMap(u => [...u.root ? [u.root] : [], ...u.packages.map(p => AstUtils.getDocument(p))]);
    return axioms.some(a => a.source === source) || imported.includes(source) || structure.some(d => d.uri.toString() === source) ||
        // What one state declares, only those that start from it can name.
        !!state && state.source === source && [state.text, ...state.bases ?? []].some(text => tokenAt({ source, text }, place).index >= 0);
}

/** The first thing that some edits would change besides the name. */
async function changed(found: Reading[], documents: AxiomDocument[], changes: Record<string, TextEdit[]>, newName: string): Promise<string | undefined> {
    const moved = <T extends Place>(place: T): T => {
        const before = (changes[place.source] ?? []).filter(e => e.range.start.line === place.line - 1 && e.range.start.character < place.column - 1);
        const shift = before.reduce((sum, e) => sum + e.newText.length - (e.range.end.character - e.range.start.character), 0);
        return { ...place, column: place.column + shift };
    };
    const apply = (source: string, text: string) => TextDocument.applyEdits(TextDocument.create(source, '', 0, text), changes[source] ?? []);
    const renamed = (document: AxiomDocument): AxiomDocument => ({ ...document, text: apply(document.source, document.text) });
    /** A name can go by the edits of other states, which are not in the text of this one. */
    const stateAfter = (state: StateDocument): StateDocument => {
        const document = documents.find(d => d.source === state.source)!, index = statesOf(document).findIndex(({ at }) => at.line === state.at.line && at.column === state.at.column);
        return statesOf(renamed(document))[index];
    };
    const models = new Map<Vocabulary, Vocabulary>();
    const relinked = async (model: Vocabulary): Promise<Vocabulary> => {
        const units = [...closureOf(model.root)].flatMap(u => [...u.root ? [u.root] : [], ...u.packages.map(p => AstUtils.getDocument(p))]);
        const texts = new Map(units.filter(d => changes[d.uri.toString()]).map(d => [d.uri.toString(), apply(d.uri.toString(), d.textDocument.getText())]));
        if (!texts.size) return model;
        const root = model.root.root!;
        return link(texts.get(root.uri.toString()) ?? root.textDocument.getText(), root.uri.fsPath, { base: model, texts });
    };
    for (const reading of found) {
        try {
            if (!models.has(reading.model)) models.set(reading.model, await relinked(reading.model));
        } catch (error) {
            if (!(error instanceof StateError)) throw error;
            return `The name ${newName} causes an error in the ontology. ${error.message}`;
        }
        const model = models.get(reading.model)!;
        const edited = documents.filter(d => changes[d.source] && ([...reading.axioms, reading.state].some(own => own?.source === d.source) || reading.imported.includes(d.source)));
        if (model === reading.model && !edited.length) continue;
        const state = reading.state && stateAfter(reading.state), problem = state?.problems.find(({ code }) => !reading.state!.problems.some(d => d.code === code));
        if (problem) return `With the name ${newName}, there is an error in ${shown(problem)}. ${problem.message}`;
        const after = await read(model, { ontology: reading.ontology, axioms: reading.axioms.map(renamed), state }, documents.map(renamed));
        const known = new Set(reading.diagnostics.map(d => d.code + ' ' + key(moved(d))));
        const error = after.diagnostics.find(d => !known.has(d.code + ' ' + key(d)));
        if (error) return `With the name ${newName}, there is an error in ${shown(error)}. ${error.message}`;
        const names = new Map(after.names.map(n => [key(n), n]));
        const meaning = (targets: Place[]) => targets.map(key).sort().join();
        const other = reading.names.find(n => meaning(names.get(key(moved(n)))?.targets ?? []) !== meaning(n.targets.map(moved)));
        if (other) return `With the name ${newName}, "${other.text}" in ${shown(other)} refers to something else. Choose another name.`;
    }
    return undefined;
}
