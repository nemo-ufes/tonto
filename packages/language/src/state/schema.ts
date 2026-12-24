import { EmptyFileSystem, URI } from 'langium';
import { isClassDeclaration, isExternalRelation, isGeneralizationSet, type Cardinality, type ClassDeclaration, type Model, type Relation } from '../generated/ast.js';
import { createTontoServices } from '../tonto-module.js';
import { getRelationSource } from '../utils/relations.js';
import { collectAncestors } from '../utils/generalizations.js';
import { classifiesOnly, classifiesTypes, possibleNaturesOf } from '../utils/nature-reasoning.js';
import { derivationsOf, foundingOf } from '../utils/founding.js';
import { formatBounds, getBounds } from '../validation/cardinality-checks.js';
import { ordinaryEndRestriction } from '../validation/relation-nature-checks.js';
import { fail, type Auxiliary, type Constraint, type Definition, type Helpers, type Input, type Location, type StateDiagnostic } from './syntax.js';
import type { Kind, Receiver } from './expressions.js';

export class Slot {
    readonly data = new Map<string, Set<string>>();
    readonly bounds;
    readonly label;
    inverse?: Slot;
    equation?: Definition;
    forward: Slot = this;
    predicate?: Definition;
    cover?: Slot[];
    // The specific end and the general end must be read from the same
    // receiver, even when their associations run in opposite directions.
    readonly specifics = new Set<Slot>();
    redefines?: Slot;
    constant = false;
    addOnly = false;
    ordered = false;

    get defined(): boolean {
        return !!(this.equation || this.forward.predicate || this.forward.cover ||
            this.relation?.stereotype === 'material' || this.relation?.stereotype === 'instantiation');
    }

    constructor(readonly owner: string, readonly name: string | undefined,
        readonly target: string, readonly kind: Kind, cardinality?: Cardinality, readonly relation?: Relation) {
        this.bounds = cardinality ? getBounds(cardinality)! : { lower: 1, upper: 1 };
        this.label = cardinality ? formatBounds(cardinality) : '[1]';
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

export class Schema {
    readonly classes = new Map<string, ClassDeclaration>();
    readonly lineage = new Map<string, Set<string>>();
    readonly bases = new Map<string, Set<string>>();
    readonly powers = new Map<string, string>();
    readonly groups: { name: string; general: string; specifics: string[]; categorizer?: string; disjoint: boolean; complete: boolean }[] = [];
    readonly slots: Slot[] = [];
    readonly relations: Slot[] = [];
    readonly locations = new Map<string, Location>();
    readonly definitions = new Map<string, Definition>();
    readonly historical = new Map<Definition, { slot: Slot; event: string }[]>();
    readonly invariants: Definition[] = [];
    readonly helpers: Helpers[];
    readonly constraints: { source: Constraint; slots: Slot[] }[] = [];

    constructor(model: Model, ontology: Input, state: Input, axioms: Input) {
        this.helpers = [...ontology.helpers, ...axioms.helpers];
        for (const input of [ontology, state]) {
            for (const token of [...input.classifiers, ...input.individuals]) {
                if (this.locations.has(token.text)) fail(token, 'duplicate-name', `Duplicate declaration of ${token.text}.`);
                if (['true', 'false'].includes(token.text)) fail(token, 'reserved-name', `${token.text} is a literal.`);
                this.locations.set(token.text, token);
            }
        }
        const declarations = model.packages.flatMap(p => p.declarations);
        for (const type of declarations.filter(isClassDeclaration)) {
            this.classes.set(type.name, type);
            this.lineage.set(type.name, new Set([type.name, ...[...collectAncestors(type)].map(c => c.name)]));
            for (const attr of type.attributes) {
                const target = attr.type.$refText;
                if (target !== 'string' && target !== 'number' && target !== 'boolean') {
                    fail(this.locations.get(type.name)!, 'unsupported-datatype', `Cannot evaluate ${target} yet.`);
                }
                const slot = new Slot(type.name, attr.name, target, target, attr.cardinality);
                slot.constant = attr.isConst;
                slot.addOnly = attr.isAddOnly;
                slot.ordered = attr.isOrdered;
                this.slots.push(slot);
            }
            for (const relation of type.relations) this.relation(relation);
        }
        for (const relation of declarations.filter(isExternalRelation)) this.relation(relation);
        for (const group of declarations.filter(isGeneralizationSet)) {
            if (![group.general, ...group.specifics, ...group.categorizers].every(ref => isClassDeclaration(ref.ref))) {
                const start = group.$cstNode!.range.start;
                fail({ source: 'ontology', line: start.line + 1, column: start.character + 1 },
                    'unsupported-genset', 'The preview supports generalization sets of classifiers.');
            }
            const { name, disjoint, complete } = group;
            const general = group.general.$refText, categorizer = group.categorizers[0]?.$refText;
            this.groups.push({ name, general, disjoint, complete, categorizer, specifics: group.specifics.map(s => s.$refText) });
            if (categorizer) this.recordBase(categorizer, general);
        }
        this.completeHierarchy();
        this.historicalRoles();
        for (const def of [...ontology.definitions, ...axioms.definitions]) {
            const { at, owner, name } = def;
            if (owner) this.classifier(at, owner);
            // `fleetSize(MountainBike) = 7` binds a variable of that name and
            // gives every style seven bicycles, however much it reads like a fact.
            for (const parameter of [def.parameter, def.second]) {
                if (parameter && def.helpers?.document.some(a => a.name === parameter)) {
                    fail(at, 'binding-name-conflict', `${parameter} is the name of a "let". Choose another name for the participant.`);
                }
                if (parameter && this.locations.get(parameter)?.source === 'ontology') {
                    fail(at, 'parameter-names-declaration',
                        `The parameter ${parameter} of ${name} has the name of a declaration. A definition covers every instance, so choose a fresh name.`);
                }
            }
            if (def.kind === 'type') {
                const type = this.classifier(at, name);
                if (!['role', 'phase'].includes(type.stereotype) &&
                    !(type.stereotype === 'subkind' && classifiesOnly(type, 'events'))) {
                    fail(at, 'unsupported-definition', 'The preview supports iff on roles, phases and event subkinds.');
                }
                if (this.lineage.get(type.name)!.size === 1) fail(at, 'missing-domain', `${name} needs a supertype for its candidate domain.`);
                if (this.definitions.has(name)) fail(at, 'duplicate-definition', `Two definitions of ${name}.`);
                this.definitions.set(name, def);
            } else if (def.kind === 'relation') {
                const matches = this.relations.filter(s => s.relation!.name === name && (!owner || s.owner === owner));
                if (matches.length !== 1) fail(at, 'unresolved-relation', `Expected one relation named ${name}.`);
                const slot = matches[0];
                if (slot.defined) fail(at, 'duplicate-definition', `${name} already has a definition.`);
                slot.predicate = def;
            } else if (def.kind === 'attribute' && owner && !this.slots.some(s => !s.relation && s.name === name && s.owner === owner)) {
                const slot = this.ownedEnd(at, owner, name);
                if (slot.defined) fail(at, 'duplicate-definition', `The association of ${owner}.${name} already has a definition.`);
                slot.forward.predicate = this.endPredicate(def, slot);
            } else if (def.kind === 'attribute') {
                const slots = this.slots.filter(s => !s.relation && s.name === name && (!owner || s.owner === owner));
                if (slots.length !== 1) fail(at, 'unresolved-attribute', `Expected one attribute named ${name}.`);
                if (slots[0].ordered) fail(at, 'ordered-attribute-definition',
                    `An equation for ${name} supplies a set. Supply its ordered values directly.`);
                if (slots[0].equation) fail(at, 'duplicate-definition', `Two equations for ${name}.`);
                slots[0].equation = def;
            } else this.invariants.push(def);
        }
        this.resolveSpecializations();
        for (const source of [...ontology.constraints, ...axioms.constraints]) {
            this.constraints.push({ source, slots: this.constrained(source) });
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
        // Material derivation still requires ordinary endpoint domains.
        for (const slot of this.relations) {
            const r = slot.relation!;
            if (r.stereotype !== 'material') continue;
            for (const type of [slot.owner, slot.target, ...r.derivedFrom.map(ref => ref.$refText)]) {
                const def = this.definitions.get(type);
                if (def) fail(def.at, 'unsupported-dependency', `Cannot elaborate ${r.stereotype} with defined endpoint or ground ${type}.`);
            }
        }
    }

    private historicalRoles(): void {
        const relations = this.relations.map(slot => slot.relation!);
        for (const [name, type] of this.classes) {
            if (foundingOf(type) !== 'historical' || !type.derivedFrom.length) continue;
            const at = this.locations.get(name)!;
            if (!type.specializes.length) fail(at, 'missing-domain', `${name} needs a supertype for its candidate domain.`);
            const grounds = derivationsOf(type, () => relations).map(({ relation, event }) => ({
                slot: this.relations.find(s => s.relation === relation)!, event: event.name
            }));
            if (!grounds.length) fail(at, 'unsupported-ground', `Expected a founding relation for ${name}.`);
            const def: Definition = { kind: 'type', at, name, body: { at, op: 'historical', args: [] } };
            this.definitions.set(name, def);
            this.historical.set(def, grounds);
        }
    }

    private resolveSpecializations(): void {
        const relations = new Map(this.relations.map(slot => [slot.relation!, slot]));
        for (const slot of this.relations) {
            const relation = slot.relation!;
            const parent = relation.specializes?.ref;
            if (parent) relations.get(parent)!.specifics.add(slot);
            for (const end of [slot, slot.inverse!]) {
                const meta = end === slot ? relation.targetMeta : relation.sourceMeta;
                const ref = meta?.redefines?.ref ?? meta?.subsets?.ref;
                if (!ref) continue;
                const other = relations.get(ref.$container)!;
                const general = ref === ref.$container.targetMeta ? other : other.inverse!;
                if (meta?.redefines) end.redefines = general;
                other.specifics.add(general === other ? end : end.inverse!);
            }
        }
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
        if (parameters) {
            return this.classes.has(name) ? `the type ${name}` : this.relations.some(s => s.relation!.name === name) ? `the relation ${name}` : undefined;
        }
        const member = members && this.slots.find(s => s.name === name && members.has(s.owner));
        if (member) return `${member.owner}.${name}`;
        return this.visible(at, name) ? `the declaration ${name}` : undefined;
    }

    private constrained({ at, owner, form, members }: Constraint): Slot[] {
        this.classifier(at, owner);
        const slots = members.map((member, i) => {
            if (members.findIndex(m => m.text === member.text) < i) {
                fail(member, 'constraint-member-repeated', `${form} names ${member.text} twice.`);
            }
            return this.member(member, this.lineage.get(owner)!, member.text);
        });
        if (form === 'disjoint') {
            for (const [i, slot] of slots.entries()) {
                if (!slot.relation) fail(members[i], 'expression-type-mismatch', `disjoint takes ends. ${slot.owner}.${slot.name} is an attribute.`);
                const general = slots.find(other => other !== slot && this.narrows(slot, other));
                if (general) {
                    fail(members[i], 'disjoint-ends-related',
                        `Every value of ${slot.name} is one of ${general.name}, so the constraint would leave ${slot.name} empty.`);
                }
            }
        }
        if (form === 'acyclic') {
            const [slot] = slots;
            this.requireRepeatable(members[0], slot);
            // A subtype can exclude the cycles through its instances even if
            // the end is required, since the others may still form one.
            const required = [slot, slot.inverse!].find(s => s.bounds.lower && this.repeatable(s));
            if (required && slot.owner === owner) {
                fail(members[0], 'acyclic-end-required', `${required.name ?? `The opposite end of ${slot.name}`} is ${required.label}, ` +
                    'so without a cycle its links would never end. Allow none, or drop the constraint.');
            }
        }
        return slots;
    }

    private narrows(specific: Slot, general: Slot): boolean {
        return [...general.forward.specifics].map(s => general === general.forward ? s : s.inverse!)
            .some(s => s === specific || this.narrows(specific, s));
    }

    private ownedEnd(at: Location, owner: string, name: string): Slot {
        const named = this.slots.filter(s => s.name === name);
        const slot = named.find(s => s.owner === owner);
        if (slot) return slot;
        // The end is often looked for in the class at the other side, where
        // the association is written, or in one that only inherits it.
        const other = named.find(s => this.lineage.get(owner)!.has(s.owner)) ?? named.find(s => s.target === owner);
        fail(at, 'definition-target-unresolved', `${owner} declares no attribute or end named ${name}.` +
            (other ? ` It belongs to ${other.owner}. Write the equation in "context ${other.owner}".` : ''));
    }

    // `runners = legs.runner` in Relay says what `ranIn(p, r) iff p in
    // r.legs.runner` does. As that predicate it obeys every rule about
    // definitions of a relation, including those on endpoint dependencies.
    private endPredicate(def: Definition, slot: Slot): Definition {
        const { at, body } = def, value = `a value of ${slot.name}`;
        const [parameter, second] = slot === slot.forward ? ['self', value] : [value, 'self'];
        return { ...def, kind: 'relation', name: slot.relation!.name ?? `${slot.owner}.${slot.name}`, parameter, second, end: body,
            body: { at, op: 'in', args: [{ at, op: 'atom', name: value, args: [] }, body] } };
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
            if (slot.relation!.stereotype === 'instantiation') this.recordBase(slot.target, slot.owner);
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

    warnings(): StateDiagnostic[] {
        const warnings: StateDiagnostic[] = [];
        for (const [name, type] of this.classes) {
            if (type.stereotype !== 'type' || type.isPowerType) continue;
            if ([...this.lineage.get(name)!].some(t => this.bases.has(t))) continue;
            const { source, line, column } = this.locations.get(name)!;
            warnings.push({ source, line, column, code: 'higher-order-type-without-base',
                message: `${name} has no established base. To constrain the types it classifies, declare an @instantiation or name it as a generalization set's categorizer.` });
        }
        return warnings;
    }

    private relation(r: Relation): void {
        const source = getRelationSource(r)!, target = r.target!.ref!;
        const left = source.name, right = target.name;
        const start = r.$cstNode!.range.start;
        const at = { source: 'ontology', line: start.line + 1, column: start.character + 1 };
        const processConstitution = r.stereotype === 'constitution' && isClassDeclaration(source) && isClassDeclaration(target) &&
            classifiesOnly(source, 'processes') && classifiesOnly(target, 'events');
        if ((r.stereotype && !processConstitution && !['instantiation', 'mediation', 'material', 'participation', 'characterization', 'externalDependence',
            'structural', 'temporal', 'participational', 'creation', 'termination', 'change', 'manifestation',
            'historicalDependence'].includes(r.stereotype)) ||
            !isClassDeclaration(source) || !isClassDeclaration(target) ||
            (r.stereotype === 'material' && r.derivedFrom.length !== 1)) {
            fail(at, 'unsupported-relation', `Unsupported relation between ${left} and ${right}.`);
        }
        const forward = new Slot(left, r.targetMeta?.name, right, 'entity', r.targetCardinality, r);
        const backward = new Slot(right, r.sourceMeta?.name, left, 'entity', r.sourceCardinality, r);
        forward.inverse = backward;
        backward.inverse = forward;
        backward.forward = forward;
        forward.constant = !!r.targetMeta?.isConst;
        backward.constant = !!r.sourceMeta?.isConst;
        forward.addOnly = !!r.targetMeta?.isAddOnly;
        backward.addOnly = !!r.sourceMeta?.isAddOnly;
        this.relations.push(forward);
        this.slots.push(forward, backward);
    }

    /** An axiom cannot name the individuals of one state. */
    private visible(at: Location, name: string): Location | undefined {
        const location = this.locations.get(name);
        return location?.source === 'state' && ['ontology', 'axioms'].includes(at.source) ? undefined : location;
    }

    entity(at: Location, name: string): Location {
        return this.visible(at, name) ?? fail(at, 'unresolved-reference', `Unknown entity ${name}.`);
    }

    classifier(at: Location, name: string): ClassDeclaration {
        this.entity(at, name);
        return this.classes.get(name) ?? fail(at, 'expected-classifier', `${name} is not a classifier.`);
    }

    association(at: Location, name: string): Slot {
        const matches = this.relations.filter(s => s.relation!.name === name);
        if (matches.length !== 1) fail(at, 'unresolved-relation', `Expected one relation named ${name}.`);
        return matches[0];
    }

    /** The results of a repeatable step can receive the same step again. */
    private repeatable(slot: Slot): boolean {
        const types = this.lineage.get(slot.target);
        if (!slot.relation || !types!.has(slot.owner)) return false;
        return !slot.name || this.slots.filter(s => s.name === slot.name && types!.has(s.owner)).length === 1;
    }

    requireRepeatable(at: Location, slot: Slot, advice = ''): void {
        if (this.repeatable(slot)) return;
        const why = slot.relation ? `it leads from ${slot.owner} to ${slot.target}` : 'it is an attribute';
        fail(at, 'closure-not-repeatable', `${slot.owner}.${slot.name} cannot be repeated, since ${why}.${advice}`);
    }

    member(at: Location, types: Set<string>, name: string, former?: Set<string>): Slot {
        const matches = this.slots.filter(s => s.name === name && types.has(s.owner));
        if (!matches.length && former && former !== types) return this.member(at, former, name);
        if (matches.length !== 1) fail(at, 'unresolved-member', `Expected one member ${name} on {${[...types].join(', ')}}.`);
        return matches[0];
    }
}

async function link(text: string, stateLine = Infinity): Promise<Model> {
    const { workspace } = createTontoServices(EmptyFileSystem).shared;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const doc = workspace.LangiumDocumentFactory.fromString<Model>(text, URI.parse('memory:///model.tonto'));
    workspace.LangiumDocuments.addDocument(doc);
    await workspace.DocumentBuilder.build([doc], { validation: true });
    const error = doc.diagnostics?.find(d => d.severity === 1);
    if (error) {
        const { line, character } = error.range.start;
        const state = line >= stateLine;
        fail({ source: state ? 'state' : 'ontology', line: line + 1 - (state ? stateLine : 0), column: character + 1 },
            String(error.code ?? 'structural-error'), typeof error.message === 'string' ? error.message : error.message.value);
    }
    return doc.parseResult.value;
}

export async function schemaFor(ontology: Input, state: Input, axioms: Input): Promise<Schema> {
    // A state-local declaration must never repair an unbound ontology name.
    let model = await link(ontology.structure);
    if (state.classifiers.length) {
        model = await link(ontology.structure + '\n' + state.structure, ontology.structure.split(/\r\n?|\n/).length);
    }
    return new Schema(model, ontology, state, axioms);
}
