import { describe, expect, test } from 'vitest';
import type { StateRequest } from '../src/index.js';
import { evaluateState } from './documents.js';

const ontology = `ontology clinic
kind Person { name: string }
role Provider specializes Person { licenseNumber: number [0..1] scores: number [*] }
role Surgeon specializes Provider { operations: number }
role Nurse specializes Provider
kind Case { closed: boolean [0..1] startedOn: number dueOn: number [0..1] }
relation Case [*] -- staffedBy -- [*] (staff) Provider
relation Case [*] -- ledBy -- [0..1] (lead) Surgeon
relation Provider (supervised) [*] -- reportsTo -- [0..1] (supervisor) Provider
`;
const state = `state S of clinic {
    individual Ana instanceOf Surgeon { name = "Ana" operations = 9 licenseNumber = 1 scores = {4, 5} }
    individual Bo instanceOf Surgeon { name = "Bo" operations = 2 supervisor = Ana }
    individual Cy instanceOf Nurse { name = "Cy" licenseNumber = 3 supervisor = Ana }
    individual c1 instanceOf Case { startedOn = 1 dueOn = 5 staff = {Ana, Cy} lead = Ana }
    individual c2 instanceOf Case { startedOn = 2 staff = {Ana, Bo} closed = true }
    individual c3 instanceOf Case { startedOn = 3 staff = {} }
}`;
const run = (change: Partial<StateRequest>) => evaluateState({ ontology, state, ...change });
const code = async (change: Partial<StateRequest>) => (await run(change)).diagnostics[0]?.code;
const claim = (formula: string) => ({ axioms: `invariant claim: ${formula}`, state: 'state Empty of clinic {}' });

async function answers(...queries: string[]) {
    const result = await run({ queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.warnings).toBeUndefined();
    return result.answers.map(a => a.result);
}

// Each pair is a query and its answer.
async function agree(cases: [string, string][]) {
    expect(await answers(...cases.map(([q]) => q))).toEqual(cases.map(([, a]) => a));
}

describe('connectives (relational-extension §5.5)', () => {
    const T = 'some Person.instances', F = 'no Person.instances';

    test('implies and iff for each combination of truth values', async () => {
        await agree([[`${T} implies ${T}`, 'true'], [`${T} implies ${F}`, 'false'], [`${F} implies ${T}`, 'true'], [`${F} implies ${F}`, 'true'],
            [`${T} iff ${T}`, 'true'], [`${T} iff ${F}`, 'false'], [`${F} iff ${T}`, 'false'], [`${F} iff ${F}`, 'true']]);
    });

    test('precedence', async () => {
        await agree([
            // (F implies F) iff F, where F implies (F iff F) would hold.
            [`${F} implies ${F} iff ${F}`, 'false'],
            // F iff (F implies T), where (F iff F) implies T would hold.
            [`${F} iff ${F} implies ${T}`, 'false'],
            // F implies (T implies F), where (F implies T) implies F would fail.
            [`${F} implies ${T} implies ${F}`, 'true'],
            [`${T} or ${T} implies ${F}`, 'false'], [`not ${T} implies ${F}`, 'true']
        ]);
    });

    test.each([`${T} iff ${T} iff ${T}`, 'one Ana = Bo', 'some Ana in Person.instances', 'some x in Person.instances',
        '{ x, y: Person | x = y }', 'all Person', 'let x = Ana'])('syntax error: %s', async query => {
        expect(await code({ queries: [query] })).toBe('syntax-error');
    });

    test('the iff of a definition is the first of a chain', async () => {
        const axioms = (body: string) => ({ ontology: ontology + `\nrole Lead specializes Person\ndefinition: Lead iff ${body}` });
        expect(await code(axioms('Surgeon(self) iff Nurse(self)'))).toBe('syntax-error');
        expect(await code(axioms('(Surgeon(self) iff Nurse(self))'))).toBeUndefined();
        expect(await code(axioms('all c: Case | c.startedOn > 0 iff c.startedOn > 0'))).toBeUndefined();
    });

    test('an invariant ends where a definition begins', async () => {
        const axioms = 'invariant a: some Person.instances and some Case.instances\ndefinition: Lead iff some x: Case | self in x.staff';
        const { diagnostics, answers } = await run({ ontology: ontology + '\nrole Lead specializes Person', axioms, queries: ['Lead.instances'] });
        expect(diagnostics).toEqual([]);
        expect(answers[0].result).toBe('{Ana, Bo, Cy}');
    });
});

describe('"not in" (relational-extension §5.1)', () => {
    test('it negates the membership', async () => {
        await agree([
            ['Ana not in c1.staff', 'false'], ['Bo not in c1.staff', 'true'], ['not Bo not in c1.staff', 'false'],
            ['Bo not in c1.staff and Ana in c1.staff', 'true'], ['Bo not in c1.staff + c2.staff', 'false'],
            ['Bo not in c1.staff iff Bo in c2.staff', 'true'], ['#{ p: Provider | p not in c1.staff } = 1', 'true'],
            ['all p: Provider | p not in p.supervisor+', 'true']
        ]);
    });

    test('its first operand must be present', async () => {
        const invariant = (formula: string) => code(claim(`all c: Case | ${formula}`));
        expect(await invariant('c.lead not in c.staff')).toBe('operand-may-be-absent');
        expect(await invariant('some c.lead implies c.lead not in c.staff')).toBeUndefined();
        expect(await invariant('no c.lead or c.lead not in c.staff')).toBeUndefined();
        // Its negation is a membership, with what that guarantees.
        expect(await invariant('c.lead.supervisor not in Surgeon.instances or c.lead.supervisor.operations > 1')).toBe('operand-may-be-absent');
        expect(await code(claim('all p: Provider | p not in Surgeon.instances or p.operations > 1'))).toBeUndefined();
        expect(await code(claim('all p: Provider | p in Surgeon.instances or p.operations > 1'))).toBe('navigation-end-unresolved');
    });

    test.each([['c1.staff not in c2.staff', 'operand-may-be-multivalued'], ['{Ana} not in c1.staff', 'expression-type-mismatch'],
        ['some c1.staff not in c2.staff', 'syntax-error'], ['Ana not c1.staff', 'syntax-error'], ['c1.staff not subsets c2.staff', 'syntax-error']])('%s: %s', async (query, expected) => {
        expect(await code({ queries: [query] })).toBe(expected);
    });
});

describe('invariants without a name (relational-extension §2.10)', () => {
    const messages = async (change: Partial<StateRequest>) => (await run(change)).diagnostics.map(d => d.message);

    test('the message quotes the formula', async () => {
        expect(await messages({ axioms: `context Case {
            invariant: #staff
                > 1 // enough hands
            invariant: #staff = 2
            invariant led: some lead
        }
        invariant: no { p: Person | p.name = "Bo" }` })).toEqual([
            'Invariant "#staff > 1" fails for c3, where staff is empty.', 'Invariant "#staff = 2" fails for c3, where staff is empty.',
            'led fails for c2, where lead has no value.', 'led fails for c3, where lead has no value.', 'Invariant \'no { p: Person | p.name = "Bo" }\' fails, where { p: Person | … } = {Bo}.'
        ]);
    });

    test('beside one with a name', async () => {
        const axioms = 'context Case { invariant: startedOn < 3 invariant late: startedOn < 9 }';
        expect(await messages({ axioms })).toEqual(['Invariant "startedOn < 3" fails for c3, where startedOn = 3.']);
    });
});

describe('quantifiers and comprehensions (relational-extension §6)', () => {
    test('an empty domain', async () => {
        for (const domain of ['x: Nurse', 'x in c3.staff']) {
            const model = { state: state.replace('individual Cy instanceOf Nurse', 'individual Cy instanceOf Provider') };
            const queries = ['some', 'no', 'all', 'one'].map(q => `${q} ${domain} | x = x`);
            expect((await run({ ...model, queries })).answers.map(a => a.result)).toEqual(['false', 'true', 'true', 'false']);
        }
    });

    test('variables', async () => {
        await agree([
            ['all s in Ana.scores | s >= 0', 'true'],
            ['some a, b in c1.staff | a != b', 'true'],
            ['one a, b in c1.staff | a != b', 'false'],
            ['all c: Case, s in c.staff | some s.supervisor or s = Ana', 'true'],
            ['all c: Case | all s in c.staff | some s.supervisor or s = Ana', 'true'],
            ['no s: Surgeon, c: Case | s in c.staff and c = c3', 'true'],
            ['one s: Surgeon, c: Case | s in c.staff', 'false'],
            // Exactly one surgeon has exactly one case, although there are three pairs.
            ['one s: Surgeon | one c: Case | s in c.staff', 'true'],
            ['one Ana.supervised', 'false'], ['one Bo.supervisor', 'true'], ['one Ana.supervisor', 'false'],
            // Both of Bo's and Cy's supervisors are Ana.
            ['one c1.staff.supervisor', 'true'],
            ['some x in c1.staff | x = Bo or x = Ana', 'true'],
            ['(some x in c1.staff | x = Bo) or Person(Ana)', 'true'],
            ['Person(Ana) and some x: Nurse | x = Ana or x = Cy', 'true'],
            ['not all x: Person | Surgeon(x) implies x = Ana', 'true']
        ]);
    });

    test('comprehensions', async () => {
        await agree([
            ['{ p: Person | some c: Case | p in c.staff and c = c2 }', '{Ana, Bo}'],
            ['#{ p: Person | Nurse(p) }', '1'],
            ['{ s in Ana.scores | s > 4 }', '{5}'],
            // The filter gives the results a narrower type.
            ['{ p in c2.staff | Surgeon(p) }.operations', '{9, 2}'],
            ['{ p: Person | p in Surgeon.instances }.operations', '{9, 2}'],
            ['{ p: Person | Surgeon in p.types and some p.supervisor }.operations', '{2}']
        ]);
        expect(await code({ queries: ['{ p: Person | Surgeon(p) or Nurse(p) }.operations'] })).toBe('navigation-end-unresolved');
        // Both alternatives are providers.
        expect(await answers('{ p: Person | Surgeon(p) or Nurse(p) }.licenseNumber')).toEqual(['{1, 3}']);
    });

    test('scope', async () => {
        for (const query of ['all x, x: Person | x = x', 'some x: Person | some x: Case | x = x', 'let x = Ana | some x: Case | x = c1']) {
            expect(await code({ queries: [query] }), query).toBe('binding-name-conflict');
        }
        for (const query of ['all x in x.staff | x = x', 'some y in x.staff, x: Case | y = y', '(some x: Case | x = c1) and x = c1',
            'some a, b in a.staff | a = b']) {
            expect(await code({ queries: [query] }), query).toBe('navigation-end-unresolved');
        }
        for (const query of ['some x in (Ana = Bo) | x = x', 'some x: Person | x', 'some x: Person | x < 3', 'some x: Ana | x = x']) {
            expect(['expression-type-mismatch', 'expected-classifier'], query).toContain(await code({ queries: [query] }));
        }
        // A binding never changes `self`.
        const axioms = 'context Provider { invariant ownLicense: some licenseNumber implies one p: Provider | some p.licenseNumber and p.licenseNumber = licenseNumber }';
        expect(await code({ axioms })).toBeUndefined();
        expect(await code({ axioms, state: state.replace('licenseNumber = 3', 'licenseNumber = 1') })).toBe('invariant-violated');
        expect(await code({ axioms: axioms.replace('some licenseNumber implies ', '') })).toBe('operand-may-be-absent');
        expect(await code({ axioms: axioms.replace('some p.licenseNumber and ', '') })).toBe('operand-may-be-absent');
    });

    test('names and types are checked over an empty domain', async () => {
        expect(await code(claim('all c: Case | all s in c.staff | some s.missing'))).toBe('navigation-end-unresolved');
        expect(await code(claim('no c: Case | c.dueOn < 3'))).toBe('operand-may-be-absent');
        expect(await code(claim('some c: Case | #c.staff < c.lead'))).toBe('expression-type-mismatch');
    });

    test('a definition reads the type it defines through an ordinary end but not through its extension', async () => {
        const model = (condition: string) => ({ ontology: `${ontology}role Senior specializes Provider\ndefinition: Senior iff ${condition}` });
        expect(await code(model('some s in supervised | some s.scores or s = s'))).toBeUndefined();
        expect(await code(model('some s: Senior | s in supervised'))).toBe('definition-cycle');
    });
});

describe('guarantees across connectives (relational-extension §§8.2.4–8.2.7, 8.4.3)', () => {
    test.each(['all p: Person | Surgeon(p) implies p.operations > 0', 'all p: Person | not (p.operations > 0) implies not Surgeon(p)',
        'no p: Person | p.operations > 5 and Surgeon(p)', 'all p: Person | not Surgeon(p) or p.operations > 0',
        'all p: Person | not (Surgeon(p) and Provider(p)) or (p.operations > 0 and #p.scores > 1)',
        'all p: Person | not (Surgeon(p) implies not Provider(p)) implies p.operations > 0',
        'all p: Person | (Surgeon(p) or Nurse(p)) implies #p.scores > 1',
        'all c: Case | some c.dueOn implies c.startedOn <= c.dueOn', 'all c: Case | all d in c.dueOn | c.startedOn <= d',
        'all c: Case, l in c.lead | c.lead.operations = l.operations and c.lead.operations > 1', 'all c: Case | one c.lead implies c.lead.operations > 0',
        'all c: Case | (c.closed else false) iff some c.dueOn', 'all c: Case | some c.closed and c.closed = true iff some c.dueOn',
        'all c: Case | let late = c.dueOn | some late implies late > 3', 'all c: Case | let due iff some c.dueOn | due implies c.dueOn > 3',
        'all c: Case | let boss = c.lead.supervisor | some c.lead and some boss implies boss in c.staff',
        'all c: Case | let ok iff c.startedOn <= c.dueOn | some c.dueOn implies ok'])('accepts %s', async formula => {
        expect(await code(claim(formula))).toBeUndefined();
    });

    test.each([['all p: Person | p.operations > 0 implies Surgeon(p)', 'navigation-end-unresolved'],
        ['all p: Person | Surgeon(p) iff p.operations > 0', 'navigation-end-unresolved'],
        ['all p: Person | Surgeon(p) or p.operations > 0', 'navigation-end-unresolved'],
        ['all p, q: Person | Surgeon(q) implies p.operations > 0', 'navigation-end-unresolved'],
        ['all c: Case | c.closed iff some c.dueOn', 'operand-may-be-absent'],
        ['all c: Case | some c.dueOn iff c.startedOn <= c.dueOn', 'operand-may-be-absent'],
        ['all c: Case | c.startedOn <= c.dueOn implies some c.dueOn', 'operand-may-be-absent'],
        ['all c: Case | no c.dueOn implies c.startedOn <= c.dueOn', 'operand-may-be-absent'],
        ['all c: Case | (some d in c.dueOn | d > 1) implies c.dueOn > 1', 'operand-may-be-absent'],
        ['all c: Case | let late = c.dueOn | late > 3', 'operand-may-be-absent'],
        // The c of the `let` and the c of its use are different variables.
        ['let early = { c: Case | c.dueOn < 3 } | all c: Case | some c.dueOn implies c in early', 'operand-may-be-absent']
    ])('rejects %s', async (formula, expected) => {
        expect(await code(claim(formula))).toBe(expected);
    });

    test('a query reports each doubt once, however many values it ranges over', async () => {
        const { answers, warnings } = await run({ queries: ['all c: Case | c.startedOn <= c.dueOn'] });
        expect(answers[0].result).toBe('false');
        expect(warnings).toMatchObject([{ code: 'operand-may-be-absent' }]);
    });
});

describe('local auxiliaries (relational-extension §6.4)', () => {
    test('values and formulas', async () => {
        await agree([
            ['let both = c1.staff & c2.staff | both = Ana', 'true'],
            ['let both = c1.staff & c2.staff | let rest = c1.staff - both | rest', '{Cy}'],
            ['some c: Case | let crowd = c.staff | #crowd = 2 and Bo in crowd', 'true'],
            ['let busy iff some c1.staff | not busy or busy', 'true']
        ]);
    });

    test('a let is checked where it is written, even if unused', async () => {
        expect(await code({ queries: ['let x = Ana.missing | Person(Ana)'] })).toBe('navigation-end-unresolved');
        expect(await code({ queries: ['let x iff Ana | Person(Ana)'] })).toBe('expression-type-mismatch');
        expect(await code({ queries: ['let x = Person(Ana) | Person(Ana)'] })).toBe('expression-type-mismatch');
        expect(await code({ queries: ['let x = x | Person(Ana)'] })).toBe('navigation-end-unresolved');
        expect(await code({ queries: ['let Bo = Ana | Person(Bo)'] })).toBe('binding-name-conflict');
        expect(await code({ axioms: 'context Case { invariant a: let staff = lead | some staff }' })).toBe('binding-name-conflict');
    });

    test('it keeps its own scope', async () => {
        // The binder is named like the individual that the auxiliary reads.
        expect(await answers('let mine = Ana.supervised | some Ana: Case | #mine = 2')).toEqual(['true']);
    });
});
