import { AstUtils, GrammarUtils, URI, type AstNode } from 'langium';
import { docLinesAbove, parseDocLines } from '../documentation/doc-comment.js';
import { isAttribute, isClassDeclaration, isDatatype, isEnumeration, isEnumLiteral, isExternalRelation, isImport, isOntology, isPackage, isRelation,
    isRelationEndMetaAttributes, type Attribute, type ClassDeclaration, type Datatype, type Relation } from '../generated/ast.js';
import { ownerOf, type PublicationWorkspace } from '../publication/workspace.js';
import { checkStandalone, expressionScope, type AxiomDocument, type ExpressionScope, type StateResult } from '../state/evaluate.js';
import { VIOLATIONS } from '../state/expectations.js';
import { importedAxioms, importedNames, qualificationsOf, readImported, type ImportedAxioms, type Unsaved } from '../state/imports.js';
import { linkedVocabulary, Vocabulary } from '../state/link.js';
import { parseInput, tokenize, type Token } from '../state/parse.js';
import { rootOf } from '../state/selection.js';
import { fail, identifier, StateError, type Input, type Name } from '../state/syntax.js';
import { collectAncestors } from '../utils/generalizations.js';
import { getEndOwner, getEndType, getNamedEnds, getRelationSource } from '../utils/relations.js';
import { STEREOTYPES, SUGGESTED_CLASS_STEREOTYPES } from '../validation/stereotype-model.js';
import { authoredOntologies } from './ontology-actions.js';

export interface StandaloneRequest {
    document: AxiomDocument;
    /** Supplied only for a document of axioms that is listed for an ontology. */
    ontology?: string;
    axioms?: AxiomDocument[];
    /** A state that says what it expects is evaluated even without this. */
    evaluate?: boolean;
    /** Asked of a state that is evaluated. */
    queries?: readonly string[];
    /** What an editor has not saved of the settings and axioms that an import can bring along. */
    unsaved?: AxiomDocument[];
}

export const unsavedOf = ({ unsaved = [] }: Pick<StandaloneRequest, 'unsaved'>): Unsaved => new Map(unsaved.map(d => [d.source, d.text]));

export interface StandaloneSymbol {
    label: string;
    detail: string;
    documentation?: string;
    location?: { uri: string; line: number; character: number };
}

/** The one ontology of a name that the workspace of a document declares. A folder can hold several workspaces. */
export function ontologyNamed(workspace: PublicationWorkspace, name: string, source: string) {
    const roots = workspace.workspaceRoots.map(root => URI.file(root).toString()), root = rootOf(roots, source);
    const all = authoredOntologies(workspace).filter(o => o.name === name), own = all.filter(o => rootOf(roots, o.uri) === root);
    // A draft that a session holds is in no workspace, and is there for each of them.
    const declared = own.length ? own : all.filter(o => !root || !rootOf(roots, o.uri));
    return { count: declared.length, unit: declared.length === 1 ? workspace.units.find(u => u.root?.uri.toString() === declared[0].uri) : undefined };
}

export function target(workspace: PublicationWorkspace, { document, ontology }: StandaloneRequest) {
    const state = document.source.endsWith('.state');
    const tokens = tokenize(document.source, document.text);
    const header = standaloneHeader(tokens);
    if (!header && (state || !ontology)) {
        // Preserve the parser's precise location for an unfinished header.
        parseInput(state ? 'state' : 'axioms', document.text, document.source);
        fail(tokens[0], 'axioms-without-ontology', 'Name the ontology with "axioms … of …", or list this file for an ontology in tonto.json.');
    }
    const name = ontology ?? header!.text;
    const { count, unit } = ontologyNamed(workspace, name, document.source);
    return unit ?? fail(header ?? tokens[0], count ? 'ambiguous-ontology' : 'unknown-ontology',
        count ? 'Several ontology files declare ' + name + '. Open a workspace with one declaration.'
            : 'No ontology file declares ' + name + ' in this workspace.');
}

export function standaloneHeader(tokens: Token[]) {
    return tokens.length >= 4 && ['state', 'axioms'].includes(tokens[0].text) && identifier.test(tokens[1].text) &&
        tokens[2].text === 'of' && identifier.test(tokens[3].text) ? tokens[3] : undefined;
}

export function standaloneOntology(text: string): string | undefined {
    return standaloneHeader(tokenize('', text))?.text;
}

/** The caller holds the read lock. Never add a standalone buffer to the
 * structural index, where a local declaration would affect other states. */
export async function validateStandalone(workspace: PublicationWorkspace, request: StandaloneRequest): Promise<StateResult> {
    const { document, evaluate, queries } = request;
    try {
        const root = target(workspace, request).root!;
        const model = linkedVocabulary(workspace, root);
        const state = document.source.endsWith('.state');
        const axioms = (request.axioms ?? []).filter(a => a.source !== document.source);
        if (!state) axioms.unshift(document);
        const result = await checkStandalone(model, axioms, state ? document.text : undefined, { evaluate, queries, unsaved: unsavedOf(request) });
        for (const d of [...result.diagnostics, ...result.warnings ?? [], ...result.information ?? [], ...result.hints ?? [], ...result.expected ?? []]) {
            if (d.source === 'ontology') d.source = root.uri.toString();
            else if (d.source === 'state') d.source = document.source;
            else if (!/^(\w+:\/\/|query \d+$)/.test(d.source)) d.source = URI.file(d.source).toString();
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

/** The datatype in front of a brace, as in `Address {`, if a name is there. */
function nameBefore(tokens: Token[], brace: number): string {
    let first = brace - 1;
    while (tokens[first - 1]?.text === '.') first -= 2;
    return first < 0 ? '' : tokens.slice(first, brace).map(t => t.text).join('');
}

function named(node: AstNode, label: string, detail: string): StandaloneSymbol {
    const name = GrammarUtils.findNodeForProperty(node.$cstNode, isImport(node) ? 'alias' : 'name') ?? node.$cstNode;
    const location = name && { uri: AstUtils.getDocument(node).uri.toString(), ...name.range.start };
    return { label, detail, location, documentation: parseDocLines(docLinesAbove(node)).text };
}

/** A declaration as axioms name it, with what it is. */
export function structuralSymbol(model: Vocabulary, node: AstNode): StandaloneSymbol | undefined {
    if (isClassDeclaration(node)) return named(node, model.key(node), node.stereotype + ' ' + model.key(node));
    if (isDatatype(node)) return named(node, model.key(node), 'datatype ' + model.key(node));
    if (isEnumeration(node)) return named(node, model.key(node), 'enum ' + model.key(node));
    if (isEnumLiteral(node)) return named(node, node.name, model.key(node.$container) + '.' + node.name);
    if (isAttribute(node)) {
        return named(node, node.name, model.key(node.$container as ClassDeclaration | Datatype) + '.' + node.name + ': ' + node.type.$refText);
    }
    if (isRelation(node)) {
        const source = getRelationSource(node);
        return node.name && source ? named(node, model.key(node), 'relation ' + model.key(source) + '.' + node.name) : undefined;
    }
    if (isRelationEndMetaAttributes(node) && node.name) {
        const owner = getEndOwner(node), target = getEndType(node);
        return owner && target ? named(node, node.name, model.key(owner) + '.' + node.name + ' → ' + model.key(target)) : undefined;
    }
    if (isOntology(node) || isPackage(node) && node.name) return named(node, node.name!, node.$type.toLowerCase() + ' ' + node.name);
    if (isImport(node) && node.alias) return named(node, node.alias, 'import ' + node.alias);
    return undefined;
}

const steps = ['instances', 'types', 'subtypes', 'supertypes'];
const words = (names: string[], detail: string) => names.map(label => ({ label, detail }));

/** Prefer the whole formula. In particular, a guard on the right of
 * an implication can narrow a variable in the antecedent. While typing,
 * complete just the missing name and any unmatched delimiters. */
function scopeAtCursor(model: Vocabulary, document: AxiomDocument, others: AxiomDocument[], imported: ImportedAxioms[], before: Token[], offset: number): ExpressionScope | undefined {
    const { source, text } = document, qualifications = qualificationsOf(model, imported);
    const read = (source: string, text: string) => {
        try {
            const isState = source.endsWith('.state');
            // Only this label gives the state its own names.
            return parseInput(isState ? 'state' : 'axioms', text, isState ? 'state' : source, qualifications);
        } catch (error) {
            if (error instanceof StateError) return undefined;
            throw error;
        }
    };
    const named = [...others.flatMap(o => read(o.source, o.text) ?? []), ...inTermsOf(model, imported, others)];
    const prefix = text.slice(0, offset);
    const cursor = tokenize(source, prefix).at(-1)!;
    // Facts have no expressions, and a state can have many of them.
    if (source.endsWith('.state') && !/\bexpect\s*:/.test(prefix)) return undefined;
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

/** Imported axioms with an error are reported elsewhere, and offer nothing here. */
function inTermsOf(model: Vocabulary, imported: ImportedAxioms[], own: AxiomDocument[]): Input[] {
    try {
        return readImported(model, imported, own);
    } catch (error) {
        if (error instanceof StateError) return [];
        throw error;
    }
}

/** Whether `expect violation of` still needs a name here. After a complete one, the next statement can begin. */
function needsViolation(before: Token[]): boolean {
    let i = before.length - 1;
    if (![',', '.', 'of'].includes(before[i]?.text)) return false;
    while (i > 0 && before[i].text !== 'of' && (before[i].text === ',' || before[i].text === '.' || [',', '.', 'of'].includes(before[i - 1].text))) i--;
    return before[i].text === 'of' && before[i - 1]?.text === 'violation' && before[i - 2]?.text === 'expect';
}

const placed = ({ source, line, column, text }: Name, word: string): StandaloneSymbol =>
    ({ label: text, detail: word + ' ' + text, location: { uri: source, line: line - 1, character: column - 1 } });

/** The invariants that some axioms name, and the codes of the rules that have no name there. */
function violationsOf(axioms: AxiomDocument[], imported: Name[]): StandaloneSymbol[] {
    const invariants = axioms.flatMap(({ source, text }) => {
        const tokens = tokenize(source, text);
        return tokens.filter((t, i) => tokens[i - 1]?.text === 'invariant' && tokens[i + 1]?.text === ':' && t.text !== ':')
            .map((t): StandaloneSymbol => ({ label: t.text, detail: 'invariant ' + t.text, location: { uri: source, line: t.line - 1, character: t.column - 1 } }));
    });
    return [...invariants, ...imported.map(n => placed(n, 'invariant')), ...words([...VIOLATIONS].map(code => `"${code}"`), 'Rule of the language')];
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
    const symbols: StandaloneSymbol[] = words(['of', 'individual', 'instanceOf', ...state ? ['state', 'specializes', 'expect', 'violation', ...SUGGESTED_CLASS_STEREOTYPES] : ['axioms', 'context', 'invariant', 'let', 'iff', 'some', 'no', 'all', 'one', 'self', 'in', 'and', 'or', 'not',
            'implies', 'else', 'unique', 'acyclic', 'disjoint', 'subsets']], 'Tonto keyword');
    let model: Vocabulary;
    let scope: ExpressionScope | undefined;
    let imported: ImportedAxioms[] = [];
    const isViolation = state && needsViolation(before);
    try {
        const root = target(workspace, request);
        // A broken structural document can still offer its declarations.
        try {
            model = linkedVocabulary(workspace, root.root!);
            imported = importedAxioms(model, unsavedOf(request));
            if (!isViolation) scope = scopeAtCursor(model, document, others, imported, before, offset);
        } catch (error) {
            if (!(error instanceof StateError)) throw error;
            model = new Vocabulary(root, workspace);
        }
    } catch (error) {
        if (error instanceof StateError) return isViolation ? violationsOf(others, []) : symbols;
        throw error;
    }
    if (isViolation) return violationsOf(others, importedNames(model, imported, 'invariant'));
    const qualifications = qualificationsOf(model, imported);
    const classes = new Map<string, ClassDeclaration>(), datatypes = new Map<string, Datatype>();
    const members: { owner: string; target: string; symbol: StandaloneSymbol; attribute?: boolean }[] = [];
    const relation = (rel: Relation) => {
        const symbol = structuralSymbol(model, rel);
        if (symbol) symbols.push(symbol);
        for (const { node } of getNamedEnds(rel)) {
            const owner = getEndOwner(node), target = getEndType(node), symbol = structuralSymbol(model, node);
            if (symbol) members.push({ owner: model.key(owner!), target: model.key(target!), symbol });
        }
    };
    const attributes = (owner: string, found: Attribute[]) => found.forEach(attr =>
        members.push({ owner, target: attr.type.$refText, symbol: structuralSymbol(model, attr)!, attribute: true }));
    for (const pkg of model.packages) for (const d of pkg.declarations) {
        if (isClassDeclaration(d)) {
            const key = model.key(d);
            if (key.includes('::')) continue;
            classes.set(key, d);
            symbols.push(structuralSymbol(model, d)!);
            attributes(key, d.attributes);
            d.relations.forEach(relation);
        } else if (isDatatype(d) || isEnumeration(d)) {
            const key = model.key(d);
            if (key.includes('::')) continue;
            symbols.push(structuralSymbol(model, d)!);
            if (isDatatype(d)) {
                datatypes.set(key, d);
                attributes(key, d.attributes);
            } else for (const l of d.literals) symbols.push({ ...structuralSymbol(model, l)!, label: key + '.' + l.name });
        } else if (isExternalRelation(d) && !model.key(d).includes('::')) relation(d);
    }
    // Every axiom can name the individuals of every document of axioms, and a
    // state can name them too. A state's own names stay within it.
    const bindings = new Map<string, string>();
    const qualifiedAt = (tokens: Token[], i: number) => {
        let name = tokens[i]?.text;
        for (let j = i + 1; tokens[j]?.text === '.'; j += 2) name += '.' + tokens[j + 1].text;
        return qualifications.get(name) ?? name;
    };
    for (const name of importedNames(model, imported, 'individual')) {
        // The key is what a second alias for the same ontology leads to as well.
        symbols.push(placed({ ...name, text: qualifications.get(name.text)! }, 'individual'));
        const tokens = tokenize(name.source, imported.flatMap(i => i.documents).find(d => d.source === name.source)!.text);
        const at = tokens.findIndex(t => t.line === name.line && t.column === name.column), type = tokens[at + 1]?.text === 'instanceOf' ? tokens[at + 2]?.text : undefined;
        if (type) bindings.set(qualifications.get(name.text)!, qualifications.get(`${name.text.slice(0, name.text.indexOf('.'))}.${type}`) ?? type);
    }
    for (const { source, text } of [document, ...others]) {
        const tokens = tokenize(source, text);
        for (const [i, { text: keyword }] of tokens.entries()) {
            const at = tokens[i + 1];
            if (!at || !identifier.test(at.text) || at.text === 'iff' || ['.', '@'].includes(tokens[i - 1]?.text)) continue;
            if (keyword !== 'individual' && !(state && source === document.source && Object.hasOwn(STEREOTYPES, keyword))) continue;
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
            const name = nameBefore(tokens, i), datatype = qualifications.get(name) ?? name;
            blocks.push(blockOwner ?? (datatypes.has(datatype) ? datatype : blocks.at(-1)));
            blockOwner = undefined;
        }
        if (t.text === '}') blocks.pop();
        if (!state && next.text === 'iff') candidate = classes.has(t.text) ? t.text : undefined;
    }
    const context = blocks.at(-1) ?? candidate;
    const of = (type: string) => {
        const cls = classes.get(type);
        const owners = new Set([type, ...cls ? [...collectAncestors(cls)].map(c => model.key(c)) : []]);
        for (const owner of owners) for (const { ref } of datatypes.get(owner)?.specializes ?? []) if (isDatatype(ref) && ownerOf(ref)) owners.add(model.key(ref));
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
        for (const [key, name] of qualifications) {
            const symbol = symbols.find(s => s.label === name);
            if (key.startsWith(prefix) && symbol) qualified.push({ ...symbol, label: key.slice(prefix.length) });
        }
        if (qualified.length) return [...new Map(qualified.map(s => [s.label, s])).values()];
        // Nothing follows the name of a datatype: its values cannot be listed.
        if (datatypes.has(qualifications.get(prefix.slice(0, -1)) ?? prefix.slice(0, -1))) return [];
        let type = first === 'self' ? context : bindings.get(first) ?? (classes.has(first) ? first : undefined);
        if (model.namespaces.has(first)) {
            let key = first;
            while (path.length && !type) {
                key += '.' + path.shift();
                type = qualifications.get(key);
            }
            type = type && bindings.get(type) || type;
        }
        if (!type && context) type = of(context).find(m => m.symbol.label === first)?.target;
        for (const step of path) {
            if (step !== 'instances') type = type && of(type).find(m => m.symbol.label === step)?.target;
        }
        return [...type && !classes.has(type) ? [] : words(steps, 'Built-in navigation'), ...(type ? of(type) : []).map(m => m.symbol)];
    }
    // The braces after a datatype give its attributes, and not what is related to its values.
    const offered = !context ? members : datatypes.has(context) ? of(context).filter(m => m.attribute) : of(context);
    return [...symbols, ...words([...model.namespaces], 'Qualifier'), ...offered.map(m => m.symbol)];
}
