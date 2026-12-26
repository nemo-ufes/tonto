import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { evaluateHistory, evaluateState } from './documents.js';
import { canonicalRealPath } from '../src/utils/paths.js';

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

test.each(['definition: employs(c, p) iff p in c.staff', 'definition: worksFor(p, c) iff p in c.staff', 'context Company { definition: employees = staff }'])(
    'an inverse declaration shares the definition: %s', async axioms => {
        const ontology = model + '\nrelation Company [*] -- hires -- [*] (staff) Person';
        const result = await evaluateState({ ontology, state: state('hires(Co, Ana) employs(Co, Ana)'), queries, axioms });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(expected);
        const bad = await evaluateState({ ontology, state: state('worksFor(Ana, Co)'), axioms });
        expect(bad.diagnostics[0]?.code).toBe('tuple-contradicts-definition');
    });

test.each([
    ['definition: employs(c, p) iff true definition: worksFor(p, c) iff true', 'definition-duplicate'],
    ['definition: worksFor(p, c) iff employs(c, p)', 'definition-cycle'],
    ['context Company { definition: employees = Person.instances } context Person { definition: employers = Company.instances }', 'definition-duplicate']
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
    const axioms = 'definition: employsFullTime(c, p) iff true';
    const result = await evaluateState({ ontology: grouped, state: state(), axioms });
    expect(result.diagnostics[0]?.code).toBe('subsets-violated');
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
        axioms: 'definition: Company.employs(c, p) iff true', queries: ['Company.employs(Co, Ana)', 'Person.worksFor(Ana, Co)'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['true', 'true']);
});

describe('two inverse declarations over one ordered pair of mediations (relational-extension §2.7.1)', () => {
    const work = `kind Person
        relator Supervision {
            @mediation [*] -- involvesSupervisor -- [1] (const supervisor) Person
            @mediation [*] -- involvesSupervisee -- [1] (const supervisee) Person
        }`;
    const state = `state S of work {
        individual A instanceOf Person
        individual B instanceOf Person
        individual R instanceOf Supervision { supervisor = A supervisee = B }
    }`;
    const declaration = (name: string, more = '') => `@material relation Person [*] -- ${name} -- [*] Person ${more}`;
    const ground = 'derivedFrom Supervision';
    const queries = ['supervises(A, B)', 'supervisedBy(B, A)', 'supervises(B, A)'];
    const yes = ['true', 'true', 'false'], none = ['false', 'false', 'false'];

    async function inOneFile(...declarations: string[]) {
        const { diagnostics, answers, warnings = [] } = await evaluateState({ ontology: ['ontology work', work, ...declarations].join('\n'), state, queries });
        expect(diagnostics).toEqual([]);
        return { answers: answers.map(a => a.result), codes: warnings.map(w => w.code) };
    }

    async function inTwoFiles(first: string, second: string) {
        const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-inverse-')));
        const files = { 'work.tonto': 'ontology work\nbundles one from <one.tonto> two from <two.tonto>', 'one.tonto': `package one in work\nuse two\n${work}\n${first}`,
            'two.tonto': `package two in work\nuse one\n${second}` };
        for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
        const { diagnostics, answers, warnings = [] } = await evaluateState({ ontology: files['work.tonto'], ontologyPath: join(root, 'work.tonto'), state, queries });
        expect(diagnostics).toEqual([]);
        return { answers: answers.map(a => a.result), codes: warnings.map(w => w.code) };
    }

    const forward = declaration('supervises', ground), backward = declaration('supervisedBy', 'inverseOf supervises ' + ground);

    test('the one that says inverseOf reads them backwards, wherever it is written', async () => {
        expect((await inOneFile(forward, backward)).answers).toEqual(yes);
        expect((await inOneFile(backward, forward)).answers).toEqual(yes);
        expect((await inTwoFiles(forward, backward)).answers).toEqual(yes);
    });

    test('whichever of them names the ground', async () => {
        expect((await inOneFile(declaration('supervises'), backward)).answers).toEqual(yes);
        expect((await inOneFile(forward, declaration('supervisedBy', 'inverseOf supervises'))).answers).toEqual(yes);
        expect((await inOneFile('relation Person [*] -- supervises -- [*] Person', backward)).answers).toEqual(yes);
    });

    test('where each names the other, the later one does, and two files give no order', async () => {
        const both = declaration('supervises', 'inverseOf supervisedBy ' + ground);
        expect((await inOneFile(both, backward)).answers).toEqual(yes);
        expect((await inOneFile(backward, both)).answers).toEqual(['false', 'false', 'true']);
        const apart = await inTwoFiles(both.replace('supervisedBy', 'two.supervisedBy'), backward);
        expect(apart.answers).toEqual(none);
        expect(apart.codes).toContain('material-cardinality-ambiguous');
    });
});

describe('a mediation redefined by the named ground (relational-extension §2.7)', () => {
    const model = (declaration: string) => `ontology shop
        kind Person
        relator Deal { @mediation (deals) [*] -- [2..*] (const parties) Person }
        subkind Sale specializes Deal {
            @mediation ${declaration}
            @mediation (purchases) [*] -- [1] (const item) Item
        }
        kind Item
        @material relation Person [*] -- trades -- [*] Item derivedFrom Sale`;
    const state = `state S of shop {
        individual Ana instanceOf Person individual Bo instanceOf Person individual lamp instanceOf Item
        individual s instanceOf Sale { sellers = {Ana, Bo} parties = {Ana, Bo} item = lamp }
    }`;
    const run = async (declaration: string) => {
        const { diagnostics, warnings = [], answers } = await evaluateState({ ontology: model(declaration), state, queries: ['trades(Ana, lamp)'] });
        expect(diagnostics).toEqual([]);
        return { codes: warnings.map(w => w.code), trades: answers[0].result };
    };

    test('leaves one path, since both reach the same participants', async () => {
        expect(await run('(sales) [*] -- [2..*] (const sellers redefines parties) Person')).toEqual({ codes: [], trades: 'true' });
        expect(await run('(sales redefines Person.deals) [*] -- [2..*] (const sellers) Person')).toEqual({ codes: [], trades: 'true' });
    });

    test('stays ambiguous where it only narrows', async () => {
        const { codes, trades } = await run('(sales) [*] -- [2..*] (const sellers subsets parties) Person');
        expect(codes).toContain('material-cardinality-ambiguous');
        expect(trades).toBe('false');
    });
});
