import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TontoSession, type ProveRequest } from '../src/api.js';
import { run } from '../src/cli/index.js';
import { standaloneProof } from '../src/lsp/standalone-proof.js';
import { ProofMemory } from '../src/proof-memory.js';
import type { ProvedClaim } from '../src/proofs.js';
import { createTontoServices } from '../src/tonto-module.js';
import { runTool, ToolError, type ToolHost } from '../src/tools.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;

function folder(files: Record<string, string>): string {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-open-')));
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

const fleet = `ontology fleet axioms rules
kind Person { age: number }
role Borrower specializes Person
kind Bicycle
relator Loan {
    @mediation (loans) [*] -- involvesBorrower -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- involvesBike -- [1] (const bike) Bicycle
}`;
const files = (axioms: string, ontology = fleet) => ({ 'fleet.tonto': ontology, 'rules.axioms': `axioms rules of fleet\ndefinition: Borrower iff some loans\n${axioms}` });

/** The claims, after a check that each state that was found is a valid one, and says so where a check of it can tell. */
async function claims(given: Record<string, string>, request: ProveRequest = {}): Promise<ProvedClaim[]> {
    const root = folder(given), session = new TontoSession({ workspace: root }), { ontologies: [found], diagnostics } = await session.prove([root], request);
    expect(diagnostics).toEqual([]);
    for (const { sides } of found.claims) for (const { state } of sides ? [sides.true, sides.false] : []) if (state !== undefined) {
        const file = join(root, 'found.state');
        writeFileSync(file, state);
        const { diagnostics, tested } = await new TontoSession({ workspace: root }).evaluateState({ file });
        expect([diagnostics.filter(d => d.severity !== 'hint'), tested]).toEqual([[], state.match(/^ {4}expect: /gm)?.length ?? 0]);
    }
    return found.claims;
}
const told = ({ name, verdict, forced, uses, doubt }: ProvedClaim) => [name, verdict, ...forced === undefined ? [] : [forced], ...uses.map(u => u.label), ...doubt ? [doubt] : []];

afterEach(() => { vi.unstubAllEnvs(); });

describe.runIf(isInstalled)('an independence claim', () => {
    test('has a state for either side where the axioms choose neither, and else what settles it', async () => {
        const found = await claims(files(`invariant few: #Loan.instances < 5
context Person {
    invariant grown: some loans implies age >= 18
    independence oneBikeEach: #loans <= 1
    independence old: age > 60
    independence: Borrower(self) implies some loans.bike
}
independence someLoan: some Loan.instances
independence manyLoans: #Loan.instances = 6
independence always: true
independence never: false
conjecture independent: all p: Borrower | p.age > 17`));
        expect(found.map(told)).toEqual([
            ['independent', 'proved', 'the definition of Borrower', 'the invariant grown'],
            ['Person.oneBikeEach', 'independent'], ['Person.old', 'independent'],
            ['Independence "Borrower(self) implies some loans.bike"', 'refuted', true, 'the definition of Borrower', 'the multiplicity [1] of Loan.bike'],
            ['someLoan', 'independent'], ['manyLoans', 'refuted', false, 'the invariant few'], ['always', 'refuted', true], ['never', 'refuted', false]
        ]);
        expect(found.map(claim => claim.kind)).toEqual(['conjecture', ...Array(7).fill('independence')]);
        // The whole formula is denied, and not what it says of each instance.
        const { sides } = found[2];
        expect(sides!.true).toMatchObject({ verdict: 'found', uses: [], state: expect.stringMatching(/^\/\/ Independence: Person\.old is true here\.\nstate OldTrue of fleet \{\n {4}individual \w+ instanceOf \w+[^]*\n {4}expect: all p: Person \| p\.age > 60\n\}\n$/) });
        expect(sides!.false).toMatchObject({ verdict: 'found', state: expect.stringMatching(/^\/\/ Independence: Person\.old is false here\.\nstate OldFalse of fleet \{[^]*\n {4}expect: not \(all p: Person \| p\.age > 60\)\n\}\n$/) });
        // What the axioms admit of a settled one is still told to a program.
        expect(found[5].sides).toMatchObject({ true: { verdict: 'none', uses: [{ label: 'the invariant few' }] }, false: { verdict: 'found' } });
    }, 60_000);

    test('says where a side is only true of nothing, and shows one that is about something first', async () => {
        const [young, open, impossible] = await claims(files(`context Person {
    invariant grown: some loans implies age >= 18
    independence young: some loans implies age < 10
    independence several: some loans implies #loans > 1
}
independence impossible: all p: Person | p.age > 3 and p.age < 2 implies p.age = 0`));
        expect(young).toMatchObject({ verdict: 'independent', sides: { true: { isVacuous: true, isAlwaysVacuous: true, state: expect.stringContaining('is true here.\n// Nothing here satisfies its condition.\nstate') } } });
        expect(young.sides!.false).not.toHaveProperty('isVacuous');
        // Without a loan it would be true as well, and that would show nothing.
        expect(open).toMatchObject({ verdict: 'independent', sides: { true: { state: expect.stringMatching(/instanceOf Loan[^]*instanceOf Loan/) } } });
        expect(open.sides!.true).not.toHaveProperty('isVacuous');
        // With two ages, somebody could satisfy the condition.
        expect(impossible).toMatchObject({ verdict: 'refuted', forced: true, isIdle: true, uses: [{ label: 'the multiplicity [1] of Person.age' }] });
    }, 60_000);

    test('is told apart from a conjecture that a state refutes', async () => {
        const root = folder(files(`context Person { invariant grown: some loans implies age >= 18 }
independence someLoan: some Loan.instances
independence young: all p: Borrower | p.age < 10
independence grownUp: all p: Borrower | p.age > 9
conjecture old: all p: Borrower | p.age > 60`)), { code, out } = await tonto('prove', root, `--workspace=${root}`), text = out.replaceAll(`${relative(process.cwd(), root)}/`, '').replaceAll(`${root}/`, '');
        expect(code).toBe(1);
        expect(text).toContain(`rules.axioms:4:1  independent  someLoan
    The axioms admit a state in which it is true and one in which it is false.
    It is true here:
        // Independence: someLoan is true here.
        state SomeLoanTrue of fleet {`);
        expect(text).toContain(`    It is false here:
        // Independence: someLoan is false here.
        state SomeLoanFalse of fleet {
            expect: not (some Loan.instances)
        }
rules.axioms:5:1  independent  young
    The axioms admit a state in which it is true and one in which it is false. It is true only where nothing satisfies its condition.
`);
        expect(text).toContain(`rules.axioms:6:1  not independent  grownUp
    It is true in every state. From the definition of Borrower (line 2) and the invariant grown (line 3).
`);
        expect(text).toMatch(/\n2 independent, 1 refuted, 1 not independent\n$/);
        // By itself, a claim that holds is all that there is to find out.
        expect(await tonto('prove', root, '--conjecture=someLoan')).toMatchObject({ code: 0, out: expect.stringMatching(/\n1 independent\n$/) });
        expect(await tonto('prove', root, '--conjecture=grownUp')).toMatchObject({ code: 1 });
        const { ontologies: [{ claims: [claim] }] } = JSON.parse((await tonto('prove', root, '--conjecture=grownUp', '--json')).out);
        expect(claim).toMatchObject({ kind: 'independence', verdict: 'refuted', forced: true, uses: [{ label: 'the definition of Borrower' }, { label: 'the invariant grown' }], sides: { true: { verdict: 'found' }, false: { verdict: 'none' } } });
    }, 60_000);

    test('is not asked of axioms that contradict each other', async () => {
        const root = folder(files('invariant one: some Person.instances\ninvariant other: no Person.instances\nindependence grown: all p: Person | p.age > 17')), { ontologies: [found] } = await new TontoSession({ workspace: root }).prove([root]);
        expect(found).toMatchObject({ consistency: 'contradictory', claims: [], conflicts: [{ uses: [{ label: 'the invariant one' }, { label: 'the invariant other' }] }] });
    }, 30_000);

    test('quotes a formula that uses what the axioms define, in words', async () => {
        const [claim] = await claims(files('let grown(p: Person) iff p.age > 17\nindependence: all p: Person | grown(p)'));
        expect(claim).toMatchObject({ verdict: 'independent', sides: { true: { state: expect.stringMatching(/^\/\/ Independence: "all p: Person \| grown\(p\)" is true here\.\nstate Line4True of fleet \{[^]*\}\n$/) }, false: { state: expect.not.stringContaining('expect') } } });
    }, 30_000);

    test('has no part in the ontology that imports it, nor in what a query asks', async () => {
        const given = { ...files('independence someLoan: some Loan.instances'), 'rental.tonto': 'ontology rental axioms prices\nimport fleet from <fleet.tonto>\nsubkind Tourist specializes fleet.Person', 'prices.axioms': 'axioms prices of rental\nindependence tourists: some Tourist.instances' };
        const root = folder(given), session = new TontoSession({ workspace: root }), asked = async (request: ProveRequest, file = 'rental.tonto') => (await session.prove([join(root, file)], request)).ontologies[0].claims.map(({ name, verdict }) => `${name} ${verdict}`);
        expect(await asked({})).toEqual(['tourists independent']);
        expect(await asked({ queries: ['some Loan.instances'] }, 'fleet.tonto')).toEqual(['some Loan.instances refuted']);
        expect(await asked({}, 'rules.axioms')).toEqual(['someLoan independent']);
    }, 60_000);

    test('is what an agent asks about like a conjecture', async () => {
        const root = folder(files('independence someLoan: some Loan.instances')), session = new TontoSession({ workspace: root });
        const host: ToolHost = { antiPatterns: false, version: '0', session: () => session, sessionWith: () => session, workspaceRoot: () => root, display: file => relative(root, file),
            files(paths) { if (!paths) throw new ToolError('Give either source or paths.'); return paths.map(path => resolve(root, path)); } };
        const { text, data } = await runTool('tonto_prove', { paths: ['.'], conjectures: ['someLoan'] }, host);
        expect(text).toMatch(/^The axioms of fleet are consistent\.\nrules\.axioms:3:1 {2}independent {2}someLoan\n[^]*\n1 independent$/);
        expect(data).toMatchObject({ ontologies: [{ claims: [{ name: 'someLoan', kind: 'independence', verdict: 'independent' }] }] });
    }, 30_000);

    test('is remembered for each side, so that an edit takes back only what it concerns', async () => {
        const { ask, known } = await editor(), rules = files(`context Person { invariant grown: some loans implies age >= 18 }
independence someLoan: some Loan.instances
independence young: all p: Borrower | p.age < 10
independence adult: all p: Borrower | p.age > 9
`)['rules.axioms'];
        await ask(rules, false);
        const all = ['someLoan:4 independent', 'young:5 independent', 'adult:6 refuted'];
        expect(await known(rules)).toEqual(all);
        // What is known of a conjecture answers for one of the sides only, and is not the verdict on the claim.
        const open = `${rules}conjecture old: all p: Borrower | p.age > 60\n`, claimed = open.replace('conjecture old', 'independence old');
        await ask(open, false);
        expect(await known(open)).toEqual(['old:7 refuted', ...all]);
        expect(await known(claimed)).toEqual([...all, 'old was undefined']);
        await ask(claimed, false);
        expect(await known(claimed)).toEqual([...all, 'old:7 independent']);
        expect(await known(open)).toEqual(['old:7 refuted', ...all]);
        // A state has to satisfy a further axiom too, and a proof no longer has one that is gone.
        expect(await known(`${rules}invariant stocked: some Loan.instances\n`)).toEqual(['adult:6 refuted', 'someLoan was independent', 'young was independent', 'rest']);
        expect(await known(rules.replace('>= 18', '>= 8'))).toEqual(expect.arrayContaining(['someLoan:4 independent', 'adult was refuted']));
        // Another name is no other question.
        expect(await known(rules.replace('independence young', '// Children\n\nindependence child'))).toEqual(['someLoan:4 independent', 'child:7 independent', 'adult:8 refuted']);
    }, 90_000);
});

/** Asks as an editor does about a text that changes. */
async function editor() {
    const root = folder(files('')), source = URI.file(join(root, 'rules.axioms')).toString(), memory = new ProofMemory();
    const { shared } = createTontoServices(NodeFileSystem);
    await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'model', uri: URI.file(root).toString() }]);
    await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
    const ask = (text: string, isRecall: boolean, signal?: AbortSignal) => standaloneProof(shared, { source, unsaved: [{ source, text }], isRecall, seconds: 5 }, memory, signal);
    const known = async (text: string) => {
        const { found } = await ask(text, true);
        return found && [...found.claims.map(({ name, line, verdict }) => `${name}:${line} ${verdict}`), ...found.open!.claims.map(({ name, earlier }) => `${name} was ${earlier}`), ...found.open!.isRest ? ['rest'] : []];
    };
    return { root, ask, known };
}

/** A program that answers as a test says, where it is asked for a proof and where it is asked for a model. */
function pretend(proof = 'exit 1', model = 'exit 1'): string {
    const program = join(folder({ vampire: `#!/bin/sh\n[ "$1" = --version ] && exit 0\ntext=$(cat)\ncase "$1" in --mode) ${proof};; *) ${model};; esac\n` }), 'vampire');
    chmodSync(program, 0o755);
    vi.stubEnv('VAMPIRE', program);
    return program;
}
const PROOF = (...from: string[]) => `echo "% SZS status Theorem"; ${from.map(name => `echo "tff(f1,axiom,(p),file('<stdin>',${name}))."`).join('; ')}`;
/** The claim that a state refutes in which somebody exists. */
const denied = 'case "$text" in *"(somebody <=> ~ ? "*)';

describe.skipIf(process.platform === 'win32')('without an answer for both sides', () => {
    const people = { 'people.tonto': 'ontology people axioms rules\nkind Person', 'rules.axioms': 'axioms rules of people\nindependence somebody: some Person.instances' };
    const model = `echo "% SZS status CounterSatisfiable for problem
% SZS output start FiniteModel for problem
tff(declare_thing1,type,fmb_thing_1:thing).
tff(predicate_person,axiom,
           person(fmb_thing_1)
).
% SZS output end FiniteModel for problem"`;

    test('an independence claim is undecided, and keeps the state that was found', async () => {
        pretend(undefined, `${denied} ${model};; esac`);
        const [claim] = await claims(people, { seconds: 1 });
        expect(claim).toMatchObject({ verdict: 'undecided', doubt: 'time', sides: { true: { verdict: 'found', state: expect.stringContaining('expect: some Person.instances') }, false: { verdict: 'undecided', doubt: 'time' } } });
        expect(claim).not.toHaveProperty('forced');
        const root = folder(people), { code, out } = await tonto('prove', root, '--conjecture=somebody', '--time=1');
        expect(code).toBe(1);
        expect(out).toMatch(/ {2}undecided {2}somebody\n {4}The axioms admit a state in which it is true\.\n {4}Whether it can be false is undecided\. No answer in [\d.]+ seconds?\. More time may settle it\.\n {4}It is true here:\n[^]*\n1 undecided\n$/);
        pretend();
        expect(await claims(people, { seconds: 1 })).toMatchObject([{ verdict: 'undecided', sides: { true: { verdict: 'undecided' }, false: { verdict: 'undecided' } } }]);
        expect((await tonto('prove', root, '--conjecture=somebody', '--time=1')).out).toMatch(/Whether it can be true is undecided\. [^\n]*\n {4}Whether it can be false is undecided\. /);
    });

    test('one side without a state settles the formula only if the axioms are consistent', async () => {
        // It takes a prover to know that of these.
        const rules = (more = '') => ({ ...people, 'rules.axioms': `axioms rules of people\ninvariant alone: some Person.instances\nindependence crowd: #Person.instances > 5${more}` });
        pretend(`case "$text" in *"tff(goal, conjecture"*) case "$text" in *"tff(alone, "*) case "$text" in *"(crowd <=> ~ ? "*) ${PROOF('alone', 'goal')};; esac;; esac;; esac`);
        const [claim] = await claims(rules(), { seconds: 1 });
        expect(claim).toMatchObject({ verdict: 'undecided', forced: false, uses: [{ label: 'the invariant alone' }] });
        const root = folder(rules()), { out } = await tonto('prove', root, '--conjecture=crowd', '--time=1');
        expect(out).toMatch(/ {4}It is false in every state, unless the axioms contradict each other, which is undecided\. From the invariant alone \([^)]*\)\.\n1 undecided\n$/);
        // If neither side is possible, they do.
        pretend(`case "$text" in *"tff(alone, "*"tff(goal, conjecture"*) ${PROOF('alone', 'goal')};; esac`);
        const { ontologies: [found] } = await new TontoSession({ workspace: root }).prove([root], { conjectures: ['crowd'], seconds: 1 });
        expect(found).toMatchObject({ consistency: 'contradictory', claims: [], conflicts: [{ uses: [{ label: 'the invariant alone' }] }] });
    });

    test('stopping it stops both searches', async () => {
        const program = pretend('echo $$ >> "$0.runs"; exec sleep 20', 'echo $$ >> "$0.runs"; exec sleep 20'), { ask } = await editor(), stop = new AbortController();
        const runs = () => existsSync(`${program}.runs`) ? readFileSync(`${program}.runs`, 'utf8').trim().split('\n').map(Number) : [];
        const stopped = expect(ask(`${files('')['rules.axioms']}independence someLoan: some Loan.instances\n`, false, stop.signal)).rejects.toThrow();
        await vi.waitFor(() => { expect(runs().length).toBeGreaterThan(1); });
        stop.abort();
        await stopped;
        const isRunning = (id: number) => { try { process.kill(id, 0); return true; } catch { return false; } };
        await vi.waitFor(() => { expect(runs().filter(isRunning)).toEqual([]); });
    });
});
