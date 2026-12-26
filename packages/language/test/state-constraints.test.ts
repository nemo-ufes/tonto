import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import type { StateRequest } from '../src/index.js';
import { evaluateState } from './documents.js';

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
        const axioms = `role Boss specializes Provider\ndefinition: Boss iff some supervised+
definition: Trainee iff no supervised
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
        const axioms = 'context Provider { definition: juniors = supervised }';
        const { answers } = await run({ ontology: model, axioms, queries: ['Ana.juniors+ = Ana.supervised+', '#Ana.juniors+'] });
        expect(answers.map(a => a.result)).toEqual(['true', '3']);
        expect(await code({ ontology: model, axioms: 'context Provider { definition: juniors = juniors+ }' })).toBe('definition-cycle');
        // The closure of the ordinary end defines another relation.
        const all = await run({ ontology: model, axioms: 'context Provider { definition: juniors = supervised+ }', queries: ['#Ana.juniors'] });
        expect(all.answers[0].result).toBe('3');
    });

    test('a step that cannot be repeated', async () => {
        for (const query of ['H.staff+', 'Ana.licenseNumber+', 'Ana.name*']) {
            expect(await code({ queries: [query] }), query).toBe('closure-not-repeatable');
            expect(await code({ state: 'state Empty of clinic {}', axioms: `invariant a: all h: Hospital | some h.staff+` })).toBe('closure-not-repeatable');
        }
        // A closure can give several values, whatever the bound of one step.
        expect(await code({ queries: ['Dee.supervisor+ in Provider.instances'] })).toBe('operand-may-be-multivalued');
        expect(await code({ queries: ['supervisor+'] })).toBe('navigation-end-unresolved');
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

describe('unique, disjoint and acyclic (relational-extension §2.10.1)', () => {
    const cases = `ontology clinic
kind Person
role Provider specializes Person { licenseNumber: number [0..1] badges: number [*] }
kind Hospital
relation Provider (supervised) [*] -- reportsTo -- [0..1] (supervisor) Provider
kind Appointment { badgeNumber: number [0..1] }
relation Appointment [*] -- heldBy -- [1] (provider) Provider
relation Appointment [*] -- placedAt -- [1] (hospital) Hospital
kind Case
relation Case [*] -- staffedBy -- [*] (staff) Provider
relation Case [*] -- ledBy -- [0..1] (lead subsets Case.staff) Provider
relation Case [*] -- treats -- [1] (patient) Person
relation Case [*] -- observedBy -- [*] (observers) Person
subkind Emergency specializes Case
`;
    const check = async (constraint: string, facts: string) => {
        const { diagnostics } = await evaluateState({ ontology: cases, axioms: `context ${constraint}`, state: `state S of clinic {
            individual Ana instanceOf Provider individual Bo instanceOf Provider individual Cy instanceOf Provider
            individual H instanceOf Hospital individual K instanceOf Hospital ${facts} }` });
        for (const d of diagnostics) expect(d.code).toBe('invariant-violated');
        return diagnostics.map(d => d.message);
    };
    const rejected = async (constraint: string, model = cases) =>
        (await evaluateState({ ontology: model, axioms: `context ${constraint}`, state: 'state Empty of clinic {}' })).diagnostics[0]?.code;

    test('unique compares whole combinations', async () => {
        const appoint = (id: string, who: string, where: string, more = '') =>
            `individual ${id} instanceOf Appointment { provider = ${who} hospital = ${where} ${more} } `;
        const rule = 'Appointment { unique provider, hospital }';
        expect(await check(rule, appoint('a', 'Ana', 'H') + appoint('b', 'Ana', 'K') + appoint('c', 'Bo', 'H'))).toEqual([]);
        // Three that clash are one failure.
        expect(await check(rule, appoint('a', 'Ana', 'H') + appoint('b', 'Ana', 'H') + appoint('c', 'Ana', 'H')))
            .toEqual(['unique provider, hospital fails. a, b and c have the same provider Ana and hospital H.']);
        const badge = 'Appointment { unique hospital, badgeNumber }';
        expect(await check(badge, appoint('a', 'Ana', 'H', 'badgeNumber = 1') + appoint('b', 'Bo', 'H') + appoint('c', 'Cy', 'H'))).toEqual([]);
        expect(await check(badge, appoint('a', 'Ana', 'H', 'badgeNumber = 1.0') + appoint('b', 'Bo', 'H', 'badgeNumber = 1'))).toHaveLength(1);
    });

    test('unique compares the values of a member as a set', async () => {
        const treat = (id: string, staff: string) => `individual ${id} instanceOf Case { patient = Cy staff = {${staff}} } `;
        const rule = 'Case { unique patient, staff }';
        expect(await check(rule, treat('a', 'Ana, Bo') + treat('b', 'Ana'))).toEqual([]);
        expect(await check(rule, treat('a', 'Ana, Bo') + treat('b', 'Bo, Ana'))).toHaveLength(1);
        expect(await check(rule, treat('a', '') + treat('b', ''))).toEqual([]);
    });

    test('disjoint compares the ends of one instance', async () => {
        const rule = 'Case { disjoint staff, patient, observers }';
        expect(await check(rule, `individual a instanceOf Case { staff = Ana patient = Bo observers = {} }
            individual b instanceOf Case { staff = Bo patient = Ana observers = Cy }`)).toEqual([]);
        expect(await check(rule, 'individual a instanceOf Case { staff = Ana patient = Bo observers = {Bo, Ana} }'))
            .toEqual(['disjoint staff, patient, observers fails. In a, Ana is in staff and observers.',
                'disjoint staff, patient, observers fails. In a, Bo is in patient and observers.']);
        // An inherited end, constrained for a subtype only.
        const narrow = 'Emergency { disjoint staff, patient }', facts = '{ staff = Ana patient = Ana }';
        expect(await check(narrow, `individual a instanceOf Case ${facts}`)).toEqual([]);
        expect(await check(narrow, `individual a instanceOf Emergency ${facts}`)).toHaveLength(1);
    });

    test.each(['supervisor', 'supervised'])('acyclic %s', async end => {
        const rule = `Provider { acyclic ${end} }`;
        expect(await check(rule, 'Ana.supervisor = Bo Bo.supervisor = Cy')).toEqual([]);
        expect(await check(rule, 'Ana.supervisor = Ana Bo.supervisor = Cy Cy.supervisor = Bo')).toEqual([
            `acyclic ${end} fails. Ana → Ana is a cycle.`, `acyclic ${end} fails. Bo → Cy → Bo is a cycle.`]);
        // An instance that only leads to a cycle is not on it.
        expect(await check(rule, 'Ana.supervisor = Bo Bo.supervisor = Cy Cy.supervisor = Bo')).toEqual([
            `acyclic ${end} fails. Bo → Cy → Bo is a cycle.`]);
    });

    test('each agrees with the invariant it abbreviates', async () => {
        const facts = `individual a instanceOf Case { staff = {Ana, Bo} patient = Bo observers = Cy }
            individual b instanceOf Case { staff = {Bo, Ana} patient = Bo observers = {} }
            individual c instanceOf Case { staff = {} patient = Cy observers = Cy } Ana.supervisor = Bo Bo.supervisor = Ana Cy.supervisor = Ana`;
        for (const [short, long, expected] of [
            ['Case { unique patient, staff }', 'some patient and some staff implies one x: Case | x.patient = patient and x.staff = staff', 2],
            ['Case { disjoint patient, observers }', 'no (patient & observers)', 1], ['Case { disjoint staff, observers }', 'no (staff & observers)', 0],
            ['Provider { acyclic supervisor }', 'not (self in supervisor+)', 2]] as const) {
            const owner = short.split(' ')[0];
            // The invariant fails for each instance and the constraint once for a group.
            expect(await check(`${owner} { invariant long: ${long} }`, facts), long).toHaveLength(expected);
            expect(await check(short, facts), short).toHaveLength(Math.min(expected, 1));
        }
    });

    test('ill-formed constraints are rejected over an empty state', async () => {
        for (const [constraint, code] of [['Case { unique patient, patient }', 'constraint-member-repeated'], ['Case { disjoint staff, staff }', 'constraint-member-repeated'],
            ['Case { disjoint staff, lead }', 'disjoint-ends-related'], ['Case { disjoint lead, patient, staff }', 'disjoint-ends-related'],
            ['Case { disjoint staff }', 'syntax-error'], ['Provider { disjoint supervisor, badges }', 'expression-type-mismatch'],
            ['Case { unique missing }', 'navigation-end-unresolved'], ['Case { acyclic staff }', 'closure-not-repeatable'],
            ['Provider { acyclic badges }', 'closure-not-repeatable']]) {
            expect(await rejected(constraint), constraint).toBe(code);
        }
        const required = cases.replace('[0..1] (supervisor)', '[1] (supervisor)') + 'role Trainee specializes Provider';
        for (const end of ['supervisor', 'supervised']) {
            expect(await rejected(`Provider { acyclic ${end} }`, required)).toBe('acyclic-end-required');
            // Only the cycles through a trainee are excluded.
            expect(await rejected(`Trainee { acyclic ${end} }`, required)).toBeUndefined();
        }
        const { diagnostics } = await evaluateState({ ontology: cases, axioms: 'disjoint staff, patient', state: 'state Empty of clinic {}' });
        expect(diagnostics[0].code).toBe('syntax-error');
    });

    test('beside a member of the same name', async () => {
        const model = cases.replace('kind Case\n', 'kind Case { acyclic: boolean [0..1] unique: number [0..1] }\n') +
            '\ncontext Provider { unique licenseNumber acyclic supervisor }\ncontext Case { definition: unique = 3 unique acyclic }';
        const people = (a: number, b: number) => `state S of clinic { individual Ana instanceOf Provider { licenseNumber = ${a} } individual Bo instanceOf Provider { licenseNumber = ${b} } }`;
        expect((await evaluateState({ ontology: model, state: people(1, 2) })).diagnostics).toEqual([]);
        expect((await evaluateState({ ontology: model, state: people(1, 1) })).diagnostics).toMatchObject([{ source: 'axioms', code: 'invariant-violated' }]);
    });

    test('the surgery example', async () => {
        const read = (file: string) => readFileSync(new URL('../../../docs/examples/surgery/' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
        const [model, axioms, readme] = ['surgery.tonto', 'answers.axioms', 'README.md'].map(read);
        const queries = ['Cy.supervisor+', 'CareProvider.instances'];
        const monday = await evaluateState({ ontology: model, axioms, state: read('Monday.state'), queries });
        expect(monday.diagnostics).toEqual([]);
        expect(readme).toContain(monday.answers.map(a => `${a.query} = ${a.result}`).join('\n'));
        const tuesday = await evaluateState({ ontology: model, axioms, state: read('Tuesday.state') });
        expect(tuesday.diagnostics).toHaveLength(5);
        expect(readme).toContain(tuesday.diagnostics.map(d => d.message).join('\n'));
        expect((await evaluateState({ ontology: model, state: read('Tuesday.state') })).diagnostics).toEqual([]);
        // The structure is ordinary Tonto, and the checks ask what the README says.
        const diagnostics = await new TontoSession({ antiPatterns: true }).validateText(model);
        expect(new Set(diagnostics.map(d => d.code))).toEqual(new Set(['BinOver', 'RepRel', 'AssocCyc', 'RelOver']));
    });
});
