import type { AstNode } from 'langium';
import { withoutContext } from './constraint-text.js';
import { isClassDeclaration, isDatatype, isEnumeration, isExternalRelation, isGeneralizationSet, isRelation, type Attribute, type Cardinality, type ClassDeclaration, type GeneralizationSet, type Relation, type RelationEndTarget } from '../generated/ast.js';
import { BUILTIN_DATATYPE_NAMES } from '../workspace/builtin-datatypes.js';
import { closureOf, ownerOf, type OntologyUnit } from '../publication/workspace.js';
import type { Vocabulary } from './link.js';
import { getRelationSource } from '../utils/relations.js';
import { refinedBy } from '../utils/attributes.js';
import { collectAncestors, directSupertypes } from '../utils/generalizations.js';
import { enumeratesCategorizer } from '../utils/mlt-graph.js';
import { isAntiRigid, isSemiRigid, isSortal, isUltimateSortal } from '../validation/stereotype-model.js';
import { classifiesOnly, classifiesTypes, possibleNaturesOf } from '../utils/nature-reasoning.js';
import { areOfDifferentKinds, naturesExclude } from '../utils/disjointness.js';
import { derivationsOf, foundingOf } from '../utils/founding.js';
import { inDocumentOrder, readsBackwards, writeMultiplicity } from '../validation/derivation-checks.js';
import { formatBounds, getBounds } from '../validation/cardinality-checks.js';
import { ordinaryEndRestriction } from '../validation/relation-nature-checks.js';
import { isMemberProperty, type MemberProperty } from './member-properties.js';
import { attempt, fail, isName, isNameless, memberOf, memberProperties, navigation, propositions, type Auxiliary, type Datum, type Definition, type Edit, type Fact, type Ground, type Helpers, type Input, type Location, type Name, type Observer, type Proposition, type Remedy } from './syntax.js';
import { isAbsent, propertyOf } from './idioms.js';
import { change, nearest, onPage, relocated, renamed, repair, restated, separateFacts, similar, statementAt, together, valueMeant, withoutFact, type Page, type Types } from './repairs.js';
import { OntologyEdits } from './ontology-edits.js';
import { enumerationOf, kindOf, mismatch, type Kind, type Receiver, type Structure, type Values } from './expressions.js';
import { Ranges } from './ranges.js';
import { isTemporal, readTemporal } from './temporal.js';
import type { Notify } from './notices.js';

/** One relator or extrinsic mode of the ground reaches a pair through these two links. */
export interface MaterialPath { ground: string; left: Slot; right: Slot }
export interface Founding { slot: Slot; event: string }

export class Slot {
    readonly data = new Map<string, Set<string>>();
    readonly bounds;
    readonly label;
    inverse?: Slot;
    equation?: Definition;
    forward: Slot = this;
    predicate?: Definition;
    cover?: Slot[];
    material?: MaterialPath;
    // How the ground could relate a pair, where it does not say which way is
    // meant. Whatever supplies the pairs then has to respect one of them.
    witnesses?: MaterialPath[];
    // The specific end and the general end must be read from the same
    // receiver, even when their associations run in opposite directions.
    readonly specifics = new Set<Slot>();
    redefines?: Slot;
    /** Where it gets its name. Inverse declarations of one association can both name an end. */
    readonly declarations: AstNode[] = [];
    constant = false;
    addOnly = false;
    ordered = false;
    /** No two instances of its type share a value. */
    unique = false;
    /** The attribute itself, where this is how a more specific type declares it again. */
    readonly root: Slot = this;

    get defined(): boolean {
        return !!(this.equation || this.forward.predicate || this.forward.cover ||
            this.forward.material || this.relation?.stereotype === 'instantiation');
    }

    constructor(readonly owner: string, public name: string | undefined,
        readonly target: string, readonly kind: Kind, cardinality?: Cardinality, readonly relation?: Relation) {
        this.bounds = cardinality ? getBounds(cardinality)! : { lower: 1, upper: 1 };
        this.label = cardinality ? formatBounds(cardinality) : '[1]';
    }

    /**
     * This attribute as a more specific type declares it: the values are the
     * same, and so is the equation, but fewer are possible. Whatever is not
     * said again here is read from the attribute itself.
     */
    refined({ owner, target, bounds, label, constant, addOnly, ordered, unique, declarations }: Pick<Slot, 'owner' | 'target' | 'bounds' | 'label' | 'constant' | 'addOnly' | 'ordered' | 'unique' | 'declarations'>): Slot {
        return Object.assign(Object.create(this.root) as Slot, { owner, target, bounds, label, constant, addOnly, ordered, unique, declarations });
    }

    add(subject: string, value: string): void {
        if (!this.data.has(subject)) this.data.set(subject, new Set());
        this.data.get(subject)!.add(value);
    }

    link(subject: string, value: string): void {
        this.add(subject, value);
        this.inverse?.add(value, subject);
    }

    read(subject: string): Set<string> {
        return this.data.get(subject) ?? new Set();
    }
}

interface ClassGroup {
    at: Location;
    name: string;
    general: string;
    specifics: string[];
    categorizer?: string;
    disjoint: boolean;
    complete: boolean;
    declaration?: GeneralizationSet;
    enumerated?: boolean;
    /** No type beyond the listed ones can instantiate the categorizer. */
    closed?: boolean;
}

/** The simple name of a type, as a member at its end is called. */
const nameAfter = (type: string): string => type[type.lastIndexOf('.') + 1].toLowerCase() + type.slice(type.lastIndexOf('.') + 2);
/** Whether something is written in a state, or in a question about one, and not in the axioms. */
const isAboutState = ({ source }: { source: string }): boolean => source === 'state' || /^query \d+$/.test(source);
const linkName = ({ forward: { relation, owner, target }, name }: Slot): string => relation!.name ?? `${owner}.${name ?? target}`;

// Only an ontology assertion closes the list. Equality observed while
// evaluating a query, or an inclusion of the listed specifics, cannot.
export function instanceList(def: Definition): { classifier: string; names: Set<string> } | undefined {
    if (def.owner || def.body.op !== '=') return;
    const [a, b] = def.body.args;
    const [extension, list] = a.op === 'set' ? [b, a] : [a, b];
    if (extension.op !== '.' || extension.closure || extension.name !== 'instances' ||
        extension.args[0].op !== 'atom' || !extension.args[0].name || list.op !== 'set' ||
        !list.args.every(e => e.op === 'atom' && e.name)) return;
    return { classifier: extension.args[0].name, names: new Set(list.args.map(e => e.name!)) };
}

function closesList(def: Definition, categorizer: string, specifics: string[]): boolean {
    const list = instanceList(def);
    return list?.classifier === categorizer && list.names.size === specifics.length && specifics.every(t => list.names.has(t));
}

/** What a name at some place is expected to be, for whoever wrote another one. */
interface Expected {
    code?: string;
    /** Further names that would fit there. */
    others?: () => Iterable<string>;
    isType?: boolean;
    remedy?: Remedy;
}

/** What a value of a built-in datatype looks like. */
const forms: Partial<Record<Kind, string>> = { number: 'a number', string: 'a string', boolean: 'true or false', date: 'a date', time: 'a time', datetime: 'a date with a time' };

export class Schema {
    readonly classes = new Map<string, ClassDeclaration>();
    readonly lineage = new Map<string, Set<string>>();
    readonly bases = new Map<string, Set<string>>();
    readonly powers = new Map<string, string>();
    private readonly exclusions = new Map<string, string | undefined>();
    readonly groups: ClassGroup[] = [];
    readonly slots: Slot[] = [];
    private readonly words = new Map<Slot, string | undefined>();
    /** How more specific types declare attributes again. The slots have each attribute once. */
    readonly refinements: Slot[] = [];
    private readonly attributes = new Map<Attribute, Slot>();
    /** What several declarations of an attribute say together, by where they are. */
    private readonly combined = new Map<string, Slot>();
    // One forward slot per association. Each written verb selects one of
    // the two slots, including verbs used only by inverse declarations.
    readonly relations: Slot[] = [];
    readonly orientations = new Map<Relation, Slot>();
    readonly relationGroups: { name: string; general: Slot; specifics: Slot[]; disjoint: boolean; complete: boolean }[] = [];
    readonly locations = new Map<string, Location>();
    readonly definitions = new Map<string, Definition>();
    readonly historical = new Map<Definition, Founding[]>();
    // The grounds of the historical roles that have a predicate of their own.
    readonly founded = new Map<Definition, Founding[]>();
    readonly invariants: Definition[] = [];
    /** What should follow from the axioms. Nothing may rely on it. */
    readonly conjectures: Definition[] = [];
    /** What the axioms should leave open. Nothing may rely on these either. */
    readonly independences: Definition[] = [];
    /** The formulas that the state expects to hold. */
    readonly expectations: readonly Definition[];
    /** What a state has left out of the one that it starts from. */
    private readonly withdrawn: Input['withdrawn'];
    readonly helpers: Helpers[];
    /** The members of which an invariant, a conjecture or an independence claim says `unique` or `acyclic`. */
    readonly properties = new Map<Definition, Slot[]>();
    /** The attributes that are declared `unique`, each where the most general type says so. */
    readonly uniques: Slot[] = [];
    /** The individuals that are declared as having ceased to exist. */
    readonly departed = new Map<string, Location>();
    /** The literals of each enumeration, except for those that are individuals of a class. */
    readonly enumerations = new Map<string, readonly string[]>();
    /**
     * The enumerations and datatypes below a class of abstract individuals, each
     * as a class of its own. Its literals or values are instances of the class
     * above it, so they are individuals, and nothing else is one of its instances.
     */
    readonly grouped = new Map<string, ClassDeclaration>();
    /** The literals of the enumerations among those. */
    private readonly listed = new Map<string, readonly string[]>();
    /** Whoever has to know of a value that is an individual, as soon as something mentions it. */
    onValue?: (value: string, type: string) => void;
    /** The kind of value in each datatype and enumeration. */
    private readonly kinds = new Map<string, Kind>([...BUILTIN_DATATYPE_NAMES].map(name => [name, name as Kind]));
    /** Each datatype and enumeration with the ones that it specializes. */
    private readonly valueTypes = new Map<string, Set<string>>([...BUILTIN_DATATYPE_NAMES].map(name => [name, new Set([name])]));
    /** The declarations of the datatypes, the enumerations and their literals. */
    private readonly values = new Map<string, AstNode>();
    /** The labels of imported axioms, with what their documents can name. The others can name everything. */
    private readonly origins = new Map<string, { unit: OntologyUnit; reach: ReadonlySet<OntologyUnit>; namespaces: ReadonlySet<string> }>();
    readonly edits: OntologyEdits;
    readonly ranges = new Ranges(this);
    readonly types: Types = {
        key: written => this.vocabulary.qualifications.get(written) ?? written,
        above: type => this.lineage.get(type) ?? new Set()
    };

    constructor(readonly vocabulary: Vocabulary, state: Input, axioms: Input[], private readonly notify: Notify, readonly observer?: Observer) {
        this.edits = new OntologyEdits(vocabulary, this.refinements);
        this.helpers = axioms.flatMap(d => d.helpers);
        this.expectations = state.expectations;
        this.withdrawn = state.withdrawn;
        for (const { imported } of axioms) if (imported) {
            const unit = [...closureOf(vocabulary.root)].find(u => u.id === imported.unit)!;
            this.origins.set(imported.source, { unit, reach: closureOf(unit), namespaces: imported.namespaces });
        }
        const named = [...axioms, state];
        const declarations = vocabulary.packages.flatMap(p => p.declarations);
        // An answer lists what the ontology declares before what a state adds.
        const local = new Set(state.classifiers.map(t => t.text));
        for (const type of declarations.filter(isClassDeclaration)) {
            const name = vocabulary.key(type);
            if (!local.has(name)) this.locations.set(name, vocabulary.location(type));
        }
        for (const input of named) {
            for (const token of input.departed) this.departed.set(token.text, token);
            for (const token of [...input.classifiers, ...input.individuals]) {
                attempt(observer, () => {
                    if (this.locations.has(token.text)) {
                        const previous = this.locations.get(token.text)!;
                        // The axioms declare it for every state.
                        const remedy = token.source === 'state' && previous.source.startsWith('axioms') ? separateFacts(token, `Use ${token.text} of the axioms`) : undefined;
                        fail(token, 'duplicate-name', `Duplicate declaration of ${token.text}.`, { previous, remedy });
                    }
                    this.locations.set(token.text, token);
                    if (!isNameless(token.text)) observer?.resolved?.(token, token.text, [token]);
                });
            }
        }
        for (const type of declarations) {
            if (!isDatatype(type) && !isEnumeration(type)) continue;
            const name = vocabulary.key(type);
            if (this.locations.has(name)) fail(this.locations.get(name)!, 'duplicate-name', `Duplicate declaration of ${name}.`);
            this.values.set(name, type);
            if (isEnumeration(type)) {
                this.enumerations.set(name, type.literals.map(l => l.name));
                for (const literal of type.literals) this.values.set(`${name}.${literal.name}`, literal);
            }
            this.valueTypes.set(name, new Set(this.ancestry(type).map(t => this.nameOf(t))));
        }
        for (const type of this.values.values()) if (isDatatype(type)) this.kinds.set(vocabulary.key(type), this.kindOfDatatype(type));
        for (const name of this.enumerations.keys()) this.kinds.set(name, enumerationOf(name));
        this.group();
        for (const type of this.values.values()) if (isDatatype(type)) for (const attr of type.attributes) {
            if (attr.isDerived) this.notify('warning', vocabulary.location(attr), 'legacy-derived-flag',
                `"derived" does not say how ${type.name}.${attr.name} is determined. Every value of ${type.name} is written with its attributes, so remove the flag.`, this.inOntology('Remove "derived"', [this.edits.withoutWord(attr, 'isDerived')]));
            this.attribute(attr);
        }
        const relations: Relation[] = [];
        for (const [name, type] of this.grouped) {
            this.classes.set(name, type);
            this.lineage.set(name, this.valueTypes.get(name)!);
        }
        for (const type of declarations.filter(isClassDeclaration)) {
            const name = vocabulary.key(type);
            this.classes.set(name, type);
            this.lineage.set(name, new Set([name, ...[...collectAncestors(type)].map(c => vocabulary.key(c))]));
            for (const attr of type.attributes) {
                if (attr.isDerived) this.notify('warning', vocabulary.location(attr), 'legacy-derived-flag',
                    `"derived" does not say how ${name}.${attr.name} is determined. Give it an equation, as in "context ${name} { definition: ${attr.name} = … }", or remove the flag.`, this.inOntology('Remove "derived"', [this.edits.withoutWord(attr, 'isDerived')]));
                this.attribute(attr);
            }
            relations.push(...type.relations);
        }
        this.associations([...relations, ...declarations.filter(isExternalRelation)], axioms.flatMap(d => d.definitions));
        for (const { owner, name, relation } of this.slots) {
            if (!navigation.includes(name!)) continue;
            const at = relation ? vocabulary.location(relation) : this.locations.get(owner)!;
            fail(at, 'builtin-navigation-name-reused', `${owner}.${name} would hide the built-in "${name}" of a type. Choose another name.`);
        }
        for (const entries of named.flatMap(d => d.entries)) this.checkEntries(entries);
        for (const group of declarations.filter(isGeneralizationSet)) {
            const { name, disjoint, complete } = group;
            if (isRelation(group.general.ref)) {
                const general = this.orientations.get(group.general.ref)!;
                const specifics = [...new Set(group.specifics.map(s => this.orientations.get(s.ref as Relation)!))];
                this.relationGroups.push({ name, disjoint, complete, general, specifics });
                continue;
            }
            const general = vocabulary.key(group.general.ref!);
            const categorizer = group.categorizers.length ? vocabulary.key(group.categorizers[0].ref!) : undefined;
            this.groups.push({ at: vocabulary.location(group), declaration: group, name, general, disjoint, complete, categorizer,
                specifics: group.specifics.map(s => vocabulary.key(s.ref!)) });
            if (categorizer) this.recordBase(categorizer, general);
        }
        this.completeHierarchy();
        this.historicalRoles();
        for (const type of axioms.flatMap(d => d.contexts)) attempt(observer, () => {
            this.classifier(type, type.text);
            const unlisted = this.unlisted(type.text);
            if (unlisted) fail(type, 'binding-over-datatype', `A context is about each instance of ${type.text}. ${unlisted}`);
        });
        for (const type of named.flatMap(d => [...d.supertypes, ...d.entries.flat()])) {
            const location = this.locations.get(type.text);
            if (location) observer?.resolved?.(type, type.text, [location]);
        }
        const conditions = new Map<string, Definition>();
        for (const def of axioms.flatMap(d => d.definitions)) attempt(observer, () => {
            const { at, owner, name } = def;
            // The context has already been refused.
            if (owner && (!this.classes.has(owner) || this.grouped.has(owner) || this.unlisted(owner))) return;
            // `definition: worksFor(Ana, Acme) iff …` binds variables of those names and
            // defines every pair, however much it reads like a fact.
            for (const parameter of [def.parameter, def.second]) {
                const participant = def.participants?.find(p => p.text === parameter);
                const remedy = participant && this.rename(participant);
                if (parameter && def.helpers?.document.some(a => a.name === parameter)) {
                    fail(at, 'binding-name-conflict', `${parameter} is the name of a "let". Choose another name for the participant.`, { remedy });
                }
                if (parameter) this.checkVariable(at, parameter, remedy);
                if (parameter && this.visible(at, parameter)) {
                    fail(at, 'parameter-names-declaration',
                        `The parameter ${parameter} of ${name} has the name of a declaration. A definition covers every instance, so choose a fresh name.`, { remedy });
                }
            }
            if (def.kind === 'type') {
                const type = this.classifier(at, name, 'definition-target-unresolved');
                this.requireOwnership(type, at);
                if (isUltimateSortal(type.stereotype)) {
                    fail(at, 'ultimate-sortal-with-definition',
                        `${name} is a ${type.stereotype}, which gives its instances their identity, so no condition can select them. Define a type that specializes it.`);
                }
                if (this.lineage.get(name)!.size === 1 && isSortal(type.stereotype)) {
                    fail(at, 'missing-domain', `${name} needs a supertype for its candidate domain.`);
                }
                const [unlisted] = [...this.lineage.get(name)!].filter(t => t !== name).flatMap(t => this.unlisted(t) ?? []);
                if (unlisted) fail(at, 'binding-over-datatype', `${name} would select from the instances of what it specializes. ${unlisted}`);
                const previous = this.definitions.get(name), grounds = previous && this.historical.get(previous);
                if (previous && !grounds) fail(at, 'definition-duplicate', `Two definitions of ${name}.`, { previous: previous.at });
                if (grounds) this.founded.set(def, grounds);
                this.definitions.set(name, def);
            } else if (def.kind === 'relation') {
                const slot = this.association(at, name, owner, 'definition-target');
                this.definable(slot, at);
                if (slot.forward.predicate) fail(at, 'definition-duplicate', `${name} already has a definition.`, { previous: slot.forward.predicate.at });
                slot.forward.predicate = slot === slot.forward ? def : { ...def, parameter: def.second, second: def.parameter };
            } else if (def.kind === 'attribute' && !this.slots.some(s => !s.relation && s.name === name && s.owner === owner)) {
                const slot = this.ownedEnd(at, owner!, name);
                this.definable(slot, at);
                if (slot.forward.predicate) fail(at, 'definition-duplicate', `The association of ${owner}.${name} already has a definition.`, { previous: slot.forward.predicate.at });
                slot.forward.predicate = this.endPredicate(def, slot);
            } else if (def.kind === 'attribute') {
                const slot = this.slots.find(s => !s.relation && s.name === name && s.owner === owner)!;
                this.requireOwnership(this.classes.get(slot.owner)!, at);
                if (slot.ordered) fail(at, 'ordered-attribute-definition',
                    `An equation for ${name} supplies a set. Supply its ordered values directly.`,
                    { remedy: this.inOntology('Remove "ordered" from the attribute', [this.edits.unflagged(slot, 'ordered')]) });
                if (slot.equation) fail(at, 'definition-duplicate', `Two equations for ${name}.`, { previous: slot.equation.at });
                slot.equation = def;
                this.refer(at, slot);
            } else {
                if (!def.unnamed) {
                    const key = owner ? owner + '.' + name : name, previous = conditions.get(key);
                    if (previous) {
                        const [a, b] = [previous, def].map(({ kind }) => propositions[kind as Proposition]), both = previous.kind === def.kind ? `Two ${a.replace(/^an? /, '')}s` : `${a[0].toUpperCase()}${a.slice(1)} and ${b}`;
                        fail(at, 'invariant-name-duplicate', `${both} named ${key}.`, { previous: previous.at, remedy: this.otherName(def) });
                    }
                    conditions.set(key, def);
                    observer?.resolved?.(at, name, [at]);
                }
                (def.kind === 'conjecture' ? this.conjectures : def.kind === 'independence' ? this.independences : this.invariants).push(def);
            }
        });
        this.ranges.read(named);
        this.checkCategorizers();
        this.linkSpecializations();
        for (const slot of this.relations) {
            if (slot.relation!.stereotype === 'material' && slot.relation!.derivedFrom.length) attempt(observer, () => this.materialPaths(slot));
        }
        this.resolveCovers();
        for (const conditions of [this.invariants, this.conjectures, this.independences]) for (const def of [...conditions]) {
            const { body } = def;
            // Without the members nothing is left to say, and a second message about them would not help.
            if (isMemberProperty(body) && !attempt(observer, () => { this.properties.set(def, this.membersOf(def, body)); })) conditions.splice(conditions.indexOf(def), 1);
        }
        for (const slot of this.relations) {
            if (slot.defined) continue;
            // A rigid definition can read the theorems of a completed
            // conference, even if the author omitted the implied flag.
            for (const end of [slot, slot.inverse!]) {
                const restriction = ordinaryEndRestriction(slot.relation!, end === slot ? 'target' : 'source');
                if (restriction === 'const') end.constant = true;
                if (restriction === 'addOnly' && !end.constant) end.addOnly = true;
            }
        }
        // A value could have been read before every type was known.
        this.words.clear();
    }

    private checkCategorizers(): void {
        for (const group of this.groups) attempt(this.observer, () => {
            const { at, name, general, specifics, categorizer, complete, disjoint } = group;
            if (!categorizer) return;
            const { stereotype } = this.classes.get(categorizer)!;
            if (isAntiRigid(stereotype)) fail(at, 'categorizer-anti-rigid',
                `${name} requires each listed type to instantiate ${categorizer} throughout its existence. A ${stereotype} is anti-rigid.`);
            const closure = this.invariants.find(def => closesList(def, categorizer, specifics));
            if (closure) group.closed = true;
            // The structural validator has already rejected incompatible
            // bounds. Only matching declarations enter the enumeration
            // table (language-design, Multiplicities and categorizers).
            for (const slot of this.relations) {
                if (slot.relation!.stereotype !== 'instantiation' || slot.owner !== general || slot.target !== categorizer) continue;
                const { lower, upper } = slot.bounds;
                if (enumeratesCategorizer(group, slot.bounds)) group.enumerated = group.closed = true;
                const open = (lower === 1 && upper === 1 && !complete) ||
                    (lower === 1 && upper === Infinity && (!complete || disjoint)) ||
                    (lower === 0 && upper === Infinity && disjoint && !complete);
                if (closure && open) fail(closure.at, 'categorizer-closure-conflict',
                    `${name} with ${slot.label} at ${categorizer} must allow types beyond the list. The equality can hold in a state.`);
            }
            if ((group.enumerated || closure) && isSemiRigid(stereotype)) fail(closure?.at ?? at, 'categorizer-not-rigid',
                `Every possible member of ${categorizer} would be an essential member listed in ${name}. A ${stereotype} needs contingent members too.`);
        });
    }

    /** Whether an invariant says no more than that a list of types is complete. */
    closes(def: Definition): boolean {
        return this.groups.some(({ categorizer, specifics }) => categorizer !== undefined && closesList(def, categorizer, specifics));
    }

    private checkEntries(entries: Name[]): void {
        for (const [i, at] of entries.entries()) {
            const other = entries.find((e, j) => i !== j && this.lineage.get(e.text)?.has(at.text) && (e.text !== at.text || j < i));
            if (other) this.notify('warning', at, 'instance-of-redundant', `Every ${other.text} is a ${at.text}. Remove ${at.text} from this list.`,
                onPage(at, page => [repair(`Remove ${at.text}`, [this.entry(page, at)], true)]));
        }
    }

    /** The built-in datatypes belong to no ontology. */
    private nameOf(type: RelationEndTarget): string {
        return ownerOf(type) ? this.vocabulary.key(type) : type.name;
    }

    private ancestry(type: RelationEndTarget): RelationEndTarget[] {
        const found = new Set([type]);
        for (const t of found) for (const parent of directSupertypes(t)) found.add(parent);
        return [...found];
    }

    /** The built-in datatypes among what a datatype specializes. */
    private sourcesOf(type: RelationEndTarget): Kind[] {
        return [...new Set(this.ancestry(type).flatMap(t => BUILTIN_DATATYPE_NAMES.has(t.name) && !ownerOf(t) ? [t.name as Kind] : []))];
    }

    // The values of `datatype Email specializes string` are strings. One with
    // attributes, or with nothing built in above it, has values of its own.
    private kindOfDatatype(type: RelationEndTarget): Kind {
        const sources = this.sourcesOf(type);
        return sources.length === 1 && !this.ancestry(type).some(t => isDatatype(t) && t.attributes.length) ? sources[0] : 'data';
    }

    // The specialization of a class says that each literal and each value is an
    // individual. Those of datatypes above and below such a one are too, since
    // some of their values are the same.
    private group(): void {
        const isMade = (name: string) => this.kinds.get(name) === 'data', found = new Set([...this.valueTypes].flatMap(([name, above]) =>
            (isMade(name) || this.enumerations.has(name)) && [...above].some(t => !this.valueTypes.has(t)) ? [name] : []));
        for (const name of found) if (isMade(name)) for (const [other, above] of this.valueTypes) {
            if (isMade(other) && (above.has(name) || this.valueTypes.get(name)!.has(other))) found.add(other);
        }
        const isSortalAbove = (name: string) => this.ancestry(this.values.get(name) as RelationEndTarget).some((t, i) => i > 0 &&
            (isClassDeclaration(t) ? isUltimateSortal(t.stereotype) : found.has(this.nameOf(t))));
        for (const name of found) {
            const type = this.values.get(name) as RelationEndTarget, literals = this.enumerations.get(name);
            const own: Partial<ClassDeclaration> = { $type: 'ClassDeclaration', stereotype: isSortalAbove(name) ? 'subkind' : 'abstractum', natures: ['abstract-individuals'], relations: [], derivedFrom: [], isPowerType: false };
            this.grouped.set(name, Object.assign(Object.create(type), own) as ClassDeclaration);
            this.kinds.set(name, 'entity');
            this.locations.set(name, this.vocabulary.location(type));
            if (!literals) continue;
            this.enumerations.delete(name);
            this.listed.set(name, literals);
            for (const literal of literals) this.locations.set(`${name}.${literal}`, this.vocabulary.location(this.values.get(`${name}.${literal}`)!));
        }
        for (const name of found) {
            const [first, second] = this.ancestry(this.values.get(name) as RelationEndTarget).filter(t => t !== this.values.get(name))
                .filter(t => isUltimateSortal((this.grouped.get(this.nameOf(t)) ?? t as ClassDeclaration).stereotype)).map(t => this.nameOf(t));
            if (second) fail(this.vocabulary.location(this.values.get(name)!, 'specializes'), 'unsupported-datatype',
                `${name} specializes ${first} and ${second}, and nothing is an instance of both, since each says what kind of thing its instances are. Let one of them specialize the other.`);
        }
    }

    /** The literals of an enumeration, which are all the instances that it has. */
    literalsOf(type: string): string[] | undefined {
        return (this.enumerations.get(type) ?? this.listed.get(type))?.map(literal => `${type}.${literal}`);
    }

    /** The enumeration in front of a name, whether or not that has the literal behind it. */
    ofEnumeration(name: string): string | undefined {
        const type = name.slice(0, Math.max(0, name.lastIndexOf('.')));
        return this.enumerations.has(type) || this.listed.has(type) ? type : undefined;
    }

    /** Whether an individual is a value of a datatype, and so one among more than can be listed. */
    isValue(name: string): boolean {
        const type = this.typeOf(name);
        return type !== undefined && this.isDatatype(type);
    }

    /** What says that something exists, if no axiom and no state has to: the enumeration of a literal, or the datatype of a value. */
    typeOf(name: string): string | undefined {
        if (!this.grouped.size) return undefined;
        const [type, literal] = [name.slice(0, Math.max(0, name.indexOf(' '))), name.slice(0, Math.max(0, name.lastIndexOf('.')))];
        return this.grouped.has(type) ? type : this.listed.get(literal)?.includes(name.slice(literal.length + 1)) ? literal : undefined;
    }

    /** Why something is no instance of an enumeration or a datatype. */
    outside(type: string, entity: string): string | undefined {
        const literals = this.listed.has(type) && this.literalsOf(type);
        if (literals) return literals.includes(entity) ? undefined : `${type} has no instances but its literals ${literals.join(', ')}`;
        return !this.grouped.has(type) || this.isValue(entity) && this.hasValue(type, entity) ? undefined : `an instance of ${type} is a value of it, written as ${this.example(type)}`;
    }

    /** The datatypes right below a class or below others of its kind, whose values are among its instances. */
    valuesBelow(type: string): string[] {
        const all = this.classes.has(type) ? [...this.valueTypes].flatMap(([name, above]) => name !== type && above.has(type) && this.isDatatype(name) ? [name] : []) : [];
        return all.filter(name => !all.some(other => other !== name && this.valueTypes.get(name)!.has(other)));
    }

    /** Why the instances of a type cannot be listed, and what to write instead. */
    unlisted(type: string): string | undefined {
        const [below] = this.grouped.has(type) && this.isDatatype(type) ? [type] : this.valuesBelow(type);
        if (!below) return undefined;
        const end = this.slots.find(s => s.name && s.target === type && isName(s.name) && !this.unlisted(s.owner) && !this.isDatatype(s.owner));
        return (below === type ? `${type} is a datatype, whose values cannot be listed.` : `The values of the datatype ${below} are among the instances of ${type}, and cannot be listed.`) + (end ? ` Go through what has them, as in "${end.owner}.instances.${end.name}".` : '');
    }

    private attribute(attr: Attribute): Slot {
        const known = this.attributes.get(attr);
        if (known) return known;
        const type = attr.$container as RelationEndTarget, owner = this.nameOf(type), target = this.nameOf(attr.type.ref!), kind = this.kindOfType(target);
        const generals = refinedBy(attr).map(general => this.attribute(general)), own = new Slot(owner, attr.name, target, kind, attr.cardinality);
        const isKept = (flag: 'constant' | 'addOnly' | 'ordered' | 'unique', isOwn: boolean) => isOwn || generals.some(general => general[flag]);
        own.constant = isKept('constant', attr.isConst || isDatatype(type));
        own.addOnly = isKept('addOnly', attr.isAddOnly);
        own.ordered = isKept('ordered', attr.isOrdered);
        own.unique = isKept('unique', attr.isUnique);
        own.declarations.push(attr);
        const [general] = generals, slot = general ? general.refined(own) : own;
        if (general && general.kind !== kind) fail(this.vocabulary.location(attr), 'unsupported-datatype',
            `The values of ${general.owner}.${attr.name} and of ${owner}.${attr.name} are the same, but ${this.unlike(general, own)} Give both the same type, or types whose values are written alike.`);
        this.attributes.set(attr, slot);
        (general ? this.refinements : this.slots).push(slot);
        if (slot.unique && !generals.some(g => g.unique)) this.uniques.push(slot);
        return slot;
    }

    /** An attribute as the declarations of it that apply to some types have it. */
    asDeclared(slot: Slot, types: ReadonlySet<string>): Slot {
        const all = this.refinements.filter(s => s.root === slot.root && types.has(s.owner));
        const [first, ...others] = all.filter(s => !all.some(other => other !== s && this.lineageOf(other.owner).has(s.owner)));
        if (!first) return slot.root;
        // Neither of two supertypes that declare it again says all that holds.
        return others.reduce((a, b) => {
            const [lower, upper] = [Math.max(a.bounds.lower, b.bounds.lower), Math.min(a.bounds.upper, b.bounds.upper)];
            const [inner, outer] = this.lineageOf(b.target).has(a.target) ? [b, a] : [a, b];
            if (lower === inner.bounds.lower && upper === inner.bounds.upper) return inner;
            if (inner.target === outer.target && lower === outer.bounds.lower && upper === outer.bounds.upper) return outer;
            const bounds = { lower, upper }, key = `${this.slots.indexOf(slot.root)} ${a.owner} ${b.owner}`;
            const known = this.combined.get(key) ?? inner.refined({ ...inner, bounds, label: writeMultiplicity(bounds), constant: a.constant || b.constant, addOnly: a.addOnly || b.addOnly, unique: a.unique || b.unique });
            this.combined.set(key, known);
            return known;
        }, first);
    }

    /** A declaration of a member with those that refine it, which what is said of it applies to as well. */
    withRefinements(slot: Slot): Slot[] {
        return [slot, ...this.refinements.filter(s => s !== slot && s.root === slot.root && this.lineageOf(s.owner).has(slot.owner))];
    }

    /** The one member among these, if they are one. The attribute itself stands for several declarations of it. */
    common(slots: Iterable<Slot>): Slot | undefined {
        const [first, ...others] = new Set(slots);
        return !others.length ? first : others.every(s => s.root === first.root) ? first.root : undefined;
    }

    /** Whether a declaration of an attribute restricts how many values it has, beyond those that it refines. */
    restricts({ declarations, bounds }: Slot): boolean {
        return !refinedBy(declarations[0] as Attribute).some(general => {
            const { lower, upper } = this.attributes.get(general)!.bounds;
            return lower >= bounds.lower && upper <= bounds.upper;
        });
    }

    /** Whether every value of its kind is one that a declaration of an attribute admits. */
    admitsAll({ root, target }: Slot): boolean {
        return root.kind !== 'data' && root.kind !== 'entity' || this.lineageOf(root.target).has(target);
    }

    /** The attributes of a datatype or a class, each as it is declared there. */
    attributesOf(types: ReadonlySet<string>): Slot[] {
        return this.slots.filter(s => !s.relation && types.has(s.owner)).map(s => this.asDeclared(s, types));
    }

    /** What the values of a datatype or an enumeration are, or the instances of a class. */
    kindOfType(type: string): Kind {
        return this.kinds.get(type) ?? 'entity';
    }

    isDatatype(name: string): boolean {
        return this.kinds.has(name) && !this.enumerations.has(name) && !this.listed.has(name);
    }

    /** Whether the values of a datatype are written with its name. */
    isStructured(name: string): boolean {
        return this.kinds.get(name) === 'data' || this.grouped.has(name) && !this.listed.has(name);
    }

    /** A class, a datatype or an enumeration with everything it specializes. */
    lineageOf(type: string): Set<string> {
        return this.lineage.get(type) ?? this.valueTypes.get(type)!;
    }

    /** A datatype and the ones that specialize it. */
    datatypesBelow(type: string): string[] {
        return [...this.valueTypes].filter(([, above]) => above.has(type)).map(([name]) => name);
    }

    /** What is known of the instances or values of a type. */
    receiverOf(type: string): Receiver {
        return this.lineage.has(type) ? this.receiver(this.lineage.get(type)!) : { types: this.valueTypes.get(type)! };
    }

    /** A string or a literal does not say which datatype it was given for, so an end of any that has it applies. */
    withOwners(value: Values): Values {
        if (value.kind === 'entity' || value.kind === 'data') return value;
        return { ...value, alternatives: [{ types: new Set([...this.kinds].filter(([, k]) => k === value.kind).map(([type]) => type)) }] };
    }

    declarationOf(type: string): RelationEndTarget {
        return this.classes.get(type) ?? (this.values.get(type) ?? { name: type }) as RelationEndTarget;
    }

    /** Where a type, an individual or a value is declared. */
    placeOf(name: string): Location {
        const type = this.values.get(name) ?? this.values.get(name.slice(0, name.indexOf(' ')));
        return this.locations.get(name) ?? (type ? this.vocabulary.location(type) : { source: 'ontology', line: 1, column: 1 });
    }

    /** Whether something of the right kind is a value of this type. */
    hasValue(type: string, value: string): boolean {
        return !this.isStructured(type) || !!this.valueTypes.get(value.slice(0, value.indexOf(' ')))?.has(type);
    }

    /** The value that a name stands for where one of an enumeration is expected. */
    literal(kind: Kind | undefined, name: string, at?: Location): string | undefined {
        if (!kind?.startsWith('enum ')) return undefined;
        const [found, ...others] = kind.slice(5).split('|').flatMap(type => {
            // Imported axioms can write `Gold` for this literal and for a type, which is `shop.Gold` here.
            const prefix = type.slice(0, type.lastIndexOf('.') + 1), literal = prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
            return (this.enumerations.get(type) ?? this.listed.get(type))?.includes(literal) ? [`${type}.${literal}`] : [];
        });
        // Several enumerations can be below a class, and so can an individual that has the name itself.
        const isIndividual = found && this.locations.has(found) && at && this.visible(at, name) && !this.classes.has(name);
        return others.length || isIndividual ? undefined : found;
    }

    /** What a literal without its enumeration can be where something of a type is written, or beside a value. */
    expects(of: string | Values): Kind | undefined {
        const { kind, alternatives } = typeof of === 'string' ? { kind: this.kindOfType(of), alternatives: this.classes.has(of) ? [this.receiverOf(of)] : [] } : of;
        if (kind !== 'entity') return kind.startsWith('enum ') ? kind : undefined;
        if (!this.listed.size) return undefined;
        const found = [...this.listed.keys()].filter(type => alternatives.some(({ types, bases }) => !bases && [...types].some(t => this.lineage.get(type)!.has(t)) && ![...types].some(t => this.excludes(type, t))));
        return found.length ? enumerationOf(found.join('|')) : undefined;
    }

    /** The names of the literals that can be written without their enumeration where one of a kind is expected. */
    literalNames(kind: Kind | undefined): string[] {
        return kind?.startsWith('enum ') ? kind.slice(5).split('|').flatMap(type => this.enumerations.get(type) ?? this.listed.get(type)!) : [];
    }

    /** Enumerations that have a literal of this name, for advice where none is expected. */
    literals(name: string): string[] {
        return [...this.enumerations, ...this.listed].filter(([, literals]) => literals.includes(name)).map(([type]) => `${type}.${name}`);
    }

    /** The one spelling of a value that a fact gives to a member. */
    value(at: Location, member: string, slot: Slot, value: Ground): string {
        if (slot.kind === 'entity' && typeof value === 'string') return this.individual(at, member, slot, value);
        const found = typeof value === 'string' ? this.valueOf(at, member, slot, value) : this.datum(at, member, slot, value);
        if (slot.kind.startsWith('enum ')) this.referToValue(at, found);
        return found;
    }

    /** The name in front of a value, which can be that of a specialization of the type expected. */
    datatype({ text: name, ...at }: Name, structured: boolean): string {
        this.referToValue(at, name);
        if (!this.kinds.has(name)) fail(at, 'unresolved-reference', this.classes.has(name)
            ? `${name} is a ${this.classes.get(name)!.stereotype}. Only a value of a datatype is written with the name of its type.`
            : `Unknown datatype ${name}.`, { consequent: this.observer?.lost?.has(name), remedy: similar(at, name, () => ['date', 'time', 'datetime', ...[...this.values.keys()].filter(n => this.isStructured(n))]) });
        const kind = this.kinds.get(name)!;
        if (kind.startsWith('enum ')) mismatch(at, `The values of ${name} are literals. Write one of them, as in ${name}.${this.enumerations.get(kind.slice(5))![0]}.`);
        if (!this.isStructured(name)) mismatch(at, `A value of ${name} is a ${kind}, and is written as one, without the name ${name}.`);
        if (this.listed.has(name)) mismatch(at, `The values of ${name} are literals. Write one of them, as in ${this.literalsOf(name)![0]}.`);
        const attributes = this.attributesOf(this.valueTypes.get(name)!), sources = this.sourcesOf(this.values.get(name) as RelationEndTarget);
        if (sources.length) fail(at, 'unsupported-datatype', attributes.length
            ? `${name} has attributes and also specializes ${sources.join(' and ')}, so its values cannot be written. Give it an attribute for that part instead.`
            : `${name} specializes ${sources.join(' and ')}, and no value is of both. Keep one of them.`);
        if (structured && !attributes.length) mismatch(at, `${name} declares no attributes. Write its values as a text, as in ${name} "…".`);
        if (!structured && attributes.length) mismatch(at, `${name} declares attributes. Give the value of each, as in ${name} { ${attributes[0].name} = … }.`);
        return name;
    }

    /** Two values with the same attributes are the same value, so they have one spelling. */
    compose(name: string, content: string | ReadonlyMap<Slot, readonly string[]>): string {
        const value = typeof content === 'string' ? `${name} ${JSON.stringify(content)}` : this.composed(name, content);
        if (this.grouped.has(name) && !this.locations.has(value)) {
            this.locations.set(value, this.placeOf(name));
            this.onValue?.(value, name);
        }
        return value;
    }

    private composed(name: string, content: ReadonlyMap<Slot, readonly string[]>): string {
        const own = new Map([...content].map(([slot, values]) => [slot.root, values]));
        const given = this.slots.filter(s => own.get(s)?.length).map(slot => {
            const written = own.get(slot)!, values = slot.ordered ? written : [...new Set(written)].sort();
            return { slot, values };
        });
        const value = `${name} {${given.map(({ slot, values }) => ` ${slot.name} = ${values.length === 1 ? values[0] : `{${values.join(', ')}}`}`).join('')} }`;
        for (const { slot, values } of given) for (const v of values) slot.add(value, v);
        return value;
    }

    /** What an expression has to give for a value of a datatype. */
    structure(name: Name, given?: Name[]): Structure {
        const { text, ...at } = name, types = this.lineageOf(this.datatype(name, !!given));
        const fields = (given ?? []).map(n => this.member(n, types, n.text));
        return { receiver: this.receiverOf(text), fields, requireAll: () => {
            for (const field of this.attributesOf(types)) {
                if (!fields.some(f => f.root === field.root)) this.requireBounds(at, text, field, 0, '{}');
            }
        }, compose: content => {
            if (typeof content !== 'string') for (const [i, field] of fields.entries()) {
                const found = content.get(field)!;
                this.requireBounds(given![i], text, field, field.ordered ? found.length : new Set(found).size, `{${found.join(', ')}}`);
            }
            return this.compose(text, content);
        } };
    }

    /** Whether a value has as many values of an attribute as the datatype asks for. */
    requireBounds(at: Location, name: string, slot: Slot, count: number, found: string): void {
        if (count >= slot.bounds.lower && count <= slot.bounds.upper) return;
        fail(at, 'multiplicity-violated', `${memberOf(name, slot.name!)} requires ${slot.label}, found ${found}.`, { slot });
    }

    /** The facts, with what is said of a value as a fact about the individual that it is. */
    classified(facts: readonly Fact[]): Fact[] {
        return facts.flatMap((fact): Fact[] => {
            if (fact.kind !== 'claim') return [fact];
            const { at, terms = [at, at], type, value } = fact, found: Fact[] = [];
            attempt(this.observer, () => {
                this.classifier(terms[1], type);
                found.push({ at, terms, kind: 'membership', type, entity: this.datum(terms[0], `the argument of ${type}`, { target: type, kind: 'entity' }, value) });
            });
            return found;
        });
    }

    private datum(at: Location, member: string, slot: Pick<Slot, 'kind' | 'target'>, { datatype, text, attributes = [] }: Datum): string {
        // Its own problem first: `Email "a@x.org"` is a string with a name too many.
        const written = datatype && this.datatype(datatype, text === undefined);
        // A simulator gives no more than the attributes, which is enough if only one datatype can be meant.
        const below = this.isStructured(slot.target) ? [slot.target] : this.valuesBelow(slot.target).filter(t => this.isStructured(t));
        if (slot.kind !== 'data' && slot.kind !== 'entity' || !written && below.length !== 1) mismatch(at, `Expected ${slot.target} for ${member}.`);
        const name = written ?? this.datatype({ ...at, text: below[0] }, text === undefined), types = this.valueTypes.get(name)!;
        this.requireFit(at, member, slot, name);
        if (text !== undefined) return this.compose(name, text);
        const content = new Map<Slot, string[]>();
        for (const { name: attribute, values, terms } of attributes) {
            const field = this.member(attribute, types, attribute.text);
            content.set(field, values.map((v, i) => this.value(terms?.[i] ?? attribute, `${name}.${field.name}`, field, v)));
        }
        const given = new Map([...content].map(([slot, values]) => [slot.root, values]));
        for (const field of this.attributesOf(types)) {
            const values = given.get(field.root) ?? [], count = field.ordered ? values.length : new Set(values).size;
            this.requireBounds(attributes.find(a => a.name.text === field.name)?.name ?? datatype ?? at, name, field, count, `{${values.join(', ')}}`);
        }
        return this.compose(name, content);
    }

    /** Something can come to be an instance of a class, such as a role, but not a value of another datatype or a literal of another enumeration. */
    private requireFit(at: Location, member: string, { target }: Pick<Slot, 'target'>, type: string): void {
        if (this.lineageOf(type).has(target)) return;
        if (!this.classes.has(target) || !this.grouped.has(type) || this.grouped.has(target)) mismatch(at, `Expected ${target} for ${member}, and ${type} does not specialize it.`);
        const reason = this.excludes(type, target);
        if (reason) mismatch(at, `Expected ${target} for ${member}, but ${type} and ${target} ${reason}.`);
    }

    /** Something that a class has among its instances, by its name or as one of the literals below that class. */
    private individual(at: Location, member: string, slot: Slot, value: string): string {
        const { target } = slot, name = at.source.startsWith('history[') && value.startsWith('"') ? JSON.parse(value) as string : value, literals = this.listed.get(target);
        const found = this.literal(this.expects(target), name, at) ?? (this.locations.has(name) ? name : undefined);
        if (literals && !this.literalsOf(target)!.includes(found!)) {
            mismatch(at, `Expected a literal of ${target} for ${member}, found ${name}. It has ${literals.join(', ')}.`, this.literalNear(at, target, name));
        }
        const type = found && this.typeOf(found);
        if (this.grouped.has(name) && !this.acceptsLevel(target, true)) {
            mismatch(at, this.listed.has(name) ? `${name} is an enumeration and no value. Name one of its literals, as in ${this.literalsOf(name)![0]}.` : `${name} is a datatype and no value. Write one as ${this.example(name)}.`);
        }
        if (!type) return this.valueOf(at, member, slot, value);
        this.requireFit(at, member, slot, type);
        this.referToValue(at, found);
        return found;
    }

    private valueOf(at: Location, member: string, slot: Slot, value: string): string {
        // A simulator writes dates, literals and texts as strings.
        const text = at.source.startsWith('history[') && value.startsWith('"') ? JSON.parse(value) as string : undefined;
        if (slot.kind.startsWith('enum ')) {
            const type = slot.kind.slice(5), name = text ?? value;
            return this.literal(slot.kind, name.startsWith(type + '.') ? name.slice(type.length + 1) : name) ??
                mismatch(at, `Expected a literal of ${type} for ${member}, found ${name}. It has ${this.enumerations.get(type)!.join(', ')}.`, this.literalNear(at, type, name));
        }
        if (text !== undefined && isTemporal(slot.kind)) {
            return readTemporal(slot.kind, text) ?? fail(at, 'invalid-temporal-literal', `${value} is no ${slot.kind} for ${member}.`);
        }
        if (text !== undefined && slot.kind === 'data') return this.datum(at, member, slot, { text });
        if (isAbsent(value) && !this.visible(at, value)) mismatch(at, `There is no value "${value}". Whatever has no ${slot.name} has no fact about it.`, withoutFact(at));
        const isScalar = slot.kind !== 'data' && !at.source.startsWith('history[');
        // `Weight specializes Quantity, number` does not make an individual of each number.
        const kind = kindOf(value), plain = slot.kind === 'entity' && kind !== 'entity' ? this.valuesBelow(slot.target).find(type => this.kinds.get(type) === kind) : undefined;
        if (kind !== slot.kind) mismatch(at, `Expected ${slot.target} for ${member}` + (isScalar ? `, found ${value}.` : '.') +
            (plain ? ` A value of ${plain} is ${forms[kind]}, which only an attribute or an end typed by ${plain} takes.` : slot.kind !== 'data' ? '' : at.source.startsWith('history[') ? ` A simulator gives ${this.example(slot.target).endsWith('"') ? 'its text as a string' : 'an object with its attributes'}.`
                : ` Its values are written with the name of the datatype, as in ${this.example(slot.target)}.`), isScalar ? valueMeant(at, slot.kind) : undefined);
        return value;
    }

    /** What the values at two ends look like in a state, where they differ in that. */
    private unlike(a: Slot, b: Slot): string {
        const says = ({ kind, target }: Slot) => kind === 'entity' && !this.grouped.has(target) ? `an instance of ${target} is an individual`
            : `a value of ${target} is ${this.isStructured(target) ? `written as ${this.example(target)}` : forms[kind] ?? 'a literal'}`;
        return `${says(a)} and ${says(b)}.`;
    }

    private example(type: string): string {
        const [first] = this.attributesOf(this.valueTypes.get(type)!);
        return first ? `${type} { ${first.name} = … }` : `${type} "…"`;
    }

    private requireOwnership(node: AstNode, at: Location): void {
        const owner = ownerOf(node)!;
        if (owner !== this.ontologyAt(at)) fail(at, 'definition-not-owned',
            `This declaration belongs to ${owner.name}. Define it there, or write a local invariant.`);
    }

    // An explicit predicate takes precedence over what a ground supplies. A
    // stereotype says of which kind a relation is and constrains its pairs,
    // and a definition says which they are. Only an instantiation has them
    // already, which are exactly those of the memberships.
    private definable(slot: Slot, at: Location): void {
        for (const [declaration, orientation] of this.orientations) {
            if (orientation.forward === slot.forward) this.requireOwnership(declaration, at);
        }
        if (slot.relation!.stereotype === 'instantiation') {
            fail(at, 'relation-definition-not-allowed', `@instantiation relates each ${slot.forward.target} to its instances, so its pairs are known already. To compute them, give the types a definition.`);
        }
    }

    private materialPaths(slot: Slot): void {
        const ground = this.vocabulary.key(slot.relation!.derivedFrom[0].ref!), at = this.locations.get(ground)!;
        const reaching = (stereotype: string, type: string) => {
            const found = this.relations.filter(s => s.relation!.stereotype === stereotype
                && this.lineage.get(ground)!.has(s.owner) && this.lineageOf(type).has(s.target));
            // Whatever a redefining link reaches here, the redefined one
            // reaches too and nothing else, so it is no further path.
            return found.filter(s => !found.some(other => other.redefines === s || other.inverse!.redefines === s.inverse));
        };
        const join = (left: Slot[], right: Slot[]) => left.flatMap(a => right.filter(b => b !== a).map(b => ({ ground, left: a, right: b })));
        const left = reaching('mediation', slot.owner), right = reaching('mediation', slot.target);
        // An extrinsic mode inheres in either end and depends on the other.
        const pairs = classifiesOnly(this.classes.get(ground)!, 'extrinsic-modes')
            ? [...join(reaching('characterization', slot.owner), reaching('externalDependence', slot.target)),
                ...join(reaching('externalDependence', slot.owner), reaching('characterization', slot.target))]
            : join(left, right);
        // One mediation of several participants, such as the spouses of a
        // marriage, can supply both ends. Nothing then assigns the roles.
        const paths = pairs.length ? pairs : left.filter(a => right.includes(a)).map(a => ({ ground, left: a, right: a }));
        if (!paths.length) fail(at, 'unsupported-ground', `No path through ${ground} relates ${slot.owner} to ${slot.target}.`);
        if (slot.predicate) {
            slot.witnesses = paths;
            return;
        }
        const ordered = slot.owner === slot.target && left.length === 2 ? inDocumentOrder(left.map(s => s.relation!)) : undefined;
        const backwards = readsBackwards(slot.relation!);
        if (ordered && backwards !== undefined) {
            const [first, second] = (backwards ? ordered.reverse() : ordered).map(r => this.orientations.get(r)!);
            slot.material = { ground, left: first, right: second };
        }
        else if (pairs.length === 1) slot.material = pairs[0];
        else {
            slot.witnesses = paths;
            if (!pairs.length) return;
            const step = ({ relation, target, name }: Slot) => relation!.name ?? name ?? target;
            this.notify('warning', this.vocabulary.location(slot.relation!), 'material-cardinality-ambiguous',
                `${ground} can relate ${slot.owner} to ${slot.target} in ${pairs.length} ways: ${pairs.map(p => `${step(p.left)} and ${step(p.right)}`).join(', or ')}. ` +
                'None is chosen, so the pairs are taken from the facts. A definition with "iff" says which is meant.');
        }
    }

    private historicalRoles(): void {
        const relations = [...this.orientations.keys()];
        for (const [name, type] of this.classes) {
            if (foundingOf(type) !== 'historical' || !type.derivedFrom.length) continue;
            const at = this.locations.get(name)!;
            if (!type.specializes.length) fail(at, 'missing-domain', `${name} needs a supertype for its candidate domain.`);
            const grounds = derivationsOf(type, () => relations).map(({ relation, event }) => ({
                slot: this.orientations.get(relation)!, event: this.vocabulary.key(event)
            }));
            if (!grounds.length) fail(at, 'unsupported-ground', `Expected a founding relation for ${name}.`);
            const def: Definition = { kind: 'type', at, name, body: { at, op: 'historical', args: [] } };
            this.definitions.set(name, def);
            this.historical.set(def, grounds);
        }
    }

    /** The two can share their links only if the values at each end have one form. An abstract class can be above a datatype, whose values are no individuals. */
    private specialization(general: Slot, specific: Slot, at: () => Location): void {
        const [a, b] = general.kind !== specific.kind ? [general, specific] : [general.inverse!, specific.inverse!];
        if (a.kind !== b.kind) fail(at(), 'unsupported-datatype',
            `Every link of ${linkName(specific)} is one of ${linkName(general)}, but ${this.unlike(a, b)} Give both ends the same type, or types whose values are written alike.`);
        general.forward.specifics.add(general === general.forward ? specific : specific.inverse!);
    }

    private linkSpecializations(): void {
        for (const [relation, slot] of this.orientations) {
            for (const parent of directSupertypes(relation)) {
                if (isRelation(parent)) this.specialization(this.orientations.get(parent)!, slot, () => this.vocabulary.location(relation, 'specializes'));
            }
            for (const end of [slot, slot.inverse!]) {
                const meta = end === slot ? relation.targetMeta : relation.sourceMeta;
                const ref = meta?.redefines?.ref ?? meta?.subsets?.ref;
                if (!ref) continue;
                const other = this.orientations.get(ref.$container)!;
                const general = ref === ref.$container.targetMeta ? other : other.inverse!;
                if (meta?.redefines) end.redefines = general;
                this.specialization(general, end, () => this.vocabulary.location(meta!));
            }
        }
    }

    private resolveCovers(): void {
        // Discover all complete covers in a round before publishing any
        // of them. A nested cover can only contribute in the next round.
        for (;;) {
            const next = new Map<Slot, Set<Slot>>();
            for (const general of this.relations) {
                if (general.defined || !general.specifics.size) continue;
                const branches = new Set([...this.contributors(general), ...this.contributors(general.inverse!)]);
                if (branches.size) next.set(general, branches);
            }
            if (!next.size) break;
            for (const [general, branches] of next) general.cover = [...branches];
        }
    }

    /** The declaration that a `let` would hide, looked up as the `let` is. */
    hidden({ at, name, parameters }: Auxiliary, members?: Set<string>): string | undefined {
        if (this.isNamespace(at, name)) return `the namespace ${name}`;
        if (parameters) {
            return this.classes.has(name) && this.sees(at, this.classes.get(name)!) ? `the type ${name}`
                : [...this.orientations.keys()].some(r => r.name && this.vocabulary.key(r) === name && this.sees(at, r)) ? `the relation ${name}` : undefined;
        }
        const [member] = members ? this.named(members, name).filter(s => this.seesMember(at, s)) : [];
        if (member) return `${member.owner}.${name}`;
        return this.visible(at, name) ? `the declaration ${name}` : undefined;
    }

    /** The members that a property is about, where it can be about them. */
    private membersOf({ kind }: Definition, { at, op, name: owner, attributes: members }: MemberProperty): Slot[] {
        const slots = members.map((member, i) => {
            if (members.findIndex(m => m.text === member.text) < i) {
                fail(member, 'constraint-member-repeated', `${op} names ${member.text} twice.`,
                    { remedy: onPage(member, page => [repair('Remove the repetition', [this.entry(page, member)])]) });
            }
            return this.member(member, this.lineage.get(owner)!, member.text);
        });
        if (op === 'acyclic') {
            const [slot] = slots;
            this.requireRepeatable(members[0], slot);
            // A subtype can exclude the cycles through its instances even if
            // the end is required, since the others may still form one.
            const required = [slot, slot.inverse!].find(s => s.bounds.lower && this.repeatable(s));
            if (required && slot.owner === owner && kind === 'invariant') {
                fail(members[0], 'acyclic-end-required', `${required.name ?? `The opposite end of ${slot.name}`} is ${required.label}, ` +
                    'so without a cycle its links would never end. Allow none, or drop the invariant.', { remedy: together(
                    this.inOntology(`Write ${writeMultiplicity({ ...required.bounds, lower: 0 })} in the ontology`, [this.edits.multiplicity(required, { ...required.bounds, lower: 0 })]),
                    onPage(at, page => { const node = statementAt(page, at); return [node && repair('Remove the invariant', [page.without(node)])]; })) });
            }
        }
        return slots;
    }

    /** The ends directly below this one, read from the same side. */
    specificsOf(general: Slot): Slot[] {
        return [...general.forward.specifics].map(s => general === general.forward ? s : s.inverse!);
    }

    /** Whether whatever one end has is what the other one has too. */
    narrows(specific: Slot, general: Slot): boolean {
        return this.specificsOf(general).some(s => s === specific || this.narrows(specific, s));
    }

    private ownedEnd(at: Location, owner: string, name: string): Slot {
        const named = this.slots.filter(s => s.name === name);
        const slot = named.find(s => s.owner === owner);
        if (slot) {
            this.refer(at, slot);
            return slot;
        }
        // The end is often looked for in the class at the other side, where
        // the association is written, or in one that only inherits it.
        const other = named.find(s => this.lineage.get(owner)!.has(s.owner)) ?? named.find(s => s.target === owner);
        fail(at, 'definition-target-unresolved', `${owner} declares no attribute or end named ${name}.` +
            (other ? ` It belongs to ${other.owner}. Write the equation in "context ${other.owner}".` : ''),
            { remedy: together(similar(at, name, () => this.slots.flatMap(s => s.owner === owner && s.name ? [s.name] : [])), other && relocated(at, other.owner)) });
    }

    // `definition: runners = legs.runner` in Relay says what `definition:
    // ranIn(p, r) iff p in r.legs.runner` does. As that predicate it obeys every rule about
    // definitions of a relation, including those on endpoint dependencies.
    private endPredicate(def: Definition, slot: Slot): Definition {
        const { at, body } = def, value = `a value of ${slot.name}`;
        const [parameter, second] = slot === slot.forward ? ['self', value] : [value, 'self'];
        return { ...def, kind: 'relation', name: slot.relation!.name ?? `${slot.owner}.${slot.name}`, parameter, second, end: body,
            body: { at, op: 'in', args: [{ at, op: 'atom', name: value, args: [] }, body] } };
    }

    // Where a complete generalization set redefines an end for each of its
    // specifics, every instance of the general has one of those ends, and so
    // at least the smallest of their minimums. The same goes for an attribute
    // that each specific declares again. `Slot.cover` does not serve here: it
    // also lists branches that cover the opposite end.
    least(slot: Slot): number {
        const redefining = (type: string): Slot[] => {
            if (slot.relation) return this.specificsOf(slot).filter(b => b.redefines === slot && b.owner === type);
            const own = this.asDeclared(slot, this.lineageOf(type));
            return own.owner === slot.owner ? [] : [own];
        };
        const covers = this.groups.filter(g => g.complete && g.general === slot.owner).map(g => Math.min(...g.specifics.map(
            t => Math.max(0, ...redefining(t).map(b => this.least(b))))));
        return Math.max(slot.bounds.lower, ...covers);
    }

    private *contributors(end: Slot): Generator<Slot> {
        const byOwner = new Map<string, Slot[]>();
        for (const branch of end.forward.specifics) {
            const fromOwner = end === end.forward ? branch : branch.inverse!;
            if (!branch.defined || fromOwner.redefines !== end) continue;
            if (!byOwner.has(fromOwner.owner)) byOwner.set(fromOwner.owner, []);
            byOwner.get(fromOwner.owner)!.push(branch);
        }
        for (const group of this.groups) {
            if (!group.complete || group.general !== end.owner || !group.specifics.every(t => byOwner.has(t))) continue;
            for (const type of group.specifics) yield* byOwner.get(type)!;
        }
    }

    private recordBase(higher: string, base: string): void {
        if (!this.bases.has(higher)) this.bases.set(higher, new Set());
        this.bases.get(higher)!.add(base);
    }

    private completeHierarchy(): void {
        for (const slot of this.relations) {
            // A type may classify datatypes, whose instances are values and in no state.
            if (slot.relation!.stereotype === 'instantiation' && this.lineage.has(slot.owner)) this.recordBase(slot.target, slot.owner);
        }
        for (const [name, type] of this.classes) {
            if (!type.isPowerType) continue;
            const at = this.locations.get(name)!;
            if (type.stereotype !== 'category') {
                fail(at, 'unsupported-power-type', `Use category ${name} of types isPowerType in the preview.`);
            }
            const bases = [...this.bases.get(name) ?? []];
            if (bases.length !== 1) fail(at, 'powertype-without-base', `Declare one @instantiation base for ${name}.`);
            this.powers.set(bases[0], name);
        }
        // Canonicality adds semantic edges even when the structural
        // validator only suggests writing the generalization explicitly.
        let changed = true;
        while (changed) {
            changed = false;
            for (const [name, ancestors] of this.lineage) {
                const before = ancestors.size;
                for (const base of this.inheritedBases(ancestors)) {
                    const power = this.powers.get(base);
                    if (!power || power === name) continue;
                    if (this.lineage.get(power)!.has(name)) {
                        fail(this.locations.get(name)!, 'specialization-cycle',
                            `${name} must specialize ${power} but is already its supertype.`);
                    }
                    for (const parent of this.lineage.get(power)!) ancestors.add(parent);
                }
                if (before !== ancestors.size) changed = true;
            }
        }
    }

    private inheritedBases(types: Set<string>): Set<string> {
        const result = new Set<string>();
        for (const t of types) {
            for (const base of this.bases.get(t) ?? []) {
                for (const general of this.lineage.get(base)!) result.add(general);
            }
        }
        return result;
    }

    acceptsLevel(type: string, classifier: boolean): boolean {
        if (!this.classes.has(type)) return false;
        const natures = possibleNaturesOf(this.classes.get(type)!);
        if (!natures) return true;
        return classifier ? natures.has('types') : [...natures].some(n => n !== 'types');
    }

    receiver(types: Set<string>, named?: string): Receiver {
        const bases = this.inheritedBases(types);
        if (named) for (const t of this.lineage.get(named) ?? []) bases.add(t);
        const classifier = [...types].some(t => classifiesTypes(this.classes.get(t)!));
        return { types, bases: classifier || bases.size ? bases : undefined };
    }

    /**
     * Why no entity can be in two sets, if what is known about their types
     * already excludes it: their kinds differ, or their natures do
     * (relational-extension.md, 5.1). A `disjoint` set is no reason. It can
     * be what an axiom is written to check. For an entity given by name the
     * kind is a fact to ask about, but its level is not.
     */
    incompatibility(left: Receiver[], right: Receiver[], named = false): string | undefined {
        let reason: string | undefined;
        for (const a of left) for (const b of right) {
            const found = this.level(a, b) ?? this.level(b, a) ?? (named ? undefined : this.exclusion(a.types, b.types));
            if (!found) return undefined;
            reason ??= found;
        }
        return reason;
    }

    private level(a: Receiver, b: Receiver): string | undefined {
        if (!a.bases) return undefined;
        const individual = [...b.types].find(t => this.classes.has(t) && !this.acceptsLevel(t, true));
        return individual && `one side is a type, and the other a ${individual}`;
    }

    private exclusion(left: Set<string>, right: Set<string>): string | undefined {
        for (const a of left) for (const b of right) {
            const reason = this.excludes(a, b);
            if (reason) return `${a} and ${b} ${reason}`;
        }
        return undefined;
    }

    private excludes(a: string, b: string): string | undefined {
        const key = `${a} ${b}`;
        if (!this.classes.has(a) || !this.classes.has(b)) {
            // A value of a datatype is one of each datatype above it.
            const common = this.kindOfType(a) === this.kindOfType(b) && (!this.isStructured(a) || [...this.valueTypes.values()].some(t => t.has(a) && t.has(b)));
            return common ? undefined : 'have no value in common';
        }
        if (!this.exclusions.has(key)) {
            const [t, u] = [this.classes.get(a)!, this.classes.get(b)!];
            // A power type can specialize another without a declaration.
            const related = this.lineage.get(a)!.has(b) || this.lineage.get(b)!.has(a);
            // Nothing is a literal of two enumerations, or a value of two datatypes without a third one below them.
            const isApart = !related && this.grouped.has(a) && this.grouped.has(b) && ![...this.grouped.keys()].some(name => this.lineage.get(name)!.has(a) && this.lineage.get(name)!.has(b));
            this.exclusions.set(key, related ? undefined : isApart ? 'have no value in common' : areOfDifferentKinds(t, u) ? 'are of different kinds'
                : naturesExclude(t, u) ? 'have no nature in common' : undefined);
        }
        return this.exclusions.get(key);
    }

    checkBases(): void {
        for (const [name, type] of this.classes) {
            if (type.stereotype !== 'type' || type.isPowerType) continue;
            const lineage = this.lineage.get(name)!;
            if ([...lineage].some(t => this.bases.has(t)) || this.relations.some(slot => slot.relation!.stereotype === 'instantiation' && lineage.has(slot.target))) continue;
            this.notify('warning', this.locations.get(name)!, 'higher-order-type-without-base',
                `${name} has no established base. To constrain the types it classifies, declare an @instantiation or name it as a generalization set's categorizer.`);
        }
    }

    private associations(relations: Relation[], definitions: Definition[]): void {
        const adjacent = new Map(relations.map(r => [r, new Set<Relation>()]));
        for (const r of relations) {
            const other = r.inverseOf?.ref;
            if (other) {
                adjacent.get(r)!.add(other);
                adjacent.get(other)!.add(r);
            }
        }
        // An inverse can leave the stereotype or the ground to the other
        // declaration, so read the association from the one that has them.
        const priority = (r: Relation) => (r.stereotype ? 4 : 0) + (r.derivedFrom.length ? 2 : 0) + (r.inverseOf ? 0 : 1);
        const declarations = (r: Relation, found = new Set([r])) => {
            for (const current of found) for (const other of adjacent.get(current)!) found.add(other);
            return [...found];
        };
        for (const first of relations) {
            if (this.orientations.has(first)) continue;
            const r = declarations(first).reduce((a, b) => priority(b) > priority(a) ? b : a);
            const forward = this.relation(r, definitions);
            this.orientations.set(r, forward);
            const component = new Set([r]);
            for (const current of component) {
                const slot = this.orientations.get(current)!;
                for (const [end, meta] of [[slot, current.targetMeta], [slot.inverse!, current.sourceMeta]] as const) {
                    end.name ??= meta?.name;
                    if (meta?.name && meta.name === end.name) end.declarations.push(meta);
                }
                for (const other of adjacent.get(current)!) {
                    if (this.orientations.has(other) && this.orientations.get(other) !== slot.inverse) {
                        fail(this.locations.get(slot.owner)!, 'inverse-cycle', 'An odd cycle of inverses would require a symmetric relation.');
                    }
                    this.orientations.set(other, slot.inverse!);
                    component.add(other);
                }
            }
        }
    }

    private relation(r: Relation, definitions: Definition[]): Slot {
        const source = getRelationSource(r)!, target = r.target!.ref!;
        const left = this.nameOf(source), right = this.nameOf(target);
        const value = [source, target].find(t => isDatatype(t) || this.valuesBelow(this.nameOf(t)).length), def = value && definitions.find(d => d.kind === 'relation' &&
            [ownerOf(r) ? this.vocabulary.key(r as Relation & { name: string }) : r.name, `${left}.${r.name}`].includes(d.name) && (!d.owner || d.owner === left));
        if (def) fail(def.at, 'relation-definition-over-datatype',
            `${r.name} has ${isDatatype(value) ? `the datatype ${this.nameOf(value)}` : `${this.nameOf(value!)}, which has the values of ${this.valuesBelow(this.nameOf(value!))[0]},`} at one end, so a predicate could relate an entity to infinitely many values. ` +
            `Name that end and give it an equation, as in "context ${value === target ? left : right} { definition: ${(value === target ? r.targetMeta : r.sourceMeta)?.name ?? 'values'} = … }".`);
        const forward = new Slot(left, r.targetMeta?.name, right, this.kindOfType(right), r.targetCardinality, r);
        const backward = new Slot(right, r.sourceMeta?.name, left, this.kindOfType(left), r.sourceCardinality, r);
        forward.inverse = backward;
        backward.inverse = forward;
        backward.forward = forward;
        forward.constant = !!r.targetMeta?.isConst;
        backward.constant = !!r.sourceMeta?.isConst;
        forward.addOnly = !!r.targetMeta?.isAddOnly;
        backward.addOnly = !!r.sourceMeta?.isAddOnly;
        this.relations.push(forward);
        this.slots.push(forward, backward);
        return forward;
    }

    /**
     * An axiom cannot name the individuals of one state. A query and a step of
     * a history can. The axioms of an imported ontology cannot name what the
     * importing one adds, even if a variable of theirs has the same name.
     */
    private visible(at: Location, name: string): Location | undefined {
        const location = this.locations.get(name), type = this.classes.get(name);
        if (!location || location.source === 'state' && at.source.startsWith('axioms')) return undefined;
        const origin = this.origins.get(at.source);
        const declaration = type ?? this.values.get(name);
        return !origin || (declaration ? this.sees(at, declaration) : origin.reach.has(this.ontologyAt(location))) ? location : undefined;
    }

    /** The ontology that says what is written here, in its model or in its axioms. */
    unitAt(at: Location): OntologyUnit {
        const declared = this.vocabulary.packages.find(p => this.vocabulary.location(p).source === at.source);
        return declared && !this.origins.has(at.source) ? ownerOf(declared)! : this.ontologyAt(at);
    }

    /** The ontology whose document this is in. */
    private ontologyAt({ source }: Location): OntologyUnit {
        return this.origins.get(source)?.unit ?? this.vocabulary.root;
    }

    private sees({ source }: { source: string }, declaration: AstNode): boolean {
        const origin = this.origins.get(source);
        return !origin || origin.reach.has(ownerOf(declaration)!);
    }

    /** An importing ontology can add an end to an imported class. */
    private seesMember(at: { source: string }, { declarations }: Slot): boolean {
        return !declarations.length || declarations.some(d => this.sees(at, d));
    }

    isMember(at: { source?: string }, types: ReadonlySet<string>, name: string): boolean {
        const place = { source: at.source ?? '' };
        return navigation.includes(name) || this.membersCalled(place, types, name).some(s => this.seesMember(place, s));
    }

    /** Whether this name qualifies others at this place. */
    isNamespace({ source }: Location, name: string): boolean {
        return (this.origins.get(source) ?? this.vocabulary).namespaces.has(name);
    }

    /** The caller knows what else a name could be here, or that only a type fits. */
    entity(at: Location, name: string, { code = 'unresolved-reference', others = () => [], isType = false, remedy }: Expected = {}): Location {
        const location = this.visible(at, name);
        if (location) {
            if (!isNameless(name)) this.observer?.resolved?.(at, name, [location]);
            return location;
        }
        const left = at.source.startsWith('axioms') ? undefined : this.withdrawn?.get(name);
        if (left) fail(at, code, `${name} is left out on line ${left.line}, so this state does not have it.`);
        if (this.enumerations.has(name)) {
            const literals = this.enumerations.get(name)!.map(l => `${name}.${l}`);
            mismatch(at, `${name} is an enumeration and no value. Name one of its literals, as in ${literals[0]}.`, change(at, literals.slice(0, 5)));
        }
        if (this.isDatatype(name)) mismatch(at, `${name} is a datatype and no value.`);
        const type = this.ofEnumeration(name);
        if (type) {
            const literals = this.literalsOf(type)!;
            if (literals.includes(name)) mismatch(at, `${name} is a value of ${type}, which specializes no class, so it is no individual.`);
            fail(at, code, `${type} has no literal ${name.slice(type.length + 1)}. It has ${literals.map(l => l.slice(type.length + 1)).join(', ')}.`, { remedy: change(at, nearest(name, literals).length ? nearest(name, literals) : literals.slice(0, 5)) });
        }
        const literals = this.literals(name);
        if (name === 'self') fail(at, code, 'Only in the context or the definition of a type does "self" stand for something. Write "context … { … }" around this.');
        if (/^(true|false)$/i.test(name)) fail(at, code, `Write "${name.toLowerCase()}" for the truth value.`, { remedy: change(at, [name.toLowerCase()], true) });
        if (name === 'individual') fail(at, code, 'Write what an individual that is declared here is an instance of, as in "individual: Person".');
        if (isAbsent(name)) fail(at, code, `There is no "${name}". Before a path, "no" says that it has no value, and "some" that it has one.`, { remedy: restated(at, n => this.declares(n)) });
        fail(at, code, `Unknown entity ${name}.` + (literals.length ? ` For the literal, write ${literals.join(' or ')}.` : ''), { consequent: this.observer?.lost?.has(name),
            remedy: literals.length ? together(change(at, literals), remedy) : together(onPage(at, page => similar(at, name, () => [...others(), ...isType ? this.classNames(at) : this.names(at, page)])(new Map([[at.source, page]]))), remedy) });
    }

    /** Tell an editor which attribute or end is named here. */
    private refer(at: Location, slot: Slot): void {
        if (slot.name) this.observer?.resolved?.(at, slot.name, slot.declarations.map(d => this.vocabulary.location(d)));
        // The type gives the name, so whoever renames the type changes it here too.
        else this.observer?.resolved?.(at, this.calledIn(slot)!, [this.classes.get(slot.target) ?? this.values.get(slot.target)].flatMap(type => type && ownerOf(type) ? [this.vocabulary.location(type)] : []), undefined, true);
    }

    /** Tell an editor which datatype, enumeration or literal is named here. */
    referToValue(at: Location, name: string): void {
        if (!this.observer?.resolved) return;
        const place = (name: string) => this.values.has(name) ? this.vocabulary.location(this.values.get(name)!) : undefined;
        const target = place(name), owner = name.slice(0, Math.max(0, name.lastIndexOf('.')));
        this.observer.resolved(at, name, target ? [target] : [], place(owner));
    }

    /** Declarations that a member of the same name keeps a path from starting with. */
    declared(at: Location, name: string): string | undefined {
        return this.visible(at, name) ? `the ${this.classes.has(name) ? 'type' : 'individual'} ${name}`
            : this.enumerations.has(name) && this.sees(at, this.values.get(name)!) ? `the enumeration ${name}` : undefined;
    }

    /** The value of `Powertrain.electric`, if its first name is an enumeration. */
    qualified(at: Location, type: string, name: string): string | undefined {
        const literals = this.enumerations.get(type) ?? this.listed.get(type);
        // Whatever a type has, such as `instances`, is no literal of it.
        if (!literals || this.listed.has(type) && navigation.includes(name)) return undefined;
        const literal = this.literal(enumerationOf(type), name) ??
            fail(at, 'navigation-end-unresolved', `${type} has no literal ${name}. It has ${literals.join(', ')}.`, { remedy: this.literalNear(at, type, name) });
        this.referToValue(at, literal);
        return literal;
    }

    classifier(at: Location, name: string, code?: string, others?: () => Iterable<string>): ClassDeclaration {
        if (this.kinds.has(name)) {
            this.referToValue(at, name);
            fail(at, code ?? 'expected-classifier', `${name} is ${this.isDatatype(name) ? 'a datatype' : 'an enumeration'}. Only a class fits here.`);
        }
        return this.tested(at, name, code, others);
    }

    /** A type that something can be tested for, or that a variable goes through. An enumeration below a class is one as well. */
    tested(at: Location, name: string, code?: string, others?: () => Iterable<string>): ClassDeclaration {
        if (this.kinds.has(name) && !this.grouped.has(name)) return this.classifier(at, name, code, others);
        if (this.grouped.has(name)) {
            this.referToValue(at, name);
            return this.grouped.get(name)!;
        }
        this.entity(at, name, { code, others, isType: true });
        return this.classes.get(name) ?? fail(at, code ?? 'expected-classifier', `${name} is not a classifier.`, { remedy: similar(at, name, () => this.classNames(at)) });
    }

    checkVariable(at: Location, name: string, remedy = this.rename({ ...at, text: name })): void {
        if (this.isNamespace(at, name)) fail(at, 'bound-variable-names-namespace',
            `${name} names a package or an imported ontology. Choose another variable name.`, { remedy });
    }

    /** The types that the two sides of a relation take, if the name is that of one. */
    sides(name: string): string[] {
        const [slot] = [...this.orientations].filter(([r, slot]) => r.name && (this.vocabulary.key(r) === name || slot.owner + '.' + r.name === name)).map(([, slot]) => slot);
        return slot ? [slot.owner, slot.target] : [];
    }

    /** The type at the end that `self` stands for in the definition of a relation, whichever block or none holds it. */
    participant({ body }: Definition): string | undefined {
        const slot = this.relations.find(s => s.predicate?.body === body);
        return slot?.predicate!.parameter === 'self' ? slot.owner : slot?.predicate!.second === 'self' ? slot.target : undefined;
    }

    /** Whether a name at this place is that of a class, a datatype or an enumeration. */
    namesType(at: Location, name: string): boolean {
        return this.kinds.has(name) || this.namesClassifier(at, name);
    }

    /** Whether a class or an individual has a name that can be used at this place. */
    isDeclared(at: Location, name: string): boolean {
        return !!this.visible(at, name);
    }

    /** Whether a name at this place could be read as that of a type. */
    namesClassifier(at: Location, name: string): boolean {
        return this.classes.has(name) && !!this.visible(at, name);
    }

    association(at: Location, name: string, owner?: string, kind = 'predicate', others: () => Iterable<string> = () => [], fits: (slot: Slot) => boolean = () => true): Slot {
        const matches = [...this.orientations].filter(([r, slot]) => r.name && (!owner || slot.owner === owner) &&
            (this.vocabulary.key(r) === name || slot.owner + '.' + r.name === name));
        if (matches.length !== 1) {
            const qualified = matches.map(([r, slot]) => `${slot.owner}.${r.name}`);
            fail(at, `${kind}-${matches.length ? 'ambiguous' : 'unresolved'}`, matches.length
                ? `Several relations are named ${name}. Write ${qualified.join(' or ')}.`
                : memberProperties.includes(name) || name === 'disjoint' ? withoutContext(name) : `No relation is named ${name}.`, { consequent: this.observer?.lost?.has(name),
                remedy: qualified.length ? change(at, matches.flatMap(([, slot], i) => fits(slot) ? [qualified[i]] : [])) : similar(at, name, () => [...others(), ...[...this.orientations.keys()].flatMap(r => r.name && this.sees(at, r) ? [this.vocabulary.key(r)] : [])]) });
        }
        const [[relation, slot]] = matches;
        this.observer?.resolved?.(at, relation.name!, [this.vocabulary.location(relation)], this.locations.get(slot.owner));
        return slot;
    }

    /** The results of a repeatable step can receive the same step again. */
    private repeatable(slot: Slot): boolean {
        const types = this.lineageOf(slot.target);
        if (!slot.relation || !types.has(slot.owner)) return false;
        const named = slot.name ? this.named(types, slot.name) : [slot];
        return named.length === 1 && named[0] === slot;
    }

    requireRepeatable(at: Location, slot: Slot, advice = ''): void {
        if (this.repeatable(slot)) return;
        const why = slot.relation ? `it leads from ${slot.owner} to ${slot.target}` : 'it is an attribute';
        fail(at, 'closure-not-repeatable', `${slot.owner}.${slot.name} cannot be repeated, since ${why}.${advice}`, { remedy: onPage(at, page => {
            const next = page.tokens[page.index(at) + 1];
            return [next?.closure ? repair(`Remove "${next.text}"`, [page.edit(next.offset, next.offset + 1, '')]) : undefined];
        }) });
    }

    // Grounding uses declarations even where the author gave no end
    // name. The internal spelling cannot occur in an input identifier.
    step(slot: Slot): string {
        return slot.name ?? ' end ' + this.slots.indexOf(slot);
    }

    /** How a fact can name an association, by a verb or by the end at either side. */
    associationOf(slot: Slot): string | undefined {
        const verb = [...this.orientations].find(([r, s]) => r.name && s.forward === slot.forward)?.[0].name;
        const end = [slot, slot.inverse!].find(s => s.name);
        return verb ?? (end && `${end.owner}.${end.name}`);
    }

    /** Whether a fact can add to an association, itself or through one that specializes it. */
    isReachable(slot: Slot): boolean {
        return slot.defined || !!this.associationOf(slot) || !!this.calledIn(slot) || !!slot.inverse && !!this.calledIn(slot.inverse) || [...slot.forward.specifics].some(s => !s.defined && this.isReachable(s));
    }

    /** What to write in the ontology so that a path can lead through an unnamed end. */
    namingOf(slot: Slot, where = ' in the ontology'): string {
        const { relation, target } = slot, meta = slot === slot.forward ? relation!.targetMeta : relation!.sourceMeta, name = this.nameFor(slot);
        const flags = [meta?.isConst && 'const ', meta?.isAddOnly && 'addOnly '].filter(Boolean).join('');
        return `Name the end at ${target}${where}${name ? `, as in "(${flags}${name}) ${target.slice(target.lastIndexOf('.') + 1)}"` : ''}.`;
    }

    /** Advice for a member that has the name of a type at an unnamed end. */
    unnamedEnd(at: Location, types: ReadonlySet<string>, name: string): string {
        const slot = this.unnamed(types, name), called = slot && isAboutState(at) && this.calledIn(slot);
        if (called) return ` Write ${called}.`;
        return !slot ? '' : isAboutState(at) ? ` An end at ${slot.target} has no name, and its type does not say which member is meant. ${this.namingOf(slot)}`
            : ` An axiom does not call an end by its type. ${this.namingOf(slot)}`;
    }

    /**
     * What a state calls an attribute or an end. One without a name goes by its
     * type, as `customer` for an end at `Customer`, if nothing else that an
     * instance of its owner could have is called so. Axioms are part of the
     * ontology, so they rest on the names that its author has chosen.
     */
    calledIn(slot: Slot): string | undefined {
        if (slot.name || !slot.relation) return slot.name;
        if (!this.words.has(slot)) this.words.set(slot, this.nameByType(slot));
        return this.words.get(slot);
    }

    private nameByType(slot: Slot): string | undefined {
        return this.availableName(slot, nameAfter(slot.target));
    }

    availableName(slot: Slot, name: string): string | undefined {
        if (!isName(name) || navigation.includes(name)) return undefined;
        // An instance of the owner can also be one of whatever shares a subtype with it.
        const near = new Set([this.lineageOf(slot.owner), ...this.lineage.values()].flatMap(all => all?.has(slot.owner) ? [...all] : []));
        const isTaken = this.slots.some(s => s !== slot && near.has(s.owner) && (s.name ?? (s.relation && nameAfter(s.target))) === name) ||
            [...this.orientations].some(([r, s]) => r.name === name && s !== slot && near.has(s.owner));
        return isTaken ? undefined : name;
    }

    /** What a name can be on an instance of some types, at a place in the axioms or in a state. */
    membersCalled(at: { source: string }, types: ReadonlySet<string>, name: string): Slot[] {
        const named = this.named(types, name);
        return named.length || !isAboutState(at) ? named : this.slots.filter(s => !s.name && types.has(s.owner) && nameAfter(s.target) === name && this.calledIn(s) === name);
    }

    private unnamed(types: ReadonlySet<string>, name: string): Slot | undefined {
        return this.slots.find(s => s.relation && !s.name && types.has(s.owner) && s.target.slice(s.target.lastIndexOf('.') + 1).toLowerCase() === name.toLowerCase());
    }

    /** The members that a name could be, or the end that could have it. */
    memberNear(at: Location, types: ReadonlySet<string>, name: string): Remedy {
        const slot = this.unnamed(types, name);
        if (slot && isAboutState(at) && this.calledIn(slot)) return change(at, [this.calledIn(slot)!]);
        return together(similar(at, name, () => [...navigation, ...this.memberNames(at, types)]), slot && this.nameEnd(slot, at));
    }

    memberNames(at: Location, types: ReadonlySet<string>): string[] {
        return this.slots.flatMap(s => types.has(s.owner) && this.seesMember(at, s) ? (isAboutState(at) ? this.calledIn(s) : s.name) ?? [] : []);
    }

    /** The types that declare a member of this name themselves. */
    declaring(at: Location, name: string): string[] {
        return [...new Set(this.slots.filter(s => s.name === name && this.classes.has(s.owner) && this.seesMember(at, s)).map(s => s.owner))];
    }

    /** Whether a definition of what a type declares can be written here. */
    isOwn(at: Location, type: string): boolean {
        return ownerOf(this.classes.get(type)!) === this.ontologyAt(at);
    }

    /** Whether the ontology has anything of a name. */
    declares(name: string): boolean {
        return this.classes.has(name) || this.kinds.has(name) || this.slots.some(s => s.name === name) || this.relates(name);
    }

    /** Whether a relation has a name, with or without its source. */
    relates(name: string): boolean {
        return [...this.orientations].some(([r, slot]) => r.name && (this.vocabulary.key(r) === name || `${slot.owner}.${r.name}` === name));
    }

    /** The types that have a member of this name, with what specializes them. */
    classesDeclaring(name: string): string[] {
        return [...this.lineage].flatMap(([type, all]) => this.slots.some(s => s.name === name && all.has(s.owner)) ? [type] : []);
    }

    private literalNear(at: Location, type: string, name: string): Remedy {
        return onPage(at, page => {
            const literals = this.enumerations.get(type) ?? this.listed.get(type)!, near = nearest(name, literals);
            return change(at, near.length || literals.length > 4 ? near : literals)(new Map([[at.source, page]]));
        });
    }

    /** What a name can stand for by itself at this place. */
    private names(at: Location, page: Page): string[] {
        // An enumeration is there for its literals only.
        const [before, after] = [-1, 1].map(i => page.tokens[page.index(at) + i]?.text ?? ''), isQualifier = after === '.';
        // An argument or an element of a set stands for one thing, and that is a type only where others classify types.
        const isIndividual = /^[({,]$/.test(before) && /^[)},]$/.test(after) && ![...this.classes.keys()].some(type => this.acceptsLevel(type, true));
        return [...this.locations.keys(), ...isQualifier ? this.enumerations.keys() : []].filter(name => this.enumerations.has(name) || this.visible(at, name) && !(isIndividual && this.classes.has(name)));
    }

    private classNames(at: Location): string[] {
        return [...this.classes.keys()].filter(name => this.visible(at, name));
    }

    /** Another name for a variable, which nothing it could be mistaken for has. */
    rename(variable: Name): Remedy {
        return renamed(variable, variable.text, name => this.locations.has(name) || this.enumerations.has(name) || this.isNamespace(variable, name) ||
            this.slots.some(s => s.name === name));
    }

    private otherName({ at, name, kind }: Definition): Remedy {
        return onPage(at, page => {
            const written = at.written!.parts[0], from = page.offset(written), end = from + name.length;
            const other = page.unused([2, 3, 4, 5].map(i => name + i));
            return [repair(`Rename to "${other}"`, [page.edit(from, end, other)]), repair('Leave the name out', [page.edit(page.offset(at) + kind.length, end, '')])];
        });
    }

    private entry(page: Page, at: Name): Edit {
        const first = page.index(at), last = at.written?.parts.at(-1), { offset, text } = page.tokens[last ? page.index(last) : first];
        return page.withoutEntry(at, offset + text.length - page.tokens[first].offset);
    }

    /** A repair in the ontology, unless what it changes is not written there. */
    inOntology(title: string, edits: Array<Edit | undefined>, batchSafe = false): Remedy {
        return () => edits.every(e => e !== undefined) ? [repair(title, edits, batchSafe)] : [];
    }

    /** Give an optional step a value everywhere, if this ontology declares it and nothing here computes it. */
    mandatory(slot: Slot): Remedy | undefined {
        const declaration = slot.relation ?? slot.declarations[0];
        if (slot.defined || !declaration || ownerOf(declaration) !== this.vocabulary.root) return undefined;
        return this.inOntology(`Make ${slot.owner}.${slot.name} mandatory`, [this.edits.multiplicity(slot, { ...slot.bounds, lower: 1 })]);
    }

    /** Name an end after its type, and call it that where a path wants to go through it. */
    nameEnd(slot: Slot, at?: Location): Remedy {
        const name = this.nameFor(slot), edit = name && this.edits.named(slot, name);
        if (!edit) return () => [];
        const title = `Name the end at ${slot.target} "${name}"`;
        return !at ? () => [repair(title, [edit])] : onPage(at, page => {
            const { offset, text } = page.tokens[page.index(at)];
            return [repair(title, text === name ? [edit] : [edit, page.edit(offset, offset + text.length, name)])];
        });
    }

    /** What to call an unnamed end, if that says which one it is. */
    private nameFor(slot: Slot): string | undefined {
        const { owner, target } = slot, name = nameAfter(target);
        const isTaken = this.slots.some(s => s !== slot && s.owner === owner && (s.name === name || !s.name && s.target === target));
        return isTaken || !isName(name) ? undefined : name;
    }

    /**
     * What a member can be on an instance of some types. A subclass that
     * declares the name again means its own end, as in the ontology itself,
     * and the attribute that it inherits with what it says of it.
     */
    named(types: ReadonlySet<string>, name: string): Slot[] {
        const all = this.refinements.length ? [...this.slots, ...this.refinements] : this.slots;
        const found = all.filter(s => s.name === name && types.has(s.owner));
        if (found.length < 2) return found;
        const nearest = found.filter(s => !found.some(other => other.owner !== s.owner && this.lineageOf(other.owner).has(s.owner)));
        return [...new Set(nearest.map(s => s.root))].map(s => s.relation ? s : this.asDeclared(s, types));
    }

    member(at: Location, types: Set<string>, name: string, former?: Set<string>): Slot {
        if (name.startsWith(' end ')) return this.slots[Number(name.slice(5))];
        const matches = this.membersCalled(at, types, name);
        if (!matches.length && former && former !== types) return this.member(at, former, name);
        const verb = matches.length ? undefined : [...this.orientations].find(([r, slot]) => r.name === name && types.has(slot.owner));
        if (verb) fail(at, 'navigation-by-relation-name', `${name} is the name of a relation, and a path takes the name of an end. ` +
            (verb[1].name ? `Write ${verb[1].name}.` : `Name the end at ${verb[1].target}, or write ${name}(x, y).`), { remedy: verb[1].name ? change(at, [verb[1].name]) : this.nameEnd(verb[1], at) });
        if (matches.length > 1) fail(at, 'short-reference-ambiguous',
            `${name} could be ${matches.map(s => `${s.owner}.${name}`).join(' or ')}, and a path cannot say which. Give one of them another name in the ontology.`);
        const property = propertyOf(name);
        if (!matches.length) fail(at, 'navigation-end-unresolved', `No member ${name} on ${[...types].join(', ')}.${property ? ` ${property}` : this.unnamedEnd(at, types, name)}`,
            { remedy: property ? restated(at, n => this.declares(n)) : this.memberNear(at, types, name) });
        this.refer(at, matches[0]);
        return matches[0];
    }
}
