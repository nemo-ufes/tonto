import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import type { ProvedClaim } from '../src/proofs.js';
import { example, ontology } from './prove.random.js';

const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;

// What is false in a world of up to two things has a counterexample that the prover finds, and none has a proof. What is true in one is not settled as false.
describe.runIf(isInstalled).concurrent('the prover agrees with every small world', () => {
    test.each([0, 20, 40])('from seed %i', { timeout: 90_000 }, async from => {
        const replaced: number[] = [];
        for (let seed = from; seed < from + 20; seed++) {
            const { axioms, claims, open } = example(seed), root = mkdtempSync(join(tmpdir(), 'tonto-worlds-'));
            writeFileSync(join(root, 'letters.tonto'), ontology);
            writeFileSync(join(root, 'rules.axioms'), axioms);
            const session = new TontoSession({ workspace: root }), { ontologies: [{ claims: found, consistency }] } = await session.prove([root], { seconds: 2 });
            if (consistency !== 'consistent') continue;
            // On a busy computer, 2 seconds can be too few for what takes a fraction of one otherwise.
            const answerTo = async (name: string, isAnswered: (claim: ProvedClaim) => boolean) => {
                const claim = found.find(one => one.name === name)!;
                return isAnswered(claim) ? claim : (await session.prove([root], { conjectures: [name], seconds: 15 })).ontologies[0].claims[0];
            };
            for (const { name, isFalse } of claims) {
                const { verdict, doubt, state } = await answerTo(name, claim => claim.verdict !== 'undecided' || !isFalse(2));
                // What the prover describes and what the evaluator makes of it are the same situation.
                expect({ seed, name, isUnconfirmed: doubt === 'unconfirmed' }).toEqual({ seed, name, isUnconfirmed: false });
                if (verdict === 'refuted') expect({ seed, name, state }).toEqual({ seed, name, state: expect.stringContaining('expect violation of') });
                else expect({ seed, name, verdict, isFalse: isFalse(2) }).toEqual({ seed, name, verdict, isFalse: false });
            }
            const { verdict, sides, forced, instead, isIdle } = await answerTo(open.name, ({ sides }) => (['true', 'false'] as const).every(side => sides![side].verdict !== 'undecided' || !(side === 'true' ? open.isTrue : open.isFalse)(2)));
            for (const [side, is] of [['true', open.isTrue], ['false', open.isFalse]] as const) {
                const { verdict, doubt, state } = sides![side];
                if (verdict === 'found') expect({ seed, side, state }).toEqual({ seed, side, state: expect.stringContaining(` is ${side} here.`) });
                else expect({ seed, side, verdict, doubt, isPossible: is(2) }).toEqual({ seed, side, verdict, doubt, isPossible: false });
            }
            expect({ seed, verdict }).toEqual({ seed, verdict: sides!.true.verdict === 'found' && sides!.false.verdict === 'found' ? 'independent' : expect.stringMatching(/^(refuted|undecided)$/) });
            // What takes the place of a claim that is wrong is proved.
            expect({ seed, isReplaced: !!instead }).toEqual({ seed, isReplaced: verdict === 'refuted' && !isIdle });
            if (!instead) continue;
            replaced.push(seed);
            writeFileSync(join(root, 'rules.axioms'), TextDocument.applyEdits(TextDocument.create('', '', 0, axioms), instead.edits));
            const { ontologies: [{ claims: after }], diagnostics } = await new TontoSession({ workspace: root }).prove([root], { conjectures: [forced ? open.name : 'notOpen'], seconds: 15 });
            expect({ seed, diagnostics, after }).toEqual({ seed, diagnostics: [], after: [expect.objectContaining({ kind: 'conjecture', verdict: 'proved' })] });
        }
        expect(replaced).not.toEqual([]);
    });
});
