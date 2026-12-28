import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TontoSession } from '../src/api.js';
import { findCvc5 } from '../src/prove.js';
import { ProofMemory } from '../src/proof-memory.js';
import { coreOf, obligation } from '../src/state/cvc5.js';
import { resolveAxioms } from '../src/state/evaluate.js';
import { claimsOf } from '../src/state/questions.js';
import { smtlibOf } from '../src/state/smtlib.js';
import { TRANSLATED_STATES } from './translations.fixture.js';

const folder = fileURLToPath(new URL('../../../docs/examples/', import.meta.url));
const read = (name: string) => readFileSync(join(folder, name), 'utf8');
const cvc5 = findCvc5({ PATH: process.env.PATH, CVC5: process.env.TONTO_TEST_CVC5 });
const total = '#AdministrativeDivision.instances = #RegionalType.instances.instances + #IntermediateType.instances.instances + #MunicipalType.instances.instances';
const depth = 'all d: AdministrativeDivision | #d.parent+ <= 2';
const divisions = { ontology: read('divisions/divisions.tonto'), axioms: read('divisions/hierarchy.axioms'), queries: [total, depth] };
const sets = { ontology: read('structures/sets.tonto'), axioms: read('structures/membership.axioms') };
const transport = { ontology: read('transport/transport.tonto'), queries: ['VehicleType.instances.instances = Vehicle.instances'] };
const run = (text: string, ...args: string[]) => spawnSync(cvc5!, ['--lang=smt2', '--tlimit-per=3000', ...args], { input: text, encoding: 'utf8', timeout: 6000 });

afterEach(() => vi.unstubAllEnvs());

test('the export keeps identities, relations, closure, joins, counts and separate query goals', async () => {
    const { theory } = await resolveAxioms(divisions);
    const { text, omitted } = smtlibOf(theory!, '');
    expect(omitted).toEqual([]);
    for (const word of ['(declare-const instances_RegionalType (Set D))', '(declare-const id_RegionalType D)', '(rel.join', '(rel.tclosure',
        '(set.card', '(tuple', 'regionalRoots', 'counterexample to the queries', ':named goal', '(check-sat)']) expect(text).toContain(word);
    expect(text).not.toContain('noContainmentCycle');
    expect(text.match(/:named goal/g)).toHaveLength(1);
});

test('only closed partitions and functional paths license the reductions', async () => {
    const { theory } = await resolveAxioms(divisions);
    const [count, path] = claimsOf(theory!).filter(c => c.isQuery);
    expect(obligation(theory!, count.axiom)?.text).toContain('(set.inter population');
    expect(obligation(theory!, path.axiom)?.text).toContain('(step node2 node3)');
    const changed = { ...theory!, schema: Object.assign(Object.create(theory!.schema), {
        groups: theory!.schema.groups.map(g => ({ ...g, enumerated: false }))
    }) };
    expect(obligation(changed, count.axiom)?.text).not.toContain('(set.inter population');
    const branching = { ...theory!, checks: theory!.checks.filter(c => !c.name.includes('parent [')) };
    expect(obligation(branching, path.axiom)?.text).not.toContain('(step node2 node3)');
});

test('the solver only settles a claim with a complete core that includes its goal', () => {
    const o = { text: '', origins: new Map([['goal', []], ['a0', []]]) };
    expect(coreOf('unsat\n(\na0\ngoal\n)\n', o)).toEqual(['a0', 'goal']);
    for (const text of ['unsat', 'unsat\n(goal', 'unknown\n(goal)', 'unsat\n(a0)', 'unsat\n(a2 goal)', '(error "bad")\nunsat\n(goal)']) expect(coreOf(text, o)).toBeUndefined();
    expect(findCvc5({ CVC5: '/nowhere/cvc5' })).toBeUndefined();
    const m = new ProofMemory();
    m.keepNativeProof('first', ['a0', 'goal']);
    expect(m.nativeProof('first')).toEqual(['a0', 'goal']);
    expect(m.nativeProof('second')).toBeUndefined();
});

test.skipIf(process.platform === 'win32')('a failed solver, unknown or a spurious model leaves the claim undecided', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'tonto-cvc5-')), file = join(workspace, 'shop.tonto');
    writeFileSync(file, 'ontology shop\nkind Book');
    for (const [i, result] of ['echo unknown', 'echo unsat; echo "(goal)"; exit 1',
        'echo sat; echo "((define-fun instances_Book () (Set D) (as set.empty (Set D))))"'].entries()) {
        const program = join(workspace, 'solver' + i);
        writeFileSync(program, '#!/bin/sh\ncat > /dev/null\n' + result + '\n', { mode: 0o755 });
        vi.stubEnv('CVC5', program).stubEnv('VAMPIRE', '/nowhere/vampire');
        const { ontologies: [o] } = await new TontoSession({ workspace }).prove([file], { queries: ['no Book.instances'], seconds: 1 });
        expect(o.claims[0].verdict).toBe('undecided');
    }
});

describe.skipIf(!cvc5)('with cvc5', () => {
    test('a closed state admits a counterexample exactly when the formula is false', async () => {
        for (const [query, result] of [['#Book.instances = 2', 'unsat'], ['#Book.instances <= 1', 'sat']]) {
            const { theory } = await resolveAxioms({ ontology: 'ontology shop\nkind Book', state: 'state Today of shop { individual A, B: Book }', queries: [query] });
            const { text, omitted } = smtlibOf(theory!, '');
            expect(omitted).toEqual([]);
            expect(text).toContain('(set.card instances_Book)');
            expect(text).not.toContain('to_real');
            expect(run(text).stdout.trim()).toBe(result);
        }
    });
    test('the SMT-LIB of every translated state parses, including partial translations', async () => {
        for (const request of [...TRANSLATED_STATES, divisions, sets, transport, { ontology: read('structures/orders.tonto'), axioms: read('structures/comparison.axioms') }]) {
            const { theory } = await resolveAxioms(request);
            const { text } = smtlibOf(theory!, '');
            const result = run(text, '--parse-only');
            expect(result.status, [theory!.name, result.stdout, result.stderr].join(' ')).toBe(0);
        }
    });
    test('a renamed hierarchy gives the same two proofs', async () => {
        const rename = (s: string) => s.replaceAll('AdministrativeDivision', 'Unit').replaceAll('ItalianMunicipality', 'Commune').replaceAll('parent', 'container');
        const { theory } = await resolveAxioms({ ontology: rename(divisions.ontology), axioms: rename(divisions.axioms), queries: divisions.queries.map(rename) });
        for (const q of claimsOf(theory!).filter(q => q.isQuery)) expect(run(obligation(theory!, q.axiom)!.text).stdout.trim()).toBe('unsat');
    });
    test('without acyclicity insertion need not increase the count', async () => {
        const { theory } = await resolveAxioms({ ...sets, axioms: sets.axioms.replace('invariant: acyclic members', '') });
        const q = claimsOf(theory!).find(c => c.name === 'Numeral.next')!;
        expect(run(obligation(theory!, q.axiom)!.text).stdout.trim()).toBe('sat');
    });
    test.skipIf(process.platform === 'win32')('the CLI proof portfolio finds all three proofs and reports the source premises', async () => {
        vi.stubEnv('CVC5', cvc5!).stubEnv('VAMPIRE', '/nowhere/vampire');
        for (const [file, request, why] of [
            ['divisions/divisions.tonto', { queries: [total, depth] }, ['byForm', 'regionalRoots']],
            ['structures/sets.tonto', { conjectures: ['Numeral.next'] }, ['acyclic members']],
            ['transport/transport.tonto', { queries: transport.queries }, ['VehicleType']]
        ] as const) {
            const session = new TontoSession({ workspace: join(folder, file.split('/')[0]) });
            const { ontologies: [o] } = await session.prove([join(folder, file)], { ...request, seconds: 3 });
            expect(o.claims).toHaveLength(why.length);
            o.claims.forEach((c, i) => {
                expect(c).toMatchObject({ verdict: 'proved', solver: 'cvc5' });
                expect(c.uses.some(u => u.label.includes(why[i]))).toBe(true);
            });
            vi.stubEnv('CVC5', '/nowhere/cvc5');
            const recalled = await session.prove([join(folder, file)], { ...request, seconds: 1 });
            expect(recalled.ontologies[0].claims.map(c => c.verdict)).toEqual(o.claims.map(c => c.verdict));
            vi.stubEnv('CVC5', cvc5!);
        }
    });
    test.skipIf(process.platform === 'win32')('a finite model is replayed as a new state in an open power type', async () => {
        vi.stubEnv('CVC5', cvc5!).stubEnv('VAMPIRE', '/nowhere/vampire');
        const workspace = mkdtempSync(join(tmpdir(), 'tonto-cvc5-')), file = join(workspace, 'transport.tonto');
        writeFileSync(file, transport.ontology);
        const session = new TontoSession({ workspace }), query = 'VehicleType.instances = {Vehicle}';
        const { ontologies: [o] } = await session.prove([file], { queries: [query], seconds: 3 });
        expect(o.claims[0]).toMatchObject({ verdict: 'refuted', solver: 'cvc5', state: expect.stringContaining('specializes Vehicle') });
        const replay = await session.evaluateState({ source: o.claims[0].state!, queries: [query] });
        expect(replay.answers.map(q => q.result)).toEqual(['false']);
    });
});
