import { expect, test } from 'vitest';
import { evaluateHistory, evaluateState } from '../src/index.js';

const model = `ontology work
kind Person
kind Company
relation Person [*] -- worksFor -- [*] (employers) Company
relation Company [*] -- employs -- [*] (employees) Person inverseOf Person.worksFor`;
const people = 'individual Ana instanceOf Person individual Co instanceOf Company';
const state = (facts = '') => `state S of work { ${people} ${facts} }`;
const queries = ['Ana.employers', 'Co.employees', 'worksFor(Ana, Co)', 'employs(Co, Ana)'];
const expected = ['{Co}', '{Ana}', 'true', 'true'];

test.each(['employs(Co, Ana)', 'worksFor(Ana, Co)', 'Ana.employers = Co', 'Co.employees = Ana'])('inverse fact: %s', async facts => {
    const result = await evaluateState({ ontology: model, state: state(facts), queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(expected);
});

test.each(['employs(c, p) iff p in c.staff', 'worksFor(p, c) iff p in c.staff', 'context Company { employees = staff }'])(
    'an inverse declaration shares the definition: %s', async axioms => {
        const ontology = model + '\nrelation Company [*] -- hires -- [*] (staff) Person';
        const result = await evaluateState({ ontology, state: state('hires(Co, Ana) employs(Co, Ana)'), queries, axioms });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(expected);
        const bad = await evaluateState({ ontology, state: state('worksFor(Ana, Co)'), axioms });
        expect(bad.diagnostics[0]?.code).toBe('tuple-contradicts-definition');
    });

test.each([
    ['employs(c, p) iff true worksFor(p, c) iff true', 'duplicate-definition'],
    ['worksFor(p, c) iff employs(c, p)', 'definition-cycle'],
    ['context Company { employees = Person.instances } context Person { employers = Company.instances }', 'duplicate-definition']
])('duplicates and cycles through inverses: %s', async (axioms, code) => {
    const result = await evaluateState({ ontology: model, state: 'state S of work {}', axioms });
    expect(result.diagnostics[0]?.code).toBe(code);
});

test('simulator links in the reverse orientation populate the original relation', async () => {
    const entry = (id: string, type: string) => ({ id, classes: ['work::' + type], nature: 'endurant', status: 'mutable', values: {} });
    const history = { states: [{ individuals: { Ana: entry('Ana', 'Person'), Co: entry('Co', 'Company') }, types: {},
        links: [{ relation: 'rel:work::Company->work::Person::employs', source: 'Co', target: 'Ana', status: 'present' }] }] };
    const result = await evaluateHistory({ ontology: model, history, queries, position: 0 });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(expected);
});

const grouped = model + `
relation Company [*] -- employsFullTime -- [*] Person
relation Person [*] -- worksPartTime -- [*] Company
relation Company [*] -- employsPartTime -- [*] Person inverseOf worksPartTime
disjoint complete genset Hours where Company.employsFullTime, employsPartTime specializes Company.employs`;

test('a relation partition covers ordered pairs and contributes specialization edges in both orientations', async () => {
    const facts = 'individual Bo instanceOf Person employsFullTime(Co, Ana) worksPartTime(Bo, Co)';
    const result = await evaluateState({ ontology: grouped, state: state(facts), queries: [...queries, 'worksFor(Bo, Co)'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{Co}', '{Ana, Bo}', 'true', 'true', 'true']);
});

test.each([
    ['worksFor(Ana, Co)', 'coverage-violated'],
    ['employsFullTime(Co, Ana) worksPartTime(Ana, Co)', 'disjointness-violated']
])('report the offending pair: %s', async (facts, code) => {
    const result = await evaluateState({ ontology: grouped, state: state(facts) });
    expect(result.diagnostics[0]).toMatchObject({ code, message: expect.stringContaining('(Co, Ana)') });
});

test('an incomplete overlapping set permits gaps and overlap in a state', async () => {
    const ontology = grouped.replace(/disjoint complete genset.*/, 'genset Hours { general Company.employs specifics employsFullTime, employsPartTime }');
    const result = await evaluateState({ ontology, state: state('individual Bo instanceOf Person worksFor(Bo, Co) employsFullTime(Co, Ana) worksPartTime(Ana, Co)') });
    expect(result.diagnostics).toEqual([]);
});

test('computed specifics cannot supply missing ordinary evidence through a relation set', async () => {
    const axioms = 'employsFullTime(c, p) iff true';
    const result = await evaluateState({ ontology: grouped, state: state(), axioms });
    expect(result.diagnostics[0]?.code).toBe('specialization-violated');
    expect((await evaluateState({ ontology: grouped, state: state('worksFor(Ana, Co)'), axioms })).diagnostics).toEqual([]);
});

test('one name on both inverse declarations identifies a single end', async () => {
    const ontology = model.replace('Person [*]', 'Person (employees) [*]').replace('Company [*]', 'Company (employers) [*]');
    const result = await evaluateState({ ontology, state: state('Company.employs(Co, Ana)'), queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(expected);
});

test('qualify a verb in a definition, a fact and a predicate when another class owns the same name', async () => {
    const ontology = model + '\nkind Charity\nrelation Charity [*] -- employs -- [*] Person';
    const result = await evaluateState({ ontology, state: state('Company.employs(Co, Ana)'),
        axioms: 'Company.employs(c, p) iff true', queries: ['Company.employs(Co, Ana)', 'Person.worksFor(Ana, Co)'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['true', 'true']);
});

test('two inverse material declarations use the same ordered pair of mediations', async () => {
    const ontology = `ontology work
        kind Person
        relator Supervision {
            @mediation [*] -- involvesSupervisor -- [1] (const supervisor) Person
            @mediation [*] -- involvesSupervisee -- [1] (const supervisee) Person
        }
        @material relation Person [*] -- supervises -- [*] Person inverseOf supervisedBy derivedFrom Supervision
        @material relation Person [*] -- supervisedBy -- [*] Person derivedFrom Supervision`;
    const state = `state S of work {
        individual A instanceOf Person
        individual B instanceOf Person
        individual R instanceOf Supervision { supervisor = A supervisee = B }
    }`;
    const result = await evaluateState({ ontology, state, queries: ['supervises(A, B)', 'supervisedBy(B, A)', 'supervises(B, A)'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['true', 'true', 'false']);
});
