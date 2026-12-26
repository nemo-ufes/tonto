import { expect, test } from 'vitest';
import { evaluateState } from './documents.js';

const model = `ontology clubs
kind Person { eligible: boolean }
role Member specializes Person\ndefinition: Member iff some clubs
kind Club {
    open: boolean [1]
    [*] -- enrolls -- [*] (enrolled) Member
    (clubs) [*] -- includes -- [*] (members) Member
}
relation Member [*] -- belongsTo -- [*] Club inverseOf Club.includes
`;
const predicate = 'definition: includes(c, m) iff m in c.enrolled';
const empty = 'state Empty of clubs {}';
const state = `state S of clubs {
    individual Ana instanceOf Person { eligible = true }
    individual Bo instanceOf Person { eligible = false }
    individual C instanceOf Club { open = true enrolled = Ana }
}`;
const queries = ['Member.instances', 'C.members', 'Ana.clubs', 'belongsTo(Ana, C)'];

test.each([
    ['some c: Club | includes(c, self)', predicate],
    ['some c: Club | belongsTo(self, c)', 'definition: belongsTo(m, c) iff m in c.enrolled'],
    ['some clubs', 'let listed(c: Club) = c.enrolled\ndefinition: includes(c, m) iff c.open and m in listed(c)'],
    ['some clubs', 'definition: includes(c, m) iff let listed = c.enrolled | m in listed and c.open'],
    ['some clubs', 'context Club { let participants = enrolled definition: members = participants }'],
    ['some clubs', 'let admits(m: Member, c: Club) iff m in c.enrolled\ndefinition: includes(c, m) iff admits(m, c)'],
    ['let joined = clubs | some joined', predicate],
    ['some clubs', 'definition: includes(c, m) iff m in c.enrolled and m.eligible']
])('independent paths with %s and %s', async (condition, axioms) => {
    const ontology = model.replace('some clubs', condition);
    const result = await evaluateState({ ontology, state, axioms, queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{Ana}', '{Ana}', '{C}', 'true']);
    expect((await evaluateState({ ontology, state: empty, axioms })).diagnostics).toEqual([]);
});

test('a filter can remove the last witness without removing the raw obligation', async () => {
    const axioms = predicate + ' and c.open';
    const result = await evaluateState({ ontology: model, state: state.replace('open = true', 'open = false'), axioms });
    expect(result.diagnostics[0]).toMatchObject({ code: 'membership-contradicts-definition', message: expect.stringContaining('C.enrolled = Ana') });
});

const wider = model.replace('(enrolled) Member', '(enrolled) Person');
test.each([
    ['eligible', 'm.eligible'],
    ['some a: Club | self in a.enrolled', 'some b: Club | m in b.enrolled'],
    ['eligible', 'approved(m)']
])('the independent alternative %s is required of the same participant by %s', async (alternative, filter) => {
    const ontology = wider.replace('some clubs', 'some clubs or (' + alternative + ')');
    const axioms = 'let approved(p: Person) iff p.eligible\n' + predicate + ' and (' + filter + ')';
    const result = await evaluateState({ ontology, state, axioms, queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{Ana}', '{Ana}', '{C}', 'true']);
});

test.each([
    [model, predicate + ' and Member(m)'],
    [model, 'let current(p: Person) iff Member(p)\n' + predicate + ' and current(m)'],
    [model, predicate + ' and belongsTo(m, c)'],
    [model, predicate + ' and some Member.instances'],
    [model, predicate + ' and some x: Member | x = m'],
    [wider, predicate + ' and m.eligible'],
    [wider.replace('some clubs', 'eligible or some clubs'), predicate + ' and c.open'],
    [wider.replace('some clubs', 'eligible or some clubs'), predicate + ' and (m.eligible or c.open)'],
    [model, 'definition: includes(c, m) iff m in c.enrolled or m in c.members']
])('unsupported dependencies fail without relying on the population %#', async (ontology, axioms) => {
    for (const input of [empty, state]) {
        const result = await evaluateState({ ontology, state: input, axioms });
        expect(result.diagnostics[0]).toMatchObject({ code: 'definition-cycle' });
    }
});

const employment = `ontology work
kind Person
role Employee specializes Person\ndefinition: Employee iff some employers
kind Company
relator Employment {
    @mediation [*] -- [1] (const employee) Employee
    @mediation [*] -- [1] (const company) Company
}
@material relation Employee [*] -- worksFor -- [*] (employers) Company derivedFrom Employment`;
const employed = 'state S of work { individual A instanceOf Person individual Co instanceOf Company individual E instanceOf Employment { employee = A company = Co } }';

test('a material path can justify its defined endpoint through the same relator', async () => {
    const result = await evaluateState({ ontology: employment, state: employed, queries: ['Employee.instances', 'A.employers'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{A}', '{Co}']);
});

test('a mediation to a broader type cannot justify a narrower participant', async () => {
    const ontology = employment.replace('(const employee) Employee', '(const employee) Person');
    for (const input of [employed, 'state Empty of work {}']) {
        expect((await evaluateState({ ontology, state: input })).diagnostics[0]?.code).toBe('definition-cycle');
    }
});

test('a cycle through an attribute and an association reports the intervening definitions', async () => {
    const ontology = model.replace('iff some clubs', 'iff registered').replace('eligible: boolean', 'eligible: boolean registered: boolean');
    const axioms = predicate + '\ncontext Person { definition: registered = some c: Club | includes(c, self) }';
    const result = await evaluateState({ ontology, state: empty, axioms });
    expect(result.diagnostics[0]).toMatchObject({ code: 'definition-cycle', message: expect.stringContaining('Member → Person.registered → includes → Member') });
});

test('reading the types of another kind does not depend on the role under evaluation', async () => {
    const ontology = model.replace('some clubs', 'some Club.instances.types');
    const result = await evaluateState({ ontology, state, queries: ['Member.instances'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers[0].result).toBe('{Ana, Bo}');
});

test('a helper filter on a wider path must establish the alternative for the very same individual', async () => {
    const ontology = wider.replace('some clubs', 'some clubs or eligible');
    const axioms = 'let approved(p: Person) iff p.eligible\ndefinition: includes(c, m) iff m in c.enrolled[approved]';
    const result = await evaluateState({ ontology, state: state.replace('enrolled = Ana', 'enrolled = {Ana, Bo}'), axioms, queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{Ana}', '{Ana}', '{C}', 'true']);
});

test('an independent conjunct can come before the supporting path', async () => {
    const ontology = model.replace('some clubs', 'some c in Club.instances | belongsTo(self, c)');
    const axioms = 'definition: includes(c, m) iff m in Person.instances and m in c.enrolled';
    const result = await evaluateState({ ontology, state, axioms, queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{Ana}', '{Ana}', '{C}', 'true']);
});

test('an explicit endpoint test hidden in a helper keeps the helper in the cycle diagnostic', async () => {
    const axioms = 'let current(p: Person) iff Member(p)\n' + predicate + ' and current(m)';
    const result = await evaluateState({ ontology: model, state: empty, axioms });
    expect(result.diagnostics[0]).toMatchObject({ code: 'definition-cycle', message: expect.stringContaining('current') });
});

test('an empty higher-order selection cannot hide a dependency on a possible classifier', async () => {
    const ontology = `ontology fleet
        kind Bicycle
        type BikeUse
        @instantiation relation Bicycle [*] -- hasUse -- [*] BikeUse
        role InUse (instanceOf BikeUse) specializes Bicycle
            definition: InUse iff some t in { u: BikeUse | u != u } | t(self)`;
    const result = await evaluateState({ ontology, state: 'state Empty of fleet {}' });
    expect(result.diagnostics[0]).toMatchObject({ code: 'definition-cycle' });
});
