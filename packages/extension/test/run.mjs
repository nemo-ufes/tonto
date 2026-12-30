#!/usr/bin/env node
/**
 * The extension inside a real VS Code: downloads one (cached in .vscode-test),
 * opens a fresh workspace with a model in it, and runs test/integration in
 * the extension host. Build first; this tests out/, as the .vsix ships it.
 *
 * On Linux without a display, run it under `xvfb-run -a`. With TONTO_TEST_GREP,
 * only the tests run whose names match it.
 */
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'tonto-vscode-')));
// A role nothing mediates: a warning the language server reports and the
// agent tools repeat, in a model that is otherwise clean.
writeFileSync(join(workspace, 'hiring.tonto'), 'ontology hiring\n\nkind Person\nrole Employee specializes Person\n');

// On Linux, VS Code watches a folder that appears, but not one that is already in it by then. A test that waits
// for a change to a file in a nested folder would depend on which of the two was faster.
mkdirSync(join(workspace, 'parks', 'trees'), { recursive: true });

const userData = mkdtempSync(join(tmpdir(), 'tonto-ud-'));
// Stands for the theorem prover, which few computers have. What a real one says is tested in the language package.
// It proves the first of the conjectures of the test, has a person who refutes the second, and is still at work on the third.
// Two people break the invariant "few", for which one is not enough. No person satisfies both "tall" and "small", and nothing else is wrong with either.
// "alone" leaves the relation of a second ontology impossible.
// Each of "once" and "twice" follows from the other, and neither from anything else.
// Two people make the independence claim "crowded" true, and one makes it false. "settled" cannot be false.
const programs = mkdtempSync(join(tmpdir(), 'tonto-programs-')), prover = join(programs, 'vampire');
writeFileSync(prover, `#!/bin/sh
case "$1 $(cat)" in
*endless*) exec sleep 60;;
--mode*"tff(once, axiom"*"tff(goal, conjecture"*) echo "% SZS status Theorem for problem"; echo "tff(f1,axiom,(p),file('problem',once)). tff(f2,conjecture,(q),file('problem',goal)).";;
--mode*"tff(twice, axiom"*"tff(goal, conjecture"*) echo "% SZS status Theorem for problem"; echo "tff(f1,axiom,(p),file('problem',twice)). tff(f2,conjecture,(q),file('problem',goal)).";;
*"conjecture, once)"*|*"conjecture, twice)"*) exit 1;;
--version*) echo "Vampire 5.0.0 (stand-in)";;
--mode*"tff(alone,"*"? [X: thing, Y: thing]: "*) echo "% SZS status Unsatisfiable for problem"; echo "tff(f1,axiom,(p),file('problem',alone)). tff(f2,axiom,(q),file('problem',some_0)).";;
*"tff(alone,"*"? [X: thing, Y: thing]: "*) exit 1;;
--mode*"tff(tall,"*"tff(small,"*"person(X))"*) echo "% SZS status Unsatisfiable for problem"; echo "tff(f1,axiom,(p),file('problem',tall)). tff(f2,axiom,(q),file('problem',small)). tff(f3,axiom,(r),file('problem',some_0)).";;
*"tff(tall,"*"tff(small,"*"person(X))"*) exit 1;;
--mode*"tff(tall,"*"people <=> ! [E: thing]: ~ employee(E)"*) echo "% SZS status Theorem for problem"; echo "tff(f1,axiom,(p),file('problem',small)). tff(f2,conjecture,(q),file('problem',goal)).";;
--mode*"(settled <=> ~ "*) exit 1;;
--mode*"=> person(E))"*) echo "% SZS status Theorem for problem"; echo "tff(f1,axiom,(p),file('problem',employee_specializes)). tff(f2,conjecture,(q),file('problem',goal)).";;
--mode*) exit 1;;
*"conjecture, few)"*|*"(crowded <=> ~ "*) echo "% SZS status CounterSatisfiable for problem
% SZS output start FiniteModel for problem
tff(declare_thing1,type,fmb_thing_1:thing).
tff(declare_thing2,type,fmb_thing_2:thing).
tff(predicate_person,axiom,
           person(fmb_thing_1)
         & person(fmb_thing_2)
).
% SZS output end FiniteModel for problem";;
*) echo "% SZS status CounterSatisfiable for problem
% SZS output start FiniteModel for problem
tff(declare_thing1,type,fmb_thing_1:thing).
tff(predicate_person,axiom,
           person(fmb_thing_1)
).
% SZS output end FiniteModel for problem";;
esac
`);
chmodSync(prover, 0o755);
try {
    await runTests({
        // Set this to an installed VS Code executable to run offline; otherwise
        // @vscode/test-electron downloads its default stable build.
        vscodeExecutablePath: process.env.VSCODE_EXECUTABLE_PATH,
        extensionDevelopmentPath: resolve(here, '..'),
        extensionTestsPath: resolve(here, 'integration', 'index.cjs'),
        // The real Z3 and cvc5 could answer before the stand-in does. A proof by cvc5 is also remembered for the very same axioms only.
        extensionTestsEnv: { TONTO_Z3_WASM: process.env.TONTO_TEST_Z3_WASM ?? '0', TONTO_TEST_WORKSPACE: workspace, VAMPIRE: prover, Z3: '/nowhere/z3', CVC5: '/nowhere/cvc5', TONTO_TEST_GREP: process.env.TONTO_TEST_GREP },
        // A user-data folder of its own, and short: VS Code's IPC socket is
        // made in it, and a socket path over 103 characters cannot be bound.
        launchArgs: [workspace, `--user-data-dir=${userData}`,
            '--disable-extensions', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes']
    });
    // The next window reads what the prover said from there.
    const kept = readdirSync(join(userData, 'User', 'workspaceStorage'), { recursive: true });
    if (!process.env.TONTO_TEST_GREP && !kept.some(file => String(file).endsWith('proofs.json'))) throw new Error('What the prover said was not kept.');
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
} finally {
    for (const folder of [workspace, userData, programs]) rmSync(folder, { recursive: true, force: true });
}
