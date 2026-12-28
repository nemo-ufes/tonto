import { valueOf, type Draft, type Fact, type Member } from './state/draft.js';
import type { Kind } from './state/expressions.js';
import { enumerate } from './state/notices.js';
import { calculate, compareNumbers } from './state/numbers.js';
import type { Schema, Slot } from './state/schema.js';
import { compareTemporal, isTemporal, shiftTemporal } from './state/temporal.js';
import { getDirectGeneralizations } from './utils/generalizations.js';

/** What an evaluation says of a state that is tried. */
export interface Trial {
    /** Whether it satisfies every axiom, and the invariant has something to say of it. */
    allows(draft: Draft): Promise<boolean>;
    /** Whether it breaks the invariant and nothing else. */
    forbids(draft: Draft): Promise<boolean>;
}

/** Two states that differ in one thing, which decides whether an invariant holds. */
export interface Contrast { readonly allowed: Draft; readonly forbidden: Draft }

/** What an invariant mentions, in the order in which it does: names, and the values that are written there. */
export interface Mentioned { readonly names: readonly string[]; readonly values: ReadonlyMap<Kind, readonly string[]> }

/** How many values are tried in one place. */
const MOST = 14;

/** One change of a state. Those with the least key are the easiest to understand. */
interface Change { readonly draft: Draft; readonly from: 'allowed' | 'forbidden'; readonly key: readonly number[]; readonly at?: { readonly fact: Fact; readonly value: string } }

const DAY = 86_400;

/** Where a whole number, a day or a time is on a scale, or nothing if it is not a step of one. */
function placeOf(kind: Kind, value: string): number | undefined {
    if (kind === 'number') return /^-?\d{1,15}$/.test(value) ? Number(value) : undefined;
    const [, text] = /^\w+ "(.*?)Z?"$/.exec(value) ?? [], at = text && Date.parse(`${kind === 'time' ? '1970-01-01T' : ''}${text}${kind === 'date' ? 'T00:00:00' : ''}Z`) / 1000;
    return typeof at === 'number' && Number.isInteger(at) ? kind === 'date' ? at / DAY : at : undefined;
}

function valueAt(kind: Kind, place: number, like: string): string {
    if (kind === 'number') return String(place);
    const text = new Date(place * (kind === 'date' ? DAY : 1) * 1000).toISOString();
    return `${kind} "${kind === 'date' ? text.slice(0, 10) : (kind === 'time' ? text.slice(11, 19) : text.slice(0, 19)) + (like.endsWith('Z"') ? 'Z' : '')}"`;
}

/**
 * Looks for the smallest change that takes a state across the line that an
 * invariant draws. What a prover finds are two states that have nothing to do
 * with each other, and a reader cannot tell which of their differences matters.
 * One of them is enough to begin with. The change can also be what repairs the
 * state that breaks the invariant.
 */
export class Changes {
    constructor(private readonly schema: Schema, private readonly mentioned: Mentioned, private readonly trial: Trial, private readonly isOver: () => boolean) {}

    async least(start: Partial<Contrast>): Promise<Contrast | undefined> {
        const { allowed, forbidden } = start, changes = [...allowed ? this.of(allowed, 'allowed', forbidden) : [], ...forbidden ? this.of(forbidden, 'forbidden', allowed) : []];
        const size = { allowed: allowed?.write().length ?? 0, forbidden: forbidden?.write().length ?? 0 };
        const compare = (a: Change, b: Change) => { const i = a.key.findIndex((n, i) => n !== b.key[i]); return i < 0 ? size[a.from] - size[b.from] : a.key[i] - b.key[i]; };
        for (const change of changes.sort(compare)) {
            if (this.isOver()) return undefined;
            const { draft, from, at } = change;
            if (!await (from === 'allowed' ? this.trial.forbids(draft) : this.trial.allows(draft))) continue;
            const found = from === 'allowed' ? { allowed: allowed!, forbidden: draft } : { allowed: draft, forbidden: forbidden! };
            return at ? this.nearer(found, at.fact, from === 'allowed' ? [at.fact.values[0], at.value] : [at.value, at.fact.values[0]]) : found;
        }
        return undefined;
    }

    /** The last value that is allowed and the first that is not, where the values have an order. */
    private async nearer(found: Contrast, fact: Fact, [allowed, forbidden]: readonly [string, string]): Promise<Contrast> {
        const { kind } = this.slotOf(found.allowed, fact)!;
        const [first, last] = [placeOf(kind, allowed), placeOf(kind, forbidden)];
        if (first === undefined || last === undefined) return found;
        let yes = first, no = last, best = found;
        // Nobody thinks of times in seconds, unless they are given so.
        const step = (kind === 'time' || kind === 'datetime') && !(yes % 60) && !(no % 60) ? 60 : 1;
        while (Math.abs(yes - no) > step && !this.isOver()) {
            const middle: number = step * Math.floor((yes + no) / 2 / step), draft = found.allowed.giving(fact, [valueAt(kind, middle, allowed)]);
            if (await this.trial.allows(draft)) [yes, best] = [middle, { ...best, allowed: draft }];
            else if (await this.trial.forbids(draft)) [no, best] = [middle, { ...best, forbidden: draft }];
            else break;
        }
        return best;
    }

    private typesOf(draft: Draft, name: string): ReadonlySet<string> {
        const { schema } = this, value = schema.typeOf(name);
        return value ? schema.lineageOf(value) : new Set(draft.individuals.find(one => one.name === name)?.types.flatMap(type => [...schema.lineage.get(type) ?? []]) ?? []);
    }

    private slotOf(draft: Draft, { owner, name }: Fact): Slot | undefined {
        const types = this.typesOf(draft, owner);
        // The most specific of those that have the name says what a value has to be.
        return types.size ? this.schema.membersCalled({ source: 'state' }, types, name)[0] : this.schema.slots.find(slot => this.schema.calledIn(slot) === name);
    }

    private *of(draft: Draft, from: Change['from'], other: Draft | undefined): Iterable<Change> {
        const { names } = this.mentioned, placeIn = (name: string) => names.indexOf(name.slice(name.lastIndexOf('.') + 1));
        /** Whatever the invariant mentions comes first. Otherwise a value is a smaller change than a link, and a link than a type or an individual. */
        const key = (place: number, rank: number, op: number, distance = 0) => [place < 0 ? 1 : 0, rank, Math.max(place, 0), op, distance];
        for (const fact of draft.facts) {
            const slot = this.slotOf(draft, fact);
            if (!slot) continue;
            const { kind, bounds } = slot, place = placeIn(fact.name), rank = kind === 'entity' ? 2 : kind === 'number' || isTemporal(kind) ? 0 : 1, pool = this.pool(draft, other, fact, slot);
            const change = (values: readonly string[], op: number, distance: number, at?: Change['at']): Change => ({ draft: draft.giving(fact, values), from, key: key(place, rank, op, distance), at });
            if (fact.isSet) {
                for (const [i, value] of fact.values.entries()) yield change(fact.values.filter(v => v !== value), 0, i);
                for (const [i, value] of pool.entries()) if (fact.values.length < bounds.upper) yield change([...fact.values, value], 1, i);
                for (const [i, value] of pool.entries()) for (const own of fact.values) yield change(fact.values.map(v => v === own ? value : v), 2, i);
            } else {
                for (const [i, value] of pool.entries()) yield change([value], 0, i, { fact, value });
                if (!bounds.lower) yield change([], 1, 0);
            }
        }
        for (const [i, claim] of draft.claims.entries()) yield { draft: draft.withoutLine(claim), from, key: key(placeIn(claim.slice(0, claim.indexOf('('))), 2, 0, i) };
        for (const one of draft.individuals) for (const [i, types] of this.typings(one, other).entries()) yield { draft: draft.typing(one.name, types), from, key: key(0, 3, i) };
        for (const [i, { name }] of [...draft.individuals].reverse().entries()) {
            yield { draft: draft.without(new Set([name])), from, key: key(0, 4, 0, i) };
            const all = this.needing(draft, name);
            if (all.size > 1 && all.size < draft.individuals.length) yield { draft: draft.without(all), from, key: key(0, 4, all.size, i) };
        }
    }

    /** Other values that something could have, those nearest to its own first. */
    private pool(draft: Draft, other: Draft | undefined, fact: Fact, { kind, target }: Slot): string[] {
        const isFree = (value: string) => !fact.values.includes(value), own = fact.values[0];
        const { schema } = this, literals = (type: string) => schema.literalsOf(type)?.filter(isFree) ?? [], states = [draft, ...other ? [other] : []];
        if (kind === 'entity') {
            // A class can have literals and values among its instances, which exist without being declared.
            const isOfTarget = (name: string) => isFree(name) && this.typesOf(draft, name).has(target), below = [...schema.grouped.keys()].filter(type => schema.lineageOf(type).has(target));
            const values = states.flatMap(of => of.facts.flatMap(one => one.values)).filter(value => schema.isValue(value) && isOfTarget(value));
            const all = [...new Set([...draft.individuals.map(one => one.name).filter(isOfTarget), ...below.flatMap(literals).slice(0, MOST), ...values])], isAlike = (value: string) => schema.typeOf(value) === schema.typeOf(own);
            return [...all.filter(isAlike), ...all.filter(value => !isAlike(value))];
        }
        if (kind === 'boolean') return ['true', 'false'].filter(isFree);
        if (kind.startsWith('enum ')) return literals(kind.slice(5)).slice(0, MOST);
        const isAlike = (of: Draft) => (one: Fact) => this.slotOf(of, one)?.kind === kind, there = states.flatMap(of => of.facts.filter(isAlike(of)));
        if (kind !== 'number' && !isTemporal(kind)) {
            // Of a text or a structure nothing is known but whether it is the same.
            const same = there.filter(one => one.name === fact.name), rest = kind === 'string' ? there : [];
            return [...new Set([...[...same, ...rest].flatMap(one => one.values), ...this.mentioned.values.get(kind) ?? []])].filter(isFree).slice(0, MOST);
        }
        const near = (value: string) => kind === 'number' ? [calculate('-', value, '1')!, calculate('+', value, '1')!] : [shiftTemporal(value, -1), shiftTemporal(value, 1)].flatMap(v => v ?? []);
        const compare = kind === 'number' ? compareNumbers : compareTemporal, all = [...new Set([...there.flatMap(one => one.values), ...this.mentioned.values.get(kind) ?? []].flatMap(value => [value, ...near(value)]))];
        const sorted = [...all, own].filter((v, i, list) => list.indexOf(v) === i).sort(compare), middle = sorted.indexOf(own), before = sorted.slice(0, middle).reverse(), after = sorted.slice(middle + 1);
        // By turns from both sides, since the line can be on either.
        const close = Array.from({ length: Math.max(before.length, after.length) }, (_, i) => [before[i], after[i]]).flat().filter(v => v !== undefined).slice(0, MOST);
        return [...close, ...this.farFrom(kind, own).filter(v => isFree(v) && !close.includes(v))];
    }

    /** Values on both sides from which to come back to a limit that is calculated, and so written nowhere. */
    private farFrom(kind: Kind, value: string): string[] {
        const place = placeOf(kind, value);
        if (place === undefined) return [];
        if (kind === 'time') return ['time "00:00:00"', 'time "23:59:00"'].map(text => value.endsWith('Z"') ? text.replace(/"$/, 'Z"') : text);
        // The farthest can break another axiom, and the other one can be too near.
        const far = kind === 'number' ? [10, 1000].map(times => times * (Math.abs(place) + 1)) : [30, 3650].map(days => days * (kind === 'date' ? 1 : DAY));
        return far.flatMap(by => [place + by, place - by]).filter(Number.isSafeInteger).map(at => valueAt(kind, at, value));
    }

    /** Other types for an individual: those that the invariant mentions, that the other state has, or that are just above its own. */
    private typings({ types }: Member, other: Draft | undefined): string[][] {
        const { classes, lineage, vocabulary } = this.schema;
        // A type that the state introduces is part of the example.
        if (types.some(type => !classes.has(type))) return [];
        const names = new Set(this.mentioned.names), short = (type: string) => type.slice(type.lastIndexOf('.') + 1);
        const near = types.flatMap(type => getDirectGeneralizations(classes.get(type)!).map(general => vocabulary.key(general)));
        const known = new Set([...[...classes.keys()].filter(type => names.has(short(type))), ...other?.individuals.flatMap(one => one.types) ?? [], ...near]);
        const root = (type: string) => [...lineage.get(type) ?? []].filter(t => lineage.get(t)!.size === 1);
        const fit = [...known].filter(type => classes.has(type) && !types.includes(type) && types.some(own => root(own).some(t => root(type).includes(t)))).slice(0, MOST);
        return [...types.length > 1 ? types.map(type => types.filter(t => t !== type)) : fit.map(type => [type]), ...fit.filter(type => !types.some(own => lineage.get(own)!.has(type) || lineage.get(type)!.has(own))).map(type => [...types, type])];
    }

    /** An individual with those that cannot do without it. */
    private needing(draft: Draft, name: string): Set<string> {
        const all = new Set([name]);
        for (let size = 0; size < all.size;) {
            size = all.size;
            for (const fact of draft.facts) if (fact.values.every(value => all.has(value)) && this.slotOf(draft, fact)?.bounds.lower) all.add(fact.owner);
        }
        return all;
    }
}

/**
 * Which individuals and values have no part in what a state is wrong about.
 * They are there because something else requires them. What the invariant
 * names always has one: without `total`, no `total > 0` is true either.
 */
export async function spareIn(draft: Draft, changed: ReadonlySet<string>, names: ReadonlySet<string>, breaks: (draft: Draft) => Promise<boolean>, isOver: () => boolean): Promise<{ individuals: Set<string>; facts: Set<string> }> {
    const individuals = new Set<string>(), facts = new Set<string>();
    for (const { name } of draft.individuals) {
        if (isOver()) break;
        if (!changed.has(name) && await breaks(draft.without(new Set([name])))) individuals.add(name);
    }
    for (const fact of draft.facts) {
        if (isOver()) break;
        const key = `${fact.owner}.${fact.name}`;
        if (!individuals.has(fact.owner) && !names.has(fact.name) && !changed.has(key) && await breaks(draft.giving(fact, []))) facts.add(key);
    }
    return { individuals, facts };
}

/** The only thing in which two states differ, as what the one that breaks an invariant has. */
export function changeOf({ allowed, forbidden }: Contrast): string {
    const differences = allowed.differences(forbidden), facts = differences.flatMap(one => 'fact' in one ? [one.fact] : []), members = differences.flatMap(one => 'individual' in one ? [one.individual] : []);
    const path = ({ owner, name }: Fact) => `${owner}.${name}`, names = (all: readonly (Member | undefined)[]) => enumerate(all.flatMap(one => one ? [one.name] : []));
    const [gone, more] = [names(members.flatMap(([a, b]) => b ? [] : [a])), names(members.flatMap(([a, b]) => a ? [] : [b]))];
    return enumerate([
        ...facts.map(([a, b]) => !b ? `without ${path(a!)}` : a ? `with ${path(b)} = ${valueOf(b)} instead of ${valueOf(a)}` : `with ${path(b)} = ${valueOf(b)} as well`),
        ...members.flatMap(([a, b]) => a && b ? [`with ${a.name} as an instance of ${b.types.join(' and ')} instead of ${a.types.join(' and ')}`] : []),
        ...differences.flatMap(one => 'line' in one ? [one.line[0] === undefined ? `with ${one.line[1]} as well` : `without ${one.line[0]}`] : []),
        ...gone ? [`without ${gone}`] : [], ...more ? [`with ${more} as well`] : []
    ]);
}
