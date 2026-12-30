import { spawn, spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { fractionOf } from '../src/state/numbers.js';
import { evaluateState, resolveAxioms, type StateRequest } from '../src/state/evaluate.js';
import { translate } from '../src/translations.js';
import { CLASSIFICATIONS, TRANSLATED_STATES } from './translations.fixture.js';

const vampire = process.env.VAMPIRE ?? 'vampire', eprover = process.env.EPROVER ?? 'eprover';
const isInstalled = (program: string) => spawnSync(program, ['--version']).status === 0;

async function problem(request: Omit<StateRequest, 'state'> & { state?: string }) {
    const { found, theory } = await resolveAxioms(request as StateRequest);
    expect(found.diagnostics).toEqual([]);
    return translate(theory!, 'tptp', 'shop.p', 'shop.tonto');
}

/** What a prover says of a problem. */
async function status(program: string, args: readonly string[], text: string): Promise<string> {
    const process = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    for (const stream of [process.stdout, process.stderr]) stream.on('data', data => { out += String(data); });
    process.stdin.end(text);
    await new Promise(resolve => process.on('close', resolve));
    return /SZS status (\w+)/.exec(out)?.[1] ?? out;
}

const prove = (text: string, seconds = 40) => status(vampire, ['--mode', 'casc', '--cores', '2', '-t', String(seconds)], text);
/** A problem with another question in place of its own. */
const asking = (text: string, goal: string) => `${text.replace(/tff\(goal, conjecture,[^]*$/, '')}\ntff(asked, conjecture, ${goal}).\n`;

const library = {
    ontology: `ontology library
kind Person { age: number name: string [0..1] }
phase Adult specializes Person
phase Child specializes Person
disjoint complete genset ages { general Person specifics Adult, Child }
role Borrower specializes Person
kind Book
relator Loan {
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation [*] -- [1..*] (const books) Book
    fee: number
    tax: number [0..1]
    total: number
}
kind Unit { @componenthood (parent) [0..1] <>-- [*] (parts) Unit rank: number }`,
    axioms: `axioms rules of library
definition: Adult iff age >= 18
definition: Child iff not (age >= 18)
definition: Borrower iff some loans
context Loan {
    definition: total = fee + (tax else 0)
    invariant grownUp: borrower.age >= 12
}
context Person { invariant trusted: #loans >= 3 implies self in Adult.instances }
context Unit { invariant ranked: some parent implies parent.rank > rank }`
};

describe.runIf(isInstalled(vampire)).concurrent('a TPTP problem', () => {
    test.each(TRANSLATED_STATES)('of a state agrees with the evaluator: $name', async request => {
        const expected = await evaluateState(request), { text, warnings } = await problem({ ...request, queries: request.queries.filter(q => !/ (in|and|subsets|disjoint) |[<>]/.test(q)) });
        expect(warnings).toEqual([]);
        const conditions = [...text.matchAll(/^% ([a-z-]+): .*\ntff\(\w+, axiom,\s+\((\w+) <=> /gm)].map(([, code, name]) => ({ code, name }));
        const failed = new Set([...expected.diagnostics.map(d => d.code), ...request.also ?? []]), named = (codes: (code: string) => boolean) => conditions.filter(c => codes(c.code)).map(c => c.name).join(' & ');
        const goals = [named(code => !failed.has(code)), ...[...failed].map(code => `~ (${named(own => own === code)})`)];
        let k = 0;
        for (const { query, result } of expected.answers) {
            if (/ (in|and|subsets|disjoint) |[<>]/.test(query)) continue;
            const predicate = `answer_${++k}`, [, sort] = new RegExp(`type, ${predicate}: (\\S+) > `).exec(text)!;
            const names = new Map([...text.matchAll(/^tff\(\w+, type, (\w+): (\S+)\)\.(?: % (.*))?$/gm)].filter(([, , own]) => own === sort).map(([, name, , original = name]) => [original.replace(/^the type /, ''), name]));
            const values = (result.startsWith('{') ? result.slice(1, -1).split(', ').filter(Boolean) : [result]).map(value => sort === '$rat' ? fractionOf(value).join('/') : names.get(/^"|^\w+ "/.test(value) ? /"(.*)"$/.exec(value)![1] : value)!);
            expect(values).not.toContain(undefined);
            goals.push(`! [X: ${sort}]: (${predicate}(X) <=> ${values.length ? `(${values.map(value => `X = ${value}`).join(' | ')})` : '$false'})`);
        }
        // A prover needs seconds for all of them together, and hardly any time for each.
        for (const goal of goals.filter(Boolean)) expect([goal, await prove(asking(text, goal))]).toEqual([goal, 'Theorem']);
    }, 60_000);

    test.each([
        ['a definition', 'all l: Loan | Borrower(l.borrower)'],
        ['a definition read the other way', 'all p: Person | some p.loans implies Borrower(p)'],
        ['a partition', 'all p: Person | p.age < 18 iff Child(p)'],
        ['a sum', 'all l: Loan | l.fee = 8 and l.total = 11 implies l.tax = 3'],
        ['an optional value that is absent', 'all l: Loan | no l.tax implies l.total = l.fee'],
        ['a bound', 'all p: Person | p.age < 18 implies #p.loans <= 2'],
        ['an acyclic part-whole relation', 'no u: Unit | u in u.parts'],
        ['a path', 'all u: Unit | all v in u.parent | all w in v.parent | w in u.parent+'],
        ['a path that ends', 'all u: Unit | some u.parent+ implies some u.parent']
    ])('of an ontology proves what follows from %s', async (_, query) => {
        const { text } = await problem({ ...library, queries: [query] });
        expect(await prove(text)).toBe('Theorem');
    }, 60_000);

    test('of an ontology shows that its axioms contradict one another, or that a type has no instance', async () => {
        const ontology = 'ontology shop\nkind Person { age: number }\nrole Reseller specializes Person\nrelator Sale {\n    @mediation (sales) [*] -- bindsSeller -- [1] (const seller) Person\n    @mediation (purchases) [*] -- bindsBuyer -- [1] (const buyer) Person\n}';
        const none = await problem({ ontology, axioms: 'definition: Reseller iff some sales and no sales' });
        expect(none.text).not.toContain('conjecture');
        expect(await prove(asking(none.text, '! [X: thing]: (~ reseller(X) & ~ (person(X) & sale(X)))'))).toBe('Theorem');
        const broken = await problem({ ontology, axioms: 'individual Ana instanceOf Person\ncontext Person { invariant young: age < 3 invariant old: age > 3 }' });
        expect(await prove(broken.text)).toBe('Unsatisfiable');
    }, 60_000);

    test('of an ontology leaves open what does not follow', async () => {
        const ontology = 'ontology work\nkind Person\nrole Worker specializes Person\nkind Company\nrelator Contract { @mediation (contracts) [*] -- [1] (const worker) Person @mediation [*] -- [1] (const company) Company }';
        const about = async (axioms: string, query: string) => prove((await problem({ ontology, axioms, queries: [query] })).text, 10);
        const ana = 'individual Ana instanceOf Person', hired = `${ana}\nindividual C instanceOf Contract { worker = Ana }`, definition = 'definition: Worker iff some contracts';
        expect(await Promise.all([about(hired, 'Worker(Ana)'), about(`${hired}\n${definition}`, 'Worker(Ana)'), about(`${ana}\n${definition}`, 'Worker(Ana)'), about(`${ana}\n${definition}`, 'not Worker(Ana)')]))
            .toEqual(['CounterSatisfiable', 'Theorem', 'CounterSatisfiable', 'CounterSatisfiable']);
    }, 60_000);
});

test.runIf(isInstalled(eprover))('a prover without arithmetic reads the problems that need none', async () => {
    const { text } = await problem({ ontology: 'ontology library\nkind Person\nrole Borrower specializes Person\nrelator Loan { @mediation (loans) [*] -- [1] (const borrower) Person }', axioms: 'definition: Borrower iff some loans', queries: ['all l: Loan | Borrower(l.borrower)'] });
    expect(await status(eprover, ['--auto', '-s', '--cpu-limit=20'], text)).toBe('Theorem');
}, 30_000);

test('a type is a predicate, a definition an equivalence and a condition an axiom with its code', async () => {
    const { text, information } = await problem({ ...library, queries: ['all l: Loan | Borrower(l.borrower)', 'Borrower.instances'] });
    for (const line of ['tff(borrower_decl, type, borrower: thing > $o). % Borrower', 'tff(person_nature, axiom, ! [Person: thing]: (person(Person) => functional_complexes(Person))).',
        '    ! [Borrower: thing]: (borrower(Borrower) <=> (person(Borrower) & ? [Loans: thing]: loan_borrower(Loans, Borrower)))).',
        '% invariant-violated: grownUp\ntff(grownUp, axiom,\n    ! [Loan: thing]: (loan(Loan) => ? [Age: $rat, Borrower: thing]: (loan_borrower(Loan, Borrower) & person_age(Borrower, Age) & $greatereq(Age, 12/1)))).',
        '% Borrower.instances\ntff(answer_2, axiom,', 'tff(goal, conjecture,\n    ! [L: thing]: (loan(L) => ? [Borrower: thing]: (loan_borrower(L, Borrower) & borrower(Borrower)))).']) expect(text).toContain(line);
    // Only a cycle is excluded, so which other paths there are makes no difference.
    expect(information).toEqual([]);
    const { information: paths } = await problem({ ...library, queries: ['all u: Unit | some u.parent+ implies some u.parent'] });
    expect(paths.map(d => d.code)).toEqual(['tptp-closures-approximated']);
});

test('a count is a function where no few variables can say it', async () => {
    const ontology = 'ontology fleet\nkind Person { bikeCount: number }\nkind Bike { (bikes) [*] -- belongsTo -- [0..1] (owner) Person }';
    const { text } = await problem({ ontology, axioms: 'context Person { definition: bikeCount = #bikes invariant few: #bikes <= 2 invariant many: #bikes < 40 }' });
    expect(text).toContain('BikeCount = $to_rat(number_of_bikes(Person))');
    expect(text).toMatch(/tff\(few, axiom,\s+! \[Person: thing\]: \(person\(Person\) => ! \[Bikes: thing, Bikes_2: thing, Bikes_3: thing\]/);
    expect(text).toContain('$less(number_of_bikes(Person), 40)');
    const state = 'state Monday of fleet { individual Ana instanceOf Person individual a instanceOf Bike { owner = Ana } individual b instanceOf Bike { owner = Ana } }';
    const { text: given } = await problem({ ontology, axioms: 'context Person { definition: bikeCount = #bikes }', state });
    expect(given).toContain('number_of_bikes(Person) = $sum(number_of_bikes_share(Person, a), number_of_bikes_share(Person, b))');
});

test('names keep apart what a prover would confuse', async () => {
    const { text } = await problem({ ontology: 'ontology shop\nkind Thing { text: string }\nkind Text\nenum Color { Red, red }', axioms: 'individual thing instanceOf Thing { text = "Text" }\nindividual Text2 instanceOf Text' });
    const names = [...text.matchAll(/^tff\((\w+), type, (\w+): /gm)];
    expect(new Set(names.map(([, , name]) => name)).size).toBe(names.length);
    expect(new Set([...text.matchAll(/^tff\((\w+),/gm)].map(([, name]) => name)).size).toBe([...text.matchAll(/^tff\(/gm)].length);
});

test.runIf(isInstalled(vampire))('enforces and checks the same joint classifications as standalone states', async () => {
    const { ontology, axioms, state } = CLASSIFICATIONS;
    const outside = '! [X: thing]: ((galaxy(X) | planetarySystem(X)) => ~ celestialBody(X))';
    const exported = await problem({ ontology, axioms }), given = await problem({ ontology, axioms, state });
    const overlap = await problem({
        ontology: `${ontology}\nsubkind CelestialGalaxy specializes Galaxy, CelestialBody`,
        axioms: 'individual G: CelestialGalaxy'
    });
    expect(await prove(asking(exported.text, outside), 10)).toBe('Theorem');
    expect(await prove(asking(overlap.text, 'galaxy(g) & celestialBody(g)'), 10)).toBe('Theorem');
    const [, condition] = /% missing-common-subtype: .*\ntff\(\w+, axiom,\s+\((\w+) <=> /.exec(given.text)!;
    expect(await prove(asking(given.text, `~ ${condition}`), 10)).toBe('Theorem');
    expect((await evaluateState(CLASSIFICATIONS)).diagnostics.map(d => d.code)).toEqual(['missing-common-subtype']);
}, 40_000);
