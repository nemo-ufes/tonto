import { defineConfig } from 'vitest/config';

// Windows runners take several times as long to start a session; a test that
// times out keeps running, and the command-line tests' captured output then
// gathers what it goes on printing.
//
// Z3 decides more than Vampire does alone, so what a test expects would depend on whether it is installed. The tests that need it name it.
export default defineConfig({ test: { testTimeout: 30_000, env: { Z3: '/nowhere/z3', TONTO_TEST_Z3: process.env.Z3 ?? '' } } });
