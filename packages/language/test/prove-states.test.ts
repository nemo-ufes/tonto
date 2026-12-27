import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TontoSession, type ProveRequest } from '../src/api.js';
import { run } from '../src/cli/index.js';
import { standaloneProof } from '../src/lsp/standalone-proof.js';
import { ProofMemory } from '../src/proof-memory.js';
import { explained, mistakeIn } from '../src/proof-report.js';
import { premisesOf, type ProvedOntology } from '../src/proofs.js';
import { createTontoServices } from '../src/tonto-module.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const model = {
    'fleet.tonto': `ontology fleet axioms rules
kind Person { age: number }
role Borrower specializes Person
kind Bicycle { price: number [0..1] }
relator Loan {
    @mediation (loans) [*] -- involvesBorrower -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- involvesBike -- [1] (const bike) Bicycle
}`,
    'rules.axioms': `axioms rules of fleet
definition: Borrower iff some loans
invariant adult: all b: Borrower | b.age >= 18
invariant used: some Person.instances
conjecture old: all p: Person | p.age > 30
conjecture: #Person.instances < 2
independence twice: some p: Person | #p.loans > 1
independence free: all b: Borrower | no b.loans.bike.price
`
};
const ana = 'individual Ana: Person { age = 20 }', loan = (name: string, borrower: string, price = '') => `individual ${name}Bike: Bicycle {${price}}\nindividual ${name}: Loan { borrower = ${borrower} bike = ${name}Bike }`;
const state = (name: string, ...lines: string[]) => ({ [`${name}.state`]: `state ${name} of fleet {\n${lines.join('\n')}\n}\n` });

function folder(files: Record<string, string>): string {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-saved-')));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    return root;
}

/** A program that says what a test tells it to of each problem, by default nothing, and that keeps the goals that it was asked about. */
function pretend(answer = ''): { asked: () => string[] } {
    const root = folder({}), program = join(root, 'vampire'), log = join(root, 'log');
    writeFileSync(program, `#!/bin/sh\n[ "$1" = --version ] && exit 0\ntext=$(cat)\n[ "$1" = --mode ] && { echo "$text" | grep -oE "^tff\\((goal, conjecture, \\w+|some_0)" || echo "tff(consistency"; } >> '${log}'\ncase "$1 $text" in ${answer} *) exit 1;; esac\n`);
    chmodSync(program, 0o755);
    vi.stubEnv('VAMPIRE', program);
    return { asked: () => existsSync(log) ? [...new Set(readFileSync(log, 'utf8').trim().split('\n').map(line => /\w+$/.exec(line)![0]))].sort() : [] };
}
const proof = (...from: string[]) => `echo "% SZS status Theorem"; echo "${from.map((name, i) => `tff(f${i},axiom,(p),file('p',${name})).`).join(' ')}";;`;

async function proved(files: Record<string, string>, request: ProveRequest = {}): Promise<ProvedOntology> {
    const root = folder({ ...model, ...files }), { ontologies: [found], diagnostics } = await new TontoSession({ workspace: root }).prove([root], { seconds: 1, ...request });
    expect(diagnostics).toEqual([]);
    return found;
}
const told = ({ claims }: ProvedOntology) => claims.map(({ name, verdict, saved, sides }) => [name, verdict, ...[saved, sides?.true.saved, sides?.false.saved].map(one => one && basename(one.file, '.state')).filter(Boolean)].join(' '));

async function tonto(...args: string[]): Promise<string> {
    let out = '';
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { out += String(chunk); return true; });
    try {
        await run(args);
    } finally {
        spy.mockRestore();
    }
    return out;
}

afterEach(() => { vi.unstubAllEnvs(); });

const busy = (...more: string[]) => state('Busy', 'individual Cem: Person { age = 40 }', 'individual Dora: Person { age = 50 }', loan('first', 'Cem', 'price = 3'), loan('second', 'Cem'), ...more);

describe.skipIf(process.platform === 'win32')('a saved state', () => {
    test('that satisfies the axioms settles what it shows, and only the rest is asked', async () => {
        const { asked } = pretend(), young = state('Young', ana), found = await proved({ ...young, ...busy('expect: #Cem.loans = 2') });
        expect(told(found)).toEqual(['old refuted Young', 'Conjecture "#Person.instances < 2" refuted Busy', 'twice independent Busy Young', 'free independent Young Busy']);
        expect(found).toMatchObject({ consistency: 'consistent', undecided: [], states: { used: [{ file: expect.stringMatching(/Busy\.state$/) }, { file: expect.stringMatching(/Young\.state$/) }], unused: [] } });
        // The text is there for whoever cannot open the file.
        expect(found.claims[0]).toMatchObject({ state: young['Young.state'], saved: { state: 'Young', line: 1, isUntested: true } });
        expect(found.claims[1].saved).not.toHaveProperty('isUntested');
        // Nothing is asked of consistency, nor of what can have instances and values. In "Young" nobody borrows anything, so another state is looked for in which "free" says something.
        expect(asked()).toEqual(['free']);
        expect(found.claims[3].sides!.true).toMatchObject({ isVacuous: true });
        expect(found.claims[2].sides!.false).not.toHaveProperty('isVacuous');
    });

    test('can be a variant of another one in its file, and each counts by itself', async () => {
        pretend();
        const file = { 'People.state': `${state('Minor', 'individual Ana: Person { age = 12 }', loan('first', 'Ana'))['Minor.state']}state Adult like Minor { Ana.age = 40 }\nstate Younger like Adult { Ana.age = 20 }
state Later after Adult { Ana.age = 21 }
state AlsoLater like Later {}
state Missing like Unknown {}
state Loop like Loop {}
` };
        const found = await proved(file, { conjectures: ['old'] }), names = (all: readonly { state?: string }[]) => all.map(one => one.state);
        // Only the last one is an adult of 30 or less.
        expect(told(found)).toEqual(['old refuted People']);
        expect(found.scope).toBe('standalone');
        expect(found.claims[0].saved).toMatchObject({ state: 'Younger' });
        expect([names(found.states!.used), names(found.states!.unused)]).toEqual([['Adult', 'Younger'], ['Minor']]);
    });

    test('is named in the answer, with what does not count', async () => {
        pretend();
        const root = folder({ ...model, ...state('Young', ana), ...busy('expect: #Cem.loans = 2'), ...state('Minor', 'individual Eda: Person { age = 12 }', loan('third', 'Eda')) });
        const out = (await tonto('prove', root, '--conjecture=old', '--conjecture=twice', '--time=1')).replaceAll(/[^\s(]*\/(?=\w+\.\w+)/g, '');
        expect(out).toBe(`Scope: standalone states.
The axioms of fleet are consistent.
Busy.state and Young.state satisfy them. Minor.state does not satisfy them, so nothing is concluded from that state.
rules.axioms:5:1  refuted  old
    It is false in Young.state, which satisfies the axioms. That state has no "expect", so check that it is as you mean it.
rules.axioms:7:1  independent  twice
    It is true in Busy.state, which satisfies the axioms.
    It is false in Young.state, which satisfies the axioms. That state has no "expect", so check that it is as you mean it.
1 independent, 1 refuted
`);
    });

    test('shows nothing if it breaks an axiom or does not have what it expects', async () => {
        pretend();
        const one = async (saved: Record<string, string>, axioms = model['rules.axioms']) => { const found = await proved({ ...saved, 'rules.axioms': axioms }, { conjectures: ['old'] }); return [...told(found), found.consistency, ...found.states!.unused.map(({ file }) => basename(file))]; };
        const refuted = ['old refuted Young', 'consistent'], minor = ['individual Eda: Person { age = 12 }', loan('third', 'Eda')];
        expect(await one(state('Young', ana))).toEqual(refuted);
        expect(await one(state('Young', ana, 'expect: #Person.instances = 1'))).toEqual(refuted);
        // A conjecture is no axiom, so nothing is broken where one is false.
        expect(await one(state('Young', ana, 'expect violation of old'))).toEqual(refuted);
        expect(await one(state('Young', ana, 'expect: #Person.instances = 2'))).toEqual(['old undecided', 'undecided', 'Young.state']);
        expect(await one(state('Minor', ...minor))).toEqual(['old undecided', 'undecided', 'Minor.state']);
        // Its author knows that this one breaks an axiom.
        expect(await one(state('Minor', ...minor, 'expect violation of adult'))).toEqual(['old undecided', 'undecided']);
        expect(await one(state('Young', 'individual Ana: Nobody'))).toEqual(['old undecided', 'undecided', 'Young.state']);
        // It counts under the axioms as they are now.
        expect(await one(state('Young', ana), model['rules.axioms'].replace('some Person.instances', '#Person.instances > 1'))).toEqual(['old undecided', 'undecided', 'Young.state']);
    });

    test('is preferred if it says that it is meant to refute the conjecture, of which nothing is reported then', async () => {
        pretend();
        const older = 'individual Longest: Person { age = 29 }', mistakes = async (files: Record<string, string>) => {
            const { claims, conflicts } = await proved(files);
            return claims.map(claim => [basename(claim.saved?.file ?? '', '.state'), mistakeIn(claim, conflicts, file => basename(file), 1)?.split('. ')[0]]).slice(0, 2);
        };
        expect(await mistakes(state('Young', ana))).toEqual([['Young', 'old is false in Young.state, which satisfies the axioms, so it does not follow from them'], ['', undefined]]);
        expect(await mistakes({ ...state('Young', ana), ...state('Meant', older, 'expect violation of old') })).toEqual([['Meant', undefined], ['', undefined]]);
        // It is meant for the other one.
        expect(await mistakes({ ...state('Meant', older, 'individual Ana: Person { age = 40 }', 'expect violation of "#Person.instances < 2"') })).toEqual([['Meant', expect.stringMatching(/^old is false/)], ['', undefined]].map((one, i) => i ? ['Meant', undefined] : one));
    });

    test('is of the ontology that its header names', async () => {
        pretend();
        const other = { 'zoo.tonto': 'ontology zoo\nkind Person { age: number }\n', 'Young.state': `state Young of zoo {\n${ana}\n}\n` }, root = folder({ ...model, ...other });
        const { ontologies } = await new TontoSession({ workspace: root }).prove([join(root, 'fleet.tonto')], { seconds: 1, conjectures: ['old'] });
        expect(ontologies).toMatchObject([{ consistency: 'undecided', claims: [{ verdict: 'undecided' }] }]);
        expect(ontologies[0]).not.toHaveProperty('states');
    });

    test('answers a query, unless that makes no sense in it', async () => {
        const { asked } = pretend(), young = state('Young', ana);
        expect(told(await proved(young, { queries: ['all p: Person | p.age > 30'] }))).toEqual(['all p: Person | p.age > 30 refuted Young']);
        expect(asked()).toEqual([]);
        // The name in the first one is that of an individual there. The state counts all the same.
        const found = await proved(young, { queries: ['let Ana = 30 | all p: Person | p.age > Ana', 'no Bicycle.instances', 'some Bicycle.instances'] });
        expect(found.claims.map(({ verdict }) => verdict)).toEqual(['undecided', 'undecided', 'refuted']);
        expect(found.states!.unused).toEqual([]);
    });

    test('is preferred if it shows more, or else if it is shorter', async () => {
        pretend();
        const old = state('Old', 'individual Fay: Person { age = 80 }', loan('fourth', 'Fay')), shows = async (...saved: Record<string, string>[]) => told(await proved(Object.assign({}, ...saved), { conjectures: ['free', 'old'] }));
        expect(await shows(state('Young', ana), old, busy())).toEqual(['old refuted Young', 'free independent Old Busy']);
        expect(await shows(state('Young', ana), state('Long', ana, '// The same with more words than the other one has'))).toEqual(['old refuted Young', 'free undecided Young']);
    });

    test('that breaks one invariant and nothing else shows that it does not follow from the others', async () => {
        const { asked } = pretend(), minor = ['individual Eda: Person { age = 12 }', loan('third', 'Eda')], nobody = state('Nobody', 'expect violation of used');
        const shown = async (...saved: Record<string, string>[]) => { const found = await proved(Object.assign({ ...busy() }, ...saved), { conjectures: ['old'], invariants: true }); return [...found.needed!.map(one => `${one.name} ${basename(one.state.file, '.state')} ${one.line}`), ...found.undecidedInvariants!.map(name => `${name}?`)]; };
        expect(await shown(nobody, state('Minor', ...minor, 'expect violation of adult'))).toEqual(['adult Minor 3', 'used Nobody 4']);
        // Vampire is asked of the conjecture alone.
        expect(asked()).toEqual(['old']);
        expect(await shown(nobody)).toEqual(['used Nobody 4', 'adult?']);
        expect(await shown()).toEqual(['adult?', 'used?']);
        // Its author does not expect it, and could have meant other facts.
        expect(await shown(state('Minor', ...minor))).toEqual(['adult?', 'used?']);
        // Without the one that is asked about, something else is still wrong there.
        expect(await shown(state('Minor', ...minor, 'individual Gus: Person', 'expect violation of adult', 'expect violation of Person.age [1]'))).toEqual(['adult?', 'used?']);
        expect(await shown(state('Minor', ...minor, 'expect violation of adult', 'expect: #Person.instances = 2'))).toEqual(['adult?', 'used?']);
        const both = `${model['rules.axioms']}invariant older: all b: Borrower | b.age >= 16\n`;
        expect(await shown({ 'rules.axioms': both }, state('Minor', ...minor, 'expect violation of adult', 'expect violation of older'))).toEqual(['adult?', 'used?', 'older?']);
        expect(await shown({ 'rules.axioms': both }, state('Minor', ...minor.map(line => line.replace('12', '17')), 'expect violation of adult'))).toEqual(['adult Minor 3', 'used?', 'older?']);
        const root = folder({ ...model, ...busy(), ...nobody, ...state('Minor', ...minor, 'expect violation of adult') }), out = async () => (await tonto('prove', root, '--conjecture=old', '--invariants', '--time=1')).replaceAll(/[^\s(]*\/(?=\w+\.\w+)/g, '');
        expect(await out()).toContain('\nadult (Minor.state) and used (Nobody.state) do not follow from the others, since the state beside each breaks nothing else.\nNo invariant follows from the others.\n');
        rmSync(join(root, 'Nobody.state'));
        expect(await out()).toContain('\nadult does not follow from the others, since Minor.state breaks nothing else.\nWhether used follows from the others is undecided.\n');
    });

    test('and a proof that disagree on an invariant leave it undecided', async () => {
        pretend(`--mode*"conjecture, used"*) ${proof('adult', 'goal')}`);
        const root = folder({ ...model, ...state('Young', ana) }), session = new TontoSession({ workspace: root });
        const ask = async () => { const { ontologies: [found] } = await session.prove([root], { seconds: 1, conjectures: [], invariants: true }); return [found.redundant!.map(one => one.name), found.needed!.map(one => one.name), found.undecidedInvariants]; };
        expect(await ask()).toEqual([['used'], [], ['adult']]);
        writeFileSync(join(root, 'Nobody.state'), state('Nobody', 'expect violation of used')['Nobody.state']);
        expect(await ask()).toEqual([[], [], ['adult', 'used']]);
    });

    test('that a proof contradicts is reported with the proof', async () => {
        const { asked } = pretend(`--mode*"conjecture, old"*) ${proof('adult', 'goal')} --mode*"(twice <=> ~ ? "*|--mode*"(twice <=> ~ (? "*) ${proof('used', 'goal')}`), root = folder(model), session = new TontoSession({ workspace: root });
        const ask = async () => { const { ontologies: [found] } = await session.prove([root], { seconds: 1, conjectures: ['old', 'twice'] }); return found; };
        expect((await ask()).claims[0]).toMatchObject({ verdict: 'proved' });
        const before = asked();
        for (const [name, text] of Object.entries({ ...state('Young', ana), ...busy() })) writeFileSync(join(root, name), text);
        const found = await ask(), reasons = found.claims.map(claim => explained(claim, [], file => basename(file), 1));
        expect(asked()).toEqual(before);
        expect(found.claims[0]).toMatchObject({ verdict: 'undecided', doubt: 'disagreement', uses: [{ label: 'the invariant adult' }], saved: { file: join(root, 'Young.state') } });
        expect(found.claims[0]).not.toHaveProperty('state');
        expect(reasons).toEqual(['There is a proof that it is always true, from the invariant adult (line 3), but it is false in Young.state, which satisfies the axioms. One of the two is wrong, which is a defect in Tonto or in the prover, and worth reporting.',
            `There is a proof that it is always false, from the invariant used (line 4), but it is true in Busy.state, which satisfies the axioms. One of the two is wrong, which is a defect in Tonto or in the prover, and worth reporting.
It is false in Young.state, which satisfies the axioms. That state has no "expect", so check that it is as you mean it.`]);
        rmSync(join(root, 'Young.state'));
        expect((await ask()).claims[0]).toMatchObject({ verdict: 'proved' });
    });

    test('and a contradiction between the axioms that it satisfies leave nothing to conclude', async () => {
        pretend(`--mode*"conjecture, nobody"*) ${proof('adult', 'used')}`);
        const files = { ...model, 'rules.axioms': `${model['rules.axioms']}conjecture nobody: no Loan.instances\n`, ...state('Young', ana) }, root = folder(files);
        const out = (await tonto('prove', root, '--time=1')).replaceAll(/[^\s(]*\/(?=\w+\.\w+)/g, '');
        expect(out).toBe('Scope: standalone states.\nNothing can be concluded from the axioms of fleet. A contradiction was derived from the invariant adult (rules.axioms:3) and the invariant used (rules.axioms:4), but Young.state satisfies them. One of the two is wrong, which is a defect in Tonto or in the prover, and worth reporting.\n');
        expect(await proved({ ...files })).toMatchObject({ consistency: 'disputed', claims: [], conflicts: [{ uses: [{}, {}] }] });
    });
});

test('a state that takes too long shows nothing until somebody waited for it', async () => {
    const root = folder({ ...model, ...state('Young', ana) }), { shared } = createTontoServices(NodeFileSystem), uri = (name: string) => URI.file(join(root, name));
    await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'model', uri: URI.file(root).toString() }]);
    const { premises } = await premisesOf(shared, shared.workspace.LangiumDocuments.getDocument(uri('fleet.tonto'))!, 'fleet', [{ source: uri('rules.axioms').toString(), text: model['rules.axioms'] }]);
    const used = async (milliseconds?: number) => (await premises!.evidence([], { exclusive: work => work(), milliseconds })).used.map(({ file }) => basename(file));
    expect(await used(-1)).toEqual([]);
    expect(await used()).toEqual(['Young.state']);
    expect(await used(-1)).toEqual(['Young.state']);
});

describe.skipIf(process.platform === 'win32')('an editor', () => {
    async function editor(files: Record<string, string>) {
        const root = folder({ ...model, ...files }), { shared } = createTontoServices(NodeFileSystem), memory = new ProofMemory();
        await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'model', uri: URI.file(root).toString() }]);
        await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
        return { root, look: (unsaved = model['rules.axioms'], scope?: string) => standaloneProof(shared, { scope, source: URI.file(join(root, 'rules.axioms')).toString(), unsaved: [{ source: URI.file(join(root, 'rules.axioms')).toString(), text: unsaved }], isRecall: true, seconds: 1 }, memory) };
    }

    test('knows what a saved state shows without a prover, and as it was saved last', async () => {
        vi.stubEnv('VAMPIRE', '/nowhere/vampire');
        const { root, look } = await editor(state('Young', ana)), shown = async (axioms?: string) => { const { found } = await look(axioms); return found && [...told(found), ...found.open!.claims.map(one => `${one.name} open`)]; };
        expect(await shown()).toEqual(['old refuted Young', 'Conjecture "#Person.instances < 2" open', 'twice open', 'free open']);
        expect((await look()).found?.scope).toBe('standalone');
        expect(await look(undefined, 'history')).toEqual({ problem: { message: expect.stringContaining('Unsupported scope "history"') } });
        expect((await look()).reasons).toEqual(['It is false in Young.state, which satisfies the axioms. That state has no "expect", so check that it is as you mean it.']);
        // What the editor has not saved of the axioms counts too.
        expect((await shown(model['rules.axioms'].replace('p.age > 30', 'p.age > 10')))![0]).toBe('old open');
        expect((await shown(model['rules.axioms'].replace('>= 18', '>= 18\ninvariant older: all p: Person | p.age > 25')))![0]).toBe('old open');
        writeFileSync(join(root, 'Young.state'), state('Young', ana.replace('20', '35'))['Young.state']);
        expect((await shown())![0]).toBe('old open');
        rmSync(join(root, 'Young.state'));
        expect(await shown()).toBeUndefined();
    });

    test('knows without a prover that no invariant is left to ask about', async () => {
        vi.stubEnv('VAMPIRE', '/nowhere/vampire');
        const axioms = 'axioms rules of fleet\ndefinition: Borrower iff some loans\ninvariant used: some Person.instances\n', all = 'individual Cem: Person { age = 40 }\n' + loan('first', 'Cem', 'price = 3');
        const { look } = await editor({ 'rules.axioms': axioms, ...state('Nobody', 'expect violation of used'), ...state('All', all) }), { found } = await look(axioms);
        expect([found?.open, found?.needed?.map(one => one.name)]).toEqual([{ claims: [], isRest: false }, ['used']]);
    });
});
