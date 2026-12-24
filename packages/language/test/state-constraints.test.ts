import { describe, expect, test } from 'vitest';
import { evaluateState, type StateRequest } from '../src/index.js';

const ontology = `ontology clinic
kind Person { name: string }
role Provider specializes Person { licenseNumber: number [0..1] }
kind Hospital
relation Provider (supervised) [*] -- reportsTo -- [0..1] (supervisor) Provider
relation Hospital [*] -- employs -- [*] (staff) Provider
relation Hospital (part) [0..1] -- within -- [0..1] (network) Hospital
`;
// Dee reports to Cy, Cy to Bo and Bo to Ana.
const state = `state S of clinic {
    individual Ana instanceOf Provider { name = "Ana" }
    individual Bo instanceOf Provider { name = "Bo" supervisor = Ana }
    individual Cy instanceOf Provider { name = "Cy" supervisor = Bo }
    individual Dee instanceOf Provider { name = "Dee" supervisor = Cy }
    individual H instanceOf Hospital { staff = {Cy, Dee} }
}`;
const cycle = state.replace('{ name = "Ana" }', '{ name = "Ana" supervisor = Cy }');
const run = (change: Partial<StateRequest>) => evaluateState({ ontology, state, ...change });
const code = async (change: Partial<StateRequest>) => (await run(change)).diagnostics[0]?.code;

describe('closure over ends (relational-extension §4.2)', () => {
    test.each([['Dee.supervisor+', '{Cy, Bo, Ana}'], ['Dee.supervisor*', '{Cy, Bo, Ana, Dee}'], ['Ana.supervisor+', '{}'], ['Ana.supervisor*', '{Ana}'],
        // Reading the same links from the other end.
        ['Ana.supervised+', '{Bo, Cy, Dee}'], ['H.staff.supervisor+', '{Bo, Cy, Ana}'], ['Dee.supervisor+.name', '{"Cy", "Bo", "Ana"}'],
        ['#Dee.supervisor+', '3'], ['Dee.supervisor+ - Bo', '{Cy, Ana}'], ['some u in Dee.supervisor+ | u = Ana', 'true'],
        ['H.network*', '{H}'], ['H.network+', '{}']])('%s', async (query, expected) => {
        const { answers, diagnostics, warnings } = await run({ queries: [query] });
        expect(diagnostics).toEqual([]);
        expect(warnings).toBeUndefined();
        const sorted = (s: string) => s.replace(/[{}]/g, '').split(', ').sort();
        expect(sorted(answers[0].result)).toEqual(sorted(expected));
    });

    test('a cycle reaches its starting point even with +', async () => {
        const { answers } = await run({ state: cycle, queries: ['Ana.supervisor+ = {Ana, Bo, Cy}', 'Dee in Dee.supervisor+'] });
        expect(answers.map(a => a.result)).toEqual(['true', 'false']);
    });

    test('a bare step is read from self, and ends the axiom', async () => {
        const axioms = `role Boss specializes Provider iff some supervised+
Trainee iff no supervised
invariant every: all p: Provider | not (p in p.supervisor+)
context Provider {
    invariant notOwn: not self in supervisor+
    invariant reachable: some supervisor implies some supervisor+
}`;
        const [boss, ...rest] = axioms.split('\n');
        const model = `${ontology}${boss}\nrole Trainee specializes Provider`;
        const { answers, diagnostics } = await run({ ontology: model, axioms: rest.join('\n'), queries: ['Boss.instances', 'Trainee.instances'] });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['{Ana, Bo, Cy}', '{Dee}']);
        const failures = (await run({ ontology: model, axioms: rest.join('\n'), state: cycle })).diagnostics;
        expect(failures.map(d => d.code)).toEqual(Array(4).fill('invariant-violated'));
    });

    test('a computed end', async () => {
        const model = ontology + 'relation Provider [*] -- outranks -- [*] (juniors) Provider';
        const axioms = 'context Provider { juniors = supervised }';
        const { answers } = await run({ ontology: model, axioms, queries: ['Ana.juniors+ = Ana.supervised+', '#Ana.juniors+'] });
        expect(answers.map(a => a.result)).toEqual(['true', '3']);
        expect(await code({ ontology: model, axioms: 'context Provider { juniors = juniors+ }' })).toBe('definition-cycle');
        // The closure of the ordinary end defines another relation.
        const all = await run({ ontology: model, axioms: 'context Provider { juniors = supervised+ }', queries: ['#Ana.juniors'] });
        expect(all.answers[0].result).toBe('3');
    });

    test('a step that cannot be repeated', async () => {
        for (const query of ['H.staff+', 'Ana.licenseNumber+', 'Ana.name*']) {
            expect(await code({ queries: [query] }), query).toBe('closure-not-repeatable');
            expect(await code({ state: 'state Empty of clinic {}', axioms: `invariant a: all h: Hospital | some h.staff+` })).toBe('closure-not-repeatable');
        }
        // A closure can give several values, whatever the bound of one step.
        expect(await code({ queries: ['Dee.supervisor+ in Provider.instances'] })).toBe('operand-may-be-multivalued');
        expect(await code({ queries: ['supervisor+'] })).toBe('unresolved-reference');
        for (const query of ['Dee.supervisor+ Ana', 'Dee.supervisor +']) expect(await code({ queries: [query] }), query).toBe('syntax-error');
    });

    test('a narrower end leads back to a more general one', async () => {
        const model = ontology + `role Head specializes Provider
relation Provider [*] -- answersTo -- [0..1] (head) Head
relation Head [*] -- advises -- [*] (advisees) Provider`;
        const people = state.replace('individual Ana instanceOf Provider {', 'individual Ana instanceOf Head {')
            .replace('name = "Bo"', 'name = "Bo" head = Ana').replace('name = "Cy"', 'name = "Cy" head = Bo').replace('individual Bo instanceOf Provider', 'individual Bo instanceOf Head');
        const { answers, diagnostics } = await run({ ontology: model, state: people, queries: ['Cy.head+ = {Ana, Bo}'] });
        expect(diagnostics).toEqual([]);
        expect(answers[0].result).toBe('true');
        // A provider that a head advises need not be a head.
        expect(await code({ ontology: model, state: people, queries: ['Ana.advisees+'] })).toBe('closure-not-repeatable');
    });
});
