import { isClassDeclaration, isDatatype, isEnumeration, isExternalRelation, type ClassDeclaration, type Relation } from '../generated/ast.js';
import { closureOf, type OntologyUnit } from '../publication/workspace.js';
import { collectAncestors } from '../utils/generalizations.js';
import { getEndOwner, getNamedEnds, getRelationSource } from '../utils/relations.js';
import type { AxiomDocument } from './evaluate.js';
import { kindOf } from './expressions.js';
import { Vocabulary } from './link.js';
import { parseInput, tokenize } from './parse.js';
import { axiomPlace } from './selection.js';
import { introduced, isName, navigation, type Auxiliary, type Datum, type Definition, type Expression, type Fact, type Ground, type Helpers, type Input, type Name, type Parameter, type StateDiagnostic } from './syntax.js';

/** What an editor holds in place of some files, by their URIs. */
export type Unsaved = ReadonlyMap<string, string>;

/** The axioms that an imported ontology declares. */
export interface ImportedAxioms {
    unit: OntologyUnit;
    documents: readonly AxiomDocument[];
    /** What is wrong with the list, so that not all of them are known. */
    problem?: StateDiagnostic;
}

/** What the imports of an ontology bring along, each after those that it imports itself. */
export function importedAxioms({ root, publication }: Vocabulary, unsaved: Unsaved = new Map()): ImportedAxioms[] {
    const seen = new Set([root]), result: ImportedAxioms[] = [];
    const visit = (unit: OntologyUnit): void => {
        for (const other of unit.dependencies) {
            if (seen.has(other)) continue;
            seen.add(other);
            visit(other);
            const { declaration, root } = other;
            if (!root || !declaration?.axioms.length) continue;
            const documents: AxiomDocument[] = [];
            let problem: StateDiagnostic | undefined;
            for (const [index, name] of declaration.axioms.entries()) {
                try {
                    if (declaration.axioms.indexOf(name) !== index) throw new Error(`List ${name} only once.`);
                    documents.push(publication.axiomDocument(root, name, unsaved));
                } catch (error) {
                    problem = { ...axiomPlace(root.uri.toString(), declaration, index), code: 'publication-configuration', message: String(error) };
                    break;
                }
            }
            result.push({ unit: other, problem, documents });
        }
    };
    visit(root);
    return result;
}

/** The names that follow a word where it begins a statement. */
const declared = (text: string, word: 'individual' | 'invariant'): Name[] => {
    const tokens = tokenize('', text);
    return word === 'individual' ? tokens.flatMap((_, i) => introduced(tokens, i)?.names.map(name => tokens[name]) ?? [])
        : tokens.filter(({ text }, i) => tokens[i - 1]?.text === word && isName(text) && !['.', '@'].includes(tokens[i - 2]?.text) && tokens[i + 1]?.text === ':');
};

/** The places that declare the individuals and the invariants of imported axioms, as the importing ontology writes them. */
export function importedNames(vocabulary: Vocabulary, imported: readonly ImportedAxioms[], word: 'individual' | 'invariant'): Name[] {
    return [...vocabulary.aliases].flatMap(([alias, unit]) => imported.filter(i => i.unit === unit).flatMap(({ documents }) =>
        documents.flatMap(({ source, text }) => declared(text, word).map(n => ({ ...n, source, text: `${alias}.${n.text}` })))));
}

/** The dotted names that the documents of an ontology can write, those of imported individuals and invariants among them. */
export function qualificationsOf(vocabulary: Vocabulary, imported: readonly ImportedAxioms[]): ReadonlyMap<string, string> {
    const names = new Map(vocabulary.qualifications);
    for (const word of ['individual', 'invariant'] as const) for (const { text } of importedNames(vocabulary, imported, word)) {
        const dot = text.indexOf('.');
        names.set(text, vocabulary.prefixOf(vocabulary.aliases.get(text.slice(0, dot))!) + text.slice(dot + 1));
    }
    return names;
}

/** What a name is bound to within an expression. A `let` with two parameters looks like a relation. */
type Bound = ReadonlyMap<string, 'variable' | 'let'>;

const none: ReadonlySet<string> = new Set();

/**
 * Restates the axioms of an imported ontology in the names of the one that
 * imports it, where `Person` is `people.Person`. They have been checked on
 * their own, so each name here has the meaning that it has there, even if the
 * importing ontology uses the same word for something else.
 */
class Terms {
    private readonly own: Vocabulary;
    private readonly prefix: string;
    /** Types, values and individuals. */
    private readonly names = new Map<string, string>();
    private readonly relations = new Map<string, Relation[]>();
    private readonly literals = new Set<string>();
    private readonly classes = new Map<string, ClassDeclaration>();
    private readonly members = new Map<string, ReadonlySet<string>>();
    private readonly auxiliaries = new Map<Auxiliary[], Auxiliary[]>();
    private source = '';

    constructor(private readonly target: Vocabulary, private readonly unit: OntologyUnit, private readonly imported: readonly ImportedAxioms[]) {
        this.own = new Vocabulary(unit, target.publication);
        this.prefix = target.prefixOf(unit);
        const relate = (r: Relation) => {
            if (r.name) this.relations.set(this.own.key(r), [...this.relations.get(this.own.key(r)) ?? [], r]);
        };
        for (const declaration of this.own.packages.flatMap(p => p.declarations)) {
            if (isExternalRelation(declaration)) relate(declaration);
            if (!isClassDeclaration(declaration) && !isDatatype(declaration) && !isEnumeration(declaration)) continue;
            this.names.set(this.own.key(declaration), target.key(declaration));
            if (isEnumeration(declaration)) for (const { name } of declaration.literals) this.literals.add(name);
            if (!isClassDeclaration(declaration)) continue;
            this.classes.set(this.own.key(declaration), declaration);
            declaration.relations.forEach(relate);
        }
        for (const { unit: other, documents } of imported) for (const { text } of closureOf(unit).has(other) ? documents.flatMap(d => declared(d.text, 'individual')) : []) {
            this.names.set(this.own.prefixOf(other) + text, target.prefixOf(other) + text);
        }
    }

    read({ source, text }: AxiomDocument): Input {
        this.source = source;
        const input = parseInput('axioms', text, source, qualificationsOf(this.own, this.imported));
        return {
            ...input, imported: { source, unit: this.unit.id, namespaces: this.own.namespaces },
            individuals: input.individuals.map(n => this.renamed(n)), departed: input.departed.map(n => this.renamed(n)), contexts: input.contexts.map(n => this.renamed(n)),
            // What follows from the axioms, and what they leave open, are questions about the ontology that asks them.
            definitions: input.definitions.filter(d => d.kind !== 'conjecture' && d.kind !== 'independence').map(d => this.definition(d)), helpers: input.helpers.map(h => this.helpers(h)),
            facts: input.facts.map(f => this.fact(f)), entries: input.entries.map(e => e.map(n => this.renamed(n)))
        };
    }

    private name(name: string): string { return this.names.get(name) ?? name; }

    private renamed(name: Name): Name { return { ...name, text: this.name(name.text) }; }

    /** A relation can also be named by its source, as in `Employee.worksFor`. */
    private relation(name: string): string {
        const [known] = this.relations.get(name) ?? [], dot = name.lastIndexOf('.');
        return known ? this.target.key(known) : dot < 0 ? name : this.name(name.slice(0, dot)) + name.slice(dot);
    }

    /** What a path from an instance can begin with. */
    private membersOf(type?: string): ReadonlySet<string> {
        const known = type && this.members.get(type), declaration = type && this.classes.get(type);
        if (known || !declaration) return known || none;
        const lineage = new Set([declaration, ...collectAncestors(declaration)]), found = new Set(navigation);
        for (const { attributes } of lineage) for (const { name } of attributes) found.add(name);
        for (const pkg of this.own.packages) for (const d of pkg.declarations) {
            for (const r of isExternalRelation(d) ? [d] : isClassDeclaration(d) ? d.relations : []) for (const { node, name } of getNamedEnds(r)) {
                const owner = getEndOwner(node);
                if (name && isClassDeclaration(owner) && lineage.has(owner)) found.add(name);
            }
        }
        this.members.set(type, found);
        return found;
    }

    private definition(def: Definition): Definition {
        const { kind, owner, name, parameter, second } = def, isRelation = kind === 'relation';
        const helpers = def.helpers && this.helpers(def.helpers);
        const [relation] = isRelation ? this.relations.get(name) ?? this.relations.get(name.slice(name.lastIndexOf('.') + 1)) ?? [] : [];
        const end = relation && (parameter === 'self' ? getRelationSource(relation) : second === 'self' ? relation.target?.ref : undefined);
        const members = this.membersOf(kind === 'type' ? name : isClassDeclaration(end) ? this.own.key(end) : owner);
        const bound: Bound = new Map([...this.lets(def.helpers), ...[parameter, second].flatMap(p => p && p !== 'self' ? [[p, 'variable'] as const] : [])]);
        return { ...def, helpers, prefix: this.prefix, owner: owner && this.name(owner), body: this.expression(def.body, bound, members),
            name: kind === 'type' ? this.name(name) : isRelation ? this.relation(name) : kind === 'invariant' && !owner && !def.unnamed ? this.prefix + name : name };
    }

    private lets(helpers?: Helpers): Bound {
        return new Map([...helpers?.document ?? [], ...helpers?.block?.auxiliaries ?? []].map(a => [a.name, 'let'] as const));
    }

    /** The auxiliaries of a document are shared by all of its contexts, and stay so. */
    private helpers(helpers: Helpers): Helpers {
        const { document, block } = helpers;
        const restate = (own: Auxiliary[], bound: Bound, members: ReadonlySet<string>) => {
            if (!this.auxiliaries.has(own)) this.auxiliaries.set(own, own.map(a => ({ ...a, parameters: this.parameters(a.parameters),
                body: this.expression(a.body, this.binding(bound, a.parameters), members) })));
            return this.auxiliaries.get(own)!;
        };
        return { source: this.source, document: restate(document, this.lets({ document }), none),
            block: block && { owner: this.name(block.owner), auxiliaries: restate(block.auxiliaries, this.lets(helpers), this.membersOf(block.owner)) } };
    }

    private parameters(parameters?: Parameter[]): Parameter[] | undefined {
        return parameters?.map(p => ({ ...p, type: this.name(p.type) }));
    }

    private binding(bound: Bound, parameters: Parameter[] = []): Bound {
        return new Map([...bound, ...parameters.map(p => [p.name.text, 'variable'] as const)]);
    }

    private expression(expr: Expression, bound: Bound, members: ReadonlySet<string>): Expression {
        const { op, name, args, domains, parameters } = expr;
        if (op === 'let' || op === 'let iff') {
            return { ...expr, parameters: this.parameters(parameters), args: [this.expression(args[0], this.binding(bound, parameters), members),
                this.expression(args[1], new Map(bound).set(name!, 'let'), members)] };
        }
        const inner = new Map(bound);
        const ranges = domains?.map(d => {
            const [values, path] = [d.values, d.path].map(e => e && this.expression(e, new Map(inner), members));
            for (const { text } of d.names) inner.set(text, 'variable');
            return { ...d, type: d.type && this.name(d.type), values, path };
        });
        return { ...expr, ...this.term(expr, bound, members), domains: ranges, args: args.map(a => this.expression(a, inner, members)) };
    }

    private term({ op, name = '', args, namespace }: Expression, bound: Bound, members: ReadonlySet<string>): Partial<Expression> {
        if (op === 'datum' || op === 'unique' || op === 'acyclic') return { name: this.name(name) };
        // With two arguments the name is that of a relation, whatever variable has it too.
        if (op === 'predicate' && args.length === 2) return bound.get(name) === 'let' ? {} : { name: this.relation(name) };
        if (op === 'predicate' || op === 'filter') return bound.has(name) ? {} : { name: this.name(name) };
        if (op !== 'atom' || kindOf(name) !== 'entity' || !namespace && (bound.has(name) || members.has(name))) return {};
        const found = this.names.get(name);
        // The type that is expected decides between a literal and a declaration of the same name.
        return !found ? {} : !namespace && this.literals.has(name) ? { name: found } : { name: found, namespace: namespace ?? this.unit.name };
    }

    private fact(fact: Fact): Fact {
        if (fact.kind === 'claim') return { ...fact, value: this.ground(fact.value) as Datum, type: this.name(fact.type) };
        if (fact.kind === 'membership') return { ...fact, entity: this.ground(fact.entity) as string, type: this.name(fact.type) };
        if (fact.kind === 'pair') return { ...fact, name: this.relation(fact.name), left: this.ground(fact.left), right: this.ground(fact.right) };
        return { ...fact, entity: this.ground(fact.entity) as string, values: fact.values.map(v => this.ground(v)) };
    }

    private ground(value: Ground): Ground {
        if (typeof value !== 'string') {
            return { ...value, datatype: value.datatype && this.renamed(value.datatype), attributes: value.attributes?.map(a => ({ ...a, values: a.values.map(v => this.ground(v)) })) };
        }
        if (kindOf(value) !== 'entity') return value;
        const dot = value.lastIndexOf('.'), type = this.names.get(value.slice(0, Math.max(0, dot)));
        return this.names.get(value) ?? (type ? type + value.slice(dot) : value);
    }
}

/** Read the axioms that have been checked on their own, under a label for each of them. */
export function readImported(target: Vocabulary, imported: readonly ImportedAxioms[], own: readonly AxiomDocument[], label: (source: string) => string = source => source): Input[] {
    // An ontology can import, through others, the one that imports it.
    const all = [...imported, { unit: target.root, documents: own }];
    return imported.flatMap(({ unit, documents }) => {
        const terms = new Terms(target, unit, all);
        return documents.map(({ source, text }) => terms.read({ source: label(source), text }));
    });
}
