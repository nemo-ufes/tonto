import { AstUtils } from 'langium';
import { isClassDeclaration, isDatatype, isEnumeration, isExternalRelation, type Attribute, type ClassDeclaration, type Datatype, type Enumeration, type Relation } from '../generated/ast.js';
import { ownerOf, type PublicationWorkspace } from '../publication/workspace.js';
import { expressionScope, type AxiomDocument, type ExpressionScope } from '../state/evaluate.js';
import { RULES } from '../state/expectations.js';
import { importedAxioms, importedNames, qualificationsOf, readImported, type ImportedAxioms } from '../state/imports.js';
import { linkedVocabulary, Vocabulary } from '../state/link.js';
import { Multiplicities } from '../state/multiplicities.js';
import { parseInput, tokenize, type Token } from '../state/parse.js';
import { conditions, statements, type Format } from '../state/recovery.js';
import { References } from '../state/references.js';
import { Schema, type Slot } from '../state/schema.js';
import { stateAt, statesOf } from '../state/states.js';
import { declares, emptyInput, givesOneType, givesTypes, identifier, introduced, isName, StateError, type Input, type Name } from '../state/syntax.js';
import { collectAncestors } from '../utils/generalizations.js';
import { getEndOwner, getEndType, getNamedEnds, getRelationSource } from '../utils/relations.js';
import { NATURE_KEYWORDS, STEREOTYPES, SUGGESTED_CLASS_STEREOTYPES } from '../validation/stereotype-model.js';
import { BUILTIN_DATATYPE_NAMES } from '../workspace/builtin-datatypes.js';
import { closing, placeAt, type Place, type Role } from './completion-place.js';
import { named, structuralSymbol, target, unsavedOf, type StandaloneRequest, type StandaloneSymbol, type SymbolKind } from './standalone.js';

const steps = ['instances', 'types', 'subtypes', 'supertypes'];
const words = (names: Iterable<string>, detail: string, kind: SymbolKind = 'keyword') => [...names].map((label): StandaloneSymbol => ({ label, kind, detail }));
const step = (names: string[]) => words(names, 'Built-in navigation', 'step');

/** What comes first among the proposals. What would be a value of the expected type comes before all of these. */
const Rank = { Expected: 0, Local: 1, Member: 2, Word: 3, Declared: 4, Quoted: 5, Qualified: 6, Continuing: 7 };
const ranked = (rank: number, found: StandaloneSymbol[]) => found.map(s => ({ ...s, rank: s.rank ?? rank }));

/** The declarations that a name can stand for. An attribute or an end depends on whose it is. */
const fitting: Record<Role, SymbolKind[]> = {
    ontology: [], state: [], nature: [], violation: [], member: [], constrained: [], attribute: [],
    class: ['class'], filter: ['class'], range: ['class', 'enumeration'], parameter: ['class', 'enumeration', 'datatype'],
    statement: ['class', 'relation', 'individual'], removed: ['class', 'relation', 'individual', 'literal', 'datatype'], defined: ['class', 'relation'], own: ['individual'], slot: ['individual'], value: ['individual', 'literal', 'datatype'],
    expression: ['class', 'relation', 'individual', 'literal', 'datatype', 'enumeration']
};

/**
 * Blanks in place of the other invariants, conjectures and independence claims, which say nothing of
 * the names at the cursor and take time to read. The facts stay: a link can show which role
 * an individual plays.
 */
function relevantTo(source: string, text: string, offset: number): string {
    const tokens = tokenize(source, text).slice(0, -1), { found } = statements(source.endsWith('.state') ? 'state' : 'axioms', tokens);
    // The one at the cursor can lack its end.
    const current = found.filter(s => tokens[s.from].offset <= offset).at(-1);
    let left = '', done = 0;
    for (const statement of found) {
        const [first, last] = [tokens[statement.from], tokens[statement.end - 1]], after = last.offset + last.text.length;
        if (!conditions.includes(first.text) || statement === current) continue;
        left += text.slice(done, first.offset) + text.slice(first.offset, after).replace(/[^\r\n]/g, ' ');
        done = after;
    }
    return left + text.slice(done);
}

/** The individuals and the types that a state leaves out as a whole. */
function leftOut(text: string): ReadonlySet<string> {
    const tokens = tokenize('', text).slice(0, -1), { found } = statements('state', tokens);
    return new Set(found.filter(s => tokens[s.from].text === 'without').flatMap(({ from, to }) => tokens.slice(from + 1, to)
        .filter((t, i, all) => isName(t.text) && (!i || all[i - 1].text === ',') && [undefined, ','].includes(all[i + 1]?.text)).map(t => t.text)));
}

/** What an expression can refer to at a place in a version of a document, whose tokens before that place are given. */
type ScopeAt = (text: string, before: readonly Token[], offset: number) => ExpressionScope | undefined;

/** Prefer the whole formula. In particular, a guard on the right of
 * an implication can narrow a variable in the antecedent. While typing,
 * complete just the missing name and whatever is still open. */
function scopesOf(model: Vocabulary, { source, text, bases = [] }: StandaloneRequest['document'], others: AxiomDocument[], imported: ImportedAxioms[]): ScopeAt {
    const isState = source.endsWith('.state'), qualifications = qualificationsOf(model, imported);
    // Only this label gives the state its own names.
    const read = (source: string, text: string) => source.endsWith('.state') ? tolerant('state', text, 'state', qualifications) : tolerant('axioms', text, source, qualifications);
    let named: Input[] | undefined;
    const chain = [...bases, text], inherited = () => bases.flatMap((base, i) => {
        const input = read(source, base), gone = chain.slice(i + 1).map(leftOut);
        return input ? [{ ...input, individuals: input.individuals.filter(({ text }) => !gone.some(names => names.has(text))) }] : [];
    });
    return (text, before, offset) => {
        // Facts have no expressions, and a state can have many of them.
        if (isState && !/\bexpect\s*:/.test(text.slice(0, offset))) return undefined;
        named ??= [...others.flatMap(o => read(o.source, relevantTo(o.source, o.text, -1)) ?? []), ...inTermsOf(model, imported, others), ...inherited()];
        const relevant = relevantTo(source, text, offset), prefix = relevant.slice(0, offset);
        const cursor = tokenize(source, prefix).at(-1)!, probe = prefix + '_cursor';
        for (const input of new Set([relevant, probe + relevant.slice(offset), probe + closing(before)])) {
            const parsed = read(source, input);
            const scope = parsed && expressionScope(model, parsed, named, cursor);
            if (scope) return scope;
        }
        return undefined;
    };
}

/** What can be read of a document. A mistake in another statement does not matter here. */
function tolerant(format: Format, text: string, source: string, qualifications?: ReadonlyMap<string, string>): Input | undefined {
    try {
        return parseInput(format, text, source, qualifications, { tolerate: () => {} });
    } catch (error) {
        if (error instanceof StateError) return undefined;
        throw error;
    }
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

const locationOf = ({ source, line, column }: Pick<Name, 'source' | 'line' | 'column'>) => ({ uri: source, line: line - 1, character: column - 1 });
const placed = (name: Name, kind: SymbolKind, word: string): StandaloneSymbol => ({ label: name.text, kind, detail: word + ' ' + name.text, location: locationOf(name) });

/** What an ontology declares, without its axioms, unless something is wrong with it. */
function declaredIn(model: Vocabulary): Schema | undefined {
    const quiet = () => {};
    try {
        return new Schema(model, emptyInput(), [], quiet, { tolerate: quiet });
    } catch (error) {
        if (error instanceof StateError) return undefined;
        throw error;
    }
}

/** The multiplicities of an ontology, as a state writes them. */
const multiplicitiesOf = (schema: Schema): StandaloneSymbol[] => [...new Multiplicities(schema).all].map(([label, { owner, relation, declarations: [declaration = relation!] }]) =>
    ({ label, kind: relation ? 'end' : 'attribute', detail: `multiplicity of ${owner}`, location: locationOf(schema.vocabulary.location(declaration)) }));

/** What a state can violate: the invariants and conjectures of some axioms, the attributes that are declared `unique`, and the rules of the language. After a dot, those of a class by all of their name. */
function violationsOf(axioms: AxiomDocument[], imported: Input[], schema?: Schema, qualifications?: ReadonlyMap<string, string>, isFull = false): StandaloneSymbol[] {
    const inputs = [...axioms.flatMap(({ source, text }) => tolerant('axioms', text, source, qualifications) ?? []), ...imported];
    const references = new References(inputs.flatMap(i => i.definitions.filter(d => d.kind !== 'independence')), schema && References.declared(schema));
    const found = references.all.flatMap((s): StandaloneSymbol[] => {
        const label = references.to(s, isFull), word = s.isConjecture ? 'conjecture' : 'invariant', of = s.place ? ` of ${s.place}` : '';
        return label === undefined ? [] : s.name ? [placed({ ...s.at.written?.parts.at(-1) ?? s.at, text: label }, 'invariant', word)]
            : [{ label, kind: 'invariant', detail: s.code === 'unique-violated' ? `declared by ${s.place}` : `${word}${of}`, location: locationOf(s.at) }];
    });
    const each = found.filter((s, i) => found.findIndex(other => other.label === s.label) === i), isQuoted = ({ label }: StandaloneSymbol) => /["']/.test(label);
    return [...ranked(Rank.Declared, each.filter(s => !isQuoted(s))), ...ranked(Rank.Quoted, each.filter(isQuoted)),
        ...ranked(Rank.Qualified, words([...RULES].map(code => `"${code}"`), 'Rule of the language', 'rule'))];
}

/** The datatype in front of a brace, as in `Address {`, if a name is there. */
function nameBefore(tokens: readonly Token[], brace: number): string {
    let first = brace - 1;
    while (tokens[first - 1]?.text === '.') first -= 2;
    return first < 0 ? '' : tokens.slice(first, brace).map(t => t.text).join('');
}

/** The parts of the qualified name that ends before a token. */
function pathBefore(tokens: readonly Token[], end: number): string[] {
    const path: string[] = [];
    for (let i = end - 1; i >= 0 && identifier.test(tokens[i].text); i -= 2) {
        path.unshift(tokens[i].text);
        if (tokens[i - 1]?.text !== '.') break;
    }
    return path;
}

/** The predicates with one parameter that are visible at a token, which a filter can name. */
function filters(tokens: readonly Token[], cursor: number): StandaloneSymbol[] {
    const blocks: number[] = [], blockAt = tokens.map((t, i) => {
        if (t.text === '{') blocks.push(i);
        if (t.text === '}') blocks.pop();
        return blocks[0];
    });
    return tokens.filter((t, i) => tokens[i - 1]?.text === 'let' && tokens[i + 1]?.text === '(' && [undefined, blockAt[cursor]].includes(blockAt[i]) &&
        !tokens.slice(i, tokens.findIndex((t, j) => j > i && t.text === ')')).some(t => t.text === ',')).map(t => placed(t, 'let', 'let'));
}

interface Member { owner: string; target: string; symbol: StandaloneSymbol }
/** An end that goes by its type has no name of its own to compare. */
const isMemberFor = (slot: Pick<Slot, 'name' | 'owner' | 'target'>, { owner, target, symbol }: Member) => slot.owner === owner && (slot.name ? slot.name === symbol.label : slot.target === target);

/** What an ontology, its axioms and a state declare, by what it is. */
class Declarations {
    readonly symbols: StandaloneSymbol[] = [];
    /** What a state has from the one that it starts from. */
    readonly inherited = new Set<StandaloneSymbol>();
    /** What a document declares itself, which it cannot leave out. */
    readonly own: ReadonlySet<StandaloneSymbol>;
    readonly members: Member[] = [];
    readonly classes = new Map<string, ClassDeclaration>();
    readonly datatypes = new Map<string, Datatype>();
    private readonly enumerations = new Map<string, Enumeration>();
    /** The types that each individual is introduced with. */
    readonly types = new Map<string, string[]>();
    private readonly relations = new Map<string, (string | undefined)[]>();
    readonly qualifications: ReadonlyMap<string, string>;

    constructor(private readonly model: Vocabulary, imported: ImportedAxioms[], { source: own, text, bases = [] }: StandaloneRequest['document'], others: AxiomDocument[], isWhole: boolean) {
        this.qualifications = qualificationsOf(model, imported);
        for (const pkg of model.packages) for (const d of pkg.declarations) {
            if (isExternalRelation(d)) {
                if (!model.key(d).includes('::')) this.relation(d);
                continue;
            }
            if (!isClassDeclaration(d) && !isDatatype(d) && !isEnumeration(d)) continue;
            const key = model.key(d);
            if (key.includes('::')) continue;
            this.symbols.push(structuralSymbol(model, d)!);
            if (isEnumeration(d)) {
                this.enumerations.set(key, d);
                for (const l of d.literals) this.symbols.push({ ...structuralSymbol(model, l)!, label: key + '.' + l.name });
                continue;
            }
            this.attributes(key, d.attributes);
            if (isDatatype(d)) this.datatypes.set(key, d);
            else {
                this.classes.set(key, d);
                d.relations.forEach(rel => this.relation(rel));
            }
        }
        // Every axiom can name the individuals of every document of axioms, and a
        // state can name them too. A state's own names stay within it.
        for (const name of importedNames(model, imported, 'individual')) {
            // The key is what a second alias for the same ontology leads to as well.
            const key = this.qualifications.get(name.text)!, prefix = name.text.slice(0, name.text.indexOf('.') + 1);
            this.symbols.push(placed({ ...name, text: key }, 'individual', 'individual'));
            const tokens = tokenize(name.source, imported.flatMap(i => i.documents).find(d => d.source === name.source)!.text);
            const at = tokens.findIndex(t => t.line === name.line && t.column === name.column), keyword = declares(tokens, at)!;
            this.types.set(key, this.typesAt(tokens, introduced(tokens, keyword)!.types ?? at + 1).map(type => this.qualifications.get(prefix + type) ?? type));
        }
        for (const { source, text } of others) this.declare(source, text);
        for (const base of bases) {
            this.leaveOut(base);
            for (const symbol of this.declare(own, base)) this.inherited.add(symbol);
        }
        if (isWhole) this.leaveOut(text);
        this.own = new Set(this.declare(own, text));
    }

    private leaveOut(text: string): void {
        const names = leftOut(text);
        for (const symbol of [...this.inherited]) if (names.has(symbol.label)) {
            this.inherited.delete(symbol);
            this.symbols.splice(this.symbols.indexOf(symbol), 1);
            this.types.delete(symbol.label);
        }
    }

    /** The individuals of a document, and the types that a state introduces. */
    private declare(source: string, text: string): StandaloneSymbol[] {
        const tokens = tokenize(source, text), first = this.symbols.length;
        for (const [i, { text: keyword }] of tokens.entries()) {
            if (keyword === 'individual') {
                const { names, types } = introduced(tokens, i) ?? { names: [] }, given = types ? this.typesAt(tokens, types) : [];
                for (const name of names) {
                    this.symbols.push(placed(tokens[name], keyword, keyword));
                    if (given.length) this.types.set(tokens[name].text, given);
                }
                continue;
            }
            const at = tokens[i + 1];
            if (!at || !identifier.test(at.text) || at.text === 'iff' || ['.', '@'].includes(tokens[i - 1]?.text)) continue;
            if (!source.endsWith('.state') || !Object.hasOwn(STEREOTYPES, keyword)) continue;
            this.symbols.push(placed(at, 'class', keyword));
            const types = this.typesAt(tokens, i + 2);
            if (types.length) this.types.set(at.text, types);
        }
        return this.symbols.slice(first);
    }

    private relation(rel: Relation): void {
        const { model } = this, symbol = structuralSymbol(model, rel), source = getRelationSource(rel);
        if (symbol) this.symbols.push(symbol);
        if (symbol) this.relations.set(symbol.label, [source && model.key(source), rel.target?.ref && model.key(rel.target.ref)]);
        for (const { node } of getNamedEnds(rel)) {
            const owner = getEndOwner(node), target = getEndType(node), symbol = structuralSymbol(model, node);
            if (symbol) this.members.push({ owner: model.key(owner!), target: model.key(target!), symbol });
        }
    }

    /** In a state, an end without a name can go by its type. */
    callByType(): void {
        const schema = declaredIn(this.model);
        for (const slot of schema?.slots ?? []) {
            const { name, owner, target, relation } = slot, label = schema!.calledIn(slot);
            if (name || !label || owner.includes('::')) continue;
            this.members.push({ owner, target, symbol: { label, kind: 'end', detail: `${owner}.${label} → ${target}`, location: locationOf(this.model.location(relation!)) } });
        }
    }

    private attributes(owner: string, found: Attribute[]): void {
        for (const attr of found) {
            const { ref, $refText } = attr.type;
            // The built-in datatypes belong to no ontology, and are known by their names.
            this.members.push({ owner, target: ref && ownerOf(ref) ? this.model.key(ref) : $refText, symbol: structuralSymbol(this.model, attr)! });
        }
    }

    /** The types whose instances a block is about: that of a context, or those of an individual. */
    ownersOf(tokens: readonly Token[], brace: number): string[] | undefined {
        const introduces = (i: number) => tokens[i].text === 'context' && tokens[i - 1]?.text !== '.' || givesTypes(tokens, i);
        for (let i = brace - 1; i >= 0 && (isName(tokens[i].text) || ['.', ','].includes(tokens[i].text) || introduces(i)); i--) {
            if (introduces(i) && isName(tokens[i + 1].text)) return this.typesAt(tokens, i);
        }
        return undefined;
    }

    /** The types after `:`, `instanceOf` or `context` at a token, if one is there. */
    typesAt(tokens: readonly Token[], at: number): string[] {
        const types: string[] = [], isOne = givesOneType(tokens, at);
        if (tokens[at]?.text !== 'context' && !givesTypes(tokens, at)) return types;
        for (let i = at + 1; isName(tokens[i]?.text); i++) {
            let name = tokens[i].text;
            for (; tokens[i + 1]?.text === '.'; i += 2) name += '.' + (tokens[i + 2]?.text ?? '');
            types.push(this.qualifications.get(name) ?? name);
            if (tokens[++i]?.text !== ',' || isOne) break;
        }
        return types;
    }

    /** The members of the instances of some types, inherited ones included. Of those with one name, the most specific type has the one that is meant. */
    of(types: readonly string[]): Member[] {
        const owners = new Set(types.flatMap(type => this.lineageOf(type))), found = this.members.filter(m => owners.has(m.owner));
        return found.filter(m => !found.some(other => other.symbol.label === m.symbol.label && other.owner !== m.owner && this.lineageOf(other.owner).includes(m.owner)));
    }

    /** A class, a datatype or an enumeration with everything that it specializes. */
    private lineageOf(type: string): string[] {
        const owners = new Set([type, ...this.ancestors(type)]);
        for (const owner of owners) for (const { ref } of (this.datatypes.get(owner) ?? this.enumerations.get(owner))?.specializes ?? []) if (ref && ownerOf(ref)) {
            for (const above of [this.model.key(ref), ...this.ancestors(this.model.key(ref))]) owners.add(above);
        }
        return [...owners];
    }

    /** The enumerations and datatypes below a class of abstract individuals, whose literals and values are among its instances. */
    private isBelowClass(type: string): boolean {
        return !this.classes.has(type) && this.lineageOf(type).some(above => this.classes.has(above));
    }

    /** Whether a name that only some places take fits at this one. */
    admits({ kind, label }: StandaloneSymbol, role: Role, filtered: readonly string[]): boolean {
        // Of the literals, only an individual has facts of its own.
        if (kind === 'literal') return ['statement', 'slot'].includes(role) && this.isBelowClass(label.slice(0, label.lastIndexOf('.')));
        // The type of a variable is not known here.
        return role === 'filter' && ['datatype', 'enumeration'].includes(kind) && (filtered.length ? filtered.some(type => this.lineageOf(label).includes(type) || this.lineageOf(type).includes(label)) : this.isBelowClass(label));
    }

    /** Whether the instances of a class can be gone through, which the values of a datatype among them prevent. */
    isListable(type: string): boolean {
        return ![...this.datatypes.keys()].some(name => this.lineageOf(name).includes(type));
    }

    /** The types that no other one of them specializes. */
    narrowest(types: ReadonlySet<string>): string[] {
        return [...types].filter(type => ![...types].some(other => other !== type && this.lineageOf(other).includes(type)));
    }

    private ancestors(type: string): string[] {
        const cls = this.classes.get(type);
        return cls ? [...collectAncestors(cls)].map(c => this.model.key(c)) : [];
    }

    /** What a path leads to from the instances of some types. Its first part can also name an individual, or a class for its instances. */
    reached([first = '', ...path]: string[], within: readonly string[] | undefined): string[] {
        let types: readonly string[] = first === 'self' ? within ?? [] : this.types.get(first) ?? (this.classes.has(first) || this.enumerations.has(first) && this.isBelowClass(first) ? [first] : []);
        if (this.model.namespaces.has(first)) {
            let key = first;
            while (path.length && !types.length) {
                key += '.' + path.shift();
                const name = this.qualifications.get(key);
                if (name) types = this.types.get(name) ?? [name];
            }
        }
        if (this.enumerations.get(types[0])?.literals.some(literal => literal.name === path[0])) path.shift();
        const through = (types: readonly string[], name: string) => this.of(types).filter(m => m.symbol.label === name).slice(0, 1).map(m => m.target);
        if (!types.length && within) types = through(within, first);
        for (const name of path) if (name !== 'instances') types = through(types, name);
        return [...types];
    }

    /** The type of an argument of a claim. */
    argument(predicate: string, index: number): string[] {
        const key = this.qualifications.get(predicate) ?? predicate, type = this.relations.get(key)?.[index];
        return type ? [type] : this.classes.has(key) ? [key] : [];
    }

    /** Whether a symbol can be a value where one of these types is expected. An individual can have further types. */
    isExpected({ kind, label }: StandaloneSymbol, expected: readonly string[]): boolean {
        // The literals and values below a class are among its instances, and can be among those of another class below that one.
        if (kind === 'literal' || kind === 'datatype') return this.lineageOf(kind === 'literal' ? label.slice(0, label.lastIndexOf('.')) : label)
            .some(type => expected.some(other => type === other || this.classes.has(type) && this.ancestors(other).includes(type)));
        return kind === 'individual' && !!this.types.get(label)?.some(type => expected.some(other => type === other || this.ancestors(type).includes(other) || this.ancestors(other).includes(type)));
    }
}

function positionAt(text: string, offset: number): { line: number; column: number } {
    const lines = text.slice(0, offset).split(/\r\n?|\n/);
    return { line: lines.length, column: lines.at(-1)!.length + 1 };
}

/** The states of a file that another one of them can start from, without coming back to itself. */
function statesToStartFrom(document: AxiomDocument, name: string | undefined): StandaloneSymbol[] {
    const states = statesOf(document), excluded = new Set([name]);
    // One that starts from an excluded state is excluded too, in whatever order they are written.
    states.forEach(() => { for (const { name, base } of states) if (base && excluded.has(base.title.text)) excluded.add(name); });
    return states.flatMap(({ title, ontology }) => title && !excluded.has(title.text) ? [{ ...placed(title, 'state', 'state'), detail: `state ${title.text}${ontology ? ` of ${ontology}` : ''}` }] : []);
}

/** Only an editor that can ask for a name and edit both documents requests these. */
function namingEnds({ schema, unnamed, types }: ExpressionScope, chosen: string): StandaloneSymbol[] {
    return unnamed.flatMap((slot): StandaloneSymbol[] => {
        const { relation, owner, target } = slot, label = schema.calledIn(slot)!;
        if (!relation?.$cstNode || ownerOf(relation) !== schema.vocabulary.root) return [];
        const name = chosen || label;
        if (!schema.availableName(slot, name) || ['const', 'addOnly', 'subsets', 'redefines'].includes(name) ||
            name === slot.inverse?.name || name === relation.name ||
            schema.slots.some(other => other !== slot && types.some(t => t.has(other.owner)) && schema.calledIn(other) === name)) return [];
        const { uri } = AstUtils.getDocument(relation), edit = schema.edits.named(slot, name);
        if (!edit || uri.scheme !== 'file') return [];
        const node = relation.$cstNode;
        const meta = slot === slot.forward ? relation.targetMeta : relation.sourceMeta;
        const before = meta?.$cstNode?.text ?? '';
        // The quick fix reconstructs the modifiers and would drop an intervening comment.
        if (before.includes('//') || before.includes('/*')) return [];
        const doc = AstUtils.getDocument(relation).textDocument;
        const preview = node.text.slice(0, doc.offsetAt(edit.range.start) - node.offset) + edit.newText +
            node.text.slice(doc.offsetAt(edit.range.end) - node.offset);
        return [{ label, kind: 'end', rank: Rank.Continuing,
            detail: `${owner} → ${target} · Name this end in ${uri.path.split('/').pop()}`,
            documentation: `Choose a name for this unnamed end. The declaration would become\n\n${preview}`,
            nameEnd: { edit: { ...edit, source: uri.toString() }, declaration: node.text, offset: node.offset } }];
    });
}

/** What fits at a place of a document of axioms or of a state. With `isAnywhere`, everything that is visible there. */
export function standaloneSymbols(workspace: PublicationWorkspace, given: StandaloneRequest & { offset: number; endName?: string }, isAnywhere = false): StandaloneSymbol[] {
    const { offset, document: { source } } = given, format = source.endsWith('.state') ? 'state' : 'axioms';
    const request = format === 'state' && !given.document.problems ? { ...given, document: stateAt(statesOf(given.document), positionAt(given.document.text, offset)) } : given;
    const { document } = request, { text, bases } = document;
    const others = (request.axioms ?? []).filter(a => a.source !== source);
    const tokens = tokenize(source, text), before = tokens.filter(t => t.offset < offset && t.text);
    const place = isAnywhere ? undefined : placeAt(format, text, before, offset), role = place?.role, isRead = role === 'expression' || role === 'range';
    const sorted = (found: StandaloneSymbol[]) => [...new Map(found.map(s => [`${s.kind} ${s.label}`, s])).values()].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    if (role === 'ontology') {
        return workspace.units.filter(u => u.declaration && u.root?.uri.scheme === 'file').map(u => named(u.declaration!, 'ontology', u.name, 'ontology ' + u.name));
    }
    if (role === 'state') return statesToStartFrom(given.document, document.name);
    const isPossible = ({ label }: StandaloneSymbol) => label === 'like' ? !!document.others?.length : label !== 'without' || bases?.length !== 0;
    const keywords = (place ? wordsAt(place) : ranked(Rank.Word, words(everyWord[format], 'Tonto keyword'))).filter(isPossible);
    if (place?.begins && format === 'state' && role === 'statement') keywords.push(...ranked(Rank.Word, words(SUGGESTED_CLASS_STEREOTYPES, 'Tonto stereotype')));
    if (role === 'nature') return words(NATURE_KEYWORDS, 'Nature');
    if (place && !role) return sorted(keywords);

    let model: Vocabulary, scopeAt: ScopeAt | undefined, scope: ExpressionScope | undefined, imported: ImportedAxioms[] = [];
    try {
        const root = target(workspace, request);
        // A broken structural document can still offer its declarations.
        try {
            model = linkedVocabulary(workspace, root.root!);
            imported = importedAxioms(model, unsavedOf(request));
            scopeAt = scopesOf(model, document, others, imported);
            if (!role || isRead) scope = scopeAt(text, before, offset);
        } catch (error) {
            if (!(error instanceof StateError)) throw error;
            model = new Vocabulary(root, workspace);
        }
    } catch (error) {
        if (error instanceof StateError) return role === 'violation' ? violationsOf(others, []) : sorted(keywords);
        throw error;
    }
    const isAfterDot = before.at(-1)?.text === '.', path = isAfterDot ? pathBefore(before, before.length - 1) : [], prefix = path.join('.') + '.';
    /** What a qualified name can go on with. */
    const qualified = (all: StandaloneSymbol[]) => all.filter(s => s.label.startsWith(prefix)).map(s => ({ ...s, label: s.label.slice(prefix.length) }));
    if (role === 'violation') {
        const schema = declaredIn(model), multiplicities = ranked(Rank.Quoted, schema ? multiplicitiesOf(schema) : []), first = before.length - (isAfterDot ? 2 * path.length : 0);
        // After a bracket comes a name that this multiplicity goes before.
        const bracket = before[first - 1]?.text === ']' ? before.slice(before.slice(0, first).map(t => t.text).lastIndexOf('['), first).map(t => t.text).join('') + ' ' : undefined;
        const found = bracket ? multiplicities.flatMap(s => s.label.startsWith(bracket) ? [{ ...s, label: s.label.slice(bracket.length) }] : [])
            : sorted([...violationsOf(others, inTermsOf(model, imported, others), schema, qualificationsOf(model, imported), isAfterDot), ...multiplicities]);
        return isAfterDot ? qualified(found) : found;
    }
    const declared = new Declarations(model, imported, document, others, role !== 'removed');
    if (format === 'state') declared.callByType();
    const { symbols, members, classes, datatypes, qualifications } = declared;
    const namespaces = ranked(Rank.Qualified, words(model.namespaces, 'Qualifier', 'qualifier'));
    if (scope && isAfterDot) {
        const { members: slots, steps } = scope;
        const ordinary = [...ranked(Rank.Member, members.filter(m => slots.some(s => isMemberFor(s, m))).map(m => m.symbol)), ...ranked(Rank.Word, step(steps))];
        const extra = format === 'axioms' && given.endName !== undefined ? namingEnds(scope, given.endName) : [];
        return sorted([...ordinary, ...extra.filter(s => !ordinary.some(o => o.label === s.label))]);
    }

    // Facts, declarations and unfinished headers have no expression scope.
    const blocks: (string[] | undefined)[] = [];
    let candidate: string | undefined;
    for (const [i, t] of before.entries()) {
        if (t.text === '{') {
            const name = nameBefore(before, i), datatype = qualifications.get(name) ?? name;
            blocks.push(declared.ownersOf(before, i) ?? (datatypes.has(datatype) ? [datatype] : blocks.at(-1)));
        }
        if (t.text === '}') blocks.pop();
        if (format === 'axioms' && tokens[i + 1].text === 'iff') candidate = classes.has(t.text) ? t.text : undefined;
    }
    const context = blocks.at(-1) ?? (candidate ? [candidate] : undefined);
    const filtered = role === 'filter' ? declared.reached(pathBefore(before, place!.introducer), context) : [], isListed = role === 'range' || place && before[place.introducer]?.text === 'context';
    const kinds = role && fitting[role], fits = symbols.filter(s => !kinds || !(role === 'removed' && declared.own.has(s)) && (kinds.includes(s.kind) ? !isListed || s.kind !== 'class' || declared.isListable(s.label) : declared.admits(s, role, filtered)));
    if (isAfterDot) {
        const full = qualified(fits);
        for (const [key, name] of qualifications) {
            const symbol = fits.find(s => s.label === name);
            if (key.startsWith(prefix) && symbol) full.push({ ...symbol, label: key.slice(prefix.length) });
        }
        if (full.length) return ranked(Rank.Declared, [...new Map(full.map(s => [s.label, s])).values()]);
        const first = qualifications.get(prefix.slice(0, -1)) ?? prefix.slice(0, -1);
        // Nothing follows the name of a datatype: its values cannot be listed.
        if (datatypes.has(first) || role && !isRead && !['statement', 'own', 'slot'].includes(role)) return [];
        // Only an expression goes from a class to its instances.
        if (role && !isRead && classes.has(first)) return [];
        const types = declared.reached(path, context);
        return [...ranked(Rank.Member, declared.of(types).map(m => m.symbol)),
            ...role && !isRead || types.some(type => !classes.has(type)) ? [] : ranked(Rank.Word, step(steps))];
    }

    const expected = place && role && ['value', 'expression'].includes(role) ? expectedAt(place) : [];
    /** The types of a value that is compared, or given to an attribute or an end, or is an argument of a claim. */
    function expectedAt({ introducer }: Place): string[] {
        let at = introducer;
        if (before[at]?.text === '{' && ['=', '!=', 'in'].includes(before[at - 1]?.text)) at--;
        else if (before[at]?.text === '(' && role === 'value') {
            let depth = 0;
            const index = before.slice(at + 1).filter(t => {
                if (['(', '{'].includes(t.text)) depth++;
                if ([')', '}'].includes(t.text)) depth--;
                return t.text === ',' && !depth;
            }).length;
            return declared.argument(pathBefore(before, at).join('.'), index);
        } else if (!['=', '!='].includes(before[at]?.text)) return [];
        const left = text.slice(0, before[at].offset).trimEnd() + '.';
        const compared = role === 'expression' ? scopeAt?.(left, before.slice(0, at), left.length) : undefined;
        if (compared?.kind) return compared.kind.startsWith('enum ') ? compared.kind.slice(5).split('|') : compared.types.length ? compared.types.flatMap(t => declared.narrowest(t)) : [compared.kind];
        return declared.reached(pathBefore(before, at), context);
    }
    const isGiven = (s: StandaloneSymbol) => declared.isExpected(s, expected);
    const literals = ['true', 'false', 'date', 'time', 'datetime'], kindOf = (word: string) => ['true', 'false'].includes(word) ? 'boolean' : word;
    // Only an instance of a class is declared in the place of a value, and one that a claim classifies has a type already.
    const isPlaceable = role !== 'value' || expected.some(type => classes.has(type)) && !(before[place!.introducer]?.text === '(' && classes.has(pathBefore(before, place!.introducer).join('.')));
    // A value of another type would be refused.
    const possible = keywords.filter(({ label }) => (label !== 'individual' || isPlaceable) && (label !== 'former' || role !== 'value') && (!expected.length || !literals.includes(label) || expected.includes(kindOf(label))) && (label !== 'self' || !scope || scope.hasSelf))
        .map(s => expected.length && literals.includes(s.label) ? { ...s, rank: Rank.Expected } : s);
    const rankOf = (s: StandaloneSymbol) => isGiven(s) || role === 'removed' && declared.inherited.has(s) ? Rank.Expected : ['literal', 'datatype', 'enumeration'].includes(s.kind) ? Rank.Qualified : Rank.Declared;
    const isClassExpected = expected.some(type => classes.has(type));
    const names = fits.filter(s => role !== 'value' || !expected.length || isGiven(s) || s.kind === 'individual' && isClassExpected).map(s => ({ ...s, rank: rankOf(s) }));
    if (scope) {
        const locals: StandaloneSymbol[] = [];
        for (const [name, site] of scope.locals) {
            const index = tokens.findIndex(t => t.line === site.line && t.column === site.column);
            if (index < 0) continue;
            const isHelper = tokens[index].text === 'let' && tokens[index + 1]?.text === name;
            locals.push({ label: name, kind: isHelper ? 'let' : 'variable', detail: (isHelper ? 'let ' : 'variable ') + name, location: locationOf(tokens[isHelper ? index + 1 : index]) });
        }
        const { locals: hidden, members: slots, steps } = scope;
        const available = members.filter(m => slots.some(s => isMemberFor(s, m))).map(m => m.symbol);
        return sorted([...ranked(Rank.Local, locals), ...[...possible, ...names, ...namespaces, ...ranked(Rank.Member, available), ...ranked(Rank.Qualified, step(steps))].filter(s => !hidden.has(s.label))]);
    }
    const isAttributeOf = (type: string) => datatypes.has(type);
    // The braces after a datatype give its attributes, and not what is related to its values.
    const own = (!context ? members : declared.of(context)).filter(m => !context?.some(isAttributeOf) || m.symbol.kind === 'attribute').map(m => m.symbol);
    const isWithin = blocks.length > (format === 'state' ? 1 : 0);
    const offered = !role || isRead || ['member', 'own', 'attribute'].includes(role) || role === 'slot' && isWithin ? own
        // Only an end leads back to where it begins.
        : role === 'constrained' ? before[place!.introducer].text === 'unique' ? own : own.filter(s => s.kind === 'end') : [];
    return sorted([...possible, ...names, ...ranked(Rank.Member, offered), ...['member', 'constrained', 'attribute'].includes(role ?? '') ? [] : namespaces,
        ...role === 'filter' ? ranked(Rank.Local, filters(tokens, before.length - 1)) : [], ...role === 'parameter' ? ranked(Rank.Qualified, words(BUILTIN_DATATYPE_NAMES, 'Built-in datatype', 'datatype')) : []]);
}

const everyWord = {
    axioms: ['axioms', 'of', 'context', 'definition', 'invariant', 'conjecture', 'independence', 'let', 'former', 'individual', 'instanceOf', 'iff', 'some', 'no', 'all', 'one', 'self', 'in', 'and', 'or', 'not',
        'implies', 'else', 'unique', 'acyclic', 'disjoint', 'subsets', 'sum', 'min', 'max'],
    state: ['state', 'of', 'like', 'without', 'former', 'individual', 'instanceOf', 'specializes', 'expect', 'violation', ...SUGGESTED_CLASS_STEREOTYPES]
};

/** On a new line, what begins another statement is likelier than what goes on with the last one. */
function wordsAt({ words: fitting, begins }: Place): StandaloneSymbol[] {
    const goesOn = ['in', 'subsets', 'disjoint', 'not', 'and', 'or', 'implies', 'iff', 'else', 'instanceOf', 'specializes', 'of'];
    return words(fitting, 'Tonto keyword').map(s => ({ ...s, rank: begins && goesOn.includes(s.label) ? Rank.Continuing : Rank.Word }));
}
