import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { resolveAxioms } from '../src/state/evaluate.js';
import { evaluateState } from './documents.js';
import { workspace } from './states.fixture.js';

const bakery = `ontology bakery axioms rules
kind Person { @end deathDate: const date [0..1] }
kind Oven
intrinsicMode Skill { @characterization [*] -- [1] (const owner) Person }
quality Temperature {
    degrees: number
    @characterization (temperature) [1] -- [1] (const measured) Baking
}
event Kneading
process Baking {
    speed: number
    recipe: const string
    @begin startedAt: const date
    @end finishedAt: const date [0..1]
    @constitution (const baking) [1] -- [1..*] (addOnly kneadings) Kneading
}
phase Ongoing specializes Baking
phase Complete specializes Baking
disjoint complete genset stages where Ongoing, Complete specializes Baking
@participation relation Person (performers) [1..*] -- performs -- [0..1] (baking) Baking
@manifestation relation Skill (skills) [*] -- shows -- [*] (shownIn) Baking
@participation relation Person (const kneaders) [1..*] -- kneaded -- [*] (addOnly kneadings) Kneading
@historicalDependence relation Baking (addOnly bakings) [*] -- tookPlaceIn -- [1] (const oven) Oven
`;
const phases = 'definition: Ongoing iff no finishedAt\ndefinition: Complete iff some finishedAt';
const axioms = `axioms rules of bakery\n${phases}`;
const facts = `    individual Ana, Bo: Person
    individual O: Oven
    individual Kneading1: Kneading { kneaders = {Ana, Bo} }
    individual Kneading2: Kneading { kneaders = Ana }
    individual Rye: Baking { oven = O, kneadings = Kneading1, recipe = "rye", startedAt = date "2026-01-01", finishedAt = date "2026-01-02" }
    individual Spelt: Baking { performers = Ana, oven = O, kneadings = Kneading2, recipe = "spelt", speed = 2, startedAt = date "2026-01-03" }
    individual: Temperature { measured = Spelt, degrees = 4 }`;
const evaluated = (more: string) => evaluateState({ ontology: bakery, axioms, state: `state Monday of bakery {\n${facts}\n${more}\n}` });
const messages = async (more: string) => (await evaluated(more)).diagnostics.map(d => d.message);
const codes = async (more: string) => (await evaluated(more)).diagnostics.map(d => d.code);

describe('a process that is complete', () => {
    test.each([
        // It is still a process of its type, in its last phase.
        'Baking.instances = {Rye, Spelt}', 'Complete.instances = {Rye}', 'Ongoing.instances = {Spelt}',
        // What is past stays.
        'Rye.kneadings.kneaders = {Ana, Bo}', 'Kneading1.baking = Rye', 'O.bakings = {Rye, Spelt}', 'Rye.recipe = "rye"', 'some Rye.finishedAt',
        // What only goes on does not, and is not counted.
        'no Rye.performers', 'no Rye.speed', 'no Rye.temperature', '#Ana.baking = 1', 'no Bo.baking'
    ])('has it that %s', async formula => {
        expect(await messages(`expect: ${formula}`)).toEqual([]);
    });

    test('has nothing that goes on', async () => {
        expect(await messages('Rye.speed = 3')).toEqual([
            'Rye.finishedAt says when Rye was completed, and Baking.speed can change, so Rye has no value for it any more. Leave it out, or make speed "const" in the ontology.']);
        expect(await messages('Rye.performers = Bo')).toEqual([
            'Rye.finishedAt says when Rye was completed, so Rye.performers = Bo no longer holds. Leave one of the two out. Who took part is said with the events that constitute the process, whose links stay.']);
        expect(await codes('individual K: Skill { owner = Ana, shownIn = Rye }')).toEqual(['fact-after-end']);
        expect(await codes('individual: Temperature { measured = Rye, degrees = 4 }')).toContain('fact-after-end');
    });

    test('still needs what was required of it for good', async () => {
        expect(await codes('individual Oat: Baking { oven = O, startedAt = date "2026-01-01", finishedAt = date "2026-01-02" }')).toEqual(['multiplicity-violated', 'multiplicity-violated']);
    });

    test('is not needed to go on, unlike one without an end', async () => {
        expect((await evaluated('individual Kneading3: Kneading { kneaders = Ana } individual Oat: Baking { oven = O, kneadings = Kneading3, recipe = "oat", startedAt = date "2026-01-01" }')).diagnostics.map(d => d.code))
            .toEqual(['multiplicity-violated', 'multiplicity-violated', 'multiplicity-violated']);
    });

    test('leaves the other values of a fact in a state that starts from another one', async () => {
        const { session, at } = workspace({ 'bakery.tonto': bakery, 'rules.axioms': axioms, 'monday.state': `state Monday of bakery {\n${facts}
    individual Kneading3: Kneading { kneaders = Bo }
    individual Oat: Baking { performers = Bo, oven = O, kneadings = Kneading3, recipe = "oat", speed = 1, startedAt = date "2026-01-03" }
    individual: Temperature { measured = Oat, degrees = 5 }
    individual K: Skill { owner = Ana, shownIn = {Spelt, Oat} }\n}
state Tuesday like Monday {
    Oat.finishedAt = date "2026-01-04"
    expect: K.shownIn = {Spelt}
    expect: no Bo.baking and Ana.baking = Spelt
    expect: Complete.instances = {Rye, Oat}\n}` });
        const contents = await session.stateContents({ file: at('monday.state') });
        const [, tuesday] = contents;
        // Its temperature is one of nothing now, as long as the state still has it.
        expect(tuesday.findings.map(f => f.code)).toEqual(['multiplicity-violated']);
        expect(tuesday.individuals.find(i => i.name === 'Oat')!.hasCeased).toBeFalsy();
    });
});

describe('an axiom about a process that may be complete', () => {
    const found = async (statement: string, ontology = bakery, before = phases) => {
        const { found } = await resolveAxioms({ ontology, axioms: `axioms rules of bakery\n${before}\n${statement}` });
        return [...found.diagnostics, ...found.warnings ?? []].map(d => d.code);
    };

    test.each([
        'invariant: all b: Baking | b.speed > 1',
        'context Baking { invariant: speed > 1 }',
        'invariant: all k: Kneading | k.baking.speed > 2'
    ])('may find no value in %s', async statement => {
        expect(await found(statement)).toEqual(['operand-may-be-absent']);
    });

    test.each([
        'invariant: all b: Ongoing | b.speed > 1',
        'invariant: all b: Baking | no b.finishedAt implies b.speed > 1',
        'invariant: all b: Baking | some b.finishedAt or b.speed > 1',
        'invariant: all b: Baking | some b.speed implies b.speed > 1',
        'invariant: all b: Baking | Ongoing(b) implies b.temperature.degrees > 1',
        'invariant: all b: Baking | b.recipe != "x"',
        // Whoever takes part does so in one that goes on.
        'invariant: all p: Person | some p.baking implies p.baking.speed > 1'
    ])('finds one in %s', async statement => {
        expect(await found(statement)).toEqual([]);
    });

    test('says what to test for', async () => {
        const { found } = await resolveAxioms({ ontology: bakery, axioms: `${axioms}\ninvariant: all b: Baking | b.speed > 1` });
        expect(found.diagnostics.map(d => d.message)).toEqual([
            'The left side of ">" may be absent, because a Baking that is complete has no speed. Test for it, as in "some b.speed implies …", or for whether it goes on, as in "no b.finishedAt implies …".']);
    });

    test('does not compute when it is completed', async () => {
        expect(await found('context Baking { definition: finishedAt = startedAt }')).toEqual(['end-computed']);
    });

    test('can define its phases by its end, which it reaches', async () => {
        const { session, folder } = workspace({ 'bakery.tonto': bakery, 'rules.axioms': axioms });
        expect((await session.validateFiles([join(folder, 'bakery.tonto'), join(folder, 'rules.axioms')])).map(d => d.message)).toEqual([]);
    });

    test('defines who takes part only while it goes on', async () => {
        const ontology = 'ontology bakery\nkind Person\nrelator Shift {\n    @mediation [*] -- [1] (const worker) Person\n    @mediation [*] -- [1] (const oven) Oven\n}\nkind Oven\nprocess Baking { @end finishedAt: const date [0..1] }\n'
            + '@historicalDependence relation Baking [*] -- [1] (const oven) Oven\n@participation relation Person (performers) [*] -- performs -- [*] Baking';
        const { diagnostics } = await evaluateState({ ontology, axioms: 'axioms rules of bakery\ndefinition: performs(p, b) iff some s: Shift | s.worker = p and s.oven = b.oven',
            state: `state Monday of bakery {
    individual Ana: Person
    individual O: Oven
    individual: Shift { worker = Ana, oven = O }
    individual Rye: Baking { oven = O, finishedAt = date "2026-01-02" }
    individual Spelt: Baking { oven = O }
    expect: Spelt.performers = {Ana} and no Rye.performers\n}` });
        expect(diagnostics.map(d => d.message)).toEqual([]);
    });
});

describe.runIf(spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0)('the prover', () => {
    test('knows what a completed process keeps', { timeout: 90_000 }, async () => {
        const claims = {
            noneTakesPart: ['all b: Complete | no b.performers', 'proved'],
            goesOn: ['all b: Baking | some b.performers', 'refuted'],
            runningHasSome: ['all b: Ongoing | some b.performers and some b.speed', 'proved'],
            stillOfOven: ['all b: Baking | some b.oven and some b.kneadings', 'proved'],
            participantsRun: ['all p: Person, b: p.baking | Ongoing(b)', 'proved'],
            noSpeed: ['all b: Complete | no b.speed', 'proved']
        };
        const { folder, session } = workspace({ 'bakery.tonto': bakery, 'rules.axioms': `${axioms}\n${Object.entries(claims).map(([name, [formula]]) => `conjecture ${name}: ${formula}`).join('\n')}\n` });
        const { ontologies } = await session.prove([folder], { seconds: 10 }), ontology = ontologies.find(o => o.ontology === 'bakery')!;
        expect(ontology.consistency).toBe('consistent');
        expect(Object.fromEntries(ontology.claims.filter(c => c.name in claims).map(c => [c.name, c.verdict]))).toEqual(Object.fromEntries(Object.entries(claims).map(([name, [, verdict]]) => [name, verdict])));
        expect([ontology.conflicts, ontology.undecided]).toEqual([[], []]);
    });
});
