import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { standaloneProof } from '../src/lsp/standalone-proof.js';
import { ProofMemory } from '../src/proof-memory.js';
import { findVampire } from '../src/prove.js';
import type { Problem } from '../src/state/questions.js';
import { createTontoServices } from '../src/tonto-module.js';
import { Turns } from '../src/turns.js';
import { canonicalRealPath } from '../src/utils/paths.js';

/** A problem with these axioms, by their names, and a goal, which is defined as the author's conjecture. */
function problem(axioms: Record<string, string>, { goal, name = 'claim', declared = 'thing > $o' }: { goal?: string; name?: string; declared?: string } = {}): Problem {
    const text = [`tff(p_decl, type, p: ${declared}). % P`, 'tff(q_decl, type, q: thing > $o).', ...Object.entries(axioms).map(([name, body]) => `% said: ${name}\ntff(${name}, axiom,\n    ${body}).`),
        ...goal ? [`tff(${name}_decl, type, ${name}: $o).`, `tff(${name}, definition,\n    (${name} <=> ${goal})).`, `tff(goal, conjecture, ${name}).`] : [], ''].join('\n');
    return { scope: 'standalone', text, names: undefined!, origins: new Map(), singles: [], isApproximated: false, searches: [] };
}

describe('a memory of proofs', () => {
    const first = { one: 'p(a)', two: '! [X: thing]: (p(X) => q(X))', three: 'p(b)' };

    test('knows a proof by the statements that it uses, whatever they are called', () => {
        const memory = new ProofMemory(), read = (...given: Parameters<typeof problem>) => memory.read(problem(...given));
        memory.keepProof(read(first, { goal: 'q(a)' }), ['two', 'one', 'claim', 'goal']);
        expect(memory.proofOf(read(first, { goal: 'q(a)' }))).toEqual(['two', 'one', 'claim', 'goal']);
        // Others can come and go, and an author can rename and move what is there.
        expect(memory.proofOf(read({ new: 'q(c)', second: first.two, first: first.one }, { goal: 'q(a)', name: 'renamed' }))).toEqual(['second', 'first', 'renamed', 'goal']);
        // The proof says nothing about another goal, without one of its statements, or if a symbol means something else.
        expect(memory.proofOf(read(first, { goal: 'q(b)' }))).toBeUndefined();
        expect(memory.proofOf(read({ one: first.one, three: first.three }, { goal: 'q(a)' }))).toBeUndefined();
        expect(memory.proofOf(read(first, { goal: 'q(a)', declared: '$int > $o' }))).toBeUndefined();
        // Of the proofs that hold, the one from the fewest statements says most.
        memory.keepProof(read({ ...first, direct: 'q(a)' }, { goal: 'q(a)' }), ['direct', 'claim', 'goal']);
        expect(memory.proofOf(read({ ...first, direct: 'q(a)' }, { goal: 'q(a)' }))).toEqual(['direct', 'claim', 'goal']);
        expect(memory.proofOf(read(first, { goal: 'q(a)' }))).toEqual(['two', 'one', 'claim', 'goal']);
    });

    test('keeps a proof that is not understood out, and one without statements to its own problem', () => {
        const memory = new ProofMemory(), read = (...given: Parameters<typeof problem>) => memory.read(problem(...given));
        memory.keepProof(read(first, { goal: 'q(a)' }), ['two', 'unheard_of']);
        expect(memory.isEmpty).toBe(true);
        memory.keepProof(read(first, { goal: 'q(a)' }), []);
        expect(memory.proofOf(read(first, { goal: 'q(a)' }))).toEqual([]);
        expect(memory.proofOf(read({ ...first, four: 'q(c)' }, { goal: 'q(a)' }))).toBeUndefined();
    });

    test('tells the same question from the same problem, and what it was about others', () => {
        const memory = new ProofMemory(), read = (...given: Parameters<typeof problem>) => memory.read(problem(...given));
        const asked = read(first, { goal: 'q(b)' }), later = read({ one: first.one }, { goal: 'q(b)' });
        expect(asked.key).not.toBe(later.key);
        expect(asked.key).toBe(read({ uno: first.one, due: first.two, tre: first.three }, { goal: 'q(b)', name: 'other' }).key);
        memory.keepCounterexample(asked, { plain: 'state A of b {\n}' });
        memory.keepCounterexample(asked, { isBare: true });
        expect(memory.counterexamplesOf(later).map(({ key, plain }) => [key === asked.key, plain])).toEqual([[true, undefined], [true, 'state A of b {\n}']]);
        expect(memory.earlierOf(later)).toBe('refuted');
        expect(memory.earlierOf(read(first, { goal: 'q(c)' }))).toBeUndefined();
        // More time is another question, and less is none.
        memory.keepSilence(asked, 'ask', { seconds: 10, doubt: 'time' });
        memory.keepSilence(asked, 'ask', { seconds: 2, doubt: 'calculation' });
        expect(memory.silenceOf(asked, 'ask')).toEqual({ seconds: 10, doubt: 'time' });
        expect([memory.silenceOf(asked, 'hasty'), memory.silenceOf(later, 'ask')]).toEqual([undefined, undefined]);
    });

    test('outlasts the process in a file, and does without one that cannot be read', () => {
        const file = join(mkdtempSync(join(tmpdir(), 'tonto-memory-')), 'kept', 'proofs.json'), asked = problem(first, { goal: 'q(a)' }), memory = new ProofMemory(file);
        memory.save();
        expect(existsSync(file)).toBe(false);
        memory.prover = 'Vampire 5';
        memory.keepProof(memory.read(asked), ['one', 'goal']);
        memory.save();
        const next = new ProofMemory(file);
        expect([next.prover, next.proofOf(next.read(asked))]).toEqual(['Vampire 5', ['one', 'goal']]);
        expect(new ProofMemory(file).isEmpty).toBe(false);
        const saved = JSON.parse(readFileSync(file, 'utf8'));
        expect(saved).toMatchObject({ scope: 'standalone', semantics: expect.any(Number) });
        for (const change of [{ scope: undefined }, { semantics: undefined }, { scope: 'history' }, { semantics: saved.semantics + 1 }]) {
            writeFileSync(file, JSON.stringify({ ...saved, ...change }));
            const incompatible = new ProofMemory(file);
            expect(incompatible.isEmpty).toBe(true);
            expect(incompatible.prover).toBeUndefined();
        }
        for (const text of ['{"format": 1', '{"format": 0, "proofs": []}', '[]', '{"format": 1}']) {
            writeFileSync(file, text);
            expect(new ProofMemory(file).isEmpty, text).toBe(true);
        }
    });
});

const hr = `ontology hr axioms rules
kind Person { age: number }
kind Organization
role Employee specializes Person
role Employer specializes Organization
relator Employment {
    @mediation [1..*] -- [1] (employee) Employee
    @mediation [1..*] -- [1] (employer) Employer
}`;
const rules = `axioms rules of hr
invariant adult: all e: Employee | e.age >= 18
conjecture grown: all e: Employment | e.employee.age > 10
conjecture old: all p: Person | p.age > 3
`;

/** Asks as an editor does about a text that changes. */
async function editor() {
    const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-memory-'))), source = URI.file(join(folder, 'rules.axioms')).toString(), memory = new ProofMemory(join(folder, 'proofs.json'));
    writeFileSync(join(folder, 'hr.tonto'), hr);
    writeFileSync(join(folder, 'rules.axioms'), rules);
    const { shared } = createTontoServices(NodeFileSystem);
    await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'model', uri: URI.file(folder).toString() }]);
    await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
    const ask = (text: string, isRecall: boolean, given: { at?: { line: number; column: number }; seconds?: number; examples?: boolean } = {}, from = memory, signal?: AbortSignal, how?: Parameters<typeof standaloneProof>[4]) =>
        standaloneProof(shared, { source, unsaved: [{ source, text }], isRecall, seconds: 5, ...given }, from, signal, how);
    const known = async (text: string, from = memory) => {
        const { found } = await ask(text, true, {}, from);
        return found && [...found.claims.map(({ name, line, verdict }) => `${name}:${line} ${verdict}`), ...found.open!.claims.map(({ name, earlier }) => `${name} was ${earlier}`), ...found.redundant!.map(({ name }) => `${name} follows`), ...found.open!.isRest ? ['rest'] : []];
    };
    return { folder, memory, ask, known };
}

const vampire = (() => { try { return findVampire(); } catch { return undefined; } })();

describe.skipIf(!vampire)('what is known after an edit', () => {
    test('is no reason to show no state where none could be written before', async () => {
        const { ask, memory, folder } = await editor(), given = { at: { line: 2, column: 1 }, examples: true };
        expect((await ask(rules, false, given)).view).toMatchObject({ allowed: expect.any(String), forbidden: expect.any(String) });
        memory.save();
        // An older version can have found situations without being able to write them, and what it kept outlasts it.
        const file = join(folder, 'proofs.json'), saved = JSON.parse(readFileSync(file, 'utf8')) as { models: [string, { key: string }[]][] };
        expect(saved.models.length).toBeGreaterThan(1);
        writeFileSync(file, JSON.stringify({ ...saved, models: saved.models.map(([goal, all]) => [goal, all.map(({ key }) => ({ key }))]) }));
        expect((await ask(rules, false, given, new ProofMemory(file))).view).toMatchObject({ allowed: expect.any(String), forbidden: expect.any(String) });
    });
    test('is whatever the edit does not concern', async () => {
        const { ask, known, memory, folder } = await editor(), all = ['grown:3 proved', 'old:4 refuted'];
        expect(await known(rules)).toBeUndefined();
        const { found, basis } = await ask(rules, false);
        expect(found).not.toHaveProperty('open');
        expect(await known(rules)).toEqual(all);
        // One conjecture is not about the other.
        const other = rules.replace('p.age > 3', 'p.age > 4');
        expect(await known(other)).toEqual(['grown:3 proved', 'old was undefined']);
        expect((await ask(other, true)).basis).toBe(basis);
        // Neither what is said about the text nor a name is part of the question.
        expect(await known(rules.replace('conjecture old', '// As it seems\n\nconjecture aged'))).toEqual(['grown:3 proved', 'aged:6 refuted']);
        // A proof does not need to know of further axioms. A state has to satisfy them.
        const more = `${rules}invariant one: #Organization.instances < 3\n`, less = `${rules}invariant wise: all p: Person | p.age > 3\n`;
        expect(await known(more)).toEqual([...all, 'rest']);
        expect(await known(less)).toEqual(['grown:3 proved', 'old was refuted', 'rest']);
        expect((await ask(less, true)).basis).not.toBe(basis);
        // Without the axiom that it uses, there is no proof.
        expect(await known(rules.replace('>= 18', '>= 8'))).toEqual(['old:4 refuted', 'grown was proved', 'rest']);
        // What follows as an invariant follows as a conjecture.
        const repeated = `${rules}invariant again: all e: Employee | e.age > 17\n`;
        await ask(repeated, false);
        expect(await known(repeated)).toEqual([...all, 'again follows']);
        expect(await known(repeated.replace('invariant again', 'conjecture again'))).toEqual([...all, 'again:5 proved']);
        // Another process knows as much.
        memory.save();
        const next = new ProofMemory(join(folder, 'proofs.json'));
        expect(await known(rules, next)).toEqual(all);
        const state = (await ask(rules.replace('conjecture old', 'conjecture aged'), true, {}, next)).found!.claims[1].state;
        expect(state).toMatch(/^state AgedFails of hr \{[^]*\n {4}expect violation of aged\n\}\n$/);
    });
});

describe.skipIf(process.platform === 'win32')('a prover', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    test('is asked again only for what it was not asked, or for longer', async () => {
        const { folder, ask } = await editor(), program = join(folder, 'vampire'), log = join(folder, 'log');
        writeFileSync(program, `#!/bin/sh\ntext=$(cat)\ncase "$1 $text" in --mode*"tff(goal, conjecture, "*) echo "$text" | grep "tff(goal" >> "${log}";; esac\n[ "$1" = --version ] && echo "Vampire 0"\nexit 0\n`);
        chmodSync(program, 0o755);
        vi.stubEnv('VAMPIRE', program);
        const asked = () => { const said = existsSync(log) ? [...readFileSync(log, 'utf8').matchAll(/conjecture, (\w+)/g)].map(one => one[1]) : []; writeFileSync(log, ''); return said; };
        const at = { line: 3, column: 1 };
        expect((await ask(rules, false, { at })).found!.claims).toMatchObject([{ name: 'grown', verdict: 'undecided', seconds: 5 }]);
        expect(asked()).toEqual(['grown']);
        expect((await ask(rules, false, { at })).found!.claims).toMatchObject([{ verdict: 'undecided', seconds: 5 }]);
        expect(asked()).toEqual([]);
        await ask(rules.replace('conjecture old', 'conjecture aged'), false);
        expect(asked().filter(name => name !== 'adult')).toEqual(['aged']);
        await ask(rules, false, { at, seconds: 20 });
        expect(asked()).toEqual(['grown']);
        expect((await ask(rules, true)).found!.claims).toMatchObject([{ name: 'grown', seconds: 20 }, { name: 'old', seconds: 5 }]);
        // An axiom that is gone or new can make a difference to all of them.
        await ask(rules.replace('>= 18', '>= 19'), false, { at });
        expect(asked()).toEqual(['grown']);
    });

    test('answers two at a time that ask the same only once, and the one if the other is stopped', async () => {
        const { folder, ask } = await editor(), program = join(folder, 'vampire'), log = join(folder, 'log');
        // Nothing contradicts the axioms, and it takes a while to say so.
        writeFileSync(program, `#!/bin/sh\n[ "$1" = --version ] && exit 0\ntext=$(cat)\ncase "$1 $text" in --mode*"tff(goal, conjecture, "*) echo "$text" | grep "tff(goal" >> "${log}"; exit 1;; --mode*) echo consistency >> "${log}"; sleep 0.3; exit 1;; *"tff(goal, conjecture, "*) exit 1;; esac\nsleep 0.2\necho "% SZS status Satisfiable for problem"\n`);
        chmodSync(program, 0o755);
        vi.stubEnv('VAMPIRE', program);
        // Only a consistency that is not obvious is asked about.
        const text = `${rules}invariant some: some Person.instances\n`, turns = new Turns(4), asked = () => { const said = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => /conjecture, (\w+)/.exec(line)?.[1] ?? line).sort() : []; writeFileSync(log, ''); return said; };
        const both = await Promise.all([3, 4].map(line => ask(text, false, { at: { line, column: 1 } }, undefined, undefined, { turns })));
        expect(both.map(({ found }) => found!.claims.map(claim => claim.name))).toEqual([['grown'], ['old']]);
        expect(asked()).toEqual(['consistency', 'grown', 'old']);
        const stop = new AbortController(), other = text.replace('>= 18', '>= 19'), stopped = ask(other, false, { at: { line: 3, column: 1 } }, undefined, stop.signal, { turns }), stays = ask(other, false, { at: { line: 4, column: 1 } }, undefined, undefined, { turns });
        const refused = expect(stopped).rejects.toThrow();
        await vi.waitFor(() => { expect(readFileSync(log, 'utf8')).toContain('consistency'); });
        stop.abort();
        await refused;
        expect((await stays).found).toMatchObject({ consistency: 'consistent', claims: [{ name: 'old', verdict: 'undecided' }] });
        expect(asked()).toEqual(['consistency', 'consistency', 'old']);
    });

    test('says that a question waits while others have every turn, and gives it all of its time then', async () => {
        const { folder, ask } = await editor(), program = join(folder, 'vampire');
        writeFileSync(program, '#!/bin/sh\n[ "$1" = --version ] || sleep 0.3\nexit 1\n');
        chmodSync(program, 0o755);
        vi.stubEnv('VAMPIRE', program);
        const turns = new Turns(1), told: string[] = [], run = (line: number) => ask(rules, false, { at: { line, column: 1 }, seconds: 2 }, undefined, undefined, { turns, waits: isWaiting => told.push(`${line} ${isWaiting ? 'waits' : 'goes on'}`) });
        const both = await Promise.all([run(3), run(4)]);
        expect(both.map(({ found }) => found!.claims[0].seconds)).toEqual([2, 2]);
        expect(told.slice(0, 2)).toEqual([expect.stringMatching(/waits$/), expect.stringMatching(/goes on$/)]);
    });
});
