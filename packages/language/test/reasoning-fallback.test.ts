import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, test, vi } from 'vitest';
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
