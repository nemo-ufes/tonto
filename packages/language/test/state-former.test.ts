import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { resolveAxioms } from '../src/state/evaluate.js';
import { evaluateState } from './documents.js';
import { workspace } from './states.fixture.js';

const library = `ontology library axioms rules
kind Person {
    weight: number
    @begin birthDate: const date
    @end deathDate: const date [0..1]
}
subkind Author specializes Person { penName: const string }
role Student specializes Person
kind Copy
relator Loan {
    @end returnedOn: const date [0..1]
    @mediation (loans) [0..1] -- [1] (const copy) Copy
    @mediation (loans) [*] -- [1] (const borrower) Person
}
event Race { @begin heldOn: const date }
@participation relation Person (const runners) [1..*] -- ranIn -- [*] (addOnly races) Race
@historicalDependence relation Person (addOnly children) [*] -- descendsFrom -- [0..2] (const parents) Person
`;
const living = `    individual Ana, Bo: Person { weight = 50, birthDate = date "1940-05-02" }
    individual Rosa: Person { birthDate = date "1931-05-02", deathDate = date "2001-01-01" }
    individual Marathon: Race { heldOn = date "1960-01-01", runners = {Rosa, Ana} }
    individual Ulysses: Copy
    individual L1: Loan { returnedOn = date "2020-01-01" }
    individual L2: Loan { copy = Ulysses, borrower = Bo }`;

const evaluated = async (facts: string, axioms?: string) => evaluateState({ ontology: library, ...axioms && { axioms: `axioms rules of library\n${axioms}` }, state: `state Monday of library {\n${living}\n${facts}\n}` });
const codes = async (facts: string, axioms?: string) => (await evaluated(facts, axioms)).diagnostics.map(d => d.code);
const messages = async (facts: string, axioms?: string) => (await evaluated(facts, axioms)).diagnostics.map(d => d.message);

describe('what a state says has ceased to exist', () => {
    test.each([
        'Person.instances = {Ana, Bo}', 'not Person(Rosa)', 'no Rosa.types', 'all p: Person | p != Rosa', '#Person.instances = 2',
        // The race has settled this.
        'Rosa in Marathon.runners', 'Marathon in Rosa.races', 'ranIn(Rosa, Marathon)', '#Marathon.runners = 2',
        // Both sides of a loan's links have to exist.
        'Ulysses.loans = {L2}', '#Ulysses.loans = 1', 'Loan.instances = {L2}',
        // What cannot change can still be read.
        'Marathon.runners.deathDate = {date "2001-01-01"}', 'Rosa.birthDate = date "1931-05-02"', 'no Rosa.weight',
        'Marathon.runners[Person] = {Ana}', '{ p in Marathon.runners | Person(p) } = {Ana}',
        // What an event brings about stays, since the event does.
        'Race.instances = {Marathon}'
    ])('has it that %s', async formula => {
        expect(await messages(`expect: ${formula}`)).toEqual([]);
    });

    test('has nothing that would have to hold now', async () => {
        expect(await messages('L1.copy = Ulysses')).toEqual([
            'L1.returnedOn says when L1 ceased to exist, so L1.copy = Ulysses no longer holds. Leave one of the two out. What has to be remembered is said with events, whose links stay.']);
        expect(await codes('Student(Rosa)')).toEqual(['fact-after-end']);
        expect(await codes('Rosa.weight = 3')).toEqual(['fact-after-end']);
        expect(await codes('Author(Rosa) Rosa.penName = "Mia"')).toEqual([]);
    });

    test('still has what was required of it for good', async () => {
        expect(await codes('Author(Rosa)')).toEqual(['multiplicity-violated']);
        expect(await codes('individual Ida: Person { deathDate = date "2001-01-01" }')).toEqual(['multiplicity-violated']);
    });

    test('has dates that are compared with others', async () => {
        expect(await codes('individual Ida: Person { birthDate = date "2002-01-01", deathDate = date "2001-01-01" }')).toEqual(['end-before-beginning']);
        expect(await codes('individual Olympics: Race { heldOn = date "2004-08-01", runners = {Ana, Rosa} }')).toEqual(['participant-outside-event']);
    });

    test('is still who somebody descends from', async () => {
        expect(await messages('Ana.parents = {Rosa} expect: Rosa in Ana.parents expect: Rosa.children = {Ana} expect: no Ana.parents[Person]')).toEqual([]);
    });

    test('does not include an event, which has ended and is there', async () => {
        expect(await messages('expect: Race(Marathon) expect: some Marathon.heldOn')).toEqual([]);
    });

    test('can be ended by a state that starts from another one', async () => {
        const { session, at } = workspace({ 'library.tonto': library, 'rules.axioms': 'axioms rules of library', 'loans.state':
            `state Before of library {\n${living}\n}\nstate After like Before {\n    L2.returnedOn = date "2026-03-02"\n    expect: no Ulysses.loans\n    expect: no Loan.instances\n}` });
        const [before, after] = await session.stateContents({ file: at('loans.state') }), former = (state: typeof before) => state.individuals.filter(i => i.hasCeased).map(i => i.name);
        expect([before.findings, after.findings]).toEqual([[], []]);
        expect([former(before), former(after)]).toEqual([['Rosa', 'L1'], ['Rosa', 'L1', 'L2']]);
        // What it was is still known.
        expect(after.individuals.find(i => i.name === 'L2')!.types.map(t => t.name)).toEqual(['Loan']);
        expect(after.links.filter(l => [l.source, l.target].includes('L2'))).toEqual([]);
    });

    test('can repeat what the axioms say, and not contradict it', async () => {
        const adam = 'individual Adam: Person { birthDate = date "1900-01-01" deathDate = date "1980-01-01" }';
        expect(await codes('Ana.parents = {Adam} Adam.deathDate = date "1980-01-01" expect: not Person(Adam)', adam)).toEqual([]);
        expect(await codes('Adam.weight = 3', adam)).toEqual(['fact-after-end']);
        // In every other state she lives.
        expect(await messages('Eva.deathDate = date "1980-01-01"', 'individual Eva: Person { birthDate = date "1900-01-01" }')).toEqual([expect.stringContaining('The axioms say so for every state.')]);
    });
});

describe('an axiom about what has ceased to exist', () => {
    const found = async (statement: string) => {
        const { found } = await resolveAxioms({ ontology: library, axioms: `axioms rules of library\n${statement}` });
        return [...found.diagnostics, ...found.warnings ?? []].map(d => d.code);
    };

    test.each([
        'invariant: all l: Loan | no l.returnedOn',
        'invariant: all p: Person | some p.races implies no p.deathDate',
        'invariant: all p in Race.instances.runners | Person(p) and no p.deathDate',
        'context Copy { invariant: some loans implies some loans.returnedOn }',
        'definition: Student iff some loans and no deathDate'
    ])('has nothing to say of what exists, in %s', async statement => {
        expect(await found(statement)).toEqual(['end-of-existing']);
    });

    test.each([
        'invariant: all r: Race | no r.runners.deathDate',
        'invariant: all r: Race | some p in r.runners | p.birthDate < r.heldOn',
        'invariant: all p in Race.instances.runners | Person(p) implies p.weight > 40',
        'invariant: all p in Race.instances.runners[Person] | p.weight > 40',
        'invariant: all p in { x in Race.instances.runners | Person(x) } | p.weight > 40',
        'invariant: all p in Race.instances.runners | some p.weight implies p.weight > 40',
        // An event has ended, and it is there.
        'invariant: all r: Race | r.heldOn > date "1900-01-01"'
    ])('is about a past event in %s', async statement => {
        expect(await found(statement)).toEqual([]);
    });

    test('can miss a value that everything has that exists', async () => {
        expect(await found('invariant: all p in Race.instances.runners | p.weight > 40')).toEqual(['operand-may-be-absent']);
    });

    test('does not compute when something ends', async () => {
        expect(await found('context Person { definition: deathDate = birthDate }')).toEqual(['end-computed']);
    });

    test('is broken by someone who has died', async () => {
        const [{ code, message }] = (await evaluated('', 'invariant alive: all r: Race, p in r.runners | Person(p)')).diagnostics;
        expect({ code, message }).toEqual({ code: 'invariant-violated', message: expect.stringContaining('Rosa') });
    });

    test('can define who took part in the past', async () => {
        const ontology = 'ontology races\nkind Person { @end deathDate: const date [0..1] }\nevent Entry\nevent Race\n@historicalDependence relation Entry (const entries) [*] -- isFor -- [1] (const race) Race\n'
            + '@participation relation Person (const entrant) [1] -- entered -- [*] (addOnly entries) Entry\n@participation relation Person (const runners) [*] -- ranIn -- [*] (addOnly races) Race';
        const { diagnostics } = await evaluateState({ ontology, axioms: 'axioms rules of races\ndefinition: ranIn(p, r) iff some e: Entry | e.race = r and e.entrant = p',
            state: 'state S of races {\n    individual Rosa: Person { deathDate = date "2001-01-01" }\n    individual R: Race\n    individual E: Entry { race = R, entrant = Rosa }\n    expect: R.runners = {Rosa}\n    expect: no Person.instances\n}' });
        expect(diagnostics.map(d => d.message)).toEqual([]);
    });
});

describe.runIf(spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0)('the prover', () => {
    test('knows that a past event can lead to someone who has died', { timeout: 60_000 }, async () => {
        const claims = {
            stillThere: ['all r: Race, p: r.runners | Person(p)', 'refuted'],
            livingHaveNone: ['all p: Person | no p.deathDate', 'proved'],
            wereBorn: ['all r: Race, p: r.runners | some p.birthDate', 'proved'],
            haveOneBirth: ['all r: Race, p: r.runners | #p.birthDate = 1', 'proved'],
            weighNothing: ['all r: Race, p: r.runners | some p.weight implies Person(p)', 'proved'],
            haveLivingParents: ['all p: Person | all q: p.parents | Person(q)', 'refuted'],
            borrowersLive: ['all l: Loan | Person(l.borrower)', 'proved']
        };
        const axioms = `axioms rules of library\n${Object.entries(claims).map(([name, [formula]]) => `conjecture ${name}: ${formula}`).join('\n')}\n`;
        const { folder, session } = workspace({ 'library.tonto': library, 'rules.axioms': axioms });
        const { ontologies, diagnostics } = await session.prove([folder], { seconds: 10 }), ontology = ontologies.find(o => o.ontology === 'library')!;
        expect(diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        expect(ontology.consistency).toBe('consistent');
        expect(Object.fromEntries(ontology.claims.filter(c => c.name in claims).map(c => [c.name, c.verdict]))).toEqual(Object.fromEntries(Object.entries(claims).map(([name, [, verdict]]) => [name, verdict])));
        // An attribute that marks the end can have a value, of what no longer exists.
        expect([ontology.conflicts, ontology.undecided]).toEqual([[], []]);
        expect(ontology.claims.find(c => c.name === 'stillThere')!.state).toMatch(/deathDate = date/);
    });
});
