# Bundling a WebAssembly prover with Tonto

Feasibility study, December 28, 2026. Desktop and remote Node extension hosts.

The [bundled Z3 fallback](logic-exports.md#bundled-z3-fallback) now implements the first recommendation. The measurements below describe the initial experiment.

**Recommendation.** Bundle Z3 WASM as a lazily initialized fallback, using
Tonto's existing SMT conversion, proof explanations and counterexample replay.
Keep native solvers available. Investigate a Node-compatible cvc5 build next.
Its finite-set kernel already proved the three study targets in an experiment,
but the official release's JavaScript loader cannot run directly in Node.

The experiment uses Z3's upstream `z3-solver@5.5.0` npm distribution and the
non-GPL `cvc5-Wasm.zip` from cvc5 1.5.0. No production dependency, export or
prover configuration changes in this study. The executable experiments are
[wasm.mjs](examples/semantics/wasm.mjs),
[wasm-worker.cjs](examples/semantics/wasm-worker.cjs) and
[wasm-package.mjs](examples/semantics/wasm-package.mjs).
The [saved results](examples/semantics/wasm-results.json) include actual outputs,
core mappings, timings, memory observations and the replayed state.

**Which solver can ship?**

| Candidate | Evidence | Decision |
|---|---|---|
| Z3 | Upstream npm artifact, Node initialization, SMT-LIB evaluation, named cores and models all exercised | Suitable first fallback |
| cvc5 | Official WASM release, working set/cardinality kernel, loader rejects Node and workers | Build a supported Node adapter before shipping |
| Vampire | A separate repository documents a WASM port and worker build | Further investigation needed before distribution |

Z3 supplies its WASM binary and JavaScript bindings together. The API uses
background threads and requires SharedArrayBuffer. Calls into one module
must be serialized, and thread cleanup is explicit. These are documented
upstream behaviors, not options Tonto should infer from whether a check
returned. The tested package entry was `build/node.js`.
See the [versioned Z3 bindings documentation](https://github.com/Z3Prover/z3/blob/z3-5.5.0/src/api/js/PUBLISHED_README.md).

cvc5's [official 1.5.0 release](https://github.com/cvc5/cvc5/releases/tag/cvc5-1.5.0)
includes two WASM archives. The tested non-GPL archive contains only
`cvc5.js` and `cvc5.wasm`. Direct execution of that JavaScript in Node fails
with its environment guard. Inspection also finds an explicit worker guard.
The study provides a Node VM with a minimal window environment and injects
the unmodified WASM binary through the loader's instantiation callback.
That demonstrates the kernel under a shim. It does not establish a supported
Node or VS Code integration. It emitted warnings for `getrusage` and
`prlimit64`, so a host wall-clock deadline remains necessary.

The [upstream build instructions](https://github.com/cvc5/cvc5/blob/cvc5-1.5.0/INSTALL.rst)
describe WASM builds with Emscripten 6.0.8 or newer. A follow-up should pin
that toolchain and produce a modularized loader supporting Node. It should
exercise file input, output capture, repeated runs and termination without
the browser shim. No cvc5 rebuild was attempted here.

The [Vampire port's instructions](https://github.com/AlgorithmicTruth/Vampire-WASM/blob/master/README.wasm.md)
require a source build and describe a worker/Node loader with Z3 omitted.
This study did not build that port, verify its finite-model output or test
Tonto's portfolio strategies against it. Its packaging and dependency
notices need their own review before adoption.

**Observed coverage.** Each Z3 run used Tonto's existing `proofBy` conversion
of the complete TPTP problem. Each cvc5 run used the existing `obligation`
selector, including the checked reductions described in the
[cvc5 study](cvc5.md). The per-check solver limit was 1.5 seconds, with an
8-second outer process limit. These are different encodings. The columns
show useful coverage, not comparative solver speed.

| Question | Z3 WASM 5.5.0 | Native Z3 4.15.4 | cvc5 WASM 1.5.0 through shim |
|---|---|---|---|
| Administrative containment has no cycle | Proof | Proof | Unknown |
| Counts across the three administrative levels sum to the population | Unknown | Unknown | Proof |
| A division has at most two distinct ancestors | Unknown | Proof | Proof |
| A numeral successor increases its value by one | Unknown | Unknown | Proof |
| VehicleType's classified population equals Vehicle's population | Proof | Proof | Proof |
| Twice the price positive implies price positive | Proof | Proof | Not attempted in this adapter |

The arithmetic invariant was `price * 2 > 0`, and the claim was `price > 0`.
Z3 WASM's three proofs produced cores that Tonto's existing reader mapped
to problem statements. For a false claim, `price > 1`, Z3 WASM supplied
an individual with price `0.5`. Tonto's existing finite-model reader wrote
a `.state`, and the evaluator confirmed both that it satisfies the original
invariant and that the query is false.

These calls test individual proof obligations. They do not bypass the
production consistency and vacuity checks, and do not implement a new
proof-certificate checker. Unknown results remain undecided. The native
Z3 and WASM Z3 versions differ, so this run cannot attribute their coverage
difference to WebAssembly alone.

**Size, startup and memory.** All measurements below are from macOS arm64
with Node 23.9.0. An installed path named `node@22` resolved to that same
runtime, so a second run through it adds no Node 22 coverage. There was no
Windows, Linux, browser or VS Code runtime test.

| Artifact | Uncompressed bytes | Gzip bytes |
|---|---:|---:|
| Z3 WASM | 40,531,380 | 9,382,773 |
| Z3 Emscripten loader | 359,365 | 78,818 |
| Bundled Z3 API and smoke-test wrapper | 333,473 | 49,510 |
| cvc5 WASM | 29,571,301 | 5,491,193 |
| cvc5 browser loader | 128,401 | 33,941 |

The Z3 experiment's three shipping files add about **39.3 MiB unpacked** and
**9.1 MiB gzip-compressed**. Gzip sums estimate archive cost. They are not a
measurement of a newly built VSIX. Z3's complete npm distribution is
41,433,186 bytes unpacked, before its two resolved dependencies.

Across seven isolated Z3 runs, initialization took 68–82 ms, including the
JavaScript import and `init()`. OS file caches were not flushed. Successful
checks took 83–215 ms including the first background-call setup. Processes
reported 168–206 MiB RSS after completion. This includes Node and solver
memory, and is not peak WASM heap usage.

A separate module performed 20 sequential checks with fresh contexts.
After the first check, the median was 6.1 ms. RSS grew from 186 MiB to
198 MiB. That short run establishes neither a leak nor stable long-term
memory use. Start with one reusable solver process and recycle it after
cancellation or a measured memory limit. Avoid one module per concurrently
requested conjecture.

**Packaging works when the loader remains separate.** Tonto bundles its
language server to CommonJS with esbuild, targeting Node 20. A naive bundle
of the Z3 package failed to locate its WASM asset and remained alive until
the experiment's watchdog stopped it. A successful build left
`./z3-built` external to the API bundle and copied the original
`z3-built.js` and `z3-built.wasm` beside it. The resulting program loaded,
proved a contradiction, cleaned up its threads and exited successfully.

Use a dedicated directory such as `out/solvers/z3/`. Keep its relative
layout, pin the package version and verify the copied assets in the packaged
VSIX. Tonto's `files` list includes `out`, and its notice generator already
examines esbuild metadata. The copied assets must also have explicit origin
and notice coverage because they can sit outside that metadata graph.
Z3, async-mutex and tslib respectively declare MIT, MIT and 0BSD in the
installed packages. The [Z3 license](https://github.com/Z3Prover/z3/blob/z3-5.5.0/LICENSE.txt)
must travel with the bundle. cvc5's [COPYING](https://github.com/cvc5/cvc5/blob/cvc5-1.5.0/COPYING)
also identifies third-party dependencies, including LGPL components. The
non-GPL archive name alone is insufficient for assembling its notices.

**Cancellation and host responsiveness.** A 40-pigeon/39-hole problem ran
in a separate Node process. After receiving its ready signal, the parent
waited 100 ms and killed it. Exit arrived 4.3 ms after the kill request,
and the parent's 10-ms heartbeat continued. This tests process isolation
on this machine. It does not test a worker-only cancellation implementation.

A child Node process can run WASM without a separately installed solver
binary. Use the Node runtime of the language server, with a launch method
verified inside Electron and remote extension hosts. A worker alternative
needs its own nested-thread cleanup tests. In either design serialize module
access, honor AbortSignal, discard late answers, and retain an outer wall
limit. Call `killThreads` during normal Z3 shutdown. This study tested that
cleanup function normally and tested cancellation by killing the process.

**Suggested implementation.**

1. Add a solver transport interface that accepts an SMT problem and returns
   output plus the actual engine version. Reuse `Asked.read` and the current
   state replay. Give native Z3 first choice when present and bundled Z3 the
   fallback role. Expose both in the capability report.
2. Load one bundled module only when an applicable proof request arrives.
   Do not initialize it during validation or extension activation. Ship the
   assets in the VSIX, allowing the fallback to operate offline.
3. Add packaging and cancellation checks in real VS Code on Linux, Windows
   and macOS, plus SSH/containers where the language server runs remotely.
   Check the supported VS Code runtime range and minimum Node compatibility.
4. Measure sustained memory use, queue fairness and cancellation during
   initialization, parsing and checking before enabling it by default.
5. Evaluate a Node-targeted cvc5 build to add the finite-set coverage Z3
   leaves open. Compare the cost of shipping both WASM binaries with the
   value of that additional coverage.

Supporting browser hosts takes more than bundling WASM. The extension's
`package.json` has a Node `main` entry and the server uses Node file and process APIs.
VS Code's [extension-host documentation](https://code.visualstudio.com/api/advanced-topics/extension-host)
and [web-extension guide](https://code.visualstudio.com/api/extension-guides/web-extensions)
describe the distinct browser host. Supporting it would require a separate
language-server and worker integration, including thread availability.

**Reproduce the measurements.** Build the language package first. Use an
isolated directory, install `z3-solver@5.5.0` there with scripts disabled,
and extract `cvc5-Wasm.zip` from the 1.5.0 release. Its archive SHA-256 is
`003265802264b9ecacd3b42811035608ad368067da9ffd665deb7a2cab1ad010`.
The first command uses native Z3 and cvc5 when found to record comparisons.
Name them with `Z3` and `CVC5` if necessary.

```sh
node docs/examples/semantics/wasm.mjs \
  "$study/node_modules/z3-solver" "$study/cvc5-Wasm" "$study/results"
node docs/examples/semantics/wasm-package.mjs \
  "$study/node_modules/z3-solver" "$study/packaged"
```

The experiment writes its problems, replayed state and JSON reports only to
those output directories. It runs third-party code in child processes, with
bounded waits. The small sample and single platform support the integration
proposal. They do not establish broad proof coverage or production readiness.
