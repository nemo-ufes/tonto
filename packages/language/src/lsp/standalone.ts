import { AstUtils, GrammarUtils, URI, type AstNode } from 'langium';
import { docLinesAbove, parseDocLines } from '../documentation/doc-comment.js';
import { isClassDeclaration, isExternalRelation, type ClassDeclaration, type Relation } from '../generated/ast.js';
import type { PublicationWorkspace } from '../publication/workspace.js';
import { checkStandalone, expressionScope, type AxiomDocument, type ExpressionScope, type StateResult } from '../state/evaluate.js';
import { linkedVocabulary, Vocabulary } from '../state/link.js';
import { parseInput, tokenize, type Token } from '../state/parse.js';
import { fail, identifier, StateError } from '../state/syntax.js';
import { collectAncestors } from '../utils/generalizations.js';
import { getEndOwner, getEndType, getNamedEnds, getRelationSource } from '../utils/relations.js';
import { authoredOntologies } from './ontology-actions.js';

export interface StandaloneRequest {
    document: AxiomDocument;
    /** Supplied only for an explicitly selected axiom file. */
    ontology?: string;
    axioms?: AxiomDocument[];
    evaluate?: boolean;
}

export interface StandaloneSymbol {
    label: string;
    detail: string;
    documentation?: string;
    location?: { uri: string; line: number; character: number };
}

function target(workspace: PublicationWorkspace, { document, ontology }: StandaloneRequest) {
    const state = document.source.endsWith('.state');
    const tokens = tokenize(document.source, document.text);
    const header = standaloneHeader(tokens);
    if (!header && (state || !ontology)) {
        // Preserve the parser's precise location for an unfinished header.
        parseInput(state ? 'state' : 'axioms', document.text, document.source);
        fail(tokens[0], 'axioms-without-ontology', 'Name the ontology with "axioms … of …" or select this file for an ontology.');
    }
    const name = ontology ?? header!.text;
    const roots = authoredOntologies(workspace).filter(o => o.name === name);
    if (roots.length !== 1) fail(header ?? tokens[0], roots.length ? 'ambiguous-ontology' : 'unknown-ontology',
        roots.length ? 'Several ontology files declare ' + name + '. Open a workspace with one declaration.'
            : 'No ontology file declares ' + name + ' in this workspace.');
    return workspace.units.find(u => u.root?.uri.toString() === roots[0].uri)!;
}

function standaloneHeader(tokens: Token[]) {
    return tokens.length >= 4 && ['state', 'axioms'].includes(tokens[0].text) && identifier.test(tokens[1].text) &&
        tokens[2].text === 'of' && identifier.test(tokens[3].text) ? tokens[3] : undefined;
}

export function standaloneOntology(text: string): string | undefined {
    return standaloneHeader(tokenize('', text))?.text;
}

/** The caller holds the read lock. Never add a standalone buffer to the
 * structural index, where a local declaration would affect other states. */
export async function validateStandalone(workspace: PublicationWorkspace, request: StandaloneRequest): Promise<StateResult> {
    const { document, evaluate } = request;
    try {
        const root = target(workspace, request).root!;
        const model = linkedVocabulary(workspace, root);
        const state = document.source.endsWith('.state');
        const axioms = (request.axioms ?? []).filter(a => a.source !== document.source);
        if (!state) axioms.unshift(document);
        const result = await checkStandalone(model, axioms, state ? document.text : undefined, evaluate);
        for (const d of [...result.diagnostics, ...result.warnings ?? []]) {
            if (d.source === 'ontology') d.source = root.uri.toString();
            else if (d.source === 'state') d.source = document.source;
            else if (!/^\w+:\/\//.test(d.source)) d.source = URI.file(d.source).toString();
        }
        return result;
    } catch (error) {
        if (!(error instanceof StateError)) throw error;
        const d = error.diagnostic;
        if (d.source !== document.source) {
            // The structural editor already reports the failing declaration.
            return { diagnostics: [{ source: document.source, line: 1, column: 1, code: 'invalid-ontology',
                message: 'Resolve the structural error before checking this document. ' + d.message }], answers: [] };
        }
        return { diagnostics: [d], answers: [] };
    }
}

function named(node: AstNode, label: string, detail: string): StandaloneSymbol {
    const name = GrammarUtils.findNodeForProperty(node.$cstNode, 'name') ?? node.$cstNode;
    const location = name && { uri: AstUtils.getDocument(node).uri.toString(), ...name.range.start };
    return { label, detail, location, documentation: parseDocLines(docLinesAbove(node)).text };
}

const steps = ['instances', 'types', 'subtypes', 'supertypes'];
const words = (names: string[], detail: string) => names.map(label => ({ label, detail }));

/** Prefer the whole formula. In particular, a guard on the right of
 * an implication can narrow a variable in the antecedent. While typing,
 * complete just the missing name and any unmatched delimiters. */
function scopeAtCursor(model: Vocabulary, document: AxiomDocument, others: AxiomDocument[], before: Token[], offset: number): ExpressionScope | undefined {
    const { source, text } = document;
    const read = (source: string, text: string) => {
        try {
            return parseInput('axioms', text, source, model.qualifications);
        } catch (error) {
            if (error instanceof StateError) return undefined;
            throw error;
        }
    };
    const named = others.flatMap(o => read(o.source, o.text) ?? []);
    const prefix = text.slice(0, offset);
    const cursor = tokenize(source, prefix).at(-1)!;
    const closers: string[] = [];
    for (const t of before) {
        if (t.text === '(') closers.push(')');
        else if (t.text === '{') closers.push('}');
        else if (t.text === '[') closers.push(']');
        else if (t.text === closers.at(-1)) closers.pop();
    }
    const probe = prefix + '_cursor';
    for (const input of new Set([text, probe + text.slice(offset), probe + closers.reverse().join('')])) {
        const parsed = read(source, input);
        const scope = parsed && expressionScope(model, parsed, named, cursor);
        if (scope) return scope;
    }
    return undefined;
}

export function standaloneSymbols(workspace: PublicationWorkspace, request: StandaloneRequest & { offset: number }): StandaloneSymbol[] {
    const { document, offset } = request;
    const state = document.source.endsWith('.state');
    const others = (request.axioms ?? []).filter(a => a.source !== document.source);
    const tokens = tokenize(document.source, document.text);
    const before = tokens.filter(t => t.offset < offset && t.text);
    if (before.length === 3 && before[2].text === 'of') {
        return workspace.units.filter(u => u.declaration && u.root?.uri.scheme === 'file')
            .map(u => named(u.declaration!, u.name, 'ontology ' + u.name));
    }
    const symbols: StandaloneSymbol[] = words(['of', 'individual', 'instanceOf', ...state ? ['state', 'specializes', 'subkind'] : ['axioms', 'context', 'invariant', 'let', 'iff', 'some', 'no', 'all', 'one', 'self', 'in', 'and', 'or', 'not',
            'implies', 'else', 'unique', 'acyclic', 'disjoint', 'subsets']], 'Tonto keyword');
    let model: Vocabulary;
    let scope: ExpressionScope | undefined;
    try {
        const root = target(workspace, request);
        // A broken structural document can still offer its declarations.
        try {
            model = linkedVocabulary(workspace, root.root!);
            if (!state) scope = scopeAtCursor(model, document, others, before, offset);
        } catch (error) {
            if (!(error instanceof StateError)) throw error;
            model = new Vocabulary(root, workspace);
        }
    } catch (error) {
        if (error instanceof StateError) return symbols;
        throw error;
    }
    const classes = new Map<string, ClassDeclaration>();
    const members: { owner: string; target: string; symbol: StandaloneSymbol }[] = [];
    const relation = (rel: Relation) => {
        const source = getRelationSource(rel);
        if (rel.name && source) {
            symbols.push(named(rel, model.key(rel), 'relation ' + model.key(source) + '.' + rel.name));
        }
        for (const { node, name } of getNamedEnds(rel)) {
            const owner = getEndOwner(node), target = getEndType(node);
            if (owner && target) members.push({ owner: model.key(owner), target: model.key(target),
                symbol: named(node, name, model.key(owner) + '.' + name + ' → ' + model.key(target)) });
        }
    };
    for (const pkg of model.packages) for (const d of pkg.declarations) {
        if (isClassDeclaration(d)) {
            const key = model.key(d);
            if (key.includes('::')) continue;
            classes.set(key, d);
            symbols.push(named(d, key, d.stereotype + ' ' + key));
            for (const attr of d.attributes) members.push({ owner: key, target: attr.type.$refText,
                symbol: named(attr, attr.name, key + '.' + attr.name + ': ' + attr.type.$refText) });
            d.relations.forEach(relation);
        } else if (isExternalRelation(d) && !model.key(d).includes('::')) relation(d);
    }
    // Every axiom can name the individuals of every document of axioms, and a
    // state can name them too. A state's own names stay within it.
    const bindings = new Map<string, string>();
    const qualifiedAt = (tokens: Token[], i: number) => {
        let name = tokens[i]?.text;
        for (let j = i + 1; tokens[j]?.text === '.'; j += 2) name += '.' + tokens[j + 1].text;
        return model.qualifications.get(name) ?? name;
    };
    for (const { source, text } of [document, ...others]) {
        const tokens = tokenize(source, text);
        for (const [i, { text: keyword }] of tokens.entries()) {
            const at = tokens[i + 1];
            if (!at || !identifier.test(at.text) || at.text === 'iff' || ['.', '@'].includes(tokens[i - 1]?.text)) continue;
            if (keyword !== 'individual' && !(state && source === document.source && keyword === 'subkind')) continue;
            symbols.push({ label: at.text, detail: keyword + ' ' + at.text, location: { uri: source, line: at.line - 1, character: at.column - 1 } });
            if (tokens[i + 2]?.text === 'instanceOf') bindings.set(at.text, qualifiedAt(tokens, i + 3));
        }
    }
    if (scope) {
        const available = members.filter(m => scope.members.some(slot => slot.owner === m.owner && slot.name === m.symbol.label));
        const candidates = [...words(scope.steps, 'Built-in navigation'), ...available.map(m => m.symbol)];
        if (before.at(-1)?.text === '.') return candidates;
        const locals: StandaloneSymbol[] = [];
        for (const [name, site] of scope.locals) {
            const index = tokens.findIndex(t => t.line === site.line && t.column === site.column);
            if (index < 0) continue;
            const helper = tokens[index].text === 'let' && tokens[index + 1]?.text === name;
            const at = tokens[helper ? index + 1 : index];
            locals.push({ label: name, detail: (helper ? 'let ' : 'variable ') + name,
                location: { uri: document.source, line: at.line - 1, character: at.column - 1 } });
        }
        const visible = [...symbols, ...words([...model.namespaces], 'Qualifier'), ...candidates];
        return [...locals, ...visible.filter(s => !scope.locals.has(s.label))];
    }

    // Facts, declarations and unfinished headers have no expression scope.
    const blocks: (string | undefined)[] = [];
    let blockOwner: string | undefined;
    let candidate: string | undefined;
    for (let i = 0; i < tokens.length - 1; i++) {
        const t = tokens[i], next = tokens[i + 1];
        if (t.offset >= offset) continue;
        if (['context', 'instanceOf'].includes(t.text)) blockOwner = qualifiedAt(tokens, i + 1);
        if (t.text === '{') {
            blocks.push(blockOwner ?? blocks.at(-1));
            blockOwner = undefined;
        }
        if (t.text === '}') blocks.pop();
        if (!state && next.text === 'iff') candidate = classes.has(t.text) ? t.text : undefined;
    }
    const context = blocks.at(-1) ?? candidate;
    const of = (type: string) => {
        const cls = classes.get(type);
        const owners = new Set([type, ...cls ? [...collectAncestors(cls)].map(c => model.key(c)) : []]);
        return members.filter(m => owners.has(m.owner));
    };
    if (before.at(-1)?.text === '.') {
        const path: string[] = [];
        for (let i = before.length - 2; i >= 0 && identifier.test(before[i].text); i -= 2) {
            path.unshift(before[i].text);
            if (before[i - 1]?.text !== '.') break;
        }
        const first = path.shift() ?? '';
        const prefix = [first, ...path].join('.') + '.';
        const qualified = symbols.filter(s => s.label.startsWith(prefix)).map(s => ({ ...s, label: s.label.slice(prefix.length) }));
        for (const [key, name] of model.qualifications) {
            const symbol = symbols.find(s => s.label === name);
            if (key.startsWith(prefix) && symbol) qualified.push({ ...symbol, label: key.slice(prefix.length) });
        }
        if (qualified.length) return [...new Map(qualified.map(s => [s.label, s])).values()];
        let type = first === 'self' ? context : bindings.get(first) ?? (classes.has(first) ? first : undefined);
        if (model.namespaces.has(first)) {
            let key = first;
            while (path.length && !type) {
                key += '.' + path.shift();
                type = model.qualifications.get(key);
            }
        }
        if (!type && context) type = of(context).find(m => m.symbol.label === first)?.target;
        for (const step of path) {
            if (step !== 'instances') type = type && of(type).find(m => m.symbol.label === step)?.target;
        }
        return [...words(steps, 'Built-in navigation'), ...(type ? of(type) : []).map(m => m.symbol)];
    }
    return [...symbols, ...words([...model.namespaces], 'Qualifier'), ...(context ? of(context) : members).map(m => m.symbol)];
}
