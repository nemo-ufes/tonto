import { classifiesOnly } from '../utils/nature-reasoning.js';
import { findCycle } from '../utils/relation-graph.js';
import { canSpecializeByStereotype, isRigid, isSortal, isUltimateSortal } from '../validation/stereotype-model.js';
import { Existence } from './existence.js';
import { checkOrders, Identity } from './identity.js';
import { withoutFormer, asserted, asType, claimed, classified, completed, contextual, declared, declassified, prefixed, together, withoutFact } from './repairs.js';
import { attempt, fail, isName, isNameless, memberOf, type Fact, type Ground, type Location, type Remedy, type StateDiagnostic } from './syntax.js';
import type { Schema, Slot } from './schema.js';
import type { Timeline } from './history.js';

interface Claim {
    at: Location;
    slot: Slot;
    subject: string;
    expected: Set<string>;
    exact: boolean;
}

interface Support { at: Location; type: string; endpoint?: string }

/** What a fact about a relation or a member links. */
interface Linked { slot: Slot; subject: string; values: string[] }

// Ordinary facts supply evidence in both directions. A claim about a
// definition constrains the result but cannot provide its own witness.
export class Population {
    readonly types = new Map<string, Set<string>>();
    // Expressions consume a set. A const ordered attribute must also keep
    // its sequence, including positions occupied by equal values.
    readonly sequences = new Map<Slot, Map<string, readonly string[]>>();
    /** What the facts say, before anything is concluded from it: for a translation, which draws its own conclusions. */
    readonly given: { memberships: { at: Location; entity: string; type: string; automatic: boolean; inferred?: true }[]; links: { at: Location; slot: Slot; subject: string; values: readonly string[]; exact: boolean }[] } = { memberships: [], links: [] };
    /** What each endurant was that no longer exists, as its declaration or a value for `@end` says. It is an instance of nothing. */
    readonly former = new Map<string, Set<string>>();
    /** The processes that a fact gives the time of completion of. Only what is past holds of them. */
    readonly completed = new Set<string>();
    private memberships: { at: Location; entity: string; type: string; endpoint?: string }[] = [];
    private claims: Claim[] = [];
    // What makes an entity an instance of an ordinary type. A link at an end
    // of a defined type claims its supertypes as an assertion of it does.
    private readonly support = new Map<string, Map<string, Support[]>>();
    private readonly identity: Identity;

    constructor(readonly schema: Schema, facts: Fact[], readonly history?: Timeline) {
        this.identity = new Identity(schema, name => !history || history.active(name));
        const given = (value: string, type: string) => {
            if (!this.types.has(value)) this.types.set(value, new Set());
            this.include(schema.locations.get(value)!, value, type);
        };
        schema.onValue = given;
        for (const [entity, at] of schema.locations) {
            this.types.set(entity, new Set());
            for (const t of this.identity.automatic.get(entity) ?? []) this.include(at, entity, t);
            const higher = schema.classes.get(entity)?.instanceOf?.ref;
            if (higher) this.classify(at, entity, schema.vocabulary.key(higher));
            const type = schema.typeOf(entity);
            if (type) given(entity, type);
        }
        for (const group of schema.groups) {
            if (!group.categorizer) continue;
            for (const specific of group.specifics) {
                this.include(schema.locations.get(specific)!, specific, group.categorizer);
            }
        }
        const { observer } = schema;
        // What is said of an entity whose type is unknown cannot be judged.
        const unclassified = new Set<string>();
        for (const fact of facts) {
            const known = attempt(observer, () => {
                if (fact.kind === 'membership') {
                    // An individual that was meant as a type is told so where it is declared.
                    const isMisdeclared = unclassified.has(fact.type) && !schema.classes.has(fact.type);
                    if (isMisdeclared) fail(fact.at, 'expected-classifier', `${fact.type} is an individual, and only a type has instances.`, { consequent: true });
                    this.classify(fact.at, fact.entity, fact.type, fact.endpoint, fact.terms);
                }
                if (fact.kind === 'pair') {
                    const { slot, subject, values } = this.paired(fact);
                    this.supply(fact.at, slot, subject, values, false, fact.terms);
                }
            });
            if (!known && fact.kind === 'membership') unclassified.add(fact.entity);
        }
        // Simulator classifications are supplied separately. A settled
        // link must never classify a departed endpoint in the present.
        for (const { slot, source, target } of history?.links ?? []) {
            if (slot.defined) {
                this.claims.push({ at: schema.locations.get(source) ?? schema.locations.get(slot.owner)!,
                    slot, subject: source, expected: new Set([target]), exact: false });
            } else slot.link(source, target);
        }
        // An endpoint supplied elsewhere may establish a receiver's type.
        // Never select an owner just because a spelling is unique.
        let pending = facts.filter(f => f.kind === 'slot');
        this.inferClassifications();
        while (pending.length) {
            const settle = (f: typeof pending[number]): boolean => {
                const [entity, member, ...terms] = f.terms ?? [];
                if (entity?.written?.parts[1] && !schema.typeOf(f.entity) && !schema.ofEnumeration(f.entity)) {
                    fail(entity, 'syntax-error', `A fact names one entity and one of its members, as in "${f.entity} = …".`);
                }
                schema.entity(entity ?? f.at, f.entity, { remedy: this.undeclared(entity ?? f.at, f.entity, () => schema.slots.flatMap(s => schema.calledIn(s) === f.member ? [s.owner] : [])) });
                const types = this.assumed(f.entity);
                if (!schema.membersCalled(f.at, types, f.member).length) return false;
                const { slot, values } = this.valued(f, types);
                // Nothing changes about something abstract.
                const isKept = slot.constant || schema.classes.has(slot.owner) && classifiesOnly(schema.classes.get(slot.owner)!, 'abstract-individuals');
                if (history && (slot.relation || (f.at.source.startsWith('axioms') && !isKept))) {
                    fail(f.at, 'invalid-history', `Expected an attribute value with temporal scope for ${memberOf(f.entity, f.member)}.`);
                }
                if (slot.ordered && f.sequence) {
                    if (!this.sequences.has(slot.root)) this.sequences.set(slot.root, new Map());
                    this.sequences.get(slot.root)!.set(f.entity, values);
                }
                this.supply(f.at, slot.root, f.entity, values, f.exact, f.terms && [f.terms[0], ...terms]);
                return true;
            };
            const next = pending.filter(f => {
                let settled = false;
                return attempt(observer, () => { settled = settle(f); }) && !settled;
            });
            if (next.length === pending.length) {
                for (const fact of next) attempt(observer, () => {
                    const { entity, member } = fact, at = fact.terms?.[1] ?? fact.at, { hint, remedy, said = `No member ${member} on ${entity}.` } = this.missing(fact, at);
                    fail(at, 'navigation-end-unresolved', said + hint,
                        { consequent: unclassified.has(entity), remedy: together(remedy, schema.memberNear(at, this.types.get(entity) ?? new Set(), member)) });
                });
                break;
            }
            pending = next;
            this.inferClassifications();
        }
    }

    paired({ at, terms, name, left, right }: Fact & { kind: 'pair' }): Linked {
        const { schema } = this, slot = schema.association(at, name);
        const [subject, value] = [[slot.inverse!, left], [slot, right]].map(([side, value], i) =>
            schema.value(terms?.[i] ?? at, `the ${i ? 'second' : 'first'} argument of ${name}`, side as Slot, value as Ground));
        return { slot, subject, values: [value] };
    }

    /**
     * An asserted or required classification can resolve a member, but still
     * has to pass its own definition check.
     */
    assumed(entity: string): Set<string> {
        const types = new Set(this.types.get(entity)!);
        for (const claim of this.memberships) if (claim.entity === entity) types.add(claim.type);
        return types;
    }

    valued({ at, terms: [, member, ...terms] = [], entity, member: name, values }: Fact & { kind: 'slot' }, types: Set<string>): Linked {
        const { schema } = this, slot = schema.member(member ?? at, types, name);
        return { slot, subject: entity, values: values.map((v, i) => schema.value(terms[i] ?? at, memberOf(entity, name), slot, v)) };
    }

    /** What a message calls an attribute or an end of something in this state. */
    private wordFor(slot: Slot): string {
        return slot.name ?? slot.relation?.name ?? this.schema.calledIn(slot) ?? slot.target;
    }

    /** Whether something exists here, as far as the facts or the history say. */
    exists(entity: string): boolean {
        return !this.former.has(entity) && (!this.history || this.history.active(entity));
    }

    /** The instances of a type, with those that have ceased to exist where a link outlasts them. */
    instancesEver(type: string): string[] {
        return [...this.instances(type), ...[...this.former].flatMap(([entity, types]) => types.has(type) ? [entity] : [])];
    }

    /**
     * Take out of its types whatever is declared as former or has a value for `@end`, and its links
     * except those about the past. What a fact says of it besides cannot hold.
     * A completed process stays in its types, and has no part in what goes on.
     * A state that starts from another one can end something, and then what the
     * other one said of it lapses without a word.
     */
    depart(isInherited: (at: Location) => boolean = () => false): void {
        if (this.history) return;
        const { schema, given } = this, existence = Existence.of(schema), ended = new Map<string, { slot?: Slot; at: Location }>();
        for (const [entity, at] of schema.departed) {
            const types = this.types.get(entity) ?? [], nature = existence.persistingNature(types);
            if (!nature) ended.set(entity, { at });
            else if (!isInherited(at)) attempt(schema.observer, () => {
                const [end] = [...types].flatMap(type => existence.completionsOf(type)), what = `${/^[aeiou]/.test(nature) ? 'an' : 'a'} ${nature.replace(/s$/, '').replace('-', ' ')}`;
                fail(at, 'former-persists', nature === 'processes' ? `${entity} is a process, and one that is over is complete and still there. ${end ? `Leave out "former" and give a value for ${end.name}.` : 'Leave out "former". To say when it was completed, give it an attribute with "@end" in the ontology.'}`
                    : `${entity} is ${what}, which does not cease to exist. Leave out "former".`, { about: [entity], remedy: withoutFormer(at) });
            });
        }
        // A state can repeat what the axioms say.
        for (const { at, slot, subject, values } of given.links) if (!slot.relation && values.length && !slot.equation && (at.source !== 'state' || !ended.has(subject))) {
            const types = this.types.get(subject) ?? [];
            if (existence.isEnd(slot, types)) ended.set(subject, { slot, at });
            else if (existence.isCompletion(slot, types)) {
                ended.set(subject, { slot, at });
                this.completed.add(subject);
            }
        }
        if (!ended.size) return;
        /** Whether something is no longer said of an individual by this member. */
        const isOver = (entity: string, slot: Slot) => ended.has(entity) && (this.completed.has(entity) ? existence.lapses(slot) : !existence.outlasts(slot));
        const refused = (entity: string, at: Location, said: string, advice: string) => {
            const { slot, at: end } = ended.get(entity)!, reason = slot ? `${memberOf(entity, slot.name!)} says when ${entity} ${this.completed.has(entity) ? 'was completed' : 'ceased to exist'}` : `${entity} is declared as former and no longer exists`;
            // An axiom holds for every state, so it is this state that contradicts it.
            const place = at.source === 'state' ? at : end, where = at.source === 'state' ? '' : ' The axioms say so for every state.';
            if (!isInherited(at)) attempt(schema.observer, () => fail(place, 'fact-after-end', `${reason}, ${said}${where} ${advice}`, { about: [entity], remedy: withoutFact(at, false) }));
        };
        for (const entity of ended.keys()) if (!this.completed.has(entity)) {
            this.former.set(entity, this.types.get(entity)!);
            this.types.set(entity, new Set());
            this.support.delete(entity);
        }
        const isKept = (entity: string, type: string) => isRigid(schema.classes.get(type)!.stereotype) && !schema.definitions.has(type);
        given.memberships = given.memberships.filter(({ at, entity, type, automatic, inferred }) => {
            if (!ended.has(entity) || this.completed.has(entity)) return true;
            const isSaidOfAll = at.source !== 'state' && ended.get(entity)!.at.source === 'state';
            if (!automatic && !inferred && (isSaidOfAll || !isKept(entity, type))) refused(entity, at, `and ${type}(${entity}) holds only while ${entity} exists.`,
                isSaidOfAll ? `Declare ${entity} in the states and not in the axioms if there are states without ${entity}.` : 'Say what it was with a rigid type, as a kind is.');
            return false;
        });
        given.links = given.links.flatMap(link => {
            const { at, slot, subject, values } = link, over = [subject, ...slot.kind === 'entity' ? values : []].filter(x => isOver(x, slot)), [entity] = over;
            if (entity === undefined) return [link];
            const text = `${memberOf(subject, this.wordFor(slot))} = ${values.join(', ')}`, isComplete = this.completed.has(entity);
            if (slot.relation) refused(entity, at, `so ${text} no longer holds.`, isComplete ? 'Leave one of the two out. Who took part is said with the events that constitute the process, whose links stay.'
                : 'Leave one of the two out. What has to be remembered is said with events, whose links stay.');
            else refused(entity, at, slot.equation ? `and ${slot.owner}.${slot.name} is computed only for what exists.` : `and ${slot.owner}.${slot.name} can change, so ${entity} has no value for it any more.`,
                slot.equation ? 'Leave it out.' : `Leave it out, or make ${slot.name} "const" in the ontology.`);
            // Another value of the same fact is not concerned.
            const left = values.filter(x => !over.includes(x));
            return over.includes(subject) || !left.length ? [] : [{ ...link, values: left }];
        });
        for (const slot of new Set([...schema.slots, ...schema.relations.flatMap(s => [s, s.inverse!])])) for (const entity of ended.keys()) if (isOver(entity, slot)) {
            for (const value of slot.relation ? slot.data.get(entity) ?? [] : []) slot.inverse!.data.get(value)?.delete(entity);
            slot.data.delete(entity);
        }
        this.memberships = this.memberships.filter(({ entity }) => !this.former.has(entity));
        this.claims = this.claims.flatMap(claim => {
            const { slot, subject, expected } = claim, left = [...expected].filter(x => !isOver(x, slot));
            return isOver(subject, slot) || expected.size && !left.length ? [] : [{ ...claim, expected: new Set(left) }];
        });
    }

    /** What makes something an instance of an ordinary type. */
    evidence(entity: string, type: string): readonly Support[] {
        return this.support.get(entity)?.get(type) ?? [];
    }

    /** Who has the member that something lacks, and what to write if that was meant. */
    private missing(fact: Fact & { kind: 'slot' }, at: Location): { hint: string; remedy?: Remedy; said?: string } {
        const { entity, member, terms } = fact;
        const { schema } = this, known = this.types.get(entity) ?? new Set<string>(), hint = schema.unnamedEnd(at, known, member);
        if (hint || this.history) return { hint };
        if (member === 'types' || member === 'instances' && schema.classes.has(entity)) return this.derived(fact, at);
        const declaring = schema.declaring(at, member), above = schema.lineage.get(entity), inherited = declaring.find(type => above?.has(type));
        if (inherited) {
            const isEquation = inherited === entity && schema.isOwn(at, entity) && !schema.slots.some(s => s.owner === entity && s.name === member && s.ordered);
            return !at.source.startsWith('axioms') ? { hint: ' Its instances have it, so name the one that this fact is about.' }
                : { hint: ` Its instances have it. For what holds of each of them, write "context ${entity} { ${isEquation ? 'definition' : 'invariant'}: ${member} = … }".`,
                    remedy: isEquation ? contextual(at, entity) : undefined };
        }
        const types = declaring.filter(type => this.identity.admits(entity, type, [...known])).slice(0, 3);
        if (!types.length) return { hint: '' };
        // A fact in the body of a declaration has the name from there.
        const place = schema.locations.get(entity)!, isInBody = terms?.[0].line === place.line && terms[0].column === place.column && place.source === 'state' && at.source === 'state';
        return { hint: ` Instances of ${types.join(' or ')} have it. ${isNameless(entity) ? `If ${entity} is one, say so where it is declared.` : `If ${entity} is one, say so, as in "${types[0]}(${entity})".`}`,
            remedy: isInBody ? classified(place, () => types, schema.types) : together(...types.map(type => claimed(at, entity, type))) };
    }

    /** `Customer.instances = {Ana}` and `Ana.types = {Customer}` say of a whole set what is a fact about each of its elements. */
    private derived({ entity, member, values }: Fact & { kind: 'slot' }, at: Location): { hint: string; remedy?: Remedy; said: string } {
        const { schema } = this, isState = !at.source.startsWith('axioms');
        const pairs = values.map(v => member === 'types' ? [entity, String(v)] : [String(v), entity]);
        const isEvery = (test: (name: string, type: string) => boolean) => pairs.length > 0 && pairs.every(([name, type]) => test(name, type));
        const isKnown = isEvery((name, type) => this.has(name, type)), [[name, type] = []] = pairs;
        const isPossible = isEvery((name, type) => schema.locations.has(name) && schema.classes.has(type) && this.identity.admits(name, type, [...this.types.get(name) ?? []]));
        const test = isState ? 'expect' : 'invariant';
        return {
            said: member === 'types' ? 'The types of something follow from what is said of it.' : `The instances of ${entity} follow from what is said of each of them.`,
            hint: `${pairs.length && !isNameless(name) ? ` Write "${type}(${name})"${isState ? ` or "individual ${name}: ${type}"` : ''}.` : ''} To test the whole set, write "${test}: ${entity}.${member} = …".`,
            remedy: isKnown ? prefixed(at, `${test}: `) : isPossible ? asserted(at, pairs.map(([name, type]) => `${type}(${name})`)) : undefined
        };
    }

    /** What the facts say of defined types and relations, and which sets they say are complete: for a translation to check. */
    get stated(): { memberships: readonly { entity: string; type: string }[]; links: readonly Claim[] } {
        return { memberships: this.memberships, links: this.claims };
    }

    has(entity: string, type: string): boolean {
        return this.types.get(entity)?.has(type) ?? false;
    }

    /** The literals of an enumeration exist in every state. The values of a datatype cannot be listed. */
    instances(type: string): string[] {
        const literals = this.schema.enumerations.get(type);
        if (literals) return literals.map(l => `${type}.${l}`);
        return [...this.types.keys()].filter(e => this.has(e, type));
    }

    private classify(at: Location, entity: string, type: string, endpoint?: string, terms: Location[] = []): void {
        this.schema.entity(terms[0] ?? at, entity);
        this.schema.classifier(terms[1] ?? at, type);
        this.include(at, entity, type, endpoint);
    }

    /** An individual that nothing declares can be meant, if only one type fits and says what kind of thing it is. */
    private undeclared(at: Location, entity: string, types: () => readonly string[]): Remedy {
        return pages => {
            const [type, ...others] = new Set(types()), { classes, lineage, definitions } = this.schema;
            const isKnown = type && !others.length && classes.has(type) && !this.schema.grouped.has(type) && [...lineage.get(type)!].some(t => isUltimateSortal(classes.get(t)!.stereotype));
            return isKnown && !definitions.has(type) ? declared(at, entity, type)(pages) : [];
        };
    }

    private inferClassifications(): void {
        for (const [entity, types] of this.types) {
            let next: string | undefined;
            while ((next = this.identity.forced(entity, types))) {
                const before = types.size;
                this.include(this.schema.locations.get(entity)!, entity, next, undefined, true);
                // A defined classifier still needs an independent witness.
                if (types.size === before) break;
            }
        }
    }

    /** Individuals of which it has been said that they have to be types. */
    private readonly misdeclared = new Set<string>();

    private include(at: Location, entity: string, type: string, endpoint?: string, isInferred = false): void {
        const outside = this.schema.outside(type, entity);
        if (outside) fail(at, 'expected-classifier', `${entity} is no instance of ${type}: ${outside}.`);
        if (!endpoint) this.given.memberships.push({ at, entity, type, automatic: !!this.identity.automatic.get(entity)?.has(type), ...isInferred && { inferred: true } });
        for (const parent of this.schema.lineage.get(type)!) {
            if (!this.schema.acceptsLevel(parent, this.schema.classes.has(entity))) {
                const written = this.schema.acceptsLevel(type, this.schema.classes.has(entity)) ? parent : type;
                if (this.schema.classes.has(entity)) fail(at, 'invalid-ultimate-sortal',
                    `${written} classifies individuals, and ${entity} is a type.${this.schema.lineage.get(entity)!.has(written) ? '' : ` If each of its instances is an instance of ${written}, let ${entity} specialize ${written} where it is declared.`}`);
                const { stereotype, general } = this.asSpecialization(type), attribute = this.schema.slots.find(s => s.name && !s.relation && this.schema.lineage.get(type)!.has(s.owner));
                fail(at, 'invalid-ultimate-sortal', `The instances of ${written} are types, and ${entity} is declared as an individual. ${at.source.startsWith('axioms') ? 'In the ontology, write' : 'Write'} "${stereotype} ${isNameless(entity) ? '…' : entity} (: ${type}) specializes ${general ?? '…'}"` +
                    `${attribute ? `, and what it has in a fact of its own, as in "${isNameless(entity) ? '…' : entity}.${attribute.name} = …"` : ''}.`, {
                    about: [entity], remedy: general ? asType(at, entity, stereotype, general) : undefined,
                    // Its declaration says so already, and each end that it is given for would say it again.
                    consequent: this.misdeclared.size === this.misdeclared.add(entity).size
                });
            }
            for (const base of this.schema.bases.get(parent) ?? []) {
                const power = this.schema.classes.get(parent)!.isPowerType;
                if ((!power && entity === base) || !this.schema.lineage.get(entity)?.has(base)) {
                    fail(at, entity === base ? 'instance-is-its-own-base' : 'instance-not-specializing-base',
                        `${entity} must ${power ? '' : 'properly '}specialize ${base} to instantiate ${parent}.`, { about: [entity] });
                }
            }
            if (this.schema.definitions.has(parent)) {
                this.memberships.push({ at, entity, type: parent, endpoint });
            } else {
                this.types.get(entity)!.add(parent);
                if (!this.support.has(entity)) this.support.set(entity, new Map());
                const support = this.support.get(entity)!;
                support.set(parent, [...support.get(parent) ?? [], { at, type, endpoint }]);
            }
        }
    }

    /** How a state declares another instance of a type of types: as a type that specializes the one whose instances they classify. */
    private asSpecialization(type: string): { stereotype: string; general?: string } {
        const { bases, classes, lineage, groups } = this.schema, [general, ...others] = new Set([...lineage.get(type)!].flatMap(t => [...bases.get(t) ?? []]));
        const above = general ? classes.get(general)!.stereotype : undefined;
        const stereotype = above && isSortal(above) ? ['subkind', above].find(s => canSpecializeByStereotype(s, above)) : undefined;
        // All the instances of an enumerated categorizer are there already.
        const isFree = stereotype && !others.length && isName(general) && !groups.some(g => g.enumerated && g.categorizer && lineage.get(type)!.has(g.categorizer));
        return isFree ? { stereotype, general } : { stereotype: stereotype ?? 'subkind' };
    }

    /** A claim about a defined type, if nothing else puts the entity in its domain (relational-extension.md, 2.9). */
    claimed(entity: string, type: string): Support & { types: string[] } | undefined {
        const support = this.support.get(entity);
        const types = [...this.schema.lineage.get(type)!].filter(t => support?.has(t) &&
            support.get(t)!.every(claim => this.schema.lineage.get(claim.type)!.has(type)));
        // Leave out what the others entail.
        const lowest = types.filter(t => !types.some(other => other !== t && this.schema.lineage.get(other)!.has(t)));
        if (!lowest.length) return undefined;
        const claims = support!.get(lowest[0])!;
        return { ...claims.find(c => !c.endpoint) ?? claims[0], types: lowest };
    }

    private supply(at: Location, slot: Slot, subject: string, values: string[], exact: boolean, terms: Location[] = []): void {
        const isEntity = !slot.relation || slot.inverse!.kind === 'entity';
        if (isEntity) this.schema.entity(terms[0] ?? at, subject, { remedy: this.undeclared(terms[0] ?? at, subject, () => [slot.owner]) });
        const stereotype = slot.relation?.stereotype;
        const computed = slot.defined;
        this.given.links.push({ at, slot, subject, values, exact });
        for (const [i, value] of values.entries()) {
            if (slot.relation) {
                if (slot.kind === 'entity') this.schema.entity(terms[i + 1] ?? at, value, { remedy: this.undeclared(terms[i + 1] ?? at, value, () => [slot.target]) });
                const endpoint = `${memberOf(subject, this.wordFor(slot))} = ${value}`;
                if (isEntity) this.include(at, subject, slot.owner, endpoint);
                if (slot.kind === 'entity') this.include(at, value, slot.target, endpoint);
                if (stereotype === 'instantiation') {
                    const forward = slot === slot.forward;
                    this.classify(at, forward ? subject : value, forward ? value : subject, endpoint);
                    continue;
                }
            }
            if (!computed) slot.link(subject, value);
        }
        if (exact || computed) this.claims.push({ at, slot, subject, expected: new Set(values), exact });
    }

    /** A definition decides on its own whether something is an instance. */
    private classifiedAs(at: Location, types: readonly string[]): Remedy {
        return classified(at, () => types.filter(t => !this.schema.definitions.has(t)), this.schema.types);
    }

    /** A value is declared nowhere in the state, so what is wrong with its links is said of their relation. */
    private placeOf(x: string, { relation }: Slot): Location {
        return this.schema.locations.get(x) ?? this.schema.vocabulary.location(relation!);
    }

    check(): StateDiagnostic[] {
        for (const [name, type] of this.schema.classes) {
            const cycle = findCycle(type, c => [...this.types.get(this.schema.vocabulary.key(c))!].map(t => this.schema.classes.get(t)!));
            if (cycle) fail(this.schema.locations.get(name)!, 'instantiation-cycle',
                `Instantiation cycle through ${[name, ...cycle].join(' → ')}.`, { about: [name] });
        }
        for (const { at, slot, subject, expected, exact } of this.claims) {
            const actual = slot.read(subject);
            const missing = [...expected].filter(x => {
                if (actual.has(x)) return false;
                // A property assertion of I(x,t) is also a membership
                // claim. Report a failed definition of t at that claim,
                // even when the assertion came through the inverse end.
                if (slot.relation?.stereotype !== 'instantiation') return true;
                const [entity, type] = slot === slot.forward ? [subject, x] : [x, subject];
                return !this.memberships.some(m => m.at === at && m.entity === entity && m.type === type && !this.has(entity, type));
            });
            const unexpected = exact ? [...actual].filter(x => !expected.has(x)) : [];
            if (missing.length || unexpected.length) {
                const name = this.wordFor(slot);
                const code = missing.length && slot.defined ? 'tuple-contradicts-definition' : 'exact-set-mismatch';
                const differences = [];
                if (missing.length) differences.push(`is missing {${missing.join(', ')}}`);
                if (unexpected.length) differences.push(`has unexpected {${unexpected.join(', ')}}`);
                const isWritten = !missing.length && !this.schema.isDatatype(slot.target) && [...actual].every(x => isName(x));
                fail(at, code, `${memberOf(subject, name)} ${differences.join(' and ')}.`, { about: [subject, ...missing, ...unexpected], remedy: isWritten ? completed(at, [...actual]) : undefined });
            }
        }
        const issues: StateDiagnostic[] = [];
        for (const { at, entity, type, endpoint } of this.memberships) {
            if (this.has(entity, type)) continue;
            const via = endpoint ? `${endpoint} requires ` : '';
            const def = this.schema.definitions.get(type)!;
            let read = def.body.op === 'some' ? def.body.args[0] : undefined;
            while (read?.op === 'filter') read = read.args[0];
            const path = read?.name;
            const missing = path ? `No path through ${path} reaches ${entity}.` : 'No independent witness was found.';
            issues.push({ source: at.source, line: at.line, column: at.column, code: 'membership-contradicts-definition',
                about: [entity], message: `${via}${type}(${entity}). ${missing}` });
        }
        for (const group of this.schema.groups) {
            if (group.enumerated && group.categorizer) {
                for (const type of this.instances(group.categorizer)) {
                    if (!group.specifics.includes(type)) fail(this.schema.locations.get(type)!, 'categorizer-enumeration-violated',
                        `${group.name} exhausts ${group.categorizer}. The additional type ${type} is excluded even when empty.`, { about: [type] });
                }
            }
            const uncovered: string[] = [];
            for (const x of this.instances(group.general)) {
                const matches = group.specifics.filter(t => this.has(x, t));
                if (group.disjoint && matches.length > 1) {
                    fail(this.schema.locations.get(x)!, 'disjointness-violated',
                        `${group.name} is disjoint. ${x} instantiates ${matches.join(', ')}.`, { about: [x], remedy: declassified(this.schema.locations.get(x)!, matches, this.schema.types) });
                }
                if (!group.complete || matches.length) continue;
                const { choices, reasons } = this.identity.coverage(x, group.specifics, [...this.types.get(x)!]);
                const at = this.schema.locations.get(x)!;
                if (!choices.length) {
                    fail(at, 'coverage-violated',
                        `${group.name} is complete. No specific can classify ${x}. ${reasons.join('. ')}.`, { about: [x] });
                }
                if (choices.length === 1 && this.schema.definitions.has(choices[0])) {
                    fail(at, 'membership-contradicts-definition',
                        `${group.name} requires ${choices[0]}(${x}), but its definition does not hold. ${reasons.join('. ')}.`, { about: [x] });
                }
                if (reasons.length) {
                    fail(at, 'coverage-violated',
                        `${group.name} is complete. Classify ${x} under ${choices.join(' or ')}. ${reasons.join('. ')}.`, { about: [x], remedy: this.classifiedAs(at, choices) });
                }
                uncovered.push(x);
            }
            if (uncovered.length) {
                fail(this.schema.locations.get(uncovered[0])!, 'coverage-violated',
                    `${group.name} is complete. Classify ${uncovered.join(', ')} under ${group.specifics.join(' or ')}.`,
                    { about: uncovered, remedy: this.classifiedAs(this.schema.locations.get(uncovered[0])!, group.specifics) });
            }
        }
        for (const [entity, types] of this.types) {
            const former = this.former.get(entity);
            if (former || this.exists(entity)) this.identity.check(entity, former ?? types);
        }
        checkOrders(this.schema, this.types, this.identity.available);
        for (const general of this.schema.relations) {
            for (const specific of general.specifics) {
                for (const [x, ys] of specific.data) {
                    for (const y of ys) if (!general.read(x).has(y)) {
                        fail(this.placeOf(x, general), 'subsets-violated',
                            `${this.schema.associationOf(general) ?? `The association of ${general.owner} and ${general.target}`} must include (${x}, ${y}).`, { about: [x, y] });
                    }
                }
            }
        }
        // Coverage and exclusion concern ordered pairs. Two links with
        // a common source or target alone never violate disjointness.
        for (const group of this.schema.relationGroups) {
            for (const [x, ys] of group.general.data) for (const y of ys) {
                const count = group.specifics.filter(s => s.read(x).has(y)).length;
                if (group.complete && !count) {
                    fail(this.placeOf(x, group.general), 'coverage-violated',
                        `${group.name} is complete. No specific relates (${x}, ${y}).`, { about: [x, y] });
                }
                if (group.disjoint && count > 1) {
                    fail(this.placeOf(x, group.general), 'disjointness-violated',
                        `${group.name} is disjoint. ${count} specifics relate (${x}, ${y}).`, { about: [x, y] });
                }
            }
        }
        const unnamed = new Set<Slot>();
        for (const slot of [...this.schema.slots, ...this.schema.refinements.filter(s => this.schema.restricts(s))]) {
            // There is always one more value of a datatype, so only those in use are counted for.
            const isLasting = this.former.size > 0 && Existence.of(this.schema).outlasts(slot);
            const owners = !this.schema.isDatatype(slot.owner) ? (isLasting ? this.instancesEver(slot.owner) : this.instances(slot.owner)).filter(e => !this.schema.isValue(e) || slot.relation && slot.data.has(e)) : slot.relation ? slot.data.keys() : [];
            for (const entity of owners) {
                const set = slot.read(entity);
                const at = this.placeOf(entity, slot);
                if (slot.redefines) {
                    const general = slot.redefines.read(entity);
                    if (general.size !== set.size || [...set].some(y => !general.has(y))) {
                        fail(at, 'redefinition-violated',
                            `${memberOf(entity, slot.name!)} yielded {${[...set].join(', ')}} but ${memberOf(entity, slot.redefines.name!)} yielded {${[...general].join(', ')}}.`, { about: [entity] });
                    }
                }
                if ((set.size < slot.bounds.lower && !this.history?.pending(slot, entity) && !(this.completed.has(entity) && Existence.of(this.schema).lapses(slot))) || set.size > slot.bounds.upper) {
                    // A history gives its links by declaration. A state can only name them.
                    if (!this.history && slot.relation && !this.schema.isReachable(slot)) {
                        if (unnamed.has(slot.forward)) continue;
                        unnamed.add(slot.forward);
                        const end = [slot.forward, slot.forward.inverse!].find(s => s.bounds.upper === 1) ?? slot.forward;
                        const { source, line, column } = this.schema.vocabulary.location(slot.relation);
                        const required = `${entity} requires ${slot.label} ${slot.target}`, naming = this.schema.namingOf(end);
                        issues.push({ source, line, column, code: 'association-without-name', unsaid: `${required}. ${this.schema.namingOf(end, '')}`,
                            message: `${required}, and no fact can relate them, since neither this association nor its ends have a name, and the type at an end does not say which one is meant. ${naming}`, remedy: this.schema.nameEnd(end) });
                        continue;
                    }
                    // A verb or the name of the opposite end is what the author has chosen.
                    const chosen = slot.name ? undefined : this.schema.associationOf(slot), name = slot.name ?? (chosen || this.history ? undefined : this.schema.calledIn(slot));
                    const opposite = slot.inverse && !this.history ? this.schema.calledIn(slot.inverse) : undefined, through = name ? undefined : chosen ?? (opposite && `${slot.target}.${opposite}`);
                    issues.push({ source: at.source, line: at.line, column: at.column, code: 'multiplicity-violated', slot, about: [entity],
                        message: `${name ? `${memberOf(entity, name)} requires ${slot.label}` : `${entity} requires ${slot.label} ${slot.target}${through ? ` through ${through}` : ''}`}, found {${[...set].join(', ')}}.` });
                }
            }
        }
        for (const slot of this.schema.refinements) {
            if (this.schema.admitsAll(slot) || this.schema.isDatatype(slot.owner)) continue;
            for (const entity of this.instances(slot.owner)) for (const value of slot.read(entity)) {
                if (this.schema.hasValue(slot.target, value)) continue;
                const { source, line, column } = this.schema.locations.get(entity)!;
                issues.push({ source, line, column, code: 'refined-type-violated', about: [entity, value],
                    message: `${entity} is an instance of ${slot.owner}, so ${memberOf(entity, slot.name!)} is a value of ${slot.target}, found ${value}.` });
            }
        }
        return issues;
    }
}
