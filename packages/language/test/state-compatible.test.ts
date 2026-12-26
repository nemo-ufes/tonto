import { describe, expect, test } from 'vitest';
import { evaluateState } from './documents.js';

const model = `ontology work
category Agent of functional-complexes
kind Person specializes Agent { age: number }
kind Company specializes Agent
role Employee specializes Person
roleMixin Client specializes Agent
subkind Robot specializes Company
event Meeting
relator Job {
    @mediation (jobs) [*] -- [1] (const worker) Person
    @mediation (positions) [*] -- [1] (const firm) Company
}
relation Company [*] -- serves -- [*] (clients) Agent
relation Company [*] -- employs -- [*] (staff) Person
relation Company [*] -- owns -- [*] (branches) Company
@participation relation Person [*] -- attended -- [*] (meetings) Meeting
type Rank
type CompanyForm
@instantiation relation Person [*] -- hasRank -- [*] (ranks) Rank
@instantiation relation Company [*] -- hasForm -- [*] (forms) CompanyForm
phase Adult (instanceOf Rank) specializes Person
phase Minor (instanceOf Rank) specializes Person
disjoint genset ages { general Person specifics Adult, Minor }
`;
const state = `state S of work {
    individual Ana instanceOf Person, Adult { age = 30 }
    individual Bo instanceOf Person { age = 3 }
    individual Acme instanceOf Company { staff = {Ana} clients = {Ana} }
    individual j instanceOf Job { worker = Ana firm = Acme }
}`;
const run = (axioms: string, ...queries: string[]) => evaluateState({ ontology: model + axioms, state, queries });
const inJob = async (formula: string) => (await run(`context Job { invariant: ${formula} }`)).diagnostics.map(d => d.code);
const inCompany = async (formula: string) => (await run(`context Company { invariant: ${formula} }`)).diagnostics;

describe('values that can never be the same (relational-extension §5.1)', () => {
    test.each([
        'worker = firm', 'worker != firm', 'not (worker = firm)', 'worker in firm.branches', 'worker in Company.instances',
        'Company in worker.types', 'worker in firm.branches + firm.branches.branches', '{worker} subsets firm.branches', 'some (firm.staff & firm.branches)',
        'some (firm.staff - firm.branches)', 'Company(worker)', 'some worker[Company]', 'owns(firm, worker)', 'serves(worker, firm)',
        'some p: Person, c: Company | p = c', 'all c: Company | c != worker', 'no { p: Person | p in Company.instances }',
        'some worker.meetings & Job.instances', 'worker = self', 'worker = Person', 'Person != worker', 'worker in Rank.instances',
        'some r: Rank | r in firm.types', 'some r: Rank | r(firm)', 'some r: Rank, f: CompanyForm | r = f'
    ])('of different kinds or incompatible natures: %s', async formula => {
        expect(await inJob(formula)).toEqual(['expression-type-mismatch']);
    });

    test.each([
        // A category can cover both, and a set can hold values of either.
        'worker in firm.clients', 'firm in firm.clients or worker in firm.clients', 'some (firm.clients & firm.staff)',
        'worker in {worker, firm}', '{worker, firm} subsets firm.clients + {firm}', 'some (firm.clients - firm.staff) or true', 'some firm.clients[Person]',
        'firm.clients = firm.staff', 'some a: Agent | a = worker', 'some a: Agent | Person(a) and a = worker',
        // Nothing is known of what is empty, or of a type without members.
        'firm.branches = {} or worker = {}', 'worker != {}', 'Client(worker) or true', 'some worker.types & {Person}',
        // A declaration of disjointness is something to check, not to assume.
        'some r: Rank | r in worker.types', 'Adult in worker.types', 'no (Adult.instances & Minor.instances)'
    ])('that may be the same: %s', async formula => {
        expect(await inJob(formula)).toEqual([]);
    });

    test('the message says why', async () => {
        const message = async (formula: string) => (await inCompany(formula))[0].message;
        expect(await message('no (staff & branches)')).toContain('Person and Company are of different kinds');
        expect(await message('no (staff.meetings & branches)')).toContain('Meeting and Company are of different kinds');
        expect(await message('no a: Agent | a in staff.meetings')).toContain('Agent and Meeting have no nature in common');
        expect(await message('no (staff & {Person})')).toContain('one side is a type, and the other a Person');
        expect(await message('Person(self)')).toContain('Company and Person are of different kinds');
    });

    test('a guard for one kind excludes another in what it guards', async () => {
        expect((await run('invariant a: no a: Agent | Person(a) and Company(a)')).diagnostics.map(d => d.code)).toEqual(['expression-type-mismatch']);
        expect((await run('invariant a: all a: Agent | Person(a) or Company(a)')).diagnostics).toEqual([]);
        expect((await run('invariant a: all a: Agent, c: Company | Person(a) implies a != c')).diagnostics.map(d => d.code)).toEqual(['expression-type-mismatch']);
    });

    test('disjoint, between ends whose values differ in kind', async () => {
        const codes = async (formula: string) => (await run(`context Company { invariant: ${formula} }`)).diagnostics.map(d => d.code);
        expect(await codes('staff disjoint branches')).toEqual(['expression-type-mismatch']);
        expect(await codes('clients disjoint branches')).toEqual([]);
    });

    test('a query can ask what a named entity instantiates', async () => {
        const { diagnostics, answers } = await run('', 'Company(Ana)', 'Ana in Company.instances', 'Company in Ana.types', 'Ana[Company]', 'owns(Acme, Ana)', 'Person(Ana)');
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['false', 'false', 'false', '{}', 'false', 'true']);
        // Whether it is a type or an individual is no such question.
        for (const query of ['Ana in Rank.instances', 'Adult in Person.instances', 'Ana = Acme', 'Ana in Acme.branches', '{Ana} subsets Company.instances', 'Ana = Person']) {
            expect((await run('', query)).diagnostics.map(d => d.code)).toEqual(['expression-type-mismatch']);
        }
    });
});
