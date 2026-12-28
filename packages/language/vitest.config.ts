import { defineConfig } from 'vitest/config';

// Windows runners take several times as long to start a session; a test that
// times out keeps running, and the command-line tests' captured output then
// gathers what it goes on printing.
//
// Optional solvers decide more than Vampire does alone, so what a test expects would depend on whether they are installed. Tests that need them opt in.
export default defineConfig({ test: { testTimeout: 30_000, env: { TONTO_Z3_WASM: '0', CVC5: '/nowhere/cvc5', TONTO_TEST_CVC5: process.env.CVC5 ?? '', Z3: '/nowhere/z3', TONTO_TEST_Z3: process.env.Z3 ?? '' } } });
