import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { example, ontology } from './prove.random.js';

const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;

// What is false in a world of up to two things has a counterexample that the prover finds, and none has a proof. What is true in one is not settled as false.
describe.runIf(isInstalled).concurrent('the prover agrees with every small world', () => {
    test.each([0, 20, 40])('from seed %i', { timeout: 90_000 }, async from => {
        for (let seed = from; seed < from + 20; seed++) {
            const { axioms, claims, open } = example(seed), root = mkdtempSync(join(tmpdir(), 'tonto-worlds-'));
            writeFileSync(join(root, 'letters.tonto'), ontology);
            writeFileSync(join(root, 'rules.axioms'), axioms);
            const { ontologies: [{ claims: found, consistency }] } = await new TontoSession({ workspace: root }).prove([root], { seconds: 2 });
            if (consistency !== 'consistent') continue;
            for (const { name, isFalse } of claims) {
                const { verdict, doubt, state } = found.find(claim => claim.name === name)!;
                // What the prover describes and what the evaluator makes of it are the same situation.
                expect({ seed, name, isUnconfirmed: doubt === 'unconfirmed' }).toEqual({ seed, name, isUnconfirmed: false });
                if (verdict === 'refuted') expect({ seed, name, state }).toEqual({ seed, name, state: expect.stringContaining('expect violation of') });
                else expect({ seed, name, verdict, isFalse: isFalse(2) }).toEqual({ seed, name, verdict, isFalse: false });
            }
            const { verdict, sides } = found.find(claim => claim.name === open.name)!;
            for (const [side, is] of [['true', open.isTrue], ['false', open.isFalse]] as const) {
                const { verdict, doubt, state } = sides![side];
                if (verdict === 'found') expect({ seed, side, state }).toEqual({ seed, side, state: expect.stringContaining(` is ${side} here.`) });
                else expect({ seed, side, verdict, doubt, isPossible: is(2) }).toEqual({ seed, side, verdict, doubt, isPossible: false });
            }
            expect({ seed, verdict }).toEqual({ seed, verdict: sides!.true.verdict === 'found' && sides!.false.verdict === 'found' ? 'independent' : expect.stringMatching(/^(refuted|undecided)$/) });
        }
    });
});
