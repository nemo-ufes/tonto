import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { TontoSession } from '../src/api.js';
import { findZ3 } from '../src/prove.js';
import { reasoningCapabilities } from '../src/reasoning.js';
import { renderProofs } from '../src/proof-report.js';

afterEach(() => vi.unstubAllEnvs());
const missing = () => { for (const name of ['VAMPIRE', 'Z3', 'CVC5']) vi.stubEnv(name, '/nowhere/' + name); };
function model(state = false) {
    const root = mkdtempSync(join(tmpdir(), 'tonto-fallback-')), file = join(root, 'shop.tonto');
    writeFileSync(file, 'ontology shop axioms rules\nkind Book');
    writeFileSync(join(root, 'rules.axioms'), 'axioms rules of shop\ninvariant populated: some Book.instances\nconjecture empty: no Book.instances');
    if (state) writeFileSync(join(root, 'Today.state'), 'state Today of shop { individual A: Book }');
    return { file, session: new TontoSession({ workspace: root }) };
}

test('missing provers preserve saved-state evidence and distinguish unavailable reasoning', async () => {
    missing();
    const saved = model(true), found = await saved.session.prove([saved.file]);
    expect(found.ontologies[0]).toMatchObject({ consistency: 'consistent', claims: [{ verdict: 'refuted', saved: { state: 'Today' } }] });
    const unsaved = model(), open = await unsaved.session.prove([unsaved.file], { seconds: 1 });
    expect(open.ontologies[0]).toMatchObject({ consistency: 'undecided', claims: [{ verdict: 'undecided', doubt: 'unavailable' }] });
    expect(renderProofs(open, file => file, 1)).toContain('No external prover is available');
});

test('capability discovery explains every missing override', async () => {
    const capabilities = await reasoningCapabilities({ VAMPIRE: '/missing/vampire', Z3: '/missing/z3', CVC5: '/missing/cvc5' });
    expect(capabilities.engines).toHaveLength(4);
    for (const engine of capabilities.engines.filter(e => !e.bundled)) expect(engine).toMatchObject({ problem: expect.stringContaining('override'), installation: expect.stringMatching(/^https:/) });
    expect(capabilities.builtIn.join(' ')).toContain('cached proofs');
});

const z3 = findZ3({ PATH: process.env.PATH, Z3: process.env.TONTO_TEST_Z3 });
test.skipIf(!z3)('Z3 can prove and find a consistency witness without Vampire', async () => {
    missing(); vi.stubEnv('Z3', z3!);
    const { file, session } = model();
    const result = await session.prove([file], { queries: ['all b: Book | Book(b)'], seconds: 3 });
    expect(result.ontologies[0].claims[0].verdict).toBe('proved');
    expect(result.ontologies[0].consistency).toBe('consistent');
});

/** Provers of which some do not work, as after an update or on another computer. */
describe.skipIf(process.platform === 'win32')('a prover that does not work', () => {
    const program = (script: string) => {
        const file = join(mkdtempSync(join(tmpdir(), 'tonto-prover-')), 'prover');
        writeFileSync(file, script);
        chmodSync(file, 0o755);
        return file;
    };
    const unstartable = () => program('#!/nowhere/interpreter\n');
    const query = 'all b: Book | Book(b)';

    test('leaves its questions to the others, and the report says so', async () => {
        for (const [vampire, why] of [[unstartable(), /^Vampire could not be started/], [program('#!/bin/sh\ncat > /dev/null; echo "% Parsing Error on line 3: parse error"; exit 4\n'), /^Vampire could not read the problem/]] as const) {
            missing(); vi.stubEnv('VAMPIRE', vampire).stubEnv('TONTO_Z3_WASM', '1');
            const { file, session } = model(), found = await session.prove([file], { queries: [query], seconds: 5 });
            expect(found.ontologies[0]).toMatchObject({ consistency: 'consistent', claims: [{ verdict: 'proved', solver: 'z3-wasm' }], failedProvers: [{ name: 'Vampire', why: expect.stringMatching(why) }] });
            expect(renderProofs(found, one => one, 5)).toMatch(/Vampire could not .* The other provers were asked instead\./);
        }
    });

    test.skipIf(spawnSync('vampire', ['--version']).status !== 0)('is asked again if its answer was cut off', async () => {
        const seen = mkdtempSync(join(tmpdir(), 'tonto-seen-'));
        // Of each search it says the first time only that there is a situation, and not which.
        const vampire = program(`#!/bin/sh
case "$*" in *fmb*) ;; *) exec vampire "$@";; esac
problem=$(cat)
seen="${seen}/$(printf '%s' "$problem" | cksum | tr -d ' ')"
if [ -e "$seen" ]; then printf '%s\\n' "$problem" | exec vampire "$@"; fi
touch "$seen"
echo '% SZS status CounterSatisfiable for problem'
`);
        missing(); vi.stubEnv('VAMPIRE', vampire);
        const { file, session } = model();
        writeFileSync(join(file, '..', 'rules.axioms'), 'axioms rules of shop\ninvariant populated: #Book.instances > 1');
        const { ontologies: [{ examples: [example] = [] }] } = await session.examples([file], { seconds: 10 });
        expect(example).toMatchObject({ satisfied: { verdict: 'found', state: expect.stringMatching(/individual book2: Book/) } });
    });

    test('is an error if nobody else can be asked', async () => {
        missing(); vi.stubEnv('VAMPIRE', unstartable());
        const { file, session } = model();
        await expect(session.prove([file], { seconds: 1 })).rejects.toThrow(/^Vampire could not be started/);
    });

    test('is replaced by the bundled one if it is Z3', async () => {
        for (const broken of [unstartable(), program('#!/bin/sh\nexit 127\n')]) {
            missing(); vi.stubEnv('Z3', broken).stubEnv('TONTO_Z3_WASM', '1');
            const { file, session } = model(), found = await session.prove([file], { queries: [query], seconds: 5 });
            expect(found.ontologies[0]).toMatchObject({ claims: [{ verdict: 'proved', solver: 'z3-wasm' }], failedProvers: [{ name: 'Z3' }] });
        }
    });

    test('or that gives up early leaves the rest of its time to Z3', async () => {
        missing(); vi.stubEnv('VAMPIRE', program('#!/bin/sh\ncat > /dev/null; exit 1\n')).stubEnv('TONTO_Z3_WASM', '1');
        const { file, session } = model(), found = await session.prove([file], { queries: [query], seconds: 5 });
        expect(found.ontologies[0]).toMatchObject({ consistency: 'consistent', claims: [{ verdict: 'proved', solver: 'z3-wasm' }] });
        expect(found.ontologies[0].failedProvers).toBeUndefined();
    });

    test('is not the reason why Z3 alone has more than its head start', async () => {
        // It takes longer for each question than it has beside Vampire.
        missing(); vi.stubEnv('Z3', program(`#!/bin/sh\ntext=$(cat); case "$text" in *'(not $all_b'*) sleep 1.1; echo unsat; echo "(said.goal)";; *) echo unknown;; esac\n`));
        const { file, session } = model(true), found = await session.prove([file], { queries: [query], seconds: 8 });
        expect(found.ontologies[0].claims).toMatchObject([{ verdict: 'proved' }]);
    });
});
