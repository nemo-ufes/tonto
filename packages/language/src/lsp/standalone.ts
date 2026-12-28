import { AstUtils, GrammarUtils, URI, type AstNode } from 'langium';
import { docLinesAbove, parseDocLines } from '../documentation/doc-comment.js';
import { isAttribute, isClassDeclaration, isDatatype, isEnumeration, isEnumLiteral, isImport, isOntology, isPackage, isRelation,
    isRelationEndMetaAttributes, type ClassDeclaration, type Datatype } from '../generated/ast.js';
import type { PublicationWorkspace } from '../publication/workspace.js';
import { checkStandalone, type AxiomDocument, type Settling, type StateResult } from '../state/evaluate.js';
import type { Unsaved } from '../state/imports.js';
import type { EvaluationBudget } from '../state/work.js';
import { linkedVocabulary, type Vocabulary } from '../state/link.js';
import { pageOf, parseInput, tokenize, type Token } from '../state/parse.js';
import { change, insert, nearest, together } from '../state/repairs.js';
import { rootOf } from '../state/selection.js';
import { statesOf, type StateDocument } from '../state/states.js';
import { fail, identifier, StateError, type Repair, type StateDiagnostic } from '../state/syntax.js';
import { getEndOwner, getEndType, getRelationSource } from '../utils/relations.js';
import { authoredOntologies } from './ontology-actions.js';

export interface StandaloneRequest {
    /** A document of axioms, or one of the states of a file. */
    document: AxiomDocument & Partial<StateDocument>;
    /** Supplied only for a document of axioms that is listed for an ontology. */
    ontology?: string;
    axioms?: AxiomDocument[];
    /** Whether to answer queries about the state too. What it violates is an error in any case. */
    evaluate?: boolean;
    /** Asked of a state that is evaluated. */
    queries?: readonly string[];
    /** What an editor has not saved of the axioms that an import can bring along. */
    unsaved?: AxiomDocument[];
}

export const unsavedOf = ({ unsaved = [] }: Pick<StandaloneRequest, 'unsaved'>): Unsaved => new Map(unsaved.map(d => [d.source, d.text]));

/** What a proposal is, for the sign in front of it. */
export type SymbolKind = 'keyword' | 'qualifier' | 'ontology' | 'state' | 'class' | 'datatype' | 'enumeration' | 'literal' | 'relation' | 'attribute' | 'end' |
    'individual' | 'variable' | 'let' | 'invariant' | 'step' | 'rule';

/** What a name means, for whoever points at it. */
export interface StandaloneMeaning {
    label: string;
    detail: string;
    documentation?: string;
    location?: { uri: string; line: number; character: number };
}

export interface StandaloneSymbol extends StandaloneMeaning {
    kind: SymbolKind;
    /** Proposals of a lower rank come first. */
    rank?: number;
    nameEnd?: {
        edit: import('../state/syntax.js').Edit;
        declaration: string;
        offset: number;
    };
}

/** The one ontology of a name that the workspace of a document declares. A folder can hold several workspaces. */
export function ontologyNamed(workspace: PublicationWorkspace, name: string, source: string) {
    const roots = workspace.workspaceRoots.map(root => URI.file(root).toString()), root = rootOf(roots, source);
    const all = authoredOntologies(workspace).filter(o => o.name === name), own = all.filter(o => rootOf(roots, o.uri) === root);
    // A draft that a session holds is in no workspace, and is there for each of them.
    const declared = own.length ? own : all.filter(o => !root || !rootOf(roots, o.uri));
    const units = declared.map(o => workspace.units.find(u => u.root?.uri.toString() === o.uri)!);
    return { count: declared.length, unit: units.length === 1 ? units[0] : undefined, files: units.map(unit => workspace.pathInWorkspace(unit.root!)).sort() };
}

export function target(workspace: PublicationWorkspace, { document, ontology }: StandaloneRequest) {
    const state = document.source.endsWith('.state');
    // A state that starts from another one is about the ontology of that one.
    const text = document.bases?.[0] ?? document.text, tokens = tokenize(document.source, text);
    const header = standaloneHeader(tokens);
    if (!header && (state || !ontology)) {
        // Preserve the parser's precise location for an unfinished header.
        parseInput(state ? 'state' : 'axioms', text, document.source);
        const own = ontologiesBeside(workspace, document.source).slice(0, 5), title = titleOf(document.source);
        fail(tokens[0], 'axioms-without-ontology', 'Name the ontology with "axioms … of …", or list this file in the ontology header.',
            { remedy: together(...own.map(name => insert(tokens[0], `axioms ${title} of ${name}\n\n`, `Write "axioms ${title} of ${name}"`))) });
    }
    const name = ontology ?? header!.text;
    const { count, unit, files } = ontologyNamed(workspace, name, document.source);
    if (!count && header && document.others?.includes(name)) {
        fail(header, 'unknown-ontology', `${name} is a state of this file, and after "of" comes the name of an ontology. Write "state ${tokens[1].text} like ${name}" to start from it.`,
            { remedy: change(tokens[2], ['like']) });
    }
    return unit ?? fail(header ?? tokens[0], count ? 'ambiguous-ontology' : 'unknown-ontology',
        count ? `Several ontology files declare ${name}: ${files.length > 3 ? `${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : `${files.slice(0, -1).join(', ')} and ${files.at(-1)}`}. Give them distinct names, or put a tonto.json in the folder of one of them to make it a workspace of its own.`
            : 'No ontology file declares ' + name + ' in this workspace.', { remedy: header && !count ? change(header, similarOntologies(name, ontologiesBeside(workspace, document.source))) : undefined });
}

/** The ontologies that a document can be about, by their names. */
function ontologiesBeside(workspace: PublicationWorkspace, source: string): string[] {
    const roots = workspace.workspaceRoots.map(root => URI.file(root).toString()), root = rootOf(roots, source);
    return [...new Set(authoredOntologies(workspace).filter(o => rootOf(roots, o.uri) === root).map(o => o.name))];
}

/** Where there is only one ontology, a document is about that one, however its header calls it. */
const similarOntologies = (name: string, own: string[]) => own.length === 1 ? own : nearest(name, own);

/** What to call a document of axioms: its file name, as far as that is a name. */
function titleOf(source: string): string {
    const name = decodeURIComponent(source.split(/[\\/]/).at(-1)!).replace(/\.axioms$/, '').replace(/[^\p{L}\p{N}_]+/gu, '_');
    return identifier.test(name) ? name : 'rules';
}

export function standaloneHeader(tokens: Token[]) {
    return tokens.length >= 4 && ['state', 'axioms'].includes(tokens[0].text) && identifier.test(tokens[1].text) &&
        tokens[2].text === 'of' && identifier.test(tokens[3].text) ? tokens[3] : undefined;
}

/** The ontology that a document of axioms is about, or the first one that a file of states names. */
export function standaloneOntology(text: string): string | undefined {
    const tokens = tokenize('', text);
    return standaloneHeader(tokens)?.text ?? (tokens.some(t => t.text === 'state') ? statesOf({ source: '', text }).find(state => state.ontology)?.ontology : undefined);
}

/** The caller holds the read lock. Never add a standalone buffer to the
 * structural index, where a local declaration would affect other states. */
export async function validateStandalone(workspace: PublicationWorkspace, given: StandaloneRequest, budget?: EvaluationBudget, settling?: Settling, unsaid?: string[]): Promise<StateResult> {
    const state = given.document.source.endsWith('.state'), request = state && !given.document.problems ? { ...given, document: statesOf(given.document)[0] } : given;
    const { document, evaluate, queries } = request, { problems = [], bases } = document;
    if (problems.length && !bases) return { diagnostics: [...problems], answers: [] };
    try {
        const root = target(workspace, request).root!;
        const model = linkedVocabulary(workspace, root);
        const axioms = (request.axioms ?? []).filter(a => a.source !== document.source);
        if (!state) axioms.unshift(document);
        const result = await checkStandalone(model, axioms, state ? document.text : undefined, { evaluate, queries, bases, unsaved: unsavedOf(request), budget, settling, unsaid });
        const located = (source: string) => source === 'ontology' ? root.uri.toString() : source === 'state' ? document.source
            : /^(\w+:\/\/|query \d+$)/.test(source) ? source : URI.file(source).toString();
        if (settling?.settled) {
            const { settled, settled: { nameOf } } = settling;
            settled.nameOf = source => located(nameOf(source));
        }
        for (const one of [...result.independences ?? [], ...result.refuted ?? []]) one.source = located(one.source);
        for (const d of [...result.diagnostics, ...result.warnings ?? [], ...result.information ?? [], ...result.hints ?? [], ...result.expected ?? []]) {
            d.source = located(d.source);
            for (const edit of d.repairs?.flatMap(r => r.edits) ?? []) edit.source = located(edit.source);
            // Nobody can change what was retrieved.
            d.repairs = d.repairs?.filter(r => !r.edits.some(e => /^https?:/.test(e.source)));
            if (!d.repairs?.length) delete d.repairs;
        }
        return problems.length ? { ...result, diagnostics: [...problems, ...result.diagnostics] } : result;
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        // What keeps a state from being checked can be in the header of the one that it starts from.
        const d = error.diagnostic, read = { ...document, text: bases?.[0] ?? document.text };
        if (d.source !== document.source) {
            const { line, column } = state ? tokenize('', read.text)[0] : { line: 1, column: 1 };
            // The structural editor already reports the failing declaration.
            return { diagnostics: [{ source: document.source, line, column, code: 'invalid-ontology',
                message: 'Resolve the structural error before checking this document. ' + d.message }], answers: [] };
        }
        return { diagnostics: [repaired(d, read, state ? 'state' : 'axioms')], answers: [] };
    }
}

/** An error that kept a document from being checked, with its repairs. */
function repaired({ remedy, ...d }: StateDiagnostic, { source, text }: AxiomDocument, format: 'axioms' | 'state'): StateDiagnostic {
    const repairs: Repair[] = remedy?.(new Map([[source, pageOf(source, text, format)]])) ?? [];
    return { ...d, ...repairs.length ? { repairs } : {} };
}

export function named(node: AstNode, kind: SymbolKind, label: string, detail: string): StandaloneSymbol {
    const name = GrammarUtils.findNodeForProperty(node.$cstNode, isImport(node) ? 'alias' : 'name') ?? node.$cstNode;
    const location = name && { uri: AstUtils.getDocument(node).uri.toString(), ...name.range.start };
    return { label, kind, detail, location, documentation: parseDocLines(docLinesAbove(node)).text };
}

/** A declaration as axioms name it, with what it is. */
export function structuralSymbol(model: Vocabulary, node: AstNode): StandaloneSymbol | undefined {
    if (isClassDeclaration(node)) return named(node, 'class', model.key(node), node.stereotype + ' ' + model.key(node));
    if (isDatatype(node)) return named(node, 'datatype', model.key(node), 'datatype ' + model.key(node));
    if (isEnumeration(node)) return named(node, 'enumeration', model.key(node), 'enum ' + model.key(node));
    if (isEnumLiteral(node)) return named(node, 'literal', node.name, model.key(node.$container) + '.' + node.name);
    if (isAttribute(node)) {
        return named(node, 'attribute', node.name, model.key(node.$container as ClassDeclaration | Datatype) + '.' + node.name + ': ' + node.type.$refText);
    }
    if (isRelation(node)) {
        const source = getRelationSource(node);
        return node.name && source ? named(node, 'relation', model.key(node), 'relation ' + model.key(source) + '.' + node.name) : undefined;
    }
    if (isRelationEndMetaAttributes(node) && node.name) {
        const owner = getEndOwner(node), target = getEndType(node);
        return owner && target ? named(node, 'end', node.name, model.key(owner) + '.' + node.name + ' → ' + model.key(target)) : undefined;
    }
    if (isOntology(node) || isPackage(node) && node.name) return named(node, isOntology(node) ? 'ontology' : 'qualifier', node.name!, node.$type.toLowerCase() + ' ' + node.name);
    if (isImport(node) && node.alias) return named(node, 'qualifier', node.alias, 'import ' + node.alias);
    return undefined;
}
