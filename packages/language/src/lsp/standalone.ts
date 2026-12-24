import { AstUtils, GrammarUtils, URI, type AstNode } from 'langium';
import { docLinesAbove, parseDocLines } from '../documentation/doc-comment.js';
import { isClassDeclaration, isExternalRelation, type ClassDeclaration, type Relation } from '../generated/ast.js';
import type { PublicationWorkspace } from '../publication/workspace.js';
import { checkStandalone, type AxiomDocument, type StateResult } from '../state/evaluate.js';
import { linkedVocabulary, Vocabulary } from '../state/link.js';
import { fail, identifier, parseInput, StateError, tokenize, type Token } from '../state/syntax.js';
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

/** Complete even a half-written body. Only tokens before the requested
 * word determine the receiver, so the rest of the file need not parse. */
export function standaloneSymbols(workspace: PublicationWorkspace, request: StandaloneRequest & { offset: number }): StandaloneSymbol[] {
    const { document, offset } = request;
    const state = document.source.endsWith('.state');
    const tokens = tokenize(document.source, document.text);
    const before = tokens.filter(t => t.offset < offset && t.text);
    if (before.length === 3 && before[2].text === 'of') {
        return workspace.units.filter(u => u.declaration && u.root?.uri.scheme === 'file')
            .map(u => named(u.declaration!, u.name, 'ontology ' + u.name));
    }
    const symbols: StandaloneSymbol[] = words(state ? ['state', 'of', 'individual', 'instanceOf', 'specializes', 'subkind']
        : ['axioms', 'of', 'context', 'invariant', 'let', 'iff', 'some', 'no', 'all', 'one', 'self', 'in', 'and', 'or', 'not',
            'implies', 'else', 'unique', 'acyclic', 'disjoint', 'subsets'], 'Tonto keyword');
    let model: Vocabulary;
    try {
        model = new Vocabulary(target(workspace, request), workspace);
    } catch (error) {
        if (error instanceof StateError) return symbols;
        throw error;
    }
    const classes = new Map<string, ClassDeclaration>();
    const verbs = new Map<string, { left: string; right: string }>();
    const members: { owner: string; target: string; symbol: StandaloneSymbol }[] = [];
    const relation = (rel: Relation) => {
        const source = getRelationSource(rel);
        if (rel.name && source) {
            symbols.push(named(rel, model.key(rel), 'relation ' + model.key(source) + '.' + rel.name));
            if (rel.target?.ref) verbs.set(model.key(rel), { left: model.key(source), right: model.key(rel.target.ref) });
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
    const bindings = new Map<string, string>();
    const blocks: (string | undefined)[] = [];
    const qualifiedAt = (i: number) => {
        let name = tokens[i]?.text;
        for (let j = i + 1; tokens[j]?.text === '.'; j += 2) name += '.' + tokens[j + 1].text;
        return model.qualifications.get(name) ?? name;
    };
    const local = (t: Token, detail: string) => symbols.push({ label: t.text, detail,
        location: { uri: document.source, line: t.line - 1, character: t.column - 1 } });
    let blockOwner: string | undefined;
    let candidate: string | undefined;
    for (let i = 0; i < tokens.length - 1; i++) {
        const t = tokens[i], next = tokens[i + 1];
        if (['individual', 'let', 'subkind'].includes(t.text) && identifier.test(next.text)) {
            local(next, t.text + ' ' + next.text);
        }
        if (t.text === 'individual' && tokens[i + 2]?.text === 'instanceOf') bindings.set(next.text, qualifiedAt(i + 3));
        if (t.offset >= offset) continue;
        if (['context', 'instanceOf'].includes(t.text)) blockOwner = qualifiedAt(i + 1);
        if (t.text === '{') {
            blocks.push(blockOwner ?? blocks.at(-1));
            blockOwner = undefined;
        }
        if (t.text === '}') blocks.pop();
        if (!state && (['context', 'invariant', 'let', '}'].includes(t.text) || next.text === 'iff')) {
            bindings.clear();
            candidate = next.text === 'iff' && classes.has(t.text) ? t.text : undefined;
        }
        if (t.text === ':' && tokens[i - 1] && classes.has(qualifiedAt(i + 1))) {
            const variable = tokens[i - 1];
            bindings.set(variable.text, qualifiedAt(i + 1));
            local(variable, variable.text + ': ' + qualifiedAt(i + 1));
        }
        if (t.text === 'iff' && i >= 6) {
            const [verb, open, left, comma, right, close] = tokens.slice(i - 6, i);
            const ends = verbs.get(verb.text);
            if (ends && open.text === '(' && comma.text === ',' && close.text === ')') {
                bindings.set(left.text, ends.left);
                bindings.set(right.text, ends.right);
                local(left, left.text + ': ' + ends.left);
                local(right, right.text + ': ' + ends.right);
            }
        }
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
