import { describe, expect, test } from 'vitest';
import { VIOLATIONS } from '../src/state/expectations.js';
import { checkAxioms, evaluateState } from './documents.js';

const found = async (ontology: string, facts: string) => (await evaluateState({ ontology, state: `state S of ${/ontology (\w+)/.exec(ontology)![1]} { ${facts} }` })).diagnostics.map(d => `${d.code}: ${d.message}`);
const people = 'individual Ana: Person individual Bo: Person ';

describe('a relator binds at least two individuals', () => {
    const employment = (ends: string, more = '') => `ontology work kind Person kind Company role Clerk specializes Person ${more} relator Employment { ${ends} }`;
    const two = employment('@mediation (jobs) [*] -- engages -- [1] (const employee) Person @mediation (contracts) [*] -- obliges -- [1] (const employer) Person');

    test('also where the multiplicities count one of them twice', async () => {
        expect(await found(two, people + 'individual job: Employment { employee = Ana employer = Bo }')).toEqual([]);
        expect(await found(two, people + 'individual job: Employment { employee = Ana employer = Ana }'))
            .toEqual(['relator-binds-one: job binds only Ana. A relator binds at least two individuals, so one of its ends has to name another.']);
    });

    test('and where one end alone allows more', async () => {
        const marriage = employment('@mediation (jobs) [*] -- [1..*] (const parties) Person');
        expect(await found(marriage, people + 'individual job: Employment { parties = Ana }')).toEqual(['relator-binds-one: job binds only Ana. A relator binds at least two individuals, so name the others.']);
        expect(await found(marriage, people + 'individual job: Employment { parties = {Ana, Bo} }')).toEqual([]);
    });

    test('and is reported once, where a multiplicity asks for a value', async () => {
        expect((await found(two, people + 'individual job: Employment { employee = Ana }')).map(d => d.split(':')[0])).toEqual(['multiplicity-violated']);
    });

    test('and is not repeated by each state where the declarations allow one at most', async () => {
        expect(await found(employment('@mediation (jobs) [*] -- [1] (const employee) Person'), people + 'individual job: Employment { employee = Ana }')).toEqual([]);
    });

    test('through the ends of what specializes it as well', async () => {
        const kinds = 'ontology work kind Person category Bond of relators { @mediation (bonds) [*] -- [1..*] (const parties) Person } relator Lease specializes Bond { @mediation (leases) [*] -- [1] (const tenant) Person }';
        expect(await found(kinds, people + 'individual lease: Lease { parties = Ana tenant = Bo }')).toEqual([]);
        expect(await found(kinds, people + 'individual lease: Lease { parties = Ana tenant = Ana }')).toEqual([expect.stringMatching(/^relator-binds-one: lease binds only Ana/)]);
    });
});

describe('an extrinsic mode depends on something other than its bearer', () => {
    test('whichever type declares each', async () => {
        const love = `ontology feelings kind Person
category Attitude of extrinsic-modes { @characterization (attitudes) [*] -- [1] (const holder) Person }
extrinsicMode Love specializes Attitude { @externalDependence (lovedIn) [*] -- [1] (const beloved) Person }`;
        expect(await found(love, people + 'individual l: Love { holder = Ana beloved = Bo }')).toEqual([]);
        expect(await found(love, people + 'individual l: Love { holder = Ana beloved = Ana }'))
            .toEqual(['depends-on-bearer: l inheres in Ana and depends on it externally. An extrinsic mode depends on something other than its bearer, so one of these links is wrong.']);
    });
});

describe('chains that come to an end', () => {
    test('of what inheres in something that inheres in something', async () => {
        const traits = `ontology traits kind Person category Trait of intrinsic-modes
intrinsicMode Mood specializes Trait { @characterization (moods) [*] -- [1] (const bearer) Person }
intrinsicMode Shade specializes Trait { @characterization (shades) [*] -- [1] (const inTrait) Trait }`;
        expect(await found(traits, people + 'individual m: Mood { bearer = Ana } individual d: Shade { inTrait = m } individual e: Shade { inTrait = d }')).toEqual([]);
        expect(await found(traits, 'individual d: Shade { inTrait = e } individual e: Shade { inTrait = d }'))
            .toEqual(['inherence-cycle: The inherences form a cycle, d → e → d. What bears something does not inhere in it, so one of these links is wrong.']);
    });

    test('of what depends on its past', async () => {
        const quakes = 'ontology quakes event Quake { @historicalDependence (addOnly later) [*] -- [*] (const earlier) Quake }';
        expect(await found(quakes, 'individual a: Quake individual b: Quake { earlier = a } individual c: Quake { earlier = {a, b} }')).toEqual([]);
        expect(await found(quakes, 'individual a: Quake { earlier = c } individual b: Quake { earlier = a } individual c: Quake { earlier = b }'))
            .toEqual(['historical-dependence-cycle: The historical dependences form a cycle, a → c → b → a. What something depends on historically does not depend on it in turn, so one of these links is wrong.']);
    });
});

describe('what "@begin" and "@end" say', () => {
    const concerts = (type = 'date') => `ontology concerts
kind Person { @begin birth: const ${type} @end death: const ${type} [0..1] }
event Concert { @begin start: const ${type} @end finish: const ${type} @structural (const whole) [0..1] <>-- [*] (const acts) Concert }
@participation relation Person (const players) [*] -- playedIn -- [*] (addOnly concerts) Concert`;
    const day = (n: number) => `date "2026-01-${String(n).padStart(2, '0')}"`;
    const concert = (name: string, from: number, to: number, more = '') => `individual ${name}: Concert { start = ${day(from)} finish = ${day(to)} ${more} } `;

    test('is that nothing ends before it begins', async () => {
        expect(await found(concerts(), concert('k', 2, 2))).toEqual([]);
        expect(await found(concerts(), concert('k', 2, 1))).toEqual(['end-before-beginning: k.start = date "2026-01-02" comes after k.finish = date "2026-01-01". Nothing ends before it begins, so one of the two is wrong.']);
        expect(await found(concerts(), `individual Ana: Person { birth = ${day(3)} }`)).toEqual([]);
    });

    test('is that the parts of an event lie within its time', async () => {
        expect(await found(concerts(), concert('k', 2, 5) + concert('a', 2, 5, 'whole = k'))).toEqual([]);
        expect(await found(concerts(), concert('k', 2, 5) + concert('a', 1, 5, 'whole = k')))
            .toEqual(['part-outside-event: k.start = date "2026-01-02" comes after a.start = date "2026-01-01", and a is a part of k. A part of an event lies within its time, so a value or the link is wrong.']);
        expect((await found(concerts(), concert('k', 2, 5) + concert('a', 6, 7, 'whole = k'))).map(d => d.split(':')[0])).toEqual(['part-outside-event', 'part-outside-event']);
    });

    test('is that a participant exists at some time during the event', async () => {
        const person = (from: number, to?: number) => `individual Ana: Person { birth = ${day(from)} ${to ? `death = ${day(to)}` : ''} } `;
        for (const [from, to] of [[1, undefined], [3, undefined], [1, 2], [3, 3]]) expect(await found(concerts(), person(from!, to) + concert('k', 2, 3, 'players = Ana'))).toEqual([]);
        for (const [from, to] of [[4, undefined], [1, 1]]) {
            expect(await found(concerts(), person(from!, to) + concert('k', 2, 3, 'players = Ana'))).toEqual([expect.stringMatching(/^participant-outside-event: .* and Ana participates in k\. A participant exists at some time during the event/)]);
        }
    });

    test('is nothing about times of day, which come round again, nor about values of two types', async () => {
        expect(await found(concerts('time'), 'individual k: Concert { start = time "22:00" finish = time "01:00" }')).toEqual([]);
        expect(await found(concerts().replace('finish: const date', 'finish: const datetime'), `individual k: Concert { start = ${day(3)} finish = datetime "2026-01-01T10:00" }`)).toEqual([]);
        expect(await found(concerts('datetime'), 'individual k: Concert { start = datetime "2026-01-01T10:00Z" finish = datetime "2026-01-01T09:00" }')).toEqual([]);
    });

    test('is nothing about the parts of an object, which can be older than it', async () => {
        const cars = 'ontology cars kind Car { @begin built: const date @componenthood (car) [0..1] <>-- [*] (wheels) Wheel } kind Wheel { @begin made: const date }';
        expect(await found(cars, `individual c: Car { built = ${day(3)} wheels = w } individual w: Wheel { made = ${day(1)} }`)).toEqual([]);
    });
});

test('a state can be an example of breaking each', async () => {
    const codes = ['relator-binds-one', 'depends-on-bearer', 'inherence-cycle', 'historical-dependence-cycle', 'end-before-beginning', 'part-outside-event', 'participant-outside-event'];
    expect(codes.filter(code => !VIOLATIONS.has(code))).toEqual([]);
    expect(await found('ontology quakes event Quake { @historicalDependence (addOnly later) [*] -- [*] (const earlier) Quake }', 'individual a: Quake { earlier = a } expect violation of "historical-dependence-cycle"')).toEqual([]);
});

test('an ontology that leaves no room for breaking them is told nothing', async () => {
    const { diagnostics } = await checkAxioms({ ontology: 'ontology work kind Person kind Company relator Employment { @mediation [*] -- [1] (const employee) Person @mediation [*] -- [1] (const employer) Company }',
        axioms: 'axioms a of work\nconjecture apart: all e: Employment | some e.employee and some e.employer' });
    expect(diagnostics).toEqual([]);
});
