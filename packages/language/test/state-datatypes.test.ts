import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { evaluateHistory, evaluateState, type StateRequest } from '../src/index.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const ontology = `ontology rentals

enum LoanStatus { open, closed, lost }
enum Shade { dark, open }
datatype Email specializes string
datatype Address { street: string }

kind Person {
    @begin birthDate: const date
    mail: Email [*]
    ageInYears: number [0..1]
}
relator Loan {
    @mediation (loans) [*] -- lentTo -- [1] (const borrower) Person
    @mediation (witnessed) [*] -- seenBy -- [1] (const witness) Person
    status: LoanStatus
    allowed: LoanStatus [*]
    closed: boolean [0..1]
    startedAt: const datetime
    opensAt: time [0..1]
    days: date [*]
}
`;
const state = `state S of rentals {
    individual Ana instanceOf Person { birthDate = date "2000-02-29" mail = {"a@x.org", "a@y.org"} }
    individual Bo instanceOf Person { birthDate = date "1999-12-31" }
    individual l1 instanceOf Loan {
        borrower = Ana witness = Bo status = open allowed = {open, LoanStatus.closed}
        startedAt = datetime "2026-01-01T14:30:00Z" opensAt = time "09:00"
        date "2026-01-02" in days
        date "2026-01-01" in days
    }
    individual l2 instanceOf Loan {
        borrower = Bo witness = Ana status = LoanStatus.closed closed = true
        startedAt = datetime "2026-01-01T15:30:00.50+01:00"
        LoanStatus.lost in allowed
    }
}`;

const run = (request: Partial<StateRequest>) => evaluateState({ ontology, state, ...request });
const ask = async (...queries: string[]) => {
    const { diagnostics, answers } = await run({ queries });
    expect(diagnostics).toEqual([]);
    return answers.map(a => a.result);
};
const code = async (request: Partial<StateRequest>) => (await run(request)).diagnostics.map(d => d.code);

describe('enumerations (relational-extension §5.4)', () => {
    test('a literal is qualified, or bare where the other operand expects its enumeration', async () => {
        expect(await ask('l1.status', 'l1.allowed', 'l1.status = open', 'open = l1.status', 'l2.status != LoanStatus.closed',
            'l1.status in {open, lost}', 'closed in l1.allowed', 'l1.allowed = {closed, open}', 'l1.allowed - {LoanStatus.open}'))
            .toEqual(['LoanStatus.open', '{LoanStatus.open, LoanStatus.closed}', 'true', 'true', 'false', 'true', 'true', 'true', '{LoanStatus.closed}']);
    });

    test('a bare literal needs something to expect it', async () => {
        const { diagnostics } = await run({ queries: ['lost'] });
        expect(diagnostics).toMatchObject([{ code: 'navigation-end-unresolved', message: 'Unknown entity lost. For the literal, write LoanStatus.lost.' }]);
        // Neither inclusion nor a union says what the other operand holds.
        expect(await code({ queries: ['l1.allowed subsets {open, closed}'] })).toEqual(['navigation-end-unresolved']);
        expect(await code({ queries: ['LoanStatus.missing'] })).toEqual(['navigation-end-unresolved']);
        expect(await code({ queries: ['LoanStatus'] })).toEqual(['expression-type-mismatch']);
        expect(await code({ queries: ['l1.status = Shade.open'] })).toEqual(['expression-type-mismatch']);
    });

    test('a variable ranges over the literals, and an attribute being defined expects them', async () => {
        expect(await ask('{ s: LoanStatus | no { l: Loan | l.status = s } }', '#{ s: LoanStatus | true }', 'all l: Loan | l.status in l.allowed'))
            .toEqual(['{LoanStatus.lost}', '3', 'false']);
        const defined = ontology.replace('allowed: LoanStatus [*]', 'allowed: LoanStatus [*] = {open} + (status else lost)');
        const { answers, diagnostics } = await run({ ontology: defined, state: state.replace('allowed = {open, LoanStatus.closed}', '')
            .replace('LoanStatus.lost in allowed', ''), queries: ['l1.allowed', 'l2.allowed'] });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['{LoanStatus.open}', '{LoanStatus.open, LoanStatus.closed}']);
    });

    test('a parameter can have an enumeration or a datatype as its type', async () => {
        expect(await ask('let was(l: Loan, s: LoanStatus) iff l.status = s | was(l1, LoanStatus.open)',
            'let early(d: datetime) iff d < datetime "2026-01-01T14:30:00.5Z" | early(l1.startedAt) and not early(l2.startedAt)',
            'let long(m: Email) iff m != "a@x.org" | #Ana.mail[long]')).toEqual(['true', 'true', '1']);
    });

    test('a member comes before a literal, which the author hears about', async () => {
        const { diagnostics, warnings } = await run({ axioms: 'context Loan { invariant: status = closed }' });
        expect(diagnostics).toMatchObject([{ code: 'expression-type-mismatch', message: 'This is no LoanStatus. For the literal, write LoanStatus.closed.' }]);
        expect(warnings).toMatchObject([{ code: 'member-hides-declaration', line: 1, column: 36 }]);
        for (const formula of ['closed = status', 'status in {closed, lost}']) {
            expect(await code({ axioms: `context Loan { invariant: ${formula} }` })).toEqual(['expression-type-mismatch']);
        }
        const qualified = await run({ axioms: 'context Loan { invariant: status = LoanStatus.closed iff some self.closed }' });
        expect(qualified).toEqual({ diagnostics: [], answers: [] });
    });

    test('facts name the literals of the enumeration', async () => {
        expect(await code({ state: state.replace('status = open', 'status = ajar') })).toEqual(['expression-type-mismatch']);
        expect(await code({ state: state.replace('status = open', 'status = "open"') })).toEqual(['expression-type-mismatch']);
        expect(await code({ state: state.replace('individual Bo', 'individual Shade') })).toEqual(['duplicate-name']);
    });
});

describe('dates and times (relational-extension §5.4)', () => {
    test('equality and order compare values of one type', async () => {
        expect(await ask('Ana.birthDate', 'Ana.birthDate > Bo.birthDate', 'l1.startedAt < l2.startedAt', 'l2.startedAt',
            'l1.opensAt = time "09:00:00.0"', 'time "23:30:00-02:00" = time "01:30:00Z"', 'datetime "2026-01-01T00:30:00+01:00" = datetime "2025-12-31T23:30:00Z"',
            '{ d in l1.days | d > date "2026-01-01" }')).toEqual(['date "2000-02-29"', 'true', 'true', 'datetime "2026-01-01T14:30:00.5Z"',
            'true', 'true', 'true', '{date "2026-01-02"}']);
    });

    test.each(['date "2025-02-29"', 'date "2025-13-01"', 'date "25-01-01"', 'time "24:00:00"', 'time "12:60"', 'datetime "2025-01-01"',
        'datetime "2025-01-01 10:00:00"', 'datetime "2025-02-30T10:00:00Z"'])('%s is no value', async literal => {
        expect(await code({ queries: [literal] })).toEqual(['invalid-temporal-literal']);
    });

    test.each(['Ana.birthDate = datetime "2000-02-29T00:00:00Z"', 'Ana.birthDate + 18', 'Ana.birthDate = "2000-02-29"', 'Ana.mail < "b"',
        'l1.startedAt < datetime "2026-01-01T00:00:00"'])('%s compares different types', async query => {
        expect(await code({ queries: [query] })).toEqual(['expression-type-mismatch']);
    });

    test('the words are names everywhere else', async () => {
        const model = 'ontology names\nkind Meeting { date: date time: time [0..1] }';
        const { answers, diagnostics } = await evaluateState({ ontology: model,
            state: 'state S of names { individual m instanceOf Meeting { date = date "2026-01-01" } }',
            axioms: 'context Meeting { invariant: date > date "2025-01-01" and no time }', queries: ['m.date'] });
        expect(diagnostics).toEqual([]);
        expect(answers[0].result).toBe('date "2026-01-01"');
    });

    test('a simulator writes dates and literals as strings', async () => {
        const individual = (values: object) => ({ individuals: { a: { id: 'a', nature: 'endurant', status: 'mutable', classes: ['h::Bike'], values } }, types: {}, links: [] });
        const model = 'ontology h\nenum Colour { red, blue }\nkind Bike { colour: Colour built: const date }';
        const ask = (values: object) => evaluateHistory({ ontology: model, history: { states: [individual(values)] }, position: 0, queries: ['a.colour', 'a.built'] });
        expect((await ask({ colour: 'red', built: '2020-05-01' })).answers.map(a => a.result)).toEqual(['Colour.red', 'date "2020-05-01"']);
        expect((await ask({ colour: 'red', built: 'May' })).diagnostics).toMatchObject([{ code: 'invalid-temporal-literal' }]);
        expect((await ask({ colour: 'pink', built: '2020-05-01' })).diagnostics).toMatchObject([{ code: 'expression-type-mismatch' }]);
    });
});

describe('datatypes', () => {
    test('a datatype has the values of the built-in one it specializes', async () => {
        expect(await ask('Ana.mail', '"a@x.org" in Ana.mail')).toEqual(['{"a@x.org", "a@y.org"}', 'true']);
        const structured = await run({ ontology: ontology.replace('mail: Email', 'home: Address [0..1]\n    mail: Email') });
        expect(structured.diagnostics).toMatchObject([{ code: 'unsupported-datatype', source: 'ontology', line: 10 }]);
    });

    test('only the values of an expression can be bound', async () => {
        for (const query of ['{ d: date | d > date "2020-01-01" }', 'all a: Address | true', 'some m: Email | true']) {
            expect(await code({ queries: [query] })).toEqual(['binding-over-datatype']);
        }
        expect(await ask('some m in Ana.mail | m = "a@y.org"')).toEqual(['true']);
    });

    test('a relation to a datatype takes no predicate', async () => {
        const relation = ontology + 'relation Person [*] -- exceedsAge -- [*] number\n';
        expect(await code({ ontology: relation + 'exceedsAge(p, n) iff some p.loans' })).toEqual(['relation-definition-over-datatype']);
        expect(await code({ ontology: relation })).toEqual(['unsupported-relation']);
    });

    test('the former flag "derived" is reported', async () => {
        const { diagnostics, warnings } = await run({ ontology: ontology.replace('ageInYears: number', 'ageInYears: derived number') });
        expect(diagnostics).toEqual([]);
        expect(warnings).toMatchObject([{ code: 'legacy-derived-flag', source: 'ontology', line: 11, column: 5 }]);
    });
});

describe('names in a path (relational-extension §3.4)', () => {
    const model = `ontology work
kind Person { instanceCount: number [0..1] }
kind Company
relation Person (employees) [*] -- worksFor -- [*] (employers) Company
relation Person [*] -- admires -- [*] Company`;
    const people = 'state S of work { individual Ana instanceOf Person individual Acme instanceOf Company Ana.employers = Acme }';
    const ask = (request: Partial<StateRequest>) => evaluateState({ ontology: model, state: people, ...request });

    test('the built-in names stay free', async () => {
        expect((await ask({ ontology: model.replace('instanceCount', 'instances') })).diagnostics)
            .toMatchObject([{ code: 'builtin-navigation-name-reused', line: 2 }]);
        expect((await ask({ ontology: model.replace('(employers)', '(types)'), state: people.replace('employers', 'types') })).diagnostics)
            .toMatchObject([{ code: 'builtin-navigation-name-reused', line: 4 }]);
    });

    test('an end of the instances, and the verb of a relation', async () => {
        const said = async (query: string) => (await ask({ queries: [query] })).diagnostics.map(d => [d.code, d.message]);
        expect(await said('Person.employers')).toEqual([['member-navigated-from-classifier',
            'employers belongs to the instances of Person and not to the type itself. Write Person.instances.employers.']]);
        expect(await said('Ana.worksFor')).toEqual([['navigation-by-relation-name',
            'worksFor is the name of a relation, and a path takes the name of an end. Write employers.']]);
        expect((await said('Ana.admires'))[0][1]).toContain('Name the end at Company, or write admires(x, y).');
    });

    test('a member hides an individual', async () => {
        const named = model + '\nindividual employers instanceOf Company';
        // Without a receiver the same name is the individual.
        const axioms = 'context Person { invariant: some employers }\nworksFor(p, c) iff some p.instanceCount or c = employers';
        const { answers, diagnostics, warnings } = await ask({ ontology: named, state: people.replace(' Ana.employers = Acme', ''), axioms, queries: ['Ana.employers'] });
        expect(warnings).toMatchObject([{ code: 'member-hides-declaration', source: 'axioms', line: 1, column: 34 }]);
        expect(diagnostics).toEqual([]);
        expect(answers[0].result).toBe('{employers}');
        expect((await ask({ ontology: named, axioms: 'context Person { invariant: some self.employers }' })).warnings).toBeUndefined();
    });

    test('a definition right after an association repeats its name', async () => {
        const defined = (text: string) => ask({ ontology: model + '\n' + text, state: people.replace(' Ana.employers = Acme', '') });
        const relation = 'relation Company [*] -- rivals -- [*] Company\n';
        expect((await defined(relation + 'rivals(a, b) iff a != b')).diagnostics).toEqual([]);
        expect((await defined(relation + 'rival(a, b) iff a != b')).diagnostics).toMatchObject([{ code: 'relation-definition-mismatch' }]);
        expect((await defined('relation Company [*] -- [*] Company\nrivals(a, b) iff a != b')).diagnostics).toMatchObject([{ code: 'relation-definition-mismatch' }]);
        expect((await defined('kind City\nrivals(a, b) iff a != b')).diagnostics).toMatchObject([{ code: 'definition-target-unresolved' }]);
    });

    test('an entry that another one entails', async () => {
        const { warnings, diagnostics } = await ask({ ontology: model + '\nsubkind Adult specializes Person',
            state: people.replace('Ana instanceOf Person', 'Ana instanceOf Person, Adult') });
        expect(diagnostics).toEqual([]);
        expect(warnings).toMatchObject([{ code: 'instance-of-redundant', source: 'state', message: 'Every Adult is a Person. Remove Person from this list.' }]);
    });

    test('an imported ontology comes before a member, and its enumerations take its alias', async () => {
        const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-names-'))), ontologyPath = join(root, 'main.tonto');
        const text = 'ontology teams\nimport hr from <hr.tonto>\nkind Team { hr: number rank: hr.Rank }';
        writeFileSync(ontologyPath, text);
        writeFileSync(join(root, 'hr.tonto'), 'ontology hr\nkind Person\nenum Rank { low, high }');
        const run = (axioms: string, queries: string[] = []) => evaluateState({ ontology: text, ontologyPath, axioms, queries,
            state: 'state S of teams { individual t instanceOf Team { hr = 3 rank = hr.Rank.high } }' });
        const { diagnostics, warnings, answers } = await run('context Team { invariant: no hr.Person.instances and self.hr = 3 and rank = high }',
            ['t.rank', '#{ r: hr.Rank | r != hr.Rank.low }']);
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['hr.Rank.high', '1']);
        expect(warnings).toMatchObject([{ code: 'path-head-hides-member', source: 'axioms', line: 1, column: 30 }]);
        const bare = await run('context Team { invariant: hr = 3 }');
        expect(bare.diagnostics).toMatchObject([{ code: 'navigation-end-unresolved' }]);
        expect(bare.warnings).toMatchObject([{ code: 'path-head-hides-member' }]);
    });
});
