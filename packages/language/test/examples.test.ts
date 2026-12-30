import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { TontoSession } from '../src/api.js';
import { AXIOM_PATTERNS, axiomPatternFiles } from '../src/cli/axiom-patterns.js';
import { run } from '../src/cli/index.js';
import { viewOf } from '../src/example-report.js';
import { Contents } from '../src/state/contents.js';
import { resolveAxioms } from '../src/state/evaluate.js';
import { statementsOf, type Statement } from '../src/state/examples.js';
import { populationOf } from '../src/state/population-sizes.js';
import { runTool, ToolError, type ToolHost } from '../src/tools.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;

const lending = `ontology lending axioms rules
kind Person {
    email: string [0..1]
    age: number
    limit: number
}
role Borrower specializes Person
kind Book { title: string }
relator Loan {
    days: number
    fee: number [0..1]
    total: number
    returned: boolean
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (lendings) [*] -- [1] (const book) Book
    (renewals) [0..1] -- renewalOf -- [0..1] (renewed) Loan
}
relation Person [*] -- hasRead -- [*] (booksRead) Book
`;

/** What the examples of each axiom are to show, and whether each of these formulas could be read. */
async function wanted(axioms: string): Promise<Record<string, string[]>> {
    let statements: Statement[] = [];
    const { found, theory } = await resolveAxioms({ ontology: lending, axioms: `axioms rules of lending\n${axioms}` }, undefined, schema => (statements = statementsOf(schema)).flatMap(s => s.wanted.map(w => w.formula)));
    expect(found.diagnostics).toEqual([]);
    const known = new Set(theory!.queries.map(q => q.text));
    // One that is necessary for the axiom to say anything has a mark.
    return Object.fromEntries(statements.map(s => [s.name, s.wanted.map(({ formula, isNeeded }) => `${known.has(formula) ? '' : 'unreadable: '}${formula}${isNeeded ? ' !' : ''}`)]));
}

const football = Object.fromEntries(['events.tonto', 'footballRules.axioms'].map(name => [name, readFileSync(new URL(`./fixtures/guided-state/${name}`, import.meta.url), 'utf8')]));

test('the number of individuals that a state needs is estimated from everything that asks for some', async () => {
    const { theory } = await resolveAxioms({ ontology: football['events.tonto'], axioms: football['footballRules.axioms'] }), { kinds } = theory!;
    const counts = populationOf(new Contents(theory!));
    // A final follows two semifinals and not itself, so there are three matches, with three players each.
    expect(Object.fromEntries(kinds.flatMap(kind => counts.has(kind) ? [[kind, counts.get(kind)]] : []))).toEqual({ Tournament: 1, Match: 3, PlayerParticipation: 9, Person: 3 });
});

describe('what an example of an axiom has to show', () => {
    test('is that its condition is met', async () => {
        expect(await wanted(`invariant a: all l: Loan | some l.fee implies l.returned = true
invariant b: no x: Loan, y: Loan | x != y and x.book = y.book
invariant c: all p: Person | p.loans subsets p.loans and #p.loans <= 3
invariant d: all p: Person, q in p.loans | q.days > 1 iff q.returned = false
invariant e: #Loan.instances < 5
invariant f: not (some l: Loan | l.days < 0)
context Loan {
    invariant g: some fee implies fee > 0 and not (fee - days - 1 < 0)
    invariant h: days > 0
    invariant i: let week = 7 | days < week * 4
}`)).toEqual({
            a: ['some l: Loan | some l.fee !', 'true'],
            b: ['some x: Loan, y: Loan | x != y', 'some x: Loan, y: Loan | true !', 'true'],
            c: ['some p: Person | some p.loans', 'some Person.instances !', 'true'],
            d: ['some p: Person, q: p.loans | q.days > 1', 'some p: Person, q: p.loans | true !', 'true'],
            e: ['some Loan.instances', 'true'],
            f: ['some Loan.instances !', 'true'],
            'Loan.g': ['some l: Loan | some l.fee !', 'some Loan.instances !', 'true'],
            'Loan.h': ['some l: Loan | some l.days', 'some Loan.instances !', 'true'],
            'Loan.i': ['some l: Loan | some l.days', 'some Loan.instances !', 'true']
        });
    });

    test('is what a rule compares, and what a definition gives beside what it does not', async () => {
        expect(await wanted(`definition: Borrower iff some loans
definition: hasRead(p, b) iff some l in p.loans | l.book = b and l.returned = true
context Person { invariant: unique email }
context Loan {
    definition: total = (fee else 0) + days * 2
    invariant: acyclic renewed
}`)).toEqual({
            'Invariant "unique email"': ['some x, y: Person | x != y and some x.email and some y.email', 'some Person.instances !', 'true'],
            'Invariant "acyclic renewed"': ['some x: Loan | some x.renewed !', 'some Loan.instances !', 'true'],
            Borrower: ['some Borrower.instances and some (Person.instances - Borrower.instances)', 'some Borrower.instances !', 'true'],
            'Loan.total': ['some l: Loan | some l.total and some l.fee and some l.days', 'some l: Loan | some l.total !', 'true'],
            'Person.booksRead': ['(some p: Person | some p.booksRead) and (some x: Person, y: Book | not (y in x.booksRead))', 'some p: Person | some p.booksRead !', 'true']
        });
    });

    test('is written so that it reads the same again', async () => {
        const formulas = ['Borrower(p) and p.age - (p.limit - 1) > 2 * (p.age + 1)', '(p.age > 1 or p.age < 0) and not (p.age = 3 and p.limit = 4)', '#(p.loans.book + p.booksRead) = 2', 'some (p.loans.book & p.booksRead)',
            '(p.email else "none") = "a b"', '#{ l: p.loans | l.returned = false } > 0', '(let old iff p.age > 7 | old and p.limit > 1) or p.age = 0', '(all b: p.booksRead | b.title = "A") implies p.limit > -1', 'p.loans[Loan].book subsets p.booksRead', '(p.email else "c") in {"a", "b"}'];
        const found = await wanted(formulas.map((formula, i) => `invariant n${i}: all p: Person | (${formula}) implies p.age > 0`).join('\n'));
        expect(Object.values(found).map(([first]) => first)).toEqual(formulas.map(formula => {
            return `some p: Person | ${formula} !`;
        }));
    });
});

function folder(files: Record<string, string>): string {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-examples-')));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    return root;
}

/** What the command line prints in a folder, and its exit status. */
async function tonto(root: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
    const said = { out: '', err: '' }, spies = [vi.spyOn(process, 'cwd').mockReturnValue(root), ...([['stdout', 'out'], ['stderr', 'err']] as const).map(([stream, to]) =>
        vi.spyOn(process[stream], 'write').mockImplementation(chunk => { said[to] += String(chunk); return true; }))];
    try {
        return { code: await run(args), ...said };
    } finally {
        for (const spy of spies) spy.mockRestore();
    }
}

describe('constructing one witness', () => {
    test('constructs, verifies and saves the 22-individual football witness without a prover', async () => {
        const root = folder(football), args = ['examples', join(root, 'events.tonto'), '--construct', '--where=some Final.instances', '--time=2', '--json'];
        for (const solver of ['VAMPIRE', 'Z3', 'CVC5']) vi.stubEnv(solver, join(root, 'absent'));
        vi.stubEnv('TONTO_Z3_WASM', 'off');
        try {
            const result = await tonto(root, ...args, '--write');
            expect(result.code, result.err).toBe(0);
            const [{ situations: [found] }] = JSON.parse(result.out).ontologies;
            expect(found.construction).toBe('constructed');
            expect(found.state.match(/^    individual /gm)).toHaveLength(22);
            expect(readFileSync(join(root, 'WitnessFinal.state'), 'utf8')).toBe(found.state);
            expect(JSON.parse((await tonto(root, ...args)).out).ontologies[0].situations[0].state).toBe(found.state);
            const evaluated = await new TontoSession({ workspace: root }).evaluateState({ file: join(root, 'WitnessFinal.state'),
                queries: ['#SemiFinal.instances = 2', '#PlayerParticipation.instances = 9', '#Person.instances = 9'] });
            expect(evaluated).toMatchObject({ diagnostics: [], expected: [], tested: 1 });
            expect(evaluated.answers.map(a => a.result)).toEqual(['true', 'true', 'true']);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    test('allows extra participations to reuse a person within a match', async () => {
        const files = { ...football };
        files['events.tonto'] = files['events.tonto'].replace('[2..*] (const playerParticipation)', '[4..*] (const playerParticipation)');
        const root = folder(files), session = new TontoSession({ workspace: root });
        const report = await session.examples([join(root, 'events.tonto')], { construct: true, where: ['some Final.instances'] });
        const [found] = report.ontologies[0].situations!;
        expect(found.construction).toBe('constructed');
        const read = await session.evaluateState({ source: found.state!, queries: ['#PlayerParticipation.instances', '#Person.instances'] });
        expect(read.answers.map(a => a.result)).toEqual(['12', '9']);
    });

    test('shares a path intermediate and its terminal objects across owners', async () => {
        const root = folder({
            'model.tonto': `ontology sharing axioms rules
kind Site { [1] -- [2] (owners) Owner }
kind Owner { [*] -- [0..1] (pool) Pool }
kind Pool { [1] -- [1..*] (items) Item }
kind Item
`,
            'rules.axioms': 'axioms rules of sharing\ninvariant enough: all o: Owner | #o.pool.items >= 3'
        }), session = new TontoSession({ workspace: root });
        const report = await session.examples([join(root, 'model.tonto')], { construct: true, where: ['some Site.instances'] });
        const [found] = report.ontologies[0].situations!;
        expect(found.construction).toBe('constructed');
        const read = await session.evaluateState({ source: found.state!, queries: ['#Owner.instances', '#Pool.instances', '#Item.instances'] });
        expect(read.answers.map(a => a.result)).toEqual(['2', '1', '3']);
    });

    test('keeps a tuple unique while allowing its account to be shared', async () => {
        const root = folder({
            'model.tonto': `ontology sharing axioms rules
kind Account { (account) [1] -- [2] (enrollments) Enrollment }
kind Enrollment { [*] -- [1] (plan) Plan }
kind Plan
`,
            'rules.axioms': 'axioms rules of sharing\ncontext Enrollment { invariant noDuplicate: unique account, plan }'
        }), session = new TontoSession({ workspace: root });
        const report = await session.examples([join(root, 'model.tonto')], { construct: true, where: ['some Account.instances'] });
        const [found] = report.ontologies[0].situations!;
        expect(found.construction).toBe('constructed');
        const read = await session.evaluateState({ source: found.state!, queries: ['#Account.instances', '#Plan.instances'] });
        expect(read.answers.map(a => a.result)).toEqual(['1', '2']);
    });

    test('makes optional member targets actual facts', async () => {
        const root = folder({ 'model.tonto': `ontology sample
kind Person { nickname: string [0..1] }
kind Book
relation Person [*] -- reads -- [*] Book
` }), session = new TontoSession({ workspace: root });
        for (const formula of ['some p: Person | some p.nickname', 'some p: Person, b: Book | reads(p, b)']) {
            const found = await session.examples([join(root, 'model.tonto')], { construct: true, where: [formula] });
            expect(found.ontologies[0].situations![0]).toMatchObject({ construction: 'constructed', state: expect.stringContaining(formula) });
        }
    });

    test.each([
        ['classification', 'club', ['MathematicsClub']],
        ['divisions', 'divisions', ['AdministrativeDivision', 'AdministrativeLevel', 'ItalianMunicipality', 'USCounty']],
        ['exchange', 'exchange', ['AgreementPartner', 'Claim', 'EconomicAgreement']],
        ['fleet', 'fleet', ['Bicycle', 'BikeStyle', 'Borrower', 'Loan']],
        ['relay', 'relay', ['FourRunnerRelay', 'RelayRunner']],
        ['settlement', 'examinations', ['ApprovedExaminationFormat', 'Examination']],
        ['structures', 'graphs', ['Isomorphism']],
        ['structures', 'orders', ['Lattice']],
        ['structures', 'sets', ['Numeral']],
        ['structures', 'trees', ['Leaf', 'RootedTree']],
        ['surgery', 'surgery', ['Supervision']],
        ['transport', 'transport', ['VehicleCategory']]
    ] as const)('constructs witnesses in documentation ontology %s/%s', async (directory, model, types) => {
        const source = resolve(import.meta.dirname, '../../..', 'docs/examples', directory);
        const workspace = folder(Object.fromEntries(readdirSync(source).filter(file => /\.(tonto|axioms)$/.test(file))
            .map(file => [file, readFileSync(join(source, file), 'utf8')])));
        const session = new TontoSession({ workspace });
        for (const name of types) {
            const where = `some ${name}.instances`;
            const result = await session.examples([join(workspace, `${model}.tonto`)], { construct: true, where: [where], seconds: 2 });
            const found = result.ontologies[0]?.situations?.[0];
            expect(found?.construction, `${name}: ${found?.message ?? result.diagnostics.map(d => d.message).join(' ')}`).toBe('constructed');
        }
    });

    test('tries a different subtype after evaluation rejects the first draft', async () => {
        const root = folder({
            'model.tonto': `ontology sample axioms rules
kind Entry
subkind RankedEntry specializes Entry { rank: number }
subkind UnrankedEntry specializes Entry
disjoint complete genset rankings { general Entry specifics RankedEntry, UnrankedEntry }
`,
            'rules.axioms': 'axioms rules of sample\ncontext RankedEntry { invariant high: rank > 10 }'
        }), session = new TontoSession({ workspace: root });
        const result = await session.examples([join(root, 'model.tonto')], { construct: true, where: ['some Entry.instances'] });
        expect(result.ontologies[0].situations![0]).toMatchObject({ construction: 'constructed', state: expect.stringContaining(': UnrankedEntry') });
    });

    test('reports unsupported goals, evaluator rejections and size limits without writing a state', async () => {
        const root = folder({
            'model.tonto': `ontology sample axioms rules
kind Person { score: number }
kind Batch { [0..1] -- [257] (items) Item }
kind Item
`,
            'rules.axioms': 'axioms rules of sample\ncontext Person { invariant enough: score > 10 }'
        });
        for (const [formula, status] of [['no Person.instances', 'unsupported'], ['some Person.instances', 'stalled'], ['some Batch.instances', 'budget-exceeded']]) {
            const report = await tonto(root, 'examples', join(root, 'model.tonto'), '--construct', `--where=${formula}`, '--write', '--json');
            expect(report.code, report.err).toBe(1);
            const [{ situations: [found] }] = JSON.parse(report.out).ontologies;
            expect(found).toMatchObject({ verdict: 'undecided', construction: status });
            expect(found.state).toBeUndefined();
        }
        expect(readdirSync(root).sort()).toEqual(['model.tonto', 'rules.axioms']);
        expect((await tonto(root, 'examples', 'model.tonto', '--construct')).code).toBe(2);
    });
});

const rules = `axioms rules of lending
definition: Borrower iff some loans
context Loan {
    definition: total = (fee else 0) + days
    invariant feeOnReturn: some fee implies returned = true
}
`;

describe.runIf(isInstalled)('the examples', () => {
    test('satisfy every axiom, and break one and nothing else', async () => {
        const root = folder({ 'lending.tonto': lending, 'rules.axioms': rules }), { code, out, err } = await tonto(root, 'examples', join(root, 'lending.tonto'), '--write');
        expect(code).toBe(0);
        expect(err.trim().split('\n')).toEqual(['BorrowerExample', 'LoanTotalExample', 'FeeOnReturnHolds', 'FeeOnReturnFails'].map(name => `wrote ${name}.state`));
        expect(out).toMatch(/^Scope: standalone states\.\nrules\.axioms:2:13 {2}Borrower\n {4}Example:\n {8}state BorrowerExample of lending \{\n/);
        expect(out).toMatch(/\n {12}expect: Borrower\.instances = \{borrower1\}\n {8}\}\n/);
        expect(out).toMatch(/\n {12}expect: loan1\.total = -?\d+\n {8}\}\n/);
        // The situation is told once, and then the change.
        expect(out).toMatch(/\n {4}Forbidden with loan1\.returned = false instead of true: feeOnReturn fails for loan1, where fee = -?\d+ and returned = false\.$/m);
        expect(out).not.toContain('FeeOnReturnFails');
        expect(readFileSync(join(root, 'FeeOnReturnHolds.state'), 'utf8')).toContain('expect: some l: Loan | some l.fee\n');
        expect(readFileSync(join(root, 'FeeOnReturnFails.state'), 'utf8')).toContain('expect violation of feeOnReturn\n');
        // Each of them is a test that later checks run. What is there already can have been changed since, so it stays.
        expect(await tonto(root, 'check', root)).toMatchObject({ code: 0 });
        writeFileSync(join(root, 'FeeOnReturnFails.state'), 'state Mine of lending {}');
        expect(await tonto(root, 'examples', join(root, 'rules.axioms'), '--axiom=feeOnReturn', '--write')).toMatchObject({ code: 0, err: expect.stringContaining('FeeOnReturnFails.state is there already') });
        expect(readFileSync(join(root, 'FeeOnReturnFails.state'), 'utf8')).toBe('state Mine of lending {}');
    });

    test('quote an axiom that has no name', async () => {
        const root = folder({ 'lending.tonto': lending, 'rules.axioms': rules.replace(' feeOnReturn', '') });
        expect(await tonto(root, 'examples', join(root, 'rules.axioms'), '--write')).toMatchObject({ code: 0 });
        expect(readFileSync(join(root, 'Line5Fails.state'), 'utf8')).toContain('expect violation of "some fee implies returned = true"\n');
        expect(await tonto(root, 'check', root)).toMatchObject({ code: 0 });
    });

    test('are shown without the links that no fact can state, with the ends to name', async () => {
        const matches = (tournament: string, more = 'relation Match [*] -- [0..1] Tournament') => `ontology football axioms rules
event Tournament { @structural (const${tournament}) [1] <>-- [1..*] (const) Match }
event Match
kind Person
role Player specializes Person
@participation relation Person (const) [0..*] -- playedIn -- [0..*] (addOnly) Match
${more}
`, axioms = `axioms rules of football
invariant onlyPlayers: all p: Person, m: Match | playedIn(p, m) implies Player(p)
conjecture somebody: all m: Match | some p: Person | playedIn(p, m)
`;
        const root = folder({ 'football.tonto': matches(''), 'rules.axioms': axioms }), { code, out, err } = await tonto(root, 'examples', root, '--write');
        expect(code).toBe(1);
        expect(out).toMatch(/onlyPlayers\n {4}Allowed:\n {8}\/\/ The ontology requires these links too, and no fact can state them until it names an end of each:\n {8}\/\/ {5}match1 requires \[1\] Tournament\. Name the end at Tournament\.\n {8}state OnlyPlayersHolds of football \{/);
        expect(out).toMatch(/\n {12}playedIn\(player1, match1\)\n/);
        expect(out).toMatch(/\n {4}Forbidden with player1 as an instance of Person instead of Player: onlyPlayers fails/);
        // What lacks something is an error in every check, so it is no test.
        expect(err.trim().split('\n')).toEqual(['OnlyPlayersHolds', 'OnlyPlayersFails'].map(name => `${name} was not saved, since every check would report what it lacks`));
        expect(readdirSync(root).filter(name => name.endsWith('.state'))).toEqual([]);

        const { ontologies: [{ examples: [example] = [] }] } = await new TontoSession({ workspace: root }).examples([root]), view = viewOf(example, [], { display: file => file, seconds: 10 });
        expect(view.tests).toEqual([]);
        expect(view.saveNotes).toEqual(['allowed', 'forbidden'].map(side => `The ${side} state requires links whose association ends need names. See the example for the ends to name.`));
        for (const text of [view.allowed, view.forbidden]) expect(text).toContain('//     match1 requires [1] Tournament.');
        expect(await tonto(root, 'prove', root)).toMatchObject({ code: 1, out: expect.stringMatching(/refuted {2}somebody\n[^]*match1 requires \[1\] Tournament\.[^]*state SomebodyFails of football \{/) });

        // One end at a type goes by that, unless the author has named the opposite end or the relation.
        const byType = folder({ 'football.tonto': matches('', ''), 'rules.axioms': axioms.replace(/conjecture.*\n/, '') }), saved = await tonto(byType, 'examples', byType, '--write');
        expect(saved).toMatchObject({ code: 0, err: 'wrote OnlyPlayersHolds.state\nwrote OnlyPlayersFails.state\n' });
        expect(saved.out).toMatch(/\btournament = tournament1\b/);
        expect(await tonto(byType, 'check', byType)).toMatchObject({ code: 0 });

        // With a name, everything can be written.
        const named = folder({ 'football.tonto': matches(' tournament'), 'rules.axioms': axioms.replace(/conjecture.*\n/, '') }), all = await tonto(named, 'examples', named, '--write');
        expect(all).toMatchObject({ code: 0, err: 'wrote OnlyPlayersHolds.state\nwrote OnlyPlayersFails.state\n' });
        expect(all.out).not.toContain('no fact can state');
        expect(await tonto(named, 'check', named)).toMatchObject({ code: 0 });
    });

    test('are missing where an axiom says nothing, follows from the others or leaves nothing to show', async () => {
        const root = folder({ 'lending.tonto': lending, 'rules.axioms': `axioms rules of lending
definition: Borrower iff some loans and age < 0
invariant grown: all p: Person | p.age > 17
invariant alive: all p: Person | p.age > 0
invariant young: all p: Person | p.age < 0 implies p.limit = 1
` });
        // That there is none is a proof, which is slow on a computer that is busy with other tests.
        const { code, out } = await tonto(root, 'examples', root, '--time=30');
        expect(code).toBe(1);
        expect(out).toMatch(/Borrower\n {4}There can be no instance of Borrower, so there is nothing to show\.\n {4}Excluded by the definition of Borrower \(line 2\), the invariant (grown \(line 3\)|alive \(line 4\)) and [^\n]* together\.\n/);
        expect(out).toMatch(/alive\n {4}Allowed:\n[^]*?\n {4}It forbids nothing that the invariant grown \(line 3\) does not forbid already\./);
        expect(out).toMatch(/young\n {4}No state that satisfies the axioms meets its condition\. Excluded by [^\n]*the invariant/);
        const contradictory = folder({ 'lending.tonto': lending, 'rules.axioms': 'axioms rules of lending\ninvariant a: some Person.instances\ninvariant b: no Person.instances' });
        expect(await tonto(contradictory, 'examples', contradictory)).toMatchObject({ code: 1, out: expect.stringMatching(/^Scope: standalone states\.\nThe axioms of lending contradict each other/) });
    });

    test('explains why only the allowed state can be saved', async () => {
        const root = folder({ 'club.tonto': 'ontology club axioms rules\nkind Member\n', 'rules.axioms': 'axioms rules of club\ninvariant two: #Member.instances <= 2\ninvariant three: #Member.instances <= 3\n' });
        const { ontologies: [{ examples: [example] = [], conflicts }] } = await new TontoSession({ workspace: root }).examples([root], { names: ['three'] });
        const view = viewOf(example, conflicts, { display: file => file, seconds: 10 });
        expect(view.tests).toEqual([expect.stringContaining('state ThreeHolds of club')]);
        expect(view.saveNotes).toEqual([expect.stringContaining('It forbids nothing that the invariant two')]);
    });

    test('are explained once where axioms leave a type without any instance', async () => {
        const root = folder({ 'lending.tonto': lending, 'rules.axioms': `axioms rules of lending
context Loan {
    invariant long: days > 30
    invariant short: days < 20
    invariant paid: some fee
}
` }), { out } = await tonto(root, 'examples', root, '--time=30');
        // That a state breaks one of them says nothing about what is wrong.
        expect(out).toBe(`Scope: standalone states.
rules.axioms:3:5  Loan.long
    There can be no instance of Loan, so there is nothing to show.
    Excluded by the invariant long (line 3), the invariant short (line 4) and the multiplicity [1] of Loan.days (lending.tonto:10) together.
    If either of the two axioms is left out, there can be an instance of Loan.

rules.axioms:4:5  Loan.short
    There can be no instance of Loan, as above.

rules.axioms:5:5  Loan.paid
    There can be no instance of Loan, as above.
`);
    });

    test('are found for a formula, or for what a name stands for', async () => {
        const root = folder({ 'lending.tonto': lending, 'rules.axioms': rules }), found = await tonto(root, 'examples', root, '--time=30', '--where=some l: Loan | l.total > 100 and some l.fee', '--where=some l: Loan | some l.fee and l.returned = false');
        expect(found.code).toBe(1);
        expect(found.out).toMatch(/^Scope: standalone states\.\nquery 1 {2}some l: Loan \| l\.total > 100 and some l\.fee\n {4}This state makes it true:\n {8}state Example of lending \{/);
        expect(found.out).toContain('expect: some l: Loan | l.total > 100 and some l.fee\n');
        expect(found.out).toMatch(/query 2 {2}[^\n]+\n {4}No state that satisfies the axioms makes it true\. Excluded by the invariant feeOnReturn \(rules\.axioms:5\)/);
        expect((await tonto(root, 'examples', root, '--axiom=Borrower', '--axiom=total')).out.match(/^\S+ {2}\S+$/gm)).toEqual(['rules.axioms:2:13  Borrower', 'rules.axioms:4:17  Loan.total']);
        expect(await tonto(root, 'examples', root, '--axiom=missing')).toMatchObject({ code: 2, err: 'tonto: No axiom is named missing. The names are Loan.feeOnReturn, Borrower, Loan.total.\n' });
        expect(await tonto(root, 'examples', root, '--where=Loan.instances')).toMatchObject({ code: 2, err: expect.stringContaining('A state makes a formula true, and Loan.instances gives values.') });
        expect(await tonto(root, 'examples', '--axiom')).toMatchObject({ code: 2, err: expect.stringMatching(/^Usage: tonto examples /) });
    });

    test('can introduce a type, as a counterexample can', async () => {
        const files = { 'cycling.tonto': 'ontology cycling axioms loads\nkind Bicycle { load: number }\ntype BicycleModel { maximumLoad: const number }\n@instantiation relation Bicycle [*] -- hasModel -- [1] (model) BicycleModel\n',
            'loads.axioms': 'axioms loads of cycling\ncontext Bicycle { invariant withinLimit: load <= model.maximumLoad }\nconjecture light: all b: Bicycle | b.load < 100\n' };
        const root = folder(files), { ontologies: [{ examples: [example] = [] }] } = await new TontoSession({ workspace: root }).examples([root]);
        expect(example).toMatchObject({ name: 'Bicycle.withinLimit', satisfied: { verdict: 'found' }, broken: { verdict: 'found' } });
        for (const state of [example.satisfied.state, example.broken!.state]) expect(state).toMatch(/subkind BicycleModel1 \(: BicycleModel\) specializes Bicycle\n {4}BicycleModel1\.maximumLoad = \d+\n {4}individual bicycle1: BicycleModel1 \{\n {8}load = \d+/);
        expect((await tonto(root, 'prove', root)).out).toMatch(/refuted {2}light\n {4}The axioms admit a state in which it is false:\n {8}state LightFails of cycling \{\n {12}subkind BicycleModel1/);
    });

    test('are found where the smallest state has many individuals', async () => {
        const root = folder(football), session = new TontoSession({ workspace: root });
        const { ontologies: [{ examples = [] }] } = await session.examples([root], { seconds: 30 });
        expect(examples.flatMap(({ name, satisfied, broken }) => satisfied.state && broken?.state ? [] : [name])).toEqual([]);
        expect(examples).toHaveLength(5);
        // Three matches of one tournament, each with three players who play in no other. On a busy computer there can be no time to leave out the rest.
        expect(examples[0].satisfied.state!.match(/^ *individual /gm)!.length).toBeGreaterThanOrEqual(22);
        // Whether each type is possible has less time, and takes a state of the same size.
        const { ontologies: [{ impossible, undecided }] } = await session.prove([root], { seconds: 30 });
        expect([...impossible ?? [], ...undecided ?? []]).toEqual([]);
    }, 60_000);

    test('are there for every axiom of the patterns', async () => {
        const missing = await Promise.all(AXIOM_PATTERNS.map(async pattern => {
            const root = folder(Object.fromEntries(axiomPatternFiles(pattern).map(({ file, text }) => [file, text]))), { ontologies: [{ examples = [] }] } = await new TontoSession({ workspace: root }).examples([root]);
            expect(examples.length, pattern.name).toBeGreaterThan(0);
            return examples.flatMap(({ name, satisfied, broken }) => [satisfied, ...broken ? [broken] : []].flatMap(shown => shown.state === undefined ? [`${name}: ${shown.verdict}`] : []));
        }));
        expect(missing.flat()).toEqual([]);
    });

    test('are what the tool for agents answers, as states to save', async () => {
        const root = folder({ 'lending.tonto': lending, 'rules.axioms': rules }), session = new TontoSession({ workspace: root });
        const host: ToolHost = { antiPatterns: false, version: '0', session: () => session, sessionWith: () => session, workspaceRoot: () => root, display: file => relative(root, file),
            files(paths) { if (!paths) throw new ToolError('Give paths.'); return paths.map(path => resolve(root, path)); } };
        const { text, data } = await runTool('tonto_examples', { paths: ['lending.tonto'], names: ['feeOnReturn'] }, host);
        expect(text).toMatch(/^Scope: standalone states\.\nrules\.axioms:5:5 {2}Loan\.feeOnReturn\n {4}Allowed:\n {8}state FeeOnReturnHolds of lending \{[^]*\n {4}Forbidden with loan1\.returned = false instead of true: /);
        expect(data).toMatchObject({ scope: 'standalone', ontologies: [{ scope: 'standalone', examples: [{ name: 'Loan.feeOnReturn', kind: 'invariant', line: 5, column: 5, change: 'with loan1.returned = false instead of true', satisfied: { verdict: 'found' }, broken: { verdict: 'found', message: expect.stringMatching(/^feeOnReturn fails for loan1, where /), state: expect.stringContaining('expect violation of feeOnReturn') } }] }] });
        // An answer about many axioms names those that it leaves out.
        writeFileSync(join(root, 'rules.axioms'), `axioms rules of lending\n${Array.from({ length: 14 }, (_, i) => `invariant n${i}: all p: Person | p.age > ${i}\n`).join('')}`);
        const many = await runTool('tonto_examples', { paths: ['rules.axioms'] }, host);
        expect(many.text).toMatch(/\n\nNot shown here, and to be asked for by names: n12, n13\.$/);
        expect(await runTool('tonto_examples', { paths: ['rules.axioms'], names: ['n99'] }, host)).toMatchObject({ isError: true, text: expect.stringMatching(/^No axiom is named n99\. The names are n0, /) });
        expect(readdirSync(root).filter(name => name.endsWith('.state'))).toEqual([]);
    });
});
