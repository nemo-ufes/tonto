import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TontoSession } from '../src/api.js';
import { AXIOM_PATTERNS, axiomPatternFiles } from '../src/cli/axiom-patterns.js';
import { run } from '../src/cli/index.js';
import { findVampire, nameOf, ProveError } from '../src/prove.js';
import { runTool, ToolError, type ToolHost } from '../src/tools.js';
import { canonicalRealPath } from '../src/utils/paths.js';

/** The test of a real answer needs the prover, and that of what is made of an answer has one that a test wrote. */
const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;

function folder(files: Record<string, string>): string {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-prove-')));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    return root;
}

/** What the command line prints, and its exit status. */
async function tonto(...args: string[]): Promise<{ code: number; out: string; err: string }> {
    const said = { out: '', err: '' }, spies = ([['stdout', 'out'], ['stderr', 'err']] as const).map(([stream, to]) =>
        vi.spyOn(process[stream], 'write').mockImplementation(chunk => { said[to] += String(chunk); return true; }));
    try {
        return { code: await run(args), ...said };
    } finally {
        for (const spy of spies) spy.mockRestore();
    }
}

const host = (workspace: string): ToolHost => {
    const session = new TontoSession({ workspace });
    return {
        antiPatterns: false, version: '0', session: () => session, sessionWith: () => session, workspaceRoot: () => workspace, display: file => relative(workspace, file),
        files(paths) {
            if (!paths) throw new ToolError('Give either source or paths.');
            return paths.map(path => resolve(workspace, path));
        }
    };
};

/** The verdict for each claim about the files, with the reasons for a proof or for having none. */
async function verdicts(files: Record<string, string>, queries: string[] = [], seconds = 10): Promise<Record<string, unknown>> {
    const root = folder(files), { ontologies: [found], diagnostics } = await new TontoSession({ workspace: root }).prove([root], { queries, seconds });
    expect(diagnostics.map(d => d.message)).toEqual([]);
    const { claims, consistency } = found;
    expect(consistency).toBe('consistent');
    return Object.fromEntries(claims.map(({ name, verdict, uses, doubt, isIdle }) => [name, verdict === 'proved' ? [...uses.map(u => u.label), ...isIdle ? ['idle'] : []] : doubt ?? verdict]));
}

const shop = {
    'shop.tonto': `ontology shop axioms rules
kind Person { age: number }
role Customer specializes Person { spent: number }
kind Product { price: number }
relator Purchase {
    copies: number
    total: number
    paid: number [0..1]
    @mediation (purchases) [1..*] -- [1] (const buyer) Customer
    @mediation [*] -- [1] (const product) Product
}`,
    'rules.axioms': `axioms rules of shop
definition: Customer iff some purchases
context Customer { invariant adult: age >= 18 }
conjecture grown: all c: Customer | c.age > 17
conjecture onePurchase: all c: Customer | #c.purchases = 1`
};

afterEach(() => { vi.unstubAllEnvs(); });

test('a request for a temporal judgment is refused before looking for a prover', async () => {
    vi.stubEnv('VAMPIRE', '/nowhere/vampire');
    const root = folder(shop);
    for (const [command, tool] of [['prove', 'tonto_prove'], ['examples', 'tonto_examples'], ['alloy', 'tonto_translate']]) {
        expect(await tonto(command, root, '--scope=history')).toMatchObject({ code: 2, out: '', err: expect.stringContaining('Unsupported scope "history"') });
        expect(await runTool(tool, { paths: ['.'], scope: 'transition', ...command === 'alloy' && { format: command } }, host(root)))
            .toMatchObject({ isError: true, text: expect.stringContaining('Unsupported scope "transition"') });
    }
});

describe.runIf(isInstalled)('the prover', () => {
    test('proves what follows and refutes what does not', async () => {
        const root = folder(shop), report = `Scope: standalone states.
The axioms of shop are consistent, every type can have instances, and every relation and attribute can have values.
rules.axioms:4:1  proved  grown
    From the invariant adult (line 3).
rules.axioms:5:1  refuted  onePurchase
    The axioms admit a state in which it is false:
        state OnePurchaseFails of shop {
            individual customer1: Person {
                age = 18
                spent = 18
            }
            individual product1: Product {
                price = 18
            }
            individual purchase1: Purchase {
                buyer = customer1
                product = product1
                copies = 18
                total = 18
            }
            individual purchase2: Purchase {
                buyer = customer1
                product = product1
                copies = 18
                total = 18
            }
            expect violation of onePurchase
        }
1 proved, 1 refuted`;
        const at = (file: string) => join(root, file);
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        try {
            for (const paths of [[root], [at('shop.tonto')], [at('rules.axioms')]]) expect(await tonto('prove', ...paths)).toEqual({ code: 1, out: `${report}\n`, err: '' });
            expect(await tonto('prove', at('shop.tonto'), '--conjecture=grown')).toMatchObject({ code: 0, out: expect.stringMatching(/\n1 proved\n$/) });
            expect(await tonto('prove', at('shop.tonto'), '--query=some Purchase.instances implies some Customer.instances')).toMatchObject({
                code: 0, out: expect.stringMatching(/\nquery 1 {2}proved {2}some Purchase\.instances implies some Customer\.instances\n {4}From /)
            });
            expect(JSON.parse((await tonto('prove', at('shop.tonto'), '--json')).out)).toMatchObject({
                scope: 'standalone', diagnostics: [], ontologies: [{ scope: 'standalone', ontology: 'shop', file: at('shop.tonto'), consistency: 'consistent', conflicts: [], claims: [
                    { name: 'grown', file: at('rules.axioms'), line: 4, column: 1, verdict: 'proved', uses: [{ label: 'the invariant adult', file: at('rules.axioms'), line: 3 }] },
                    { name: 'onePurchase', verdict: 'refuted', uses: [], state: expect.stringContaining('state OnePurchaseFails of shop {') }
                ], undecided: [] }]
            });
            // A query is about itself, and not about the ontology.
            const query = await tonto('prove', at('shop.tonto'), '--query=all c: Customer | c.age > 18');
            expect(query).toMatchObject({ code: 1, out: expect.stringMatching(/^Scope: standalone states\.\nThe axioms of shop are consistent\.\nquery 1 {2}refuted {2}all c: Customer \| c\.age > 18\n[^\n]*\n {8}\/\/ False here: all c: Customer \| c\.age > 18\n {8}state Counterexample of shop \{/) });
            expect(query.out).not.toContain('expect');
        } finally {
            vi.mocked(process.cwd).mockRestore();
        }
        expect(await runTool('tonto_prove', { paths: ['.'] }, host(root))).toMatchObject({ text: report, data: { scope: 'standalone', ontologies: [{ scope: 'standalone', ontology: 'shop' }] } });
    });

    test('knows the literals and values that are instances of a class', async () => {
        const root = folder({ 'school.tonto': `ontology school axioms rules
abstractum Grade
subkind PassingGrade specializes Grade
enum LetterGrade specializes Grade { A, F }
datatype PointGrade specializes Grade { points: const number }
kind Exam { (exams) [*] -- gradedWith -- [0..1] (grade) Grade }`, 'rules.axioms': `axioms rules of school
conjecture listed: #LetterGrade.instances = 2
conjecture same: all g, h in Exam.instances.grade | PointGrade(g) and PointGrade(h) and g.points = h.points implies g = h
context Exam { conjecture strict: all g in grade[PointGrade] | not PassingGrade(g) }` }), { out } = await tonto('prove', root);
        for (const name of ['listed', 'same']) expect(out).toContain(`proved  ${name}\n`);
        // A state writes the value, and says of it what the conjecture denies.
        expect(out).toMatch(/refuted {2}Exam\.strict\n[^]*PassingGrade\(PointGrade \{ points = \d+ \}\)\n[^]*grade = PointGrade \{ points = \d+ \}/);
    });

    test('knows that a fact which holds in every state gives all the values that there are', async () => {
        const numbers = (rest: string) => ({
            'numbers.tonto': 'ontology numbers axioms facts\nabstractum Number {\n    marks: const number [*]\n    (const previous) [0..1] -- precedes -- [0..1] (const next) Number\n}',
            'facts.axioms': `axioms facts of numbers\nindividual zero: Number { marks = {1, 2} }\nindividual big: Number\nno zero.previous\nno big.marks\n${rest}`
        });
        expect(await verdicts(numbers('conjecture first: no zero.previous\nconjecture two: #zero.marks = 2\nconjecture none: no big.marks\nconjecture last: no big.previous')))
            .toEqual({ first: ['the facts about zero'], two: ['the facts about zero'], none: ['the facts about big'], last: 'refuted' });
    }, 60_000);

    test('reads an attribute that a more specific type declares again as the inherited one', async () => {
        expect(await verdicts({ 'sky.tonto': `ontology sky axioms rules
datatype Name { text: const string }
datatype CatalogName specializes Name { catalog: const string }
category Body of functional-complexes { id: string [0..1]  name: Name [0..1] }
category Identified specializes Body { id: string }
kind Star specializes Identified { name: CatalogName }
kind Rock specializes Body`, 'rules.axioms': `axioms rules of sky
context Body { invariant: unique id }
conjecture key: all x: Identified, y: Identified | x.id = y.id implies x = y
conjecture everyStar: all s: Star | some s.id and some s.name.catalog
conjecture everyBody: all b: Body | some b.id
independence nameless: some r: Rock | no r.name` })).toEqual({
            key: ['the invariant "unique id"'], everyBody: 'refuted', nameless: 'independent',
            everyStar: expect.arrayContaining(['the multiplicity [1] of Identified.id', 'the type CatalogName of Star.name'])
        });
    });

    test('names the package file in which each declaration of a proof is', async () => {
        const root = folder({
            'shop.tonto': 'ontology shop bundles\n    people from <people.tonto>\n    sales from <sales.tonto>\naxioms rules',
            'people.tonto': 'package people in shop\n\nkind Person { age: number }',
            'sales.tonto': 'package sales in shop\nuse people\nkind Product\nrelator Purchase {\n    @mediation [*] -- [1] (const buyer) Person\n    @mediation [*] -- [1] (const product) Product\n}',
            'rules.axioms': 'axioms rules of shop\nconjecture bought: all p: Purchase | some p.buyer.age'
        });
        const { ontologies: [{ claims }] } = await new TontoSession({ workspace: root }).prove([join(root, 'people.tonto')]);
        expect(claims.map(c => [c.verdict, ...c.uses.map(u => `${u.label} ${relative(root, u.file!)}:${u.line}`)])).toEqual([
            ['proved', 'the multiplicity [1] of Person.age people.tonto:3', 'the multiplicity [1] of Purchase.buyer sales.tonto:5']]);
    });

    test('keeps kinds apart, and finds a small counterexample among many of them', async () => {
        const kinds = Array.from({ length: 60 }, (_, i) => `K${i}`), pairs = [[0, 1], [1, 2], [31, 32], [0, 59], [58, 59]];
        expect(await verdicts({
            'many.tonto': `ontology many axioms rules\ncategory Any of functional-complexes\n${kinds.map(k => `kind ${k} specializes Any`).join('\n')}`,
            'rules.axioms': `axioms rules of many\nconjecture few: #Any.instances <= 1\n${pairs.map(([a, b]) => `conjecture two${a}and${b}: some K${a}.instances and some K${b}.instances implies #Any.instances >= 2`).join('\n')}`
        })).toMatchObject({ few: 'refuted', ...Object.fromEntries(pairs.map(([a, b]) => [`two${a}and${b}`, expect.arrayContaining(['the rule that nothing has two ultimate sortals'])])) });
    });

    test('proves nothing from axioms that contradict each other', async () => {
        const root = folder({ 'shop.tonto': shop['shop.tonto'], 'rules.axioms': 'axioms rules of shop\ninvariant someone: some Person.instances\ninvariant nobody: no Person.instances\nconjecture rich: some Product.instances' });
        const { code, out } = await tonto('prove', root);
        expect(code).toBe(1);
        expect(out).toMatch(/^Scope: standalone states\.\nThe axioms of shop contradict each other, so everything would follow from them\. No state satisfies the invariant someone \([^)]*rules\.axioms:2\) and the invariant nobody \([^)]*rules\.axioms:3\)\.\nIf either of the two axioms is left out, the rest is consistent\.\n$/);
    });

    test('says what it cannot tell, and what says nothing', async () => {
        const people = `ontology people axioms rules
kind Person { age: number born: date weight: number }
relation Person [*] -- isChildOf -- [0..2] (parents) Person`;
        expect(await verdicts({ 'people.tonto': people, 'rules.axioms': `axioms rules of people
context Person { invariant older: all p in parents | p.age > age }
conjecture grandparents: all p: Person, q: Person | q in p.parents.parents implies q.age > p.age
conjecture adjacent: all p: Person | p.born > date "2026-01-01" implies p.born >= date "2026-01-02"
conjecture impossible: all p: Person | p.age > 3 and p.age < 2 implies some p.parents
conjecture calculated: all p: Person | p.weight * 2 = p.weight + p.weight
conjecture lighter: all p: Person | p.weight + 1 < p.age` }, [], 10)).toEqual({
            grandparents: ['the invariant older', 'the multiplicity [1] of Person.age'],
            adjacent: [],
            impossible: ['the multiplicity [1] of Person.age', 'idle'],
            calculated: ['the multiplicity [1] of Person.weight'],
            lighter: 'refuted'
        });
    });

    test('names the types that no state can have an instance of, and why', async () => {
        const root = folder({
            'club.tonto': `ontology club axioms rules
kind Person { age: number }
subkind Child specializes Person
role Member specializes Person
subkind Guest specializes Person
relator Membership {
    @mediation [1..*] -- [1] (const member) Member
    @mediation [*] -- [1..*] (const sponsors) Person
}`,
            'rules.axioms': `axioms rules of club
context Child { invariant young: age < 12 }
context Member { invariant grown: age >= 18 }
context Membership { invariant forChildren: Child(member) }
context Guest { invariant modest: age * 2 < 100 }`
        });
        const { code, out } = await tonto('prove', root, '--time=5');
        expect(code).toBe(1);
        // With amounts the search is not exact, so either of the two can come first, with a declaration more.
        const [scope, heading, entry, excluded, then, count] = out.replaceAll(`${relative(process.cwd(), root)}/`, '').replaceAll(`${root}/`, '').split('\n'), [first, other] = /impossible {2}Member$/.test(entry) ? ['Member', 'Membership'] : ['Membership', 'Member'];
        expect(scope).toBe('Scope: standalone states.');
        expect(heading).toBe(`The axioms of club are consistent only without an instance of ${first} or ${other}.`);
        expect(entry).toBe(`club.tonto:${{ Member: '4:6', Membership: '6:9' }[first]}  impossible  ${first}`);
        expect(excluded).toMatch(/^ {4}Excluded by the invariant young \(rules\.axioms:2\), the invariant grown \(rules\.axioms:3\), the invariant forChildren \(rules\.axioms:4\)(,| and) the multiplicity \[1\] of Person\.age \(line 2\).* together\.$/);
        expect([then, count]).toEqual([`    Then there can be no instance of ${other} either.`, '2 impossible types']);
        const { ontologies: [{ conflicts, undecided }] } = await new TontoSession({ workspace: root }).prove([root], { conjectures: [] });
        expect({ conflicts, undecided }).toEqual({ conflicts: [], undecided: undefined });
    });

    test('reduces a conflict to the axioms that it takes, and says which conjectures say nothing because of it', async () => {
        const files = {
            'astronomy.tonto': `ontology astronomy axioms rules
kind Galaxy {
    @componenthood [1] <>-- [2..*] (stars) Star
    @componenthood [1] <>-- [0..*] (systems) PlanetarySystem
}
kind PlanetarySystem {
    @componenthood [0..1] <>-- [1..*] (stars) Star
    @componenthood [1] <>-- [1..*] (planets) Planet
}
kind Star
kind Planet
subkind GasGiant specializes Planet
relation Planet [0..*] -- orbits -- [1..*] (orbitedStars) Star
kind Comet { length: number }`,
            'rules.axioms': `axioms rules of astronomy
context Galaxy {
    invariant within: systems.stars subsets stars
    invariant elsewhere: not systems.planets.orbitedStars subsets stars
}
context PlanetarySystem { invariant ownStars: planets.orbitedStars subsets stars }
invariant long: all c: Comet | c.length > 10
conjecture oneGalaxy: all g: GasGiant | one x: Galaxy | g in x.systems.planets
conjecture short: all c: Comet | c.length < 5 implies some Galaxy.instances
conjecture never: all c: Comet | c.length < 5 and c.length > 6 implies some Star.instances
conjecture tail: all c: Comet | c.length > 9`
        };
        const root = folder(files), session = new TontoSession({ workspace: root }), axioms = ['the invariant within', 'the invariant elsewhere', 'the invariant ownStars'];
        const { ontologies: [{ conflicts, claims }] } = await session.prove([root]), of = (name: string) => claims.find(c => c.name === name)!;
        const said = conflicts.map(({ uses, impossible, conjecture, cures }) => ({ axioms: uses.filter(u => u.isAxiom).map(u => u.label), types: impossible.flatMap(t => [t.name, ...t.below]).sort(), conjecture, cures: cures.map(c => c.label) }));
        expect(said).toEqual([
            { axioms, types: ['Galaxy', 'GasGiant', 'Planet', 'PlanetarySystem', 'Star'], conjecture: undefined, cures: axioms },
            { axioms: ['the invariant long'], types: [], conjecture: 'short', cures: ['the invariant long'] },
            { axioms: [], types: [], conjecture: 'never', cures: [] }
        ]);
        expect(claims.map(({ name, isIdle, missing }) => [name, !!isIdle, missing?.name])).toEqual([['oneGalaxy', true, 'GasGiant'], ['short', true, undefined], ['never', true, undefined], ['tail', false, undefined]]);
        expect(conflicts[of('oneGalaxy').conflict!].impossible.length).toBeGreaterThan(0);
        expect(conflicts[of('short').conflict!].conjecture).toBe('short');
        const { out } = await tonto('prove', root);
        expect(out).toContain('oneGalaxy\n    It says nothing, since no state can have an instance of GasGiant.\n');
        expect(out).toMatch(/short\n {4}It says nothing, since nothing can satisfy its condition\.\n {4}Excluded by the invariant long \(line 7\)[^\n]*\.\n {4}If the invariant long is left out, something can satisfy it\.\n/);
        expect(out).toMatch(/\n5 impossible types, 4 proved \(3 say nothing\)\n$/);
        // One conjecture on its own is explained too, without asking about every type.
        const alone = await tonto('prove', root, '--conjecture=oneGalaxy');
        expect(alone.out).toMatch(/^Scope: standalone states\.\nThe axioms of astronomy are consistent only without an instance of GasGiant\.\n[^\n]*impossible {2}GasGiant\n {4}Excluded by the invariant within \([^)]*\), the invariant elsewhere \([^)]*\), the invariant ownStars \([^)]*\)[^\n]*together\.\n {4}If any one of the 3 axioms is left out, there can be an instance of GasGiant\.\n/);
        expect(alone.out).toMatch(/\n1 impossible type, 1 proved \(which says nothing\)\n$/);
    });

    test('keeps apart what has nothing to do with each other, and finds what declarations exclude alone', async () => {
        const conflictsOf = async (files: Record<string, string>) => {
            const root = folder(files), { ontologies: [{ conflicts }] } = await new TontoSession({ workspace: root }).prove([root]);
            return conflicts.map(({ uses, impossible, cures }) => [impossible.flatMap(t => [t.name, ...t.below]).sort().join(), uses.map(u => u.label.replace('the invariant ', '')).join(), cures.length]).sort();
        };
        expect(await conflictsOf({
            'park.tonto': `ontology park axioms rules
kind Person
subkind Visitor specializes Person
subkind Guide specializes Person
kind Tree
relation Person -- planted -- [*] (trees) Tree
relation Person -- cut -- [*] (logs) Tree`,
            'rules.axioms': `axioms rules of park
context Visitor { invariant plants: some trees  invariant leaves: no trees }
context Guide { invariant cuts: some logs  invariant spares: no logs  invariant many: #trees > 2 }`
        })).toEqual([['Guide', 'cuts,spares', 2], ['Visitor', 'plants,leaves', 2]]);
    });

    test('says which of the conflicts a check reports by itself', async () => {
        const root = folder({
            'park.tonto': 'ontology park axioms rules\nkind Person\nkind Tree\nkind Bench',
            'rules.axioms': 'axioms rules of park\ninvariant deserted: no Person.instances\ninvariant bare: #Tree.instances < 1'
        });
        const { ontologies: [{ conflicts }] } = await new TontoSession({ workspace: root }).prove([root]);
        expect(conflicts.map(({ impossible: [{ name }], isReported = false }) => [name, isReported])).toEqual([['Person', true], ['Tree', false]]);
    });

    test('says once that whatever specializes an impossible type is impossible too', async () => {
        const root = folder({
            'zoo.tonto': 'ontology zoo axioms rules\nkind Animal { legs: number }\nsubkind Bird specializes Animal\nsubkind Penguin specializes Bird\nsubkind Snake specializes Animal',
            'rules.axioms': 'axioms rules of zoo\ninvariant two: all b: Bird | b.legs = 2\ninvariant four: all a: Animal | not Snake(a) implies a.legs = 4\ninvariant apart: no b: Bird | Snake(b)'
        });
        const { ontologies: [{ conflicts, undecided }] } = await new TontoSession({ workspace: root }).prove([root]);
        expect(conflicts).toMatchObject([{ impossible: [{ kind: 'type', name: 'Bird', line: 3, below: ['Penguin'] }], cures: [{ line: 2 }, { line: 3 }, { line: 4 }] }]);
        expect(undecided).toEqual([]);
        expect((await tonto('prove', root)).out).toContain('\n    Then there can be no instance of Penguin either.\n');
    });

    test('names the relations and attributes that can have no value, although every type can have instances', async () => {
        const root = folder({
            'club.tonto': `ontology club axioms rules
kind Person {
    age: number
    height: number [0..1]
    nickname: string [0..1]
    [0..*] -- hasFriend -- [0..*] (friends) Person
    [0..*] -- hasCloseFriend -- [0..*] (closeFriends subsets friends) Person
    [0..*] -- admires -- [0..*] Club
    [0..*] -- [1] (const home) Club
}
kind Club { [0..*] -- hasGuest -- [0..*] (guests) Person }`,
            'rules.axioms': `axioms rules of club
context Person {
    invariant older: all f in friends | f.age > age
    invariant tall: some height implies height > 300 and height < 200
    conjecture grown: all c in closeFriends | c.age > 3
    conjecture guest: all c in Club.instances | self in c.guests implies age > 3
}
invariant mutual: all p, q: Person | p in q.friends implies q in p.friends
invariant nobody: all p: Person, c: Club | Person.admires(p, c) implies p.age < 0 and p.age > 0`
        });
        const { code, out } = await tonto('prove', root, '--time=5', '--invariants'), said = out.replaceAll(`${relative(process.cwd(), root)}/`, '').replaceAll(`${root}/`, '');
        expect(code).toBe(1);
        expect(said).toMatch(/^Scope: standalone states\.\nThe axioms of club are consistent only without a value of (Person\.(height|admires|friends|closeFriends)(, | or )?){4}\.\n/);
        expect(said).toMatch(/club\.tonto:4:5 {2}impossible {2}Person\.height\n {4}Excluded by the invariant tall \(rules\.axioms:4\)/);
        expect(said).toMatch(/club\.tonto:8:15 {2}impossible {2}Person\.admires\n {4}Excluded by the invariant nobody \(rules\.axioms:9\)/);
        // What specializes it is impossible too, and is not reported apart from it.
        expect(said).toMatch(/club\.tonto:6:36 {2}impossible {2}Person\.friends\n {4}Excluded by the invariant older \(rules\.axioms:3\), the invariant mutual \(rules\.axioms:8\)[^\n]* together\.\n {4}Then there can be no value of Person\.closeFriends either\.\n {4}If either of the two axioms is left out, there can be a value of Person\.friends\.\n/);
        expect(said).toContain('Person.grown\n    It says nothing, since no state can have a value of Person.closeFriends.\n');
        // The invariants follow only because of what is impossible, which is reported already.
        expect(said).toMatch(/\n3 impossible relations, 1 impossible attribute, 1 proved \(which says nothing\), 1 refuted\n$/);
    });

    test('says that a relation has no value because of a type that it needs', async () => {
        const root = folder({
            'club.tonto': 'ontology club axioms rules\nkind Person { [0..*] -- joins -- [0..*] (clubs) Club }\nkind Club { size: number }',
            'rules.axioms': 'axioms rules of club\ninvariant big: all c: Club | c.size > 9 and c.size < 3\nconjecture few: all p: Person, c in p.clubs | c.size > 3'
        });
        const { ontologies: [{ conflicts, claims }] } = await new TontoSession({ workspace: root }).prove([root]);
        expect(conflicts.map(c => c.impossible)).toMatchObject([[{ kind: 'type', name: 'Club', line: 3, below: [] }]]);
        expect(claims).toMatchObject([{ name: 'few', isIdle: true, missing: { kind: 'type', name: 'Club' }, conflict: 0 }]);
    });

    test('lists an invariant that says nothing new if it is asked to', async () => {
        const root = folder({ ...shop, 'rules.axioms': `${shop['rules.axioms']}\ninvariant buyersAreAdults: all p: Purchase | p.buyer.age >= 18\ninvariant several: all p: Purchase | p.copies > 0` });
        const { ontologies: [{ redundant }] } = await new TontoSession({ workspace: root }).prove([root], { invariants: true, seconds: 30 });
        // Each of the first two follows from the other, since every customer has bought something.
        expect(redundant!.map(({ name, uses }) => [name, uses.map(u => u.label)])).toEqual([
            ['Customer.adult', expect.arrayContaining(['the invariant buyersAreAdults'])], ['buyersAreAdults', expect.arrayContaining(['the invariant adult'])]]);
        expect((await tonto('prove', root)).out).not.toContain('redundant');
        expect((await tonto('prove', root, '--invariants', '--time=30')).out).toMatch(/rules\.axioms:6:1 {2}redundant {2}buyersAreAdults\n {4}Follows from the invariant adult \(line 3\)[^\n]*\nIf the other redundant ones go, Customer\.adult has to stay\.\n1 proved, 1 refuted, 2 redundant\n$/);
        expect((await runTool('tonto_prove', { paths: ['.'], invariants: true, conjectures: ['grown'] }, host(folder(shop)))).text).toMatch(/\nNo invariant follows from the others\.\n1 proved$/);
    });

    test('reduces what an invariant follows from, and says which of them can go together', async () => {
        const about = async (axioms: string) => {
            const root = folder({
                'orbits.tonto': `ontology orbits axioms rules
kind Star
kind Planet { mass: number }
kind Comet { tail: number }
kind PlanetarySystem {
    @componenthood [0..1] <>-- [1..*] (stars) Star
    @componenthood [0..1] <>-- [1..*] (planets) Planet
}
kind Galaxy {
    @componenthood [0..1] <>-- [2..*] (stars) Star
    @componenthood [1] <>-- [*] (systems) PlanetarySystem
}
relation Planet [*] -- orbits -- [*] (orbitedStars) Star`,
                'rules.axioms': `axioms rules of orbits\n${axioms}`
            });
            const { ontologies: [found] } = await new TontoSession({ workspace: root }).prove([root], { invariants: true });
            return { ...found, said: found.redundant!.map(({ name, uses, isIdle, stays }) => [name, ...uses.map(u => u.label), ...isIdle ? ['idle'] : [], ...stays ? ['stays'] : []]), out: (await tonto('prove', root, '--invariants')).out };
        };
        const own = 'context PlanetarySystem { invariant own: planets.orbitedStars subsets stars }\ncontext Galaxy { invariant within: systems.stars subsets stars }';
        const useful = await about(`${own}
invariant near: all g: Galaxy | g.systems.planets.orbitedStars subsets g.stars
invariant again: all g: Galaxy, p in g.systems.planets | p.orbitedStars subsets g.stars
invariant starry: all g: Galaxy | some g.stars
invariant same: all s: Star | s = s
invariant never: all c: Comet | c.tail > 3 and c.tail < 2 implies some Star.instances`.replace('all g: Galaxy, p in g.systems.planets | p.orbitedStars', 'all g: Galaxy, p: Planet | p in g.systems.planets implies p.orbitedStars'));
        expect(useful.said).toEqual([
            // What each of these two says of the other is of no use once both have gone.
            ['near', 'the invariant own', 'the invariant within'], ['again', 'the invariant own', 'the invariant within'],
            ['starry', 'the multiplicity [2..*] of Galaxy.stars'], ['same'], ['never', 'the multiplicity [1] of Comet.tail', 'idle']]);
        expect(useful.undecidedInvariants).toEqual([]);
        expect(useful.out).toMatch(/redundant {2}same\n {4}It is true whatever a state says\.\n[^\n]*redundant {2}never\n {4}It says nothing, since nothing can satisfy its condition\. Excluded by the multiplicity \[1\] of Comet\.tail \([^)]*\)\.\nAll 5 redundant invariants can go together\.\n5 redundant\n$/);
        // One of two that say the same is needed.
        const equal = await about('invariant one: all p: Planet | #p.orbitedStars < 3\ninvariant other: no p: Planet | #p.orbitedStars >= 3');
        expect(equal.said).toEqual([['one', 'the invariant other', 'stays'], ['other', 'the invariant one']]);
        // Whatever is said of a type without instances follows, which is no fault of what is said.
        const empty = await about(`${own}\ncontext Galaxy { invariant astray: not systems.planets.orbitedStars subsets stars }\ninvariant few: all g: Galaxy | #g.systems < 9`);
        expect(empty.said).toEqual([]);
        expect(empty.conflicts).toHaveLength(1);
        expect(empty.out).not.toContain('No invariant follows');
    });

    test('says of which invariants it is not known, where the axioms calculate', async () => {
        const root = folder({ ...shop, 'rules.axioms': `axioms rules of shop
context Purchase { definition: total = copies * product.price }
invariant cheap: all p: Product | p.price < 1000
invariant several: all p: Purchase | p.copies > 1
invariant some1: all p: Purchase | p.copies > 0
invariant product: all p: Purchase | p.total < 1000 * p.copies` });
        const { ontologies: [{ redundant, undecidedInvariants }] } = await new TontoSession({ workspace: root }).prove([root], { invariants: true, seconds: 3 });
        // A state shows that the first two are needed, and the last takes a product of two unknowns.
        expect(redundant!.map(({ name, uses }) => [name, uses.filter(u => u.isAxiom).map(u => u.label)])).toEqual([['some1', ['the invariant several']]]);
        expect(undecidedInvariants).toEqual(['product']);
        expect((await tonto('prove', root, '--invariants', '--time=3')).out).toContain('\nWhether product follows from the others is undecided.\n');
    });

    test('follows paths of any length', async () => {
        const family = {
            'family.tonto': `ontology family axioms rules
kind Person { age: number }
subkind Royal specializes Person
relation Person [*] -- isChildOf -- [0..2] (parents) Person
category Component of functional-complexes { owner: string }
@componenthood relation Component (whole) [0..1] <>-- hasPart -- [*] (parts) Component`,
            'rules.axioms': `axioms rules of family
context Person {
    invariant older: all p in parents | p.age > age
    invariant bloodline: Royal(self) implies parents subsets Royal.instances
}
context Component { invariant sameOwner: all p in parts | p.owner = owner }
conjecture ancestorsOlder: all p: Person, a in p.parents+ | a.age > p.age
conjecture ownAncestor: no p: Person | p in p.parents+
conjecture royalAncestors: all p: Royal | p.parents+ subsets Royal.instances
conjecture deepOwner: all c: Component, p in c.parts+ | p.owner = c.owner
conjecture upward: all c: Component, w in c.whole+ | w.owner = c.owner
conjecture younger: all p: Person, a in p.parents+ | a.age < p.age
conjecture childless: all r: Royal, p: Person | r in p.parents+ implies Royal(p)`
        };
        const age = 'the multiplicity [1] of Person.age', owner = 'the multiplicity [1] of Component.owner';
        expect(await verdicts(family)).toEqual({
            ancestorsOlder: ['the invariant older', age], ownAncestor: ['the invariant older', age], royalAncestors: ['the invariant bloodline'],
            deepOwner: ['the invariant sameOwner', owner], upward: ['the invariant sameOwner', owner], younger: 'refuted', childless: 'refuted'
        });
    });

    test('knows that paths through one kind of parts are among those through all of them, and what holds of the individuals of every ontology', async () => {
        const works = {
            'works.tonto': `ontology works axioms rules
kind Person { @begin born: const date @end died: const date [0..1] }
kind Workshop { @componenthood (parent) [0..1] <>-- [*] (divisions) Workshop }
kind Organ { @componenthood (organ) [0..1] <>-- [*] (tissues) Organ }
relator Employment {
    @mediation (jobs) [*] -- engages -- [1] (const employee) Person
    @mediation (contracts) [*] -- obliges -- [1] (const employer) Person
}
extrinsicMode Trust {
    @characterization (trusts) [*] -- [1] (const holder) Person
    @externalDependence (trustedIn) [*] -- [1] (const trusted) Person
}
event Show {
    @begin startedOn: const date
    @end endedOn: const date
    @structural (const whole) [0..1] <>-- [*] (const acts) Show
}
@participation relation Person (const players) [1..*] -- playedIn -- [*] (addOnly shows) Show`,
            'rules.axioms': `axioms rules of works
conjecture below: no w: Workshop | w in w.divisions+
conjecture above: no w: Workshop | w in w.parent+
conjecture apart: all e: Employment | e.employee != e.employer
conjecture others: all t: Trust | t.holder != t.trusted
conjecture inside: all s: Show, a: s.acts | a.startedOn <= s.endedOn
conjecture alive: all s: Show, p: s.players | p.born <= s.endedOn
conjecture grown: all s: Show, p: s.players | p.born < s.startedOn`
        };
        const part = 'the rule that nothing is a part of itself', of = (name: string) => expect.arrayContaining([`the rule that ${name}`]) as string[];
        expect(await verdicts(works)).toEqual({
            below: [part], above: [part], apart: of('Employment binds at least two individuals'), others: of('Trust.trusted is not the bearer'),
            inside: expect.anything(), alive: of('Person.born is not after Person.shows.endedOn'), grown: 'refuted'
        });
    });

    test('has every individual of a counterexample be of a kind, and says so where the ontology has none', async () => {
        const root = folder({
            'parties.tonto': `ontology parties axioms rules
category Agent of functional-complexes
kind Person specializes Agent
kind Organization specializes Agent
category Insurable of functional-complexes
subkind InsuredPerson specializes Person, Insurable
kind Car`,
            'rules.axioms': `axioms rules of parties
conjecture people: all a: Agent | Person(a)
conjecture agents: all a: Agent | Person(a) or Organization(a)
conjecture insured: all p: Person | Insurable(p) implies InsuredPerson(p)
conjecture cars: no c: Car | Insurable(c)`
        });
        const { ontologies: [{ claims, conflicts, undecided }] } = await new TontoSession({ workspace: root }).prove([root], { seconds: 2 });
        expect(claims.map(({ name, verdict, doubt }) => [name, doubt ?? verdict])).toEqual([['people', 'refuted'], ['agents', 'kinds'], ['insured', 'kinds'], ['cars', 'kinds']]);
        expect(claims[0].state).toContain('individual organization1: Organization\n');
        expect({ conflicts, undecided }).toEqual({ conflicts: [], undecided: [] });
    });

    test('calculates in a counterexample, with numbers that fit', async () => {
        const root = folder({ ...shop, 'rules.axioms': `axioms rules of shop
definition: Customer iff some purchases
context Purchase {
    definition: total = copies * product.price
    invariant several: copies >= 1
    invariant discounted: some paid implies paid = total * 0.9
}
conjecture notBelowPrice: all p: Purchase | p.total >= p.product.price
conjecture cheap: all p: Purchase | p.total < 10
conjecture noLoss: all p: Purchase | some p.paid implies p.paid >= p.product.price` });
        const session = new TontoSession({ workspace: root }), { ontologies: [{ claims }] } = await session.prove([root], { seconds: 60 });
        const at = (text: string, name: string) => Number(new RegExp(`${name} = (-?[\\d.]+)`).exec(text)![1]);
        const [below, dear, loss] = claims.map(({ state }) => state!);
        expect(at(below, 'copies') * at(below, 'price')).toBeLessThan(at(below, 'price'));
        expect(at(dear, 'copies') * at(dear, 'price')).toBeGreaterThanOrEqual(10);
        expect(at(loss, 'paid')).toBeCloseTo(at(loss, 'copies') * at(loss, 'price') * 0.9);
        // What the prover calls a counterexample is one for the evaluator too, which the state expects.
        for (const { name, state } of claims) {
            const { diagnostics, tested } = await session.evaluateState({ source: state!, queries: [] });
            expect({ name, tested, messages: diagnostics.map(d => d.message) }).toEqual({ name, tested: 1, messages: [] });
        }
    });

    test('compares a result that is not among its numbers by its place in their order', async () => {
        // Of these, -2 is tried too, and twice that is no more than 1. A search that took it for more found no other.
        expect(await verdicts({ 'things.tonto': 'ontology things axioms rules\nkind Thing { size: number }', 'rules.axioms': `axioms rules of things
conjecture none: no t: Thing | t.size <= 3 - t.size and t.size + t.size > 1
conjecture between: no t: Thing | t.size / 2 > 1 and t.size / 2 < 2` })).toEqual({ none: 'refuted', between: 'refuted' });
    });

    test('leaves a total out of the search for a counterexample if nothing else mentions it', async () => {
        const totals = (more = '') => ({ ...shop, 'rules.axioms': `${shop['rules.axioms']}
context Purchase { definition: total = copies * product.price  definition: paid = total / 2 }
context Customer { definition: spent = #purchases + 1 }
${more}` });
        expect(await verdicts(totals())).toMatchObject({ onePurchase: 'refuted' });
        // Where something depends on it, a situation without it would be no evidence.
        expect(await verdicts(totals('invariant modest: all c: Customer | c.spent < 3'), [], 1)).toEqual({ grown: ['the invariant adult'], onePurchase: 'calculation' });
        // A divisor that may be zero leaves the attribute without a value.
        expect(await verdicts({ ...shop, 'rules.axioms': `${shop['rules.axioms']}\ncontext Purchase { definition: paid = 1 / copies }` }, [], 15)).toMatchObject({ onePurchase: 'refuted' });
    }, 30_000);
});

describe.runIf(isInstalled)('individuals without a name', () => {
    test('are in the proofs, and in the states that are found, which cannot write them', async () => {
        const root = folder({ 'shop.tonto': `ontology shop axioms rules
kind Person { age: number [0..1] }
kind Shop
relator Sale {
    @mediation (sales) [*] -- [1] (const buyer) Person
    @mediation (sold) [*] -- [1] (const seller) Shop
    price: const number
}`, 'rules.axioms': `axioms rules of shop
individual Ana, Bo: Person { age = 30 }
individual: Sale { buyer = Ana, seller = individual: Shop, price = 3 }
context Sale { invariant positive: price > 0 }
conjecture sold: some s: Shop | #s.sold > 0
conjecture adults: all p: Person | (p.age else 0) > 18
independence many: some p: Person | #p.sales > 1` });
        const session = new TontoSession({ workspace: root }), { ontologies: [{ consistency, claims }], diagnostics } = await session.prove([root], { seconds: 10 });
        expect(diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        expect([consistency, ...claims.map(c => [c.name, c.verdict])]).toEqual(['consistent', ['sold', 'proved'], ['adults', 'refuted'], ['many', 'independent']]);
        // The written state adds to what every state has, and is one.
        const { state } = claims[1] as unknown as { state: string };
        expect(state).toMatch(/^state /);
        expect(state).not.toContain('on line');
        writeFileSync(join(root, 'found.state'), state);
        const again = await session.evaluateState({ file: join(root, 'found.state') });
        expect(again.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    });
});

describe.skipIf(!isInstalled)('the patterns for axioms', () => {
    test('have axioms that leave every type possible, and conjectures that follow', async () => {
        const reports = await Promise.all(AXIOM_PATTERNS.filter(({ axioms }) => axioms.includes('conjecture') || axioms.includes('invariant')).map(async pattern => {
            const root = folder(Object.fromEntries(axiomPatternFiles(pattern).map(({ file, text }) => [file, text])));
            const { ontologies: [{ consistency, claims, conflicts }] } = await new TontoSession({ workspace: root }).prove([root], { seconds: 5 });
            return { name: pattern.name, consistency, impossible: conflicts.flatMap(c => c.impossible.map(t => t.name)), unproved: claims.filter(c => c.verdict !== 'proved').map(c => c.name) };
        }));
        expect(reports.length).toBeGreaterThan(5);
        for (const { name, ...found } of reports) expect(found, name).toEqual({ consistency: 'consistent', impossible: [], unproved: [] });
    });
});

describe('without a prover', () => {
    test('the message says what to install', async () => {
        expect(() => findVampire({ VAMPIRE: '/nowhere/vampire' })).toThrow(new ProveError('The environment variable VAMPIRE names /nowhere/vampire, which is no program.'));
        vi.stubEnv('VAMPIRE', '/nowhere/vampire');
        const root = folder(shop);
        expect(await tonto('prove', root)).toEqual({ code: 2, out: '', err: 'tonto: The environment variable VAMPIRE names /nowhere/vampire, which is no program.\n' });
        expect(await runTool('tonto_prove', { paths: ['.'] }, host(root))).toMatchObject({ isError: true, text: expect.stringContaining('/nowhere/vampire') });
    });
});

/** A program that answers as a test says: `proof` where it is asked for a proof, and `model` where it is asked for a model. It keeps the first problem of each. */
function pretend({ proof = 'exit 1', model = 'exit 1' }: { proof?: string; model?: string }): string {
    const root = folder({ vampire: `#!/bin/sh\n[ -e "$0.$2.p" ] || cat > "$0.$2.p"\ncase "$1" in --mode) ${proof};; *) ${model};; esac\n` }), program = join(root, 'vampire');
    chmodSync(program, 0o755);
    vi.stubEnv('VAMPIRE', program);
    return program;
}

describe.skipIf(process.platform === 'win32')('an answer', () => {
    const ask = async (request: Parameters<TontoSession['prove']>[1] = {}, files: Record<string, string> = shop) => {
        const root = folder(files), { ontologies: [{ claims }] } = await new TontoSession({ workspace: root }).prove([root], request);
        return claims.map(({ name, verdict, uses, doubt }) => [name, verdict, ...uses.map(u => u.label), ...doubt ? [doubt] : []]);
    };

    test('that is a proof names the axioms and declarations in it', async () => {
        const program = pretend({ proof: `until [ -e "$0.read" ]; do sleep 0.02; done; echo "% SZS status Theorem"; echo "tff(f1,axiom,(p),file('<stdin>',adult))."; echo "tff(f2,conjecture,(q),file('<stdin>',goal))."`, model: 'touch "$0.read"; exec sleep 5' });
        expect(await ask({ conjectures: ['grown'] })).toEqual([['grown', 'proved', 'the invariant adult']]);
        // Each run gets a problem that it can read: one with rational numbers, and one without.
        expect(readFileSync(`${program}.casc.p`, 'utf8')).toMatch(/\$rat\b[^]*tff\(goal, conjecture/);
        expect(readFileSync(`${program}.fmb.p`, 'utf8')).toMatch(/^(?![^]*\$rat\b)[^]*tff\(goal, conjecture/);
    });

    test('that is a model refutes, and one that never comes leaves a doubt', async () => {
        pretend({ model: 'echo "% SZS status CounterSatisfiable for problem"', proof: 'exec sleep 5' });
        expect(await ask({ conjectures: ['onePurchase'] })).toEqual([['onePurchase', 'refuted']]);
        pretend({ proof: 'echo "% SZS status CounterSatisfiable for problem"' });
        expect(await ask({ conjectures: ['onePurchase'] })).toEqual([['onePurchase', 'undecided', 'infinite']]);
        pretend({});
        expect(await ask({ conjectures: ['onePurchase'] })).toEqual([['onePurchase', 'undecided', 'time']]);
    });

    test('that is a model without a state that shows it settles nothing', async () => {
        const model = (person: string) => `echo "% SZS status CounterSatisfiable for problem
% SZS output start FiniteModel for problem
tff(declare_thing1,type,fmb_thing_1:thing).
tff(predicate_person,axiom,
           ${person}person(fmb_thing_1)
).
% SZS output end FiniteModel for problem"`;
        const files = { 'people.tonto': 'ontology people axioms rules\nkind Person', 'rules.axioms': 'axioms rules of people\nconjecture nobody: no Person.instances' };
        pretend({ model: model('') });
        expect(await ask({}, files)).toEqual([['nobody', 'refuted']]);
        pretend({ model: model('~') });
        expect(await ask({}, files)).toEqual([['nobody', 'undecided', 'unconfirmed']]);
    });

    test('that is a model with more than it takes is shown without the rest, although no thing in it can go alone', async () => {
        pretend({
            model: `echo "% SZS status CounterSatisfiable for problem
% SZS output start FiniteModel for problem
${[1, 2, 3, 4].map(n => `tff(declare_thing${n},type,fmb_thing_${n}:thing).`).join('\n')}
tff(predicate_person,axiom,
           person(fmb_thing_1)
         & person(fmb_thing_2)
         & person(fmb_thing_3)
         & person(fmb_thing_4)
).
tff(predicate_teacher,axiom,
           teacher(fmb_thing_1)
         & ~teacher(fmb_thing_2)
         & teacher(fmb_thing_3)
         & ~teacher(fmb_thing_4)
).
tff(predicate_pupil,axiom,
           ~pupil(fmb_thing_1)
         & pupil(fmb_thing_2)
         & ~pupil(fmb_thing_3)
         & pupil(fmb_thing_4)
).
tff(predicate_teaches,axiom,
           teaches(fmb_thing_1,fmb_thing_2)
         & teaches(fmb_thing_3,fmb_thing_4)
).
% SZS output end FiniteModel for problem"`
        });
        const root = folder({
            'school.tonto': 'ontology school axioms rules\nkind Person\nsubkind Teacher specializes Person\nsubkind Pupil specializes Person\nrelation Teacher [1] -- teaches -- [1..*] (pupils) Pupil',
            'rules.axioms': 'axioms rules of school\nconjecture nobody: no Teacher.instances'
        });
        const { ontologies: [{ claims: [claim] }] } = await new TontoSession({ workspace: root }).prove([root]);
        expect(claim.verdict).toBe('refuted');
        expect(JSON.stringify(claim).match(/individual \w+: \w+/g)).toEqual(['individual teacher1: Teacher', 'individual pupil1: Pupil']);
    });

    test('about what is possible does not wait for every conjecture', async () => {
        // It finds an instance of one type at a time, and takes all of its time for a conjecture.
        const root = folder({ vampire: `#!/bin/sh\n[ "$1" = --version ] && exit 0\ntext=$(cat)\ncase "$1 $text" in *"tff(goal, conjecture"*) exec sleep 5;; --mode*|*"tff(some_1,"*) exit 1;; esac\necho "% SZS status Satisfiable for problem"\n` });
        chmodSync(join(root, 'vampire'), 0o755);
        vi.stubEnv('VAMPIRE', join(root, 'vampire'));
        const kinds = ['Person', 'Bicycle', 'Tree', 'House'], files = { 'things.tonto': `ontology things axioms rules\n${kinds.map(kind => `kind ${kind}\n`).join('')}`, 'rules.axioms': `axioms rules of things\n${Array.from({ length: 8 }, (_, i) => `conjecture few${i}: #Person.instances < ${i + 2}\n`).join('')}` };
        const model = folder(files), { ontologies: [{ undecided, claims }] } = await new TontoSession({ workspace: model }).prove([model], { seconds: 1 });
        expect(claims.map(claim => claim.verdict)).toEqual(claims.map(() => 'undecided'));
        expect(undecided).toEqual([]);
    });

    test('ends every process that looked for it', async () => {
        const program = pretend({ proof: 'sleep 60 & echo $! > "$0.worker"; wait', model: 'until [ -s "$0.worker" ]; do sleep 0.02; done; echo "% SZS status CounterSatisfiable for problem"' });
        expect(await ask({ conjectures: ['onePurchase'] })).toEqual([['onePurchase', 'refuted']]);
        const worker = Number(readFileSync(`${program}.worker`, 'utf8'));
        expect(worker).toBeGreaterThan(1);
        await vi.waitFor(() => { expect(() => process.kill(worker, 0)).toThrow('ESRCH'); }, 2000);
    });

    test('that is a complaint about the problem is passed on', async () => {
        pretend({ proof: 'echo "% Parsing Error on line 3: parse error"; exit 4' });
        await expect(ask()).rejects.toThrow(/^Vampire could not read the problem\. It says: Parsing Error on line 3/);
    });

    test('has a prover with a name and a version, if it gives one', async () => {
        const named = (says: string) => {
            const program = join(folder({ vampire: `#!/bin/sh\n${says}\n` }), 'vampire');
            chmodSync(program, 0o755);
            return nameOf(program);
        };
        expect(await named('echo "Vampire 5.1.2 (Release build, commit )"; echo "CaDiCaL: cadical-2.1.3"')).toBe('Vampire 5.1.2');
        expect(await named('echo "Unknown option"; exit 1')).toBeUndefined();
    });

    test('is asked only for what can have one', async () => {
        pretend({});
        await expect(ask({ conjectures: ['missing'] })).rejects.toThrow('No conjecture or independence claim is named missing. The names are grown, onePurchase.');
        await expect(ask({ queries: ['Customer.instances'] })).rejects.toThrow('Only what is true or false can be proved, and Customer.instances gives values. Ask about them, as in "some Customer.instances".');
        const root = folder({ ...shop, 'rules.axioms': 'axioms rules of shop\nconjecture wrong: some Missing.instances' });
        expect(await tonto('prove', root)).toMatchObject({ code: 1, out: '', err: expect.stringMatching(/rules\.axioms:2:24 error \[navigation-end-unresolved\]/) });
        expect(await runTool('tonto_prove', { paths: ['.'] }, host(root))).toMatchObject({ isError: true, text: expect.stringMatching(/^Nothing was proved\.\n\n.*navigation-end-unresolved/) });
        expect(await runTool('tonto_prove', { paths: ['monday.state'] }, host(root))).toMatchObject({ isError: true, text: 'A state is evaluated and not proved. Use tonto_evaluate for monday.state.' });
        for (const wrong of [['--time=0'], ['--time=soon'], ['--query='], ['--nonsense'], ['monday.state']]) expect(await tonto('prove', root, ...wrong)).toMatchObject({ code: 2, err: expect.stringMatching(/^Usage: tonto prove/) });
        expect(await runTool('tonto_prove', { paths: ['.'], seconds: 61 }, host(root))).toMatchObject({ isError: true, text: 'Give seconds as a whole number from 1 to 60.' });
    });

    test('is about the ontology that lists a file without a header', async () => {
        pretend({});
        const files = { ...shop, 'rules.axioms': shop['rules.axioms'].replace(/^.*\n/, '') }, root = folder(files);
        const { ontologies } = await new TontoSession({ workspace: root }).prove([join(root, 'rules.axioms')]);
        expect(ontologies).toMatchObject([{ ontology: 'shop', claims: [{ name: 'grown', line: 3 }, { name: 'onePurchase' }] }]);
    });

    test('is about the formula of its conjecture, wherever others are true as they stand', async () => {
        const program = pretend({}), files = { 'people.tonto': 'ontology people axioms rules\nkind Person', 'rules.axioms': 'axioms rules of people\nconjecture first: true\nconjecture nobody: no Person.instances\nconjecture last: some Person.instances' };
        expect(await ask({ conjectures: ['nobody'] }, files)).toEqual([['nobody', 'undecided', 'time']]);
        expect(readFileSync(`${program}.casc.p`, 'utf8')).toMatch(/tff\(nobody, definition, \(nobody <=> ~ \? \[\w+: thing\]: person\(\w+\)\)\)\.[^]*tff\(goal, conjecture, nobody\)/);
        pretend({ proof: 'echo "% SZS status Theorem"' });
        expect(await ask({ conjectures: ['first'] }, files)).toEqual([['first', 'proved']]);
    });

    test('is none where there is no conjecture', async () => {
        pretend({ model: 'echo "% SZS status Satisfiable for problem"' });
        const root = folder({ 'shop.tonto': 'ontology shop\nkind Person' });
        expect(await tonto('prove', root)).toEqual({ code: 0, out: 'Scope: standalone states.\nThe axioms of shop are consistent, every type can have instances, and every relation and attribute can have values.\nThere is no conjecture to prove.\n', err: '' });
        pretend({});
        expect((await tonto('prove', root)).out).toBe('Scope: standalone states.\nThe axioms of shop are consistent.\nWhether there can be an instance of Person is undecided.\nThere is no conjecture to prove.\n');
    });
});
