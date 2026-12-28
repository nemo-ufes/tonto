import { isRemoval } from '../generated-axioms/ast.js';
import type { Vocabulary } from './link.js';
import { enumerate } from './notices.js';
import { tokenize } from './parse.js';
import { Population } from './population.js';
import { claimed, onPage, repair, separateFacts, together } from './repairs.js';
import { Schema, type Slot } from './schema.js';
import { attempt, fail, memberOf, type Fact, type Ground, type Input, type Location, type Name, type Observer, type Remedy, type Removal, type StateDiagnostic } from './syntax.js';

/** What a fact says of one thing or of two, however it is written. The slot of a link is that of its relation, or the attribute itself. */
type Item = { kind: 'membership'; entity: string; type: string } | { kind: 'link'; slot: Slot; subject: string; value: string };

/** A fact with what it says, one item for each of its values. */
interface Supplied { fact: Fact; items: readonly Item[]; slot?: Slot }

export interface Surroundings {
    axioms: readonly Input[];
    /** The ontology with the types that a state introduces. */
    linked(state: Input): Promise<Vocabulary>;
    /** Draws every conclusion from the facts, as far as they allow it, and tells why something is an instance of a defined type. */
    concluded(schema: Schema, population: Population): (type: string, entity: string) => string;
}

const isOwnMember = ({ defined, relation }: Slot) => !defined || relation?.stereotype === 'instantiation';

/** Two ways of writing a link say the same, and so do a link to a type and a membership in it. */
function itemOf({ forward }: Slot, isForward: boolean, subject: string, value: string): Item {
    const [source, target] = isForward ? [subject, value] : [value, subject];
    return forward.relation?.stereotype === 'instantiation' ? { kind: 'membership', entity: source, type: target } : { kind: 'link', slot: forward, subject: source, value: target };
}

const isSame = (a: Item, b: Item): boolean => a.kind === 'membership' ? b.kind === 'membership' && a.entity === b.entity && a.type === b.type
    : b.kind === 'link' && a.slot === b.slot && a.subject === b.subject && a.value === b.value;

/** A value of a datatype can have attributes that lead to individuals. */
const mentions = (value: Ground, name: string): boolean => typeof value === 'string' ? value === name : !!value.attributes?.some(a => a.values.some(v => mentions(v, name)));

/** Where something is said, unless what is said names the line already, as it does of an individual without a name. */
const lineOf = ({ source, line }: Location, said = '') => source === 'state' ? / on line \d/.test(said) ? '' : ` on line ${line}` : source.startsWith('axioms') ? ' in the axioms' : '';

/** A state, its axioms and its ontology, with what they say before anything is concluded from it. */
class Description {
    private conclusions?: (type: string, entity: string) => string;

    private constructor(readonly input: Input, readonly schema: Schema, readonly population: Population, private readonly around: Surroundings,
        readonly supplied: readonly Supplied[], private readonly general: readonly Supplied[]) {}

    static async of(input: Input, around: Surroundings, observer?: Observer): Promise<Description> {
        const { axioms } = around, schema = new Schema(await around.linked(input), { ...input, expectations: [], entries: [], supertypes: [] }, [...axioms], () => {}, observer);
        const [general, own] = [axioms.flatMap(d => d.facts), input.facts].map(facts => facts.flatMap(fact => schema.classified([fact]).map(read => ({ fact, read }))));
        const population = new Population(schema, [...general, ...own].map(f => f.read)), links = new Map(population.given.links.map(link => [link.at, link]));
        const supplied = ({ fact, read }: { fact: Fact; read: Fact }): Supplied => {
            if (read.kind === 'membership') return { fact, items: [{ kind: 'membership', entity: read.entity, type: read.type }] };
            const link = links.get(read.at);
            return link ? { fact, slot: link.slot, items: link.values.map(value => itemOf(link.slot, link.slot === link.slot.forward, link.subject, value)) } : { fact, items: [] };
        };
        const described = new Description(input, schema, population, around, own.map(supplied), general.map(supplied));
        // What contradicts an end is reported where the state itself is evaluated.
        population.depart(() => true);
        return described;
    }

    /** The first type of a type that a state introduces is in its header, and each other one is a fact. */
    typeOf(name: string): string | undefined {
        const type = this.schema.classes.get(name)?.instanceOf?.ref;
        return type && this.schema.vocabulary.key(type);
    }

    isComputed(item: Item): boolean {
        return item.kind === 'membership' ? this.schema.definitions.has(item.type) : !isOwnMember(item.slot);
    }

    /** Which fact says it, and whether that is one of the axioms. */
    source(item: Item): { at: Location; isGeneral: boolean } | undefined {
        const found = (all: readonly Supplied[]) => all.find(({ items }) => items.some(one => isSame(one, item)))?.fact.at;
        const own = found(this.supplied), declared = item.kind === 'membership' && this.input.classifiers.find(c => c.text === item.entity);
        if (own) return { at: own, isGeneral: false };
        if (declared && item.kind === 'membership' && this.typeOf(item.entity) === item.type) return { at: declared, isGeneral: false };
        const at = found(this.general);
        return at && { at, isGeneral: true };
    }

    /** Whether it is so, once everything is concluded. */
    holds(item: Item): boolean {
        this.conclude();
        return item.kind === 'membership' ? this.population.has(item.entity, item.type) : item.slot.read(item.subject).has(item.value);
    }

    private conclude(): (type: string, entity: string) => string {
        return this.conclusions ??= this.around.concluded(this.schema, this.population);
    }

    /** What a removal names, in the terms of this state. */
    items(removal: Fact): Item[] {
        const { schema, population } = this;
        if (removal.kind === 'claim') return schema.classified([removal]).flatMap(f => f.kind === 'membership' ? [{ kind: 'membership', entity: f.entity, type: f.type }] : []);
        if (removal.kind === 'membership') {
            const { at, terms: [entity, type] = [at, at] } = removal;
            schema.entity(entity, removal.entity);
            schema.classifier(type, removal.type);
            return [{ kind: 'membership', entity: removal.entity, type: removal.type }];
        }
        if (removal.kind === 'slot') schema.entity(removal.terms?.[0] ?? removal.at, removal.entity);
        const has = (types: ReadonlySet<string>) => removal.kind === 'slot' && schema.membersCalled(removal.at, types, removal.member).length > 0;
        // An instance of a defined type has the members of that too.
        if (removal.kind === 'slot' && !has(population.assumed(removal.entity))) this.conclude();
        const { slot, subject, values } = removal.kind === 'pair' ? population.paired(removal) : population.valued(removal, population.assumed(removal.entity));
        const { at, terms = [] } = removal, [first, ...places] = removal.kind === 'pair' ? terms : [undefined, ...terms.slice(2)];
        if (removal.kind === 'pair') schema.entity(first ?? at, subject);
        if (slot.kind === 'entity') for (const [i, value] of values.entries()) schema.entity(places[i] ?? at, value);
        return values.map(value => itemOf(slot.root, slot.root === slot.root.forward, subject, value));
    }

    /** What something that no fact says follows from. */
    grounds(item: Item): string {
        return item.kind === 'membership' && this.schema.definitions.has(item.type) ? `It follows from the definition of ${item.type}${this.conclude()(item.type, item.entity)}.` : groundsOf(item, this);
    }

    /** The same relation or attribute in another reading of the ontology. */
    counterpart(item: Item, other: Schema): Item {
        if (item.kind === 'membership') return item;
        const { slot } = item;
        return { ...item, slot: slot.relation ? other.relations[this.schema.relations.indexOf(slot)] : other.slots.find(s => !s.relation && s.owner === slot.owner && s.name === slot.name)! };
    }
}

/** How a state names an association. */
function associationIn(schema: Schema, slot: Slot): string | undefined {
    const [end] = [slot, slot.inverse].filter(s => s && schema.calledIn(s));
    return schema.associationOf(slot) ?? (end && `${end.owner}.${schema.calledIn(end)}`);
}

/** What a classification or a link rests on, other than a fact that says just that. */
function groundsOf(item: Item, { schema, population }: Pick<Description, 'schema' | 'population'>): string {
    if (item.kind === 'membership') {
        const { entity, type } = item;
        const reasons = population.evidence(entity, type).flatMap(({ at, type: other, endpoint }) => endpoint ? [`${endpoint}${lineOf(at, endpoint)}`] : other !== type ? [`${other}(${entity})${lineOf(at, entity)}`] : []);
        return reasons.length ? `It follows from ${reasons[0]}.` : `It follows from what else is said of ${entity}.`;
    }
    const { slot, subject, value } = item, { relation, material, predicate, equation, cover } = slot, name = slot.name && !relation ? `${slot.owner}.${slot.name}` : associationIn(schema, slot);
    if (material) return `${name} is derived from ${material.ground}, so its pairs follow from the instances of that.`;
    if (predicate ?? equation) return `It follows from the definition of ${name}.`;
    if (cover) return `It follows from the more specific relations that ${name} consists of.`;
    const [end, x, y] = [slot, slot.inverse].flatMap((side, i) => [...side?.specifics ?? []].flatMap(s => s.read(i ? value : subject).has(i ? subject : value) ? [[s, i ? value : subject, i ? subject : value] as const] : []))[0] ?? [];
    return end ? `It follows from ${end.name ? `${y} in ${memberOf(x!, end.name)}` : schema.associationOf(end) || !schema.calledIn(end) ? `${associationIn(schema, end)}(${[x, y].join(', ')})` : `${y} in ${memberOf(x!, schema.calledIn(end)!)}`}.` : 'It follows from other facts.';
}

export interface Variant {
    input: Input;
    /** What the state leaves out has to be absent from it, whatever else it says. */
    remaining(schema: Schema, population: Population): StateDiagnostic[];
}

/** A value as it is written, except for the content of a datatype with attributes. */
const textOf = (value: Ground): string => typeof value === 'string' ? value : `${value.datatype?.text} ${value.text === undefined ? '{ … }' : JSON.stringify(value.text)}`;

/** The individuals and types that a removal is about. */
const namesIn = (removal: Removal): string[] => [...'entity' in removal ? [removal.entity] : [], ...'type' in removal ? [removal.type] : [],
    ...(removal.kind === 'slot' ? removal.values : removal.kind === 'pair' ? [removal.left, removal.right] : []).filter(v => typeof v === 'string')];

/** A removal as its author wrote it. */
const spelled = (removal: Removal): string => {
    switch (removal.kind) {
        case 'entity': return removal.entity;
        case 'membership': return `${removal.type}(${removal.entity})`;
        case 'claim': return `${removal.type}(${textOf(removal.value)})`;
        case 'pair': return `${removal.name}(${textOf(removal.left)}, ${textOf(removal.right)})`;
        case 'slot': return `${removal.values.map(textOf).join(', ')} in ${memberOf(removal.entity, removal.member)}`;
    }
};

/** Leaves out something else as well. */
const alsoWithout = (at: Location, text: string): Remedy | undefined => /…|(^| )the /.test(text) ? undefined : onPage(at, page => {
    const offset = page.offset(at), node = [...page.nodes].find(n => isRemoval(n) && n.$cstNode!.offset <= offset && offset < n.$cstNode!.end), end = node?.$cstNode!.end;
    return end === undefined ? [] : [repair(`Leave out ${text} too`, [page.edit(end, end, `, ${text}`)])];
});

/**
 * One state as another one describes it that starts from it
 * (docs/related-states.md, section 2). What the first one supplies becomes
 * facts of the second, except for what that leaves out or gives anew. Everything
 * else about it is concluded again. The facts keep the places at which they
 * are written.
 */
class Step {
    private readonly gone = new Map<string, Location>();
    private readonly items: { removal: Fact; item: Item }[] = [];
    /** What has lost a classification, with the removal that took it. */
    private readonly lapsed = new Map<string, Removal>();

    constructor(private readonly from: Description, private readonly own: Input, private readonly around: Surroundings, private readonly observer?: Observer) {}

    private get name(): string { return this.own.base!.text; }

    async variant(): Promise<Variant> {
        const { from, own, observer } = this, { input } = from;
        for (const removal of own.removals) attempt(observer, () => this.remove(removal));
        this.requireApart();
        const declared = this.declaredAgain(), isNew = ({ text }: Name) => !declared.has(text), isLeft = ({ text }: Name) => !this.gone.has(text);
        const withdrawn = new Map([...input.withdrawn ?? [], ...this.gone]);
        for (const { text } of [...own.individuals, ...own.classifiers]) if (isNew({ text } as Name)) withdrawn.delete(text);
        const headers = headersOf(own), next: Input = { ...own, ontology: input.ontology, withdrawn,
            individuals: [...input.individuals.filter(isLeft), ...own.individuals.filter(isNew)],
            departed: [...input.departed.filter(isLeft), ...own.departed],
            classifiers: [...input.classifiers.filter(isLeft), ...own.classifiers.filter(isNew)],
            supertypes: own.supertypes, structure: overlaid(this.structure(), blanked(own.structure, [...headers].flatMap(([name, header]) => declared.has(name) ? [header] : []))) };
        const kept = await this.settled(next, this.kept());
        next.facts = [...kept, ...own.facts];
        return { input: next, remaining: (schema, population) => this.remaining(schema, population) };
    }

    private remove(removal: Removal): void {
        const { from, own, name } = this, { at } = removal, { schema, input } = from;
        const nothing = (message: string) => fail(at, 'nothing-to-withdraw', message);
        for (const named of namesIn(removal)) {
            const before = input.withdrawn?.get(named), isNew = !schema.locations.has(named) && [...own.individuals, ...own.classifiers].some(n => n.text === named);
            if (before) nothing(`${name} has no ${named}, which is left out on line ${before.line}.`);
            if (isNew) nothing(`${named} is new in this state, and "without" leaves out what ${name} has.`);
        }
        if (removal.kind === 'entity') {
            const { entity } = removal, place = schema.entity(at, entity);
            if (place.source !== 'state') fail(at, 'withdrawal-conflict', place.source.startsWith('axioms') ? `The axioms declare ${entity} for every state, so no state can leave ${entity} out.`
                : `The type ${entity} belongs to the ontology, so no state can leave it out.`);
            this.gone.set(entity, at);
            return;
        }
        for (const item of from.items(removal)) {
            const source = from.source(item), text = spelled(removal), isComputed = from.isComputed(item);
            if (source && !isComputed && !source.isGeneral) this.items.push({ removal, item });
            else if (source && !isComputed) fail(at, 'withdrawal-conflict', `The axioms say ${text} for every state, so no state can leave it out.`);
            else if (from.holds(item)) fail(at, 'withdrawal-of-inferred-fact', `No fact of ${name} says ${text}. ${from.grounds(item)} Leave out or change what it follows from.`);
            else nothing(`${text} does not hold in ${name}, so there is nothing to leave out.`);
        }
    }

    /** A type cannot stay without the one that it specializes. */
    private requireApart(): void {
        const { classifiers } = this.from.input, { lineage } = this.from.schema;
        for (const { text } of classifiers) for (const [general, at] of [...this.gone]) if (!this.gone.has(text) && lineage.get(text)?.has(general)) {
            this.gone.set(text, at);
            attempt(this.observer, () => fail(at, 'withdrawal-conflict', `${text} specializes ${general}, so it cannot stay without ${general}.`, { remedy: alsoWithout(at, text) }));
        }
    }

    /** The individuals and types of this state that the other one has already. */
    private declaredAgain(): ReadonlySet<string> {
        const { from: { input }, own, name, observer } = this, declared = new Set<string>();
        for (const token of [...own.individuals, ...own.classifiers]) attempt(observer, () => {
            const { text } = token, first = [...input.individuals, ...input.classifiers].find(n => n.text === text), at = this.gone.get(text);
            if (!first) return;
            if (!at) declared.add(text);
            // Someone can have ceased to exist since, which needs no date and so no fact.
            if (!at && own.departed.includes(token) && !input.departed.some(n => n.text === text)) return;
            if (at) fail(token, 'withdrawal-conflict', `${text} is left out on line ${at.line} and declared again here. To change what is said of ${text}, keep ${text} and write facts such as "${text}.… = …".`);
            fail(token, 'duplicate-name', `${name} has ${text} already, declared on line ${first.line}, and this state starts from it. Write what is new about ${text} as separate facts.`, { remedy: separateFacts(token, `Use ${text} of ${name}`) });
        });
        return declared;
    }

    /** The headers of the types that stay, without a classification that is left out. */
    private structure(): string {
        const { input } = this.from, headers = headersOf(input), blank: [number, number][] = [];
        for (const [name, header] of headers) {
            const type = this.from.typeOf(name), isLapsed = type !== undefined && (this.gone.has(type) || this.items.some(({ item }) => isSame(item, { kind: 'membership', entity: name, type })));
            if (this.gone.has(name)) blank.push(header);
            else if (isLapsed) blank.push(...[/\([^)]*\)/.exec(input.structure.slice(...header))].flatMap(m => m ? [[header[0] + m.index, header[0] + m.index + m[0].length] as [number, number]] : []));
        }
        return blanked(input.structure, blank);
    }

    /** The facts of the other state that stay, as those of this one. That a value is the only one is said only where it is written. */
    private kept(): { fact: Fact; from: Supplied }[] {
        const { schema } = this.from, { definitions, lineage } = schema;
        const ordinary = (type: string): string[] => {
            const all = [...lineage.get(type) ?? []].filter(t => !definitions.has(t));
            return definitions.has(type) ? all.filter(t => !all.some(other => other !== t && lineage.get(other)!.has(t))) : [type];
        };
        const isGone = (item: Item, value?: Ground) => this.items.some(one => isSame(one.item, item)) || [...this.gone.keys()].some(name => value !== undefined && mentions(value, name) ||
            (item.kind === 'membership' ? item.entity === name || item.type === name : item.subject === name || item.value === name));
        return this.from.supplied.flatMap((from): { fact: Fact; from: Supplied }[] => {
            const { fact, items, slot } = from, claimed = (entity: string, type: string) => ({ at: { ...fact.at }, kind: 'membership' as const, entity, type });
            if (fact.kind === 'membership' || fact.kind === 'claim') {
                const [item] = items, isLost = !item || isGone(item, fact.kind === 'claim' ? fact.value : undefined);
                if (isLost && item?.kind === 'membership') {
                    const cause = this.items.find(one => isSame(one.item, item))?.removal ?? (this.gone.has(item.type) ? { at: this.gone.get(item.type)!, kind: 'entity' as const, entity: item.type } : undefined);
                    if (cause) this.lapsed.set(item.entity, cause);
                }
                return isLost ? [] : ordinary(fact.type).map(type => ({ from, fact: type === fact.type ? fact : { ...fact, at: { ...fact.at }, type } }));
            }
            if (!slot) return [];
            if (!isOwnMember(slot)) {
                // What it says of the relation is a claim about a result. What it says of the two ends is a fact about each.
                const ends = [slot, slot.inverse].flatMap(end => end?.relation && end.kind === 'entity' ? [end] : []);
                return items.flatMap(item => item.kind !== 'link' || isGone(item) ? [] : ends.flatMap(end => {
                    const entity = (end === slot.forward ? item.value : item.subject);
                    return schema.typeOf(entity) ? [] : ordinary(end.target).map(type => ({ from, fact: claimed(entity, type) }));
                }));
            }
            const values = fact.kind === 'pair' ? [fact.left] : fact.values, stays = items.map((item, i) => !isGone(item, values[i]));
            if (!stays.includes(true)) return [];
            if (fact.kind === 'pair') return [{ from, fact }];
            const { terms = [] } = fact, isLeft = (_: unknown, i: number) => stays[i];
            const left: Fact = { ...fact, exact: false, values: fact.values.filter(isLeft), ...fact.terms && { terms: [...terms.slice(0, 2), ...terms.slice(2).filter(isLeft)] } };
            // The member of a defined type takes an instance of it, which this state still has to show.
            const isOfDefined = [...lineage.get(slot.owner) ?? []].some(t => definitions.has(t));
            const endpoint = memberOf(fact.entity, fact.member) + (values.length === 1 ? ` = ${textOf(values[0])}` : '');
            return [...isOfDefined ? [{ from, fact: { ...claimed(fact.entity, slot.owner), endpoint } }] : [], { from, fact: left }];
        });
    }

    /** Leaves out what a fact of this state gives anew, and finds what cannot stay after a removal. Both depend on what everything together says. */
    private async settled(next: Input, kept: { fact: Fact; from: Supplied }[]): Promise<Fact[]> {
        const { own, observer, around } = this, facts = kept.map(k => k.fact);
        if (!own.facts.some(f => f.kind === 'slot' && f.exact) && !own.removals.length) return facts;
        let trial: Description;
        try {
            trial = await Description.of({ ...next, facts: [...facts, ...own.facts] }, around, { tolerate: () => {}, lost: observer?.lost });
        } catch {
            // Whatever is wrong with the types that this state introduces is found where it is read.
            return facts;
        }
        const written = new Set(own.facts.map(f => f.at)), { links } = trial.population.given, linked = new Map(links.map(link => [link.at, link]));
        const anew = links.filter(({ at, slot, exact }) => exact && written.has(at) && isOwnMember(slot));
        const isReplaced = (item: Item) => anew.some(({ slot, subject }) => {
            if (item.kind === 'link') return item.slot === slot.forward && (slot === slot.forward ? item.subject : item.value) === subject;
            if (slot.relation?.stereotype !== 'instantiation') return false;
            const [end, other] = slot === slot.forward ? [item.entity, item.type] : [item.type, item.entity];
            return end === subject && trial.population.has(other, slot.target);
        });
        const stranded = new Map<string, { removal: Removal; facts: (Fact & { kind: 'slot' })[]; owners: Set<string> }>();
        const left = kept.flatMap(({ fact, from }): Fact[] => {
            if (fact.kind === 'membership') return isReplaced({ kind: 'membership', entity: fact.entity, type: fact.type }) ? [] : [fact];
            const link = linked.get(fact.at), lapsed = fact.kind === 'slot' ? this.lapsed.get(fact.entity) : undefined;
            if (fact.kind === 'slot' && !link && lapsed) {
                const { facts, owners } = stranded.get(fact.entity) ?? { facts: [], owners: new Set<string>() };
                stranded.set(fact.entity, { removal: lapsed, facts: [...facts, fact], owners: owners.add(from.slot!.owner) });
                return [];
            }
            if (!link || fact.kind === 'claim') return [fact];
            const stays = link.values.map(value => !isReplaced(itemOf(link.slot, link.slot === link.slot.forward, link.subject, value)));
            if (!stays.includes(true)) return [];
            if (fact.kind === 'pair') return [fact];
            const { terms = [] } = fact, isLeft = (_: unknown, i: number) => stays[i];
            return [{ ...fact, values: fact.values.filter(isLeft), ...fact.terms && { terms: [...terms.slice(0, 2), ...terms.slice(2).filter(isLeft)] } }];
        });
        for (const [entity, { removal, removal: { at }, facts, owners }] of stranded) attempt(observer, () => {
            const members = [...new Set(facts.map(f => memberOf(entity, f.member)))], given = enumerate(members.length > 3 ? [...members.slice(0, 2), `${members.length - 2} more`] : members);
            const [owner, other] = [...owners].filter(type => ![...owners].some(o => o !== type && this.from.schema.lineage.get(o)?.has(type))), isTaken = (type: string) => !!other || removal.kind !== 'entity' && 'type' in removal && this.from.schema.lineage.get(type)?.has(removal.type);
            const values = facts.flatMap(f => f.values.map(v => `${textOf(v)} in ${memberOf(entity, f.member)}`));
            fail(at, 'withdrawal-conflict', `Only an instance of ${enumerate([...owners], 'or')} has ${given}, which ${this.name} gives${facts.length === 1 ? lineOf(facts[0].at) : ''}. Nothing else says that ${entity} is one.`,
                { remedy: together(values.length < 4 ? alsoWithout(at, values.join(', ')) : undefined, owner && !isTaken(owner) ? claimed(at, entity, owner) : undefined) });
        });
        return left;
    }

    private remaining(schema: Schema, population: Population): StateDiagnostic[] {
        return this.items.flatMap(({ removal, item: before }) => {
            const item = this.from.counterpart(before, schema), { at: { source, line, column } } = removal;
            if (item.kind === 'membership' ? !population.has(item.entity, item.type) : !item.slot.read(item.subject).has(item.value)) return [];
            const said = item.kind === 'membership' ? population.evidence(item.entity, item.type).find(e => e.type === item.type && !e.endpoint)?.at
                : population.given.links.find(({ slot, subject, values }) => values.some(value => isSame(itemOf(slot, slot === slot.forward, subject, value), item)))?.at;
            return [{ source, line, column, code: 'withdrawal-conflict', message: `${spelled(removal)} is left out here and still holds. ${said ? `It is said${lineOf(said)}.` : groundsOf(item, { schema, population })}` }];
        });
    }
}

/** A state with those that it starts from, the first of which names the ontology. */
export async function variantOf([first, ...others]: readonly Input[], own: Input, around: Surroundings, observer?: Observer, names?: Observer): Promise<Variant> {
    let from = first;
    for (const next of others) from = (await new Step(await Description.of(from, around), next, around).variant()).input;
    return new Step(await Description.of(from, around, names), own, around, observer).variant();
}

/** Where the header of each type is in the text that has nothing else. */
function headersOf({ structure, classifiers }: Input): Map<string, [number, number]> {
    const tokens = tokenize('state', structure).slice(0, -1), names = classifiers.map(({ text, line, column }) => ({ text, index: tokens.findIndex(t => t.line === line && t.column === column) })).filter(n => n.index > 0);
    return new Map(names.map(({ text, index }, i) => {
        const last = tokens[(names[i + 1]?.index ?? tokens.length + 1) - 2];
        return [text, [tokens[index - 1].offset, last.offset + last.text.length]];
    }));
}

const blanked = (text: string, parts: readonly (readonly [number, number])[]): string => parts.reduce((text, [from, to]) => text.slice(0, from) + text.slice(from, to).replace(/[^\r\n]/g, ' ') + text.slice(to), text);

const overlaid = (a: string, b: string): string => {
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return long.split('').map((blank, i) => short[i]?.trim() ? short[i] : blank).join('');
};
