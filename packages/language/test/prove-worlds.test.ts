import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { example, ontology } from './prove.random.js';

const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;

// What is false in a world of one or two things has a counterexample that the prover finds, and none has a proof.
describe.runIf(isInstalled)('the prover agrees with every small world', () => {
    test.each([0, 1, 2, 3, 4, 5].map(i => i * 10))('from seed %i', async from => {
        for (let seed = from; seed < from + 10; seed++) {
            const { axioms, claims } = example(seed), root = mkdtempSync(join(tmpdir(), 'tonto-worlds-'));
            writeFileSync(join(root, 'letters.tonto'), ontology);
            writeFileSync(join(root, 'rules.axioms'), axioms);
            const { ontologies: [{ claims: found, consistency }] } = await new TontoSession({ workspace: root }).prove([root], { seconds: 1 });
            if (consistency !== 'consistent') continue;
            for (const { name, isFalse } of claims) {
                const { verdict } = found.find(claim => claim.name === name)!;
                if (verdict !== 'refuted') expect({ seed, name, verdict, isFalse: isFalse(1) || isFalse(2) }).toEqual({ seed, name, verdict, isFalse: false });
            }
        }
    });
});
