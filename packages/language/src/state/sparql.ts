import { pathsBetween } from './accumulated.js';
import type { Kind } from './expressions.js';
import { and, boundBy, compare, free, freeIn, hasCount, not, or, read, renewed, separated, some, substitute, walk, type Comparison, type Formula, type Term, type Variable } from './logic.js';
import type { Slot } from './schema.js';
import { Symbols, Untranslatable } from './symbols.js';
import { kindsOf, type Axiom, type Rule, type Theory } from './theory.js';

/** How a graph writes what the axioms name. */
export interface GraphTerms {
    /** A class, or a datatype whose values are nodes. */
    classifier(type: string): string;
    /** The property of an association, from its source, or of an attribute. */
    property(slot: Slot): string;
    /** The property and those below it, with "^" before one that runs the other way. */
    paths(slot: Slot): readonly string[];
    entity(name: string): string;
    value(kind: Kind, text: string): string;
    /** Whether some times are "xsd:dateTimeStamp", which not every engine compares with "xsd:dateTime". */
    readonly hasTimeStamps: boolean;
}

/** A query about the instances of some classes, or about the whole graph if there are none. */
export interface GraphQuery {
    targets: readonly string[];
    /** Whether it is about the types of the ontology too. */
    withTypes: boolean;
    text: string;
}

/** The node that a query is about, with what its classes say of it. */
interface Subject { variable: Variable; targets: readonly string[]; types: ReadonlySet<string>; natures: ReadonlySet<string> }

/** A line of a group of patterns, with what it gives a value to and what it needs a value of. */
interface Part { form: 'pattern' | 'value' | 'filter'; pieces: readonly (string | Variable)[]; binds: readonly Variable[]; needs: readonly Variable[] }

/** What the surrounding groups have bound, and the lines that did. */
interface Outer { bound: ReadonlySet<Variable>; parts: readonly Part[] }

const opposite: Record<Comparison, Comparison> = { '=': '!=', '!=': '=', '<': '>=', '>=': '<', '>': '<=', '<=': '>' };

/**
 * SPARQL for a graph that describes one state (gufo-mapping.md, 19.3). What
 * is defined does not come from the graph: the definition itself takes its
 * place in every query. A claim about it is then never its own evidence, and
 * no query depends on another having run before.
 *
 * A group of patterns is evaluated before what surrounds it, so every
 * alternative and every count repeats the patterns for the variables that it
 * reads from outside. Only "EXISTS" sees the values of the enclosing group.
 */
export class Sparql {
    private readonly rules = new Map<string | Slot, Rule>();
    private ids = 0;
    private self?: Subject;
    /** How many tests with "EXISTS" are around what is being written. */
    private depth = 0;
    /** The type of each variable for a value with attributes, which are what tells two of them apart. It can be a class with such values among its instances. */
    private readonly structures = new Map<Variable, string>();

    constructor(private readonly theory: Theory, private readonly terms: GraphTerms) {
        for (const rule of theory.rules) this.rules.set(rule.head, rule);
    }

    private get schema() { return this.theory.schema; }

    /** Whether a formula reads something that a definition gives, so that no pattern over the graph alone is enough. */
    isComputed(...formulas: Formula[]): boolean {
        return formulas.some(f => [...walk(f)].some(part => part.op === 'instance' && this.rules.has(part.type) || part.op === 'link' && this.rules.has(part.slot) ||
            part.op === 'reach' && part.slots.some(slot => this.rules.has(slot.forward)) || part.op === 'classified' && part.candidates.length > 0));
    }

    /** The counterexamples to an axiom. */
    violations({ variables, domain, condition }: Axiom): GraphQuery {
        return this.about(variables[0], domain, () => this.select(this.others(variables), [domain, this.distinct(not(condition))]));
    }

    private others(variables: readonly Variable[]): readonly Variable[] {
        return variables.filter(v => v !== this.self?.variable);
    }

    /** What a graph says of something defined and its definition does not give. */
    contradictions({ head, variables, domain, condition }: Rule): GraphQuery {
        const [x, y] = variables, claim: Formula = typeof head === 'string' ? { op: 'instance', of: read(x), type: head } : { op: 'link', slot: head, left: read(x), right: read(y) };
        return this.about(x, typeof head === 'string' ? claim : and({ op: 'instance', of: read(x), type: head.owner }), () =>
            this.select(this.others(y ? [x, y] : [x]), [this.distinct(not(and(domain, condition)))], this.pattern(claim, () => false)));
    }

    /** The triples that a definition gives. */
    consequences({ head, variables, domain, condition }: Rule): GraphQuery {
        const [x, y] = variables, anchor: Formula = { op: 'instance', of: read(x), type: typeof head === 'string' ? head : head.owner };
        return this.about(x, and(anchor, domain), () => {
            if (!this.self) throw new Untranslatable('a rule starts from the instances of a class, and no class that a graph states has them all');
            for (const part of walk(condition)) if (part.op === 'instance' && part.composed && part.of.op === 'variable' && variables.includes(part.of.variable)) {
                throw new Untranslatable(`it puts together a value of ${part.type}, and a query selects among the values that there are`);
            }
            const bodies = this.group([domain, this.distinct(condition)], { bound: new Set([x]), parts: [] });
            for (const body of bodies) if (y && !body.some(part => part.binds.includes(y))) throw new Untranslatable(`nothing lists the values of ${y.name}`);
            const names = this.names();
            const triple = typeof head === 'string' ? `$this a ${this.terms.classifier(head)}` : `$this ${this.terms.property(head)} ${names(y)}`;
            return `CONSTRUCT { ${triple} . }\nWHERE ${this.written(bodies, names)}`;
        });
    }

    /** Runs a translation about the instances of an ordinary class, to which the variable belongs. */
    private about(variable: Variable | undefined, domain: Formula, text: () => string): GraphQuery {
        this.structures.clear();
        this.ids = 0;
        this.self = variable && this.anchor(variable, domain);
        return { targets: this.self?.targets ?? [], withTypes: !!this.self?.natures.has('types'), text: text() };
    }

    /** The ordinary classes to which everything in a domain belongs. */
    private anchor(x: Variable, domain: Formula): Subject | undefined {
        for (const f of domain.op === 'and' ? domain.args : [domain]) {
            if (f.op !== 'instance' || f.of.op !== 'variable' || f.of.variable !== x) continue;
            const above = [...this.schema.lineage.get(f.type) ?? []].filter(t => !this.rules.has(t));
            const nearest = above.find(t => !above.some(u => u !== t && this.schema.lineage.get(u)!.has(t)));
            if (nearest) return { variable: x, targets: [nearest], types: this.schema.lineage.get(nearest)!, natures: new Set() };
        }
        // A defined non-sortal without a supertype selects among everything of its natures.
        const natures = [...walk(domain)].flatMap(f => f.op === 'nature' && f.of.op === 'variable' && f.of.variable === x ? [f.nature] : []);
        const defined = domain.op === 'instance' ? this.rules.get(domain.type)?.domain : undefined;
        if (defined) return this.anchor(x, renewed(defined, new Map([[this.rules.get((domain as { type: string }).type)!.variables[0], read(x)]]), like => this.fresh(like)));
        const targets = natures.flatMap(nature => kindsOf(this.theory, nature));
        return natures.length ? { variable: x, targets: [...new Set(targets)], types: new Set(), natures: new Set(natures) } : undefined;
    }

    /** With a variable of its own for each quantifier, since a nested group sees the values of the ones around it. */
    private distinct(f: Formula): Formula {
        return renewed(f, new Map(), like => this.fresh(like));
    }

    private fresh(like: Pick<Variable, 'name' | 'kind'>): Variable {
        return { id: --this.ids, name: like.name, kind: like.kind };
    }

    /** The value of a result, if there is one, has the name by which SHACL reports it. */
    private names(value?: Variable): (variable: Variable) => string {
        const symbols = new Symbols(['this', 'path', 'message', 'failure', 'shapesGraph', 'currentShape']);
        if (value) symbols.of(String(value.id), 'value');
        return v => v === this.self?.variable ? '$this' : `?${symbols.of(String(v.id), v.name)}`;
    }

    /** SHACL reports what "?value" has. The node that it validates is another one where a query has no class of its own. */
    private select(variables: readonly Variable[], formulas: Formula[], start: readonly Part[] = []): string {
        const { self } = this, names = this.names(variables[0]);
        const bodies = this.group(formulas, { bound: new Set(self && [self.variable]), parts: [] }, start);
        return `SELECT DISTINCT $this${variables.map(v => ` ${names(v)}`).join('')}\nWHERE ${this.written(bodies, names)}`;
    }

    // Patterns.

    /** The datatypes with attributes whose values something of a type can be. */
    private structured(type: string | undefined): string[] {
        const { schema } = this;
        if (type === undefined) return [];
        return schema.kindOfType(type) === 'entity' ? [...schema.grouped.keys()].filter(t => schema.isStructured(t) && schema.lineageOf(t).has(type)) : schema.isStructured(type) ? schema.datatypesBelow(type) : [];
    }

    /** Whether two values are the same one only if a graph writes them the same way. */
    private isIdentified(kind: Kind, type?: string): boolean {
        return kind === 'entity' ? !this.structured(type).length : kind === 'string' || kind.startsWith('enum ');
    }

    /** The text of a value that is given with its attributes. */
    private madeOf(term: Term): string | undefined {
        const text = term.op === 'entity' && this.schema.isValue(term.name) ? term.name : term.op === 'value' && term.kind === 'data' ? term.text : undefined;
        return text !== undefined && /^\S+ \{/.test(text) ? text : undefined;
    }

    private piece(term: Term): string | Variable {
        switch (term.op) {
            case 'variable': return term.variable;
            case 'entity': case 'value': if (this.madeOf(term) !== undefined) throw new Untranslatable(`it names the value ${this.madeOf(term)}, and a graph has a node of its own wherever something has it`);
        }
        switch (term.op) {
            case 'entity': return this.terms.entity(term.name);
            case 'value': return this.terms.value(term.kind, term.text);
            default: throw new Error(`No node for "${term.op}".`);
        }
    }

    /** The steps from a node to its classes. An instantiation property says the same as "rdf:type" for the types that it classifies. */
    private typePath(type?: string): string {
        const lineage = type === undefined ? undefined : this.schema.lineage.get(type);
        const also = this.schema.relations.filter(slot => slot.relation!.stereotype === 'instantiation' && this.schema.lineage.has(slot.owner) &&
            (!lineage || lineage.has(slot.owner) || this.schema.lineage.get(slot.owner)?.has(type!))).flatMap(slot => this.terms.paths(slot));
        return `${also.length ? `(rdf:type|${also.join('|')})` : 'rdf:type'}/rdfs:subClassOf*`;
    }

    /**
     * The paths that say the same as a link. For a defined relation there are
     * some if its definition says no more than that its ends are connected.
     */
    private stepsOf(slot: Slot): string[] {
        const rule = this.rules.get(slot.forward);
        if (!rule) return [...this.terms.paths(slot)];
        const [x, y] = slot === slot.forward ? rule.variables : [...rule.variables].reverse();
        const paths = pathsBetween(this.theory, and(rule.domain, rule.condition), x, y);
        if (!paths) throw new Untranslatable(`it repeats ${this.schema.step(slot)}, whose definition says more than which links connect two entities, and a property path cannot`);
        const joined = (steps: readonly string[]) => steps.length === 1 ? steps[0] : `(${steps.join('|')})`;
        return paths.map(path => {
            const steps = path.map(({ slots, repeated }) => {
                const step = joined(slots.flatMap(s => this.stepsOf(s)));
                return repeated ? `${/^(\(.*\)|[^/^|]*)$/.test(step) ? step : `(${step})`}+` : step;
            });
            return steps.length === 1 ? steps[0] : `(${steps.join('/')})`;
        });
    }

    /**
     * The pattern for an atom about what a graph states. A second mention of a
     * number or a date is compared by its value, since 1 and 1.0 are two terms.
     */
    private pattern(f: Formula, isBound: (v: Variable) => boolean): Part[] {
        const extra: Part[] = [];
        const node = (term: Term, kind: Kind, type?: string): string | Variable => {
            const isMade = this.structured(type).length > 0, isUnique = term.op === 'entity' && this.madeOf(term) === undefined;
            if (isMade && term.op === 'variable' && !this.structures.has(term.variable)) this.structures.set(term.variable, type!);
            if (this.isIdentified(kind, type) || isUnique || term.op === 'variable' && (!isBound(term.variable) || term.variable === this.self?.variable && kind === 'entity')) return this.piece(term);
            const other = this.fresh({ name: term.op === 'variable' ? term.variable.name : 'value', kind });
            if (isMade) this.structures.set(other, type!);
            extra.push(this.filter(this.equal(read(other), term), [other, ...freeIn(term)]));
            return other;
        };
        // Whatever has another condition is something that the ontology or the state is about.
        const isOpen = (piece: string | Variable): piece is Variable => typeof piece !== 'string' && !isBound(piece);
        const line = (left: string | Variable, path: string, right: string | Variable): Part[] =>
            [{ form: 'pattern', pieces: [left, ` ${path} `, right, ' .'], binds: [left, right].filter((p): p is Variable => typeof p !== 'string'), needs: [] }, ...extra];
        switch (f.op) {
            case 'instance': {
                const { schema } = this;
                if (f.composed && isOpen(this.piece(f.of))) throw new Untranslatable(`it puts together a value of ${f.type}, and a query selects among the values that there are`);
                if (!schema.classes.has(f.type) && !schema.isStructured(f.type) && !schema.enumerations.has(f.type)) throw new Untranslatable(`the values of ${f.type} cannot be listed`);
                return line(this.piece(f.of), schema.classes.has(f.type) ? this.typePath(f.type) : 'rdf:type', this.terms.classifier(f.type));
            }
            case 'nature': {
                const of = this.piece(f.of);
                return [...line(of, 'rdf:type', 'owl:Class'), ...isOpen(of) ? [this.filter(this.isType(of), [of])] : []];
            }
            case 'classified': {
                const type = this.piece(f.type), step = this.typePath();
                const defined = [...this.rules.keys()].filter(head => typeof head === 'string').map(head => this.terms.classifier(head));
                return [...line(this.piece(f.of), f.repeated ? `(${step})+` : step, type), ...isOpen(type) ? [this.filter(this.isType(type), [type])] : [],
                    ...defined.length && typeof type !== 'string' ? [this.filter([type, ` NOT IN (${defined.join(', ')})`], [type])] : []];
            }
            case 'specializes': {
                const ends = [this.piece(f.specific), this.piece(f.general)], [specific, general] = ends;
                return [...line(specific, 'rdfs:subClassOf+', general), this.filter([specific, ' != ', general, ...ends.filter(isOpen).flatMap(p => [' && ', ...this.isType(p)])], ends.filter(p => typeof p !== 'string'))];
            }
            case 'link': case 'reach': {
                const slots = f.op === 'link' ? [f.slot] : f.slots, [slot] = slots;
                // A link here is one that a graph states, also of a defined relation, whose links are claims.
                const steps = slots.flatMap(s => f.op === 'link' ? this.terms.paths(s) : this.stepsOf(s)), path = steps.length === 1 ? steps[0] : `(${steps.join('|')})`;
                const [left, right] = [node(f.left, slot.relation ? slot.inverse!.kind : this.schema.kindOfType(slot.owner), slot.owner), node(f.right, slot.kind, slot.target)];
                const single = steps.length === 1 && /^\^[^/|]*$/.test(path) ? path.slice(1) : undefined;
                if (f.op === 'reach') return line(left, single || steps.length === 1 && /\/.*\//.test(path) ? `(${path})+` : `${path}+`, right);
                return single ? line(right, single, left) : line(left, path, right);
            }
            default: throw new Error(`No pattern for "${f.op}".`);
        }
    }

    /** Leaves out the vocabularies above the classes of the ontology, and the restrictions between them. */
    private isType(type: string | Variable): (string | Variable)[] {
        return ['isIRI(', type, ') && !REGEX(STR(', type, `), '^http://(www.w3.org/|purl.org/nemo/gufo#)')`];
    }

    private filter(pieces: readonly (string | Variable)[], needs: Iterable<Variable>): Part {
        return { form: 'filter', pieces: ['FILTER(', ...pieces, ')'], binds: [], needs: [...needs] };
    }

    private equal(a: Term, b: Term): (string | Variable)[] {
        const { schema } = this, [first, second] = [a, b].map(t => this.madeOf(t));
        if (first !== undefined && second !== undefined) return ['(', first === second ? '1 = 1' : '1 = 0', ')'];
        if (first !== undefined || second !== undefined) return first !== undefined ? this.equalsValue(b, first) : this.equalsValue(a, second!);
        const [x, y] = [this.piece(a), this.piece(b)], types = [a, b].map(t => t.op === 'variable' ? this.structures.get(t.variable) : undefined);
        const type = types.find(t => t !== undefined), isClass = type !== undefined && schema.kindOfType(type) === 'entity';
        // Something that has a name, or that no such value can be, is itself.
        const below = isClass && (a.op !== 'variable' || b.op !== 'variable' || types.some(t => t === undefined)) ? [] : this.structured(type);
        const fields = schema.slots.filter(s => !s.relation && below.some(t => schema.lineageOf(t).has(s.owner)));
        if (!fields.length && !(isClass && below.length)) return [...this.comparable(a), ' = ', ...this.comparable(b)];
        // Two values of a datatype with the same attributes are one value, and a graph can have a node for each.
        const within = (from: string | Variable, to: string | Variable) => fields.flatMap(field => {
            const [v, w] = [this.fresh({ name: field.name!, kind: field.kind }), this.fresh({ name: field.name!, kind: field.kind })], path = this.terms.paths(field).join('|');
            if (this.structured(field.target).length) for (const each of [v, w]) this.structures.set(each, field.target);
            return [' && NOT EXISTS { ', from, ` ${path} `, v, ' . FILTER(NOT EXISTS { ', to, ` ${path} `, w, ' . FILTER(', ...this.equal(read(v), read(w)), ') }) }'];
        });
        // A value of a more specific datatype is another value, also one with the same attributes.
        const typed = (from: string | Variable, to: string | Variable) => {
            const kind = this.fresh({ name: 'type', kind: 'entity' });
            return below.length === 1 && !isClass ? [] : [' && NOT EXISTS { ', from, ' rdf:type ', kind, ' . FILTER(NOT EXISTS { ', to, ' rdf:type ', kind, ' }) }'];
        };
        const datatype = this.fresh({ name: 'datatype', kind: 'entity' }), isOne = (of: string | Variable) => isClass ? [' && EXISTS { ', of, ' rdf:type/rdfs:subClassOf* ', datatype, ' . FILTER(', datatype, ` IN (${below.filter(t => !below.some(u => u !== t && schema.lineageOf(t).has(u))).map(t => this.terms.classifier(t)).join(', ')})) }`] : [];
        return ['(', x, ' = ', y, ' || ', ...[...isOne(x), ...typed(x, y), ...typed(y, x), ...within(x, y), ...within(y, x)].map((piece, i) => i || typeof piece !== 'string' ? piece : piece.slice(4)), ')'];
    }

    /** Whether something is a value with these attributes and no others. */
    private equalsValue(of: Term, value: string): (string | Variable)[] {
        const { schema } = this, x = this.piece(of), type = value.slice(0, value.indexOf(' ')), lineage = schema.lineageOf(type), isOf = (t: string) => ['EXISTS { ', x, ` rdf:type/rdfs:subClassOf* ${this.terms.classifier(t)} }`];
        const more = schema.datatypesBelow(type).filter(t => t !== type).flatMap(t => [' && NOT ', ...isOf(t)]);
        const fields = schema.slots.filter(s => !s.relation && lineage.has(s.owner)).flatMap(field => {
            const path = this.terms.paths(field).join('|'), given = [...field.data.get(value) ?? []].map(text => (field.kind === 'entity' ? { op: 'entity', name: text } : { op: 'value', kind: field.kind, text }) as Term);
            const other = () => { const v = this.fresh({ name: field.name!, kind: field.kind }); if (this.structured(field.target).length) this.structures.set(v, field.target); return v; };
            const any = other(), wrong = given.flatMap((g, i) => [...i ? [' || '] : [], ...this.equal(read(any), g)]);
            return [' && NOT EXISTS { ', x, ` ${path} `, any, ...given.length ? [' . FILTER(!(', ...wrong, '))'] : [], ' }',
                ...given.flatMap(g => { const v = other(); return [' && EXISTS { ', x, ` ${path} `, v, ' . FILTER(', ...this.equal(read(v), g), ') }']; })];
        });
        return ['(', ...isOf(type), ...more, ...fields, ')'];
    }

    /** A term as an operand. */
    private comparable(term: Term): (string | Variable)[] {
        const piece = this.piece(term);
        if (term.op === 'variable' && term.variable.kind === 'datetime' && this.terms.hasTimeStamps) return ['xsd:dateTime(STR(', piece, '))'];
        return [piece];
    }

    /** Pieces that are more than a comparison of two terms take part in others only between parentheses. */
    private isAttributed(pieces: readonly (string | Variable)[]): boolean {
        return pieces[0] === '(';
    }

    // Groups.

    /** What stands for an atom about something defined, or for one that a graph does not state as such. */
    private unfolded(f: Formula): Formula | undefined {
        const from = (rule: Rule, ...terms: Term[]) =>
            renewed(and(rule.domain, rule.condition), new Map(rule.variables.map((v, i) => [v, terms[i]])), like => this.fresh(like));
        if (f.op === 'instance') {
            const made = this.rules.has(f.type) ? undefined : this.madeOf(f.of);
            return made !== undefined ? this.schema.lineageOf(made.slice(0, made.indexOf(' '))).has(f.type) ? and() : or() : this.rules.has(f.type) ? from(this.rules.get(f.type)!, f.of) : undefined;
        }
        // The attributes of a value are known without a graph that has it.
        const made = f.op === 'link' && !f.slot.relation && !this.rules.has(f.slot) ? this.madeOf(f.left) : undefined;
        if (f.op === 'link' && made !== undefined) return or(...[...f.slot.data.get(made) ?? []].map(text => compare('=', f.right, f.slot.kind === 'entity' ? { op: 'entity', name: text } : { op: 'value', kind: f.slot.kind, text })));
        if (f.op === 'link') return this.rules.has(f.slot) ? from(this.rules.get(f.slot)!, f.left, f.right) : undefined;
        if (f.op === 'classified' && f.candidates.length) {
            if (f.repeated) throw new Untranslatable('it repeats a step through types that are defined, and a property path follows only what a graph states');
            return or({ ...f, candidates: [] }, ...f.candidates.map(type => and(compare('=', f.type, { op: 'entity', name: type }), { op: 'instance', of: f.of, type })));
        }
        if (f.op !== 'nature' || f.nature === 'types') return undefined;
        return or(...kindsOf(this.theory, f.nature).map((type): Formula => ({ op: 'instance', of: f.of, type })));
    }

    private isKnown(f: Formula): boolean {
        const { self } = this, isAbout = (term: Term) => term.op === 'variable' && term.variable === self?.variable;
        if (f.op === 'or') return f.args.length > 0 && f.args.every(g => g.op === 'nature' && isAbout(g.of)) && [...self?.natures ?? []].every(n => f.args.some(g => g.op === 'nature' && g.nature === n)) && !!self?.natures.size;
        return f.op === 'instance' && isAbout(f.of) && self!.types.has(f.type);
    }

    /** The groups of patterns that together match where every one of some formulas holds. */
    private group(formulas: readonly Formula[], outer: Outer, start: readonly Part[] = [], quantified: ReadonlySet<Variable> = new Set()): Part[][] {
        const pending = [...formulas], taken = [...start], here = new Set(quantified);
        const isBound = (v: Variable) => outer.bound.has(v) || taken.some(part => part.binds.includes(v));
        const take = (test: (f: Formula) => boolean) => {
            const at = pending.findIndex(test);
            return at < 0 ? undefined : pending.splice(at, 1)[0];
        };
        for (;;) {
            if (pending.some(f => f.op === 'or' && !f.args.length)) return [];
            take(f => f.op === 'or' && this.isKnown(f));
            const conjunction = take(f => f.op === 'and' || f.op === 'some');
            if (conjunction) {
                pending.push(...conjunction.op === 'and' ? conjunction.args : conjunction.op === 'some' ? [conjunction.body] : []);
                if (conjunction.op === 'some') here.add(conjunction.variable);
                continue;
            }
            const negation = take(f => f.op === 'not' && ['and', 'or', 'implies', 'all', 'compare', 'not'].includes(f.arg.op));
            if (negation?.op === 'not') {
                pending.push(this.negated(negation.arg));
                continue;
            }
            // A value that an axiom puts together is looked for among the ones that something else gives.
            const isComposed = (f: Formula): f is Formula & { op: 'instance' } => f.op === 'instance' && !!f.composed;
            // Its attributes say which value it is, and not that there is one.
            const isPart = (f: Formula) => f.op === 'link' && !f.slot.relation && f.left.op === 'variable' && !isBound(f.left.variable) && pending.some(g => isComposed(g) && free(g).has((f.left as { variable: Variable }).variable));
            // Nor does a type whose values cannot be listed, as long as something else can.
            const isOpen = (f: Formula) => f.op === 'instance' && !f.composed && f.of.op === 'variable' && !isBound(f.of.variable) && !this.isKnown(f) && (this.schema.isStructured(f.type) || !!this.schema.valuesBelow(f.type).length);
            const atom = take(f => ['instance', 'link', 'reach'].includes(f.op) && !isComposed(f) && !isPart(f) && !isOpen(f)) ?? take(f => ['nature', 'classified', 'specializes'].includes(f.op)) ?? take(isComposed);
            if (atom) {
                if (this.isKnown(atom)) continue;
                const plain = separated(atom, term => ['count', 'sum', 'arithmetic'].includes(term.op), () => this.fresh({ name: 'n', kind: 'number' }));
                const definition = plain === atom ? this.unfolded(atom) : plain;
                if (definition) pending.push(definition);
                else taken.push(...this.pattern(atom, isBound));
                continue;
            }
            const equation = take(f => f.op === 'compare' && f.operator === '=' && [[f.left, f.right], [f.right, f.left]].some(([a, b]) =>
                a.op === 'variable' && !isBound(a.variable) && [...freeIn(b)].every(isBound)));
            if (equation?.op === 'compare') {
                const [own, other] = equation.left.op === 'variable' && !isBound(equation.left.variable) ? [equation.left, equation.right] : [equation.right, equation.left];
                const { variable } = own as { variable: Variable };
                // Only this group reads the variable, so what it equals can take its place.
                if (here.has(variable) && !hasCount(other)) {
                    pending.splice(0, pending.length, ...pending.map(f => substitute(f, variable, other)));
                    continue;
                }
                const { pieces, added } = this.operand(other, outer, taken);
                if (this.madeOf(other) !== undefined) this.piece(other);
                const type = other.op === 'variable' && this.structures.get(other.variable);
                if (type) this.structures.set(variable, type);
                taken.push(...added, { form: 'value', pieces: ['BIND(', ...pieces, ' AS ', variable, ')'], binds: [variable], needs: [...freeIn(other), ...added.flatMap(p => p.binds)] });
                continue;
            }
            const choice = pending.findIndex(f => f.op === 'or' && ![...free(f)].every(isBound));
            if (choice >= 0) {
                const [f] = pending.splice(choice, 1) as (Formula & { op: 'or' })[];
                return f.args.flatMap(arg => this.group([arg, ...pending], outer, taken, here));
            }
            const listed = take(isOpen);
            if (!listed) break;
            const definition = this.unfolded(listed);
            if (definition) pending.push(definition);
            else taken.push(...this.pattern(listed, isBound));
        }
        const inner: Outer = { bound: new Set([...outer.bound, ...taken.flatMap(part => part.binds)]), parts: [...outer.parts, ...taken] };
        const filters: Part[] = [];
        for (const f of pending) {
            const open = [...free(f)].find(v => !inner.bound.has(v));
            if (open) throw new Untranslatable(`nothing lists the values of ${open.name}`);
            if (f.op === 'compare') {
                const [a, b] = [f.left, f.right].map(t => this.operand(t, outer, taken)), isPlain = f.operator === '=' || f.operator === '!=';
                taken.push(...a.added, ...b.added);
                const same = isPlain && a.term && b.term && this.equal(a.term, b.term);
                filters.push(this.filter(same && this.isAttributed(same) ? [f.operator === '=' ? '' : '!', ...same] : [...a.pieces, ` ${f.operator} `, ...b.pieces], free(f)));
            } else {
                const test = this.test(f, inner);
                if (test.length === 1 && test[0] === 'false') return [];
                if (test.length > 1 || test[0] !== 'true') filters.push(this.filter(test, free(f)));
            }
        }
        return [[...taken, ...filters]];
    }

    private negated(f: Formula): Formula {
        switch (f.op) {
            case 'and': return or(...f.args.map(not));
            case 'or': return and(...f.args.map(not));
            case 'implies': return and(f.args[0], not(f.args[1]));
            case 'all': return { op: 'some', variable: f.variable, body: and(f.args[0], not(f.args[1])) };
            // Both sides have a value here, so the opposite holds where this does not.
            case 'compare': return compare(opposite[f.operator], f.left, f.right);
            case 'not': return f.arg;
            default: throw new Error(`No negation for "${f.op}".`);
        }
    }

    /** A condition on values that are all known, as an expression. */
    private test(f: Formula, outer: Outer): (string | Variable)[] {
        // What decides the whole on its own, and what makes no difference to it.
        const joined = (args: readonly Formula[], by: string, none: string, decisive: string) => {
            const tests = args.map(arg => this.test(arg, outer)).filter(test => test.length > 1 || test[0] !== none);
            if (tests.some(test => test.length === 1 && test[0] === decisive)) return [decisive];
            return tests.length > 1 ? ['(', ...tests.flatMap((test, i) => [...i ? [` ${by} `] : [], ...test]), ')'] : tests[0] ?? [none];
        };
        switch (f.op) {
            case 'and': return joined(f.args, '&&', 'true', 'false');
            case 'or': return joined(f.args, '||', 'false', 'true');
            case 'implies': return this.test(or(not(f.args[0]), f.args[1]), outer);
            case 'iff': return ['(', ...this.test(f.args[0], outer), ' = ', ...this.test(f.args[1], outer), ')'];
            case 'not': return f.arg.op === 'some' || !['and', 'or', 'implies', 'iff', 'all', 'compare', 'not'].includes(f.arg.op) ? this.exists(f.arg, outer, true)
                : f.arg.op === 'iff' ? ['(', ...this.test(f.arg.args[0], outer), ' != ', ...this.test(f.arg.args[1], outer), ')'] : this.test(this.negated(f.arg), outer);
            case 'all': return this.exists(and(f.args[0], not(f.args[1])), outer, true);
            case 'compare': {
                const few = this.few(f);
                if (few) return this.test(few, outer);
                if (hasCount(f.left) || hasCount(f.right)) return this.exists(f, outer);
                const equal = ['=', '!='].includes(f.operator) && f.left.op !== 'arithmetic' && f.right.op !== 'arithmetic' ? this.equal(f.left, f.right) : undefined;
                if (equal && this.isAttributed(equal)) return [f.operator === '=' ? '' : '!', ...equal];
                return ['(', ...this.operand(f.left, outer, []).pieces, ` ${f.operator} `, ...this.operand(f.right, outer, []).pieces, ')'];
            }
            default: return this.exists(f, outer);
        }
    }

    /** A bound of none or one says the same without a count. */
    private few(f: Formula & { op: 'compare' }): Formula | undefined {
        const { operator, left, right } = f;
        if (left.op !== 'count' || right.op !== 'value' || right.text !== '0' && right.text !== '1') return undefined;
        const { variable, body } = left, other = this.fresh(variable), another = renewed(body, new Map([[variable, read(other)]]), like => this.fresh(like));
        const any = some(variable, body), several = some(variable, some(other, and(body, another, compare('!=', read(variable), read(other)))));
        const isZero = right.text === '0', atLeast = (n: number): Formula => n < 1 ? and() : n === 1 ? any : several, n = isZero ? 0 : 1;
        switch (operator) {
            case '>=': return atLeast(n);
            case '>': return atLeast(n + 1);
            case '<': return not(atLeast(n));
            case '<=': return not(atLeast(n + 1));
            case '=': return and(atLeast(n), not(atLeast(n + 1)));
            case '!=': return or(not(atLeast(n)), atLeast(n + 1));
        }
    }

    private exists(f: Formula, outer: Outer, isAbsent = false): (string | Variable)[] {
        if (this.isKnown(f)) return [String(!isAbsent)];
        this.depth++;
        const bodies = this.group([f], outer);
        this.depth--;
        if (!bodies.length) return [String(isAbsent)];
        // Each alternative is a test of its own, since a filter within one of a "UNION" would not see the values from outside.
        const tests = bodies.map(body => [isAbsent ? 'NOT EXISTS { ' : 'EXISTS { ', ...this.lines(body).flatMap((line, i) => [...i ? [' '] : [], ...line]), ' }']);
        return tests.length === 1 ? tests[0] : ['(', ...tests.flatMap((test, i) => [...i ? [isAbsent ? ' && ' : ' || '] : [], ...test]), ')'];
    }

    private operand(term: Term, outer: Outer, taken: readonly Part[]): { pieces: (string | Variable)[]; added: Part[]; term?: Term } {
        if (term.op === 'arithmetic') {
            const [a, b] = term.args.map(t => this.operand(t, outer, taken));
            return { pieces: ['(', ...a.pieces, ` ${term.operator} `, ...b.pieces, ')'], added: [...a.added, ...b.added] };
        }
        if (term.op === 'value' && term.kind === 'number' && term.text.startsWith('-')) return { pieces: [`(${this.terms.value('number', term.text)})`], added: [] };
        // What compares with such a value does so by its attributes.
        if (this.madeOf(term) !== undefined) return { pieces: [], added: [], term };
        if (term.op !== 'count' && term.op !== 'sum') return { pieces: this.comparable(term), added: [], term };
        const { body } = term, own = term.op === 'count' ? [term.variable] : term.variables, outside = [...free(body)].filter(v => !boundBy(term).includes(v) && v !== this.self?.variable);
        const self = this.self ? [this.self.variable] : [], context = this.grounding(outside, [...outer.parts, ...taken]);
        const inner: Outer = { bound: new Set(self), parts: [] }, bodies = this.group([body], inner, context);
        for (const v of own) if (!this.isIdentified(v.kind, this.structures.get(v))) for (const found of bodies) this.requireRepresentative(v, found, body, context, inner);
        const [some, n, one] = ['found', term.op === 'sum' ? 'total' : 'n', 'one'].map(name => this.fresh({ name, kind: 'number' }));
        const binds = context.flatMap(part => part.binds).filter(v => v !== this.self?.variable);
        const written = (found: readonly Part[]) => this.lines(found).flatMap((line, i) => [...i ? [' '] : [], ...line]);
        const groups = bodies.map(written), inside = groups.length === 1 ? groups[0] : groups.flatMap((group, i) => [i ? ' UNION { ' : '{ ', ...group, ' }']);
        /** One row with the number, or the sum of one amount for each combination of the variables. An amount can be written in several ways. */
        const select = (listed: readonly (string | Variable)[], total: Variable, where: readonly (string | Variable)[]) => {
            if (term.op === 'count') return ['SELECT', ...listed, ' (COUNT(DISTINCT ', term.variable, ') AS ', total, ') WHERE { ', ...where, ' } GROUP BY', ...listed];
            const each = [...listed, ...own.flatMap(v => [' ', v])];
            return ['SELECT', ...listed, ' (SUM(', one, ') AS ', total, ') WHERE { SELECT', ...each, ' (MAX(', term.amount, ') AS ', one, ') WHERE { ', ...where, ' } GROUP BY', ...each, ' } GROUP BY', ...listed];
        };
        const isRead = (part: Part) => part.form !== 'pattern' && part.pieces.some(p => typeof p !== 'string' && binds.includes(p));
        if (!this.depth || !bodies.some(found => found.some(isRead))) {
            const listed = [' $this', ...outside.flatMap(v => [' ', v])];
            return { pieces: [n], added: [{ form: 'value', binds: [n], needs: outside, pieces: ['OPTIONAL { ', ...select(listed, some, inside), ' } BIND(COALESCE(', some, ', 0) AS ', n, ')'] }] };
        }
        // Within "EXISTS", rdflib 7.6 hides from the conditions of a nested group what a group around it has bound too. So this one
        // has variables of its own, counts for all of their values, also where there is nothing, and is compared from outside.
        // An "OPTIONAL" would hide them in the same way.
        const copies = new Map(binds.map(v => [v, this.fresh(v)])), renamed = (pieces: readonly (string | Variable)[]) => pieces.map(p => typeof p === 'string' ? p : copies.get(p) ?? p);
        const listed = renamed([' $this', ...outside.flatMap(v => [' ', v])]), same = outside.flatMap((v, i) => [...i ? [' && '] : [], ...this.equal(read(copies.get(v)!), read(v))]);
        return { pieces: [n], added: [{ form: 'value', binds: [n, ...outside.map(v => copies.get(v)!)], needs: outside, pieces: ['{ ', ...select(listed, n, ['{ ', ...renamed(written(context)), ...term.op === 'sum' ? [' BIND(0 AS ', term.amount, ')'] : [], ' }',
            ...groups.flatMap(group => [' UNION { ', ...renamed(group), ' }'])]), ' } FILTER(', ...same, ')'] }] };
    }

    /** Counts the terms of one value once: only the first of them in the order of their texts. */
    private requireRepresentative(variable: Variable, found: Part[], body: Formula, context: readonly Part[], outer: Outer): void {
        if (this.structures.has(variable)) throw new Untranslatable('it counts values that have attributes, and a graph can have several nodes for one of them');
        const other = this.fresh(variable), same = this.equal(read(other), read(variable)), text = (v: Variable): (string | Variable)[] => ['CONCAT(STR(', v, `), ' ', STR(DATATYPE(`, v, ')))'];
        const again = this.group([renewed(body, new Map([[variable, read(other)]]), like => this.fresh(like))], { bound: new Set([...outer.bound, variable, ...found.flatMap(p => p.binds)]), parts: context });
        for (const group of again) {
            const lines = this.lines([...group, this.filter([...same, ' && ', ...text(other), ' < ', ...text(variable)], [other, variable])]);
            found.push(this.filter(['NOT EXISTS { ', ...lines.flatMap((line, i) => [...i ? [' '] : [], ...line]), ' }'], [variable]));
        }
    }

    /** The lines that give some variables their values. */
    private grounding(variables: Iterable<Variable>, parts: readonly Part[]): Part[] {
        const found = new Set<Part>(), pending = [...variables];
        for (const v of pending) {
            if (v === this.self?.variable) continue;
            const source = parts.find(part => part.binds.includes(v));
            if (!source) throw new Untranslatable(`nothing lists the values of ${v.name}`);
            if (found.has(source)) continue;
            found.add(source);
            pending.push(...source.needs);
        }
        return parts.filter(part => found.has(part));
    }

    // Text.

    /** The lines of a group: patterns, then what is calculated from them, then the conditions. */
    private lines(parts: readonly Part[]): (readonly (string | Variable)[])[] {
        const text = (part: Part) => part.pieces.map(p => typeof p === 'string' ? p : `?${p.id}`).join('');
        const distinct = [...new Map(parts.map(part => [text(part), part])).values()];
        return (['pattern', 'value', 'filter'] as const).flatMap(form => distinct.filter(part => part.form === form).map(part => part.pieces));
    }

    private written(bodies: readonly Part[][], names: (variable: Variable) => string): string {
        // The types that are asked about are those of the ontology, not the vocabulary in which it is written.
        if (this.self?.natures.has('types')) bodies = bodies.map(parts => [...parts, this.filter(['!REGEX(STR(', this.self!.variable, `), '^http://(www.w3.org/|purl.org/nemo/gufo#)')`], [this.self!.variable])]);
        const groups = bodies.map(body => this.lines(body).map(line => line.map(p => typeof p === 'string' ? p : names(p)).join('')));
        // Not "FILTER(false)", which rdflib 7.6, and so pySHACL, takes for true.
        if (!groups.length) return '{ FILTER(1 = 0) }';
        const inside = groups.length === 1 ? groups[0].map(line => `  ${line}`) : groups.map((lines, i) => `  ${i ? 'UNION ' : ''}{ ${lines.join(' ')} }`);
        return ['{', ...inside, '}'].join('\n');
    }
}
