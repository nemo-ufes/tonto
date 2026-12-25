import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TontoSession } from '../src/api.js';
import { run } from '../src/cli/index.js';
import { findVampire, ProveError } from '../src/prove.js';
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
Customer iff some purchases
context Customer { invariant adult: age >= 18 }
conjecture grown: all c: Customer | c.age > 17
conjecture onePurchase: all c: Customer | #c.purchases = 1`
};

afterEach(() => { vi.unstubAllEnvs(); });

describe.runIf(isInstalled)('the prover', () => {
    test('proves what follows and refutes what does not', async () => {
        const root = folder(shop), report = `The axioms of shop are consistent.
rules.axioms:4:1  proved  grown
    From the invariant adult (line 3).
rules.axioms:5:1  refuted  onePurchase
    The axioms admit a situation in which it is false.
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
                diagnostics: [], ontologies: [{ ontology: 'shop', file: at('shop.tonto'), consistency: 'consistent', contradiction: [], claims: [
                    { name: 'grown', file: at('rules.axioms'), line: 4, column: 1, verdict: 'proved', uses: [{ label: 'the invariant adult', file: at('rules.axioms'), line: 3 }] },
                    { name: 'onePurchase', verdict: 'refuted', uses: [] }
                ] }]
            });
        } finally {
            vi.mocked(process.cwd).mockRestore();
        }
        expect(await runTool('tonto_prove', { paths: ['.'] }, host(root))).toMatchObject({ text: report, data: { ontologies: [{ ontology: 'shop' }] } });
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
        expect(out).toMatch(/^The axioms of shop contradict each other, so everything would follow from them\. No state satisfies the invariant someone \([^)]*rules\.axioms:2\) and the invariant nobody \([^)]*rules\.axioms:3\)\.\n$/);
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
conjecture lighter: all p: Person | p.weight + 1 < p.age` }, [], 1)).toEqual({
            grandparents: ['the invariant older', 'the multiplicity [1] of Person.age'],
            adjacent: 'dates',
            impossible: ['the multiplicity [1] of Person.age', 'idle'],
            calculated: ['the multiplicity [1] of Person.weight'],
            lighter: 'calculation'
        });
    });

    test('leaves a total out of the search for a counterexample if nothing else mentions it', async () => {
        const totals = (more = '') => ({ ...shop, 'rules.axioms': `${shop['rules.axioms']}
context Purchase { total = copies * product.price  paid = total / 2 }
context Customer { spent = #purchases + 1 }
${more}` });
        expect(await verdicts(totals())).toMatchObject({ onePurchase: 'refuted' });
        // Where something depends on it, a situation without it would be no evidence.
        expect(await verdicts(totals('invariant modest: all c: Customer | c.spent < 3'), [], 1)).toEqual({ grown: ['the invariant adult'], onePurchase: 'calculation' });
        // A divisor that may be zero leaves the attribute without a value.
        expect(await verdicts({ ...shop, 'rules.axioms': `${shop['rules.axioms']}\ncontext Purchase { paid = 1 / copies }` }, [], 1)).toMatchObject({ onePurchase: 'calculation' });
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

    test('that is a complaint about the problem is passed on', async () => {
        pretend({ proof: 'echo "% Parsing Error on line 3: parse error"; exit 4' });
        await expect(ask()).rejects.toThrow(/^Vampire could not read the problem\. It says: Parsing Error on line 3/);
    });

    test('is asked only for what can have one', async () => {
        pretend({});
        await expect(ask({ conjectures: ['missing'] })).rejects.toThrow('No conjecture is named missing. The names are grown, onePurchase.');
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

    test('is none where there is no conjecture', async () => {
        pretend({});
        expect(await tonto('prove', folder({ 'shop.tonto': 'ontology shop\nkind Person' }))).toEqual({ code: 0, out: 'The axioms of shop are consistent.\nThere is no conjecture to prove.\n', err: '' });
    });
});
