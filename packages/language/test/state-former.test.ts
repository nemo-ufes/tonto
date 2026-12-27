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

// The ontology has no attribute for when a person dies, which does not mean that nobody does.
describe('what has ceased to exist without a date', () => {
    const races = `ontology races axioms rules
kind Person {
    weight: number
    name: const string
}
subkind Runner specializes Person
role Champion specializes Person
event Race
@participation relation Person (const runners) [1..*] -- ranIn -- [*] (addOnly races) Race
process Season {
    @end closedOn: const date [0..1]
    @constitution (const season) [0..1] -- [*] (addOnly) Race
}
process Training`;
    const all = async (facts: string, axioms = '') => (await evaluateState({ ontology: races, axioms: `axioms rules of races\n${axioms}`, state: `state Monday of races {\n${facts}\n}` })).diagnostics;
    const past = 'individual Ana: Person { name = "Ana", weight = 50 }\nformer individual Rosa: Person { name = "Rosa" }\nindividual R: Race { runners = {Ana, Rosa, former individual: Runner { name = "Zed" }} }';

    test.each(['Person.instances = {Ana}', 'not Person(Rosa)', '#R.runners = 3', 'no Runner.instances', 'R.runners.weight = {50}', 'R.runners.name = {"Ana", "Rosa", "Zed"}', '#{ p: Person | ranIn(p, R) } = 1'])('has it that %s', async formula => {
        expect((await all(`${past}\nexpect: ${formula}`)).map(d => d.message)).toEqual([]);
    });

    test('was of a rigid type, and has nothing that would have to hold now', async () => {
        const found = await all('former individual Rosa: Champion { name = "Rosa", weight = 3 }');
        expect(found.map(d => d.code)).toEqual(['fact-after-end', 'fact-after-end']);
        expect(found[0].message).toBe('Rosa is declared as former and no longer exists, and Champion(Rosa) holds only while Rosa exists. Say what it was with a rigid type, as a kind is.');
        expect((await all('former individual Rosa: Person')).map(d => d.code)).toEqual(['multiplicity-violated']);
    });

    test('is no event and no process', async () => {
        const found = await all('individual Ana: Person { name = "Ana", weight = 50 }\nformer individual R: Race { runners = Ana }\nformer individual S: Season\nformer individual T: Training');
        expect(found.map(d => [d.code, d.message])).toEqual([
            ['former-persists', 'R is an event, which does not cease to exist. Leave out "former".'],
            ['former-persists', 'S is a process, and one that is over is complete and still there. Leave out "former" and give a value for closedOn.'],
            ['former-persists', 'T is a process, and one that is over is complete and still there. Leave out "former". To say when it was completed, give it an attribute with "@end" in the ontology.']]);
        expect(found[0].repairs!.map(r => r.title)).toEqual(['Leave out "former"']);
    });

    test('can still exist in the state that another one starts from', async () => {
        const { session, at } = workspace({ 'races.tonto': races, 'rules.axioms': 'axioms rules of races', 'two.state':
            `state Before of races {\n${past}\n}\nstate After like Before {\n    former individual Ana: Person\n    expect: no Person.instances\n    expect: #R.runners = 3\n    expect: no R.runners.weight\n}` });
        const [before, after] = await session.stateContents({ file: at('two.state') });
        expect([before.findings, after.findings]).toEqual([[], []]);
        expect(after.individuals.find(i => i.name === 'Ana')!.hasCeased).toBe(true);
    });

    test('has no attribute that can change, which an axiom has to allow for', async () => {
        const codes = async (statement: string) => {
            const { found } = await resolveAxioms({ ontology: races, axioms: `axioms rules of races\n${statement}` });
            return [...found.diagnostics, ...found.warnings ?? []].map(d => d.code);
        };
        expect(await codes('invariant: all p in Race.instances.runners | p.weight > 40')).toEqual(['operand-may-be-absent']);
        expect(await codes('invariant: all p in Race.instances.runners | Person(p) implies p.weight > 40')).toEqual([]);
        expect(await codes('invariant: all p in Race.instances.runners | p.name != "x"')).toEqual([]);
    });

    test('is a word that can still be a name', async () => {
        expect((await evaluateState({ ontology: 'ontology clubs\nkind Person\nkind Club { [*] -- [*] (former) Person }', axioms: 'axioms rules of clubs\ncontext Club { invariant: #former < 3 }',
            state: 'state Monday of clubs {\n    individual former: Person\n    individual C: Club { former = {former} }\n    former individual Rosa: Person\n    expect: C.former = {former}\n}' })).diagnostics).toEqual([]);
    });

    test.runIf(spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0)('is something that a prover reckons with', { timeout: 60_000 }, async () => {
        const { folder, session } = workspace({ 'races.tonto': races, 'rules.axioms': `axioms rules of races
conjecture stillThere: all r: Race, p: r.runners | Person(p)
conjecture named: all r: Race, p: r.runners | some p.name
conjecture oneIsLeft: all r: Race | some p: Person | ranIn(p, r)\n` });
        const { ontologies } = await session.prove([folder], { seconds: 10 }), { claims } = ontologies.find(o => o.ontology === 'races')!;
        expect(claims.map(c => [c.name, c.verdict])).toEqual([['stillThere', 'refuted'], ['named', 'proved'], ['oneIsLeft', 'refuted']]);
        expect(claims[0].state).toContain('former individual');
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
        expect(ontology.claims.find(c => c.name === 'stillThere')!.state).toMatch(/former individual \w+: Person \{\n +(races|birthDate) = /);
    });
});
