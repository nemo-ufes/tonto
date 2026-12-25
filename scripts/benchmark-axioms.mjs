#!/usr/bin/env node
// Run after npm run build. Timings are observations, not machine-dependent test assertions.
import { performance } from 'node:perf_hooks';
import { checkStandalone } from '../packages/language/out/state/evaluate.js';
import { link } from '../packages/language/out/state/link.js';

async function measure(label, run) {
    await run();
    const times = [];
    for (let i = 0; i < 5; i++) {
        const start = performance.now(), result = await run();
        if (result.diagnostics.length) throw new Error(JSON.stringify(result.diagnostics));
        times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    console.log(`${label}: ${times[2].toFixed(1)} ms (median of 5 warmed runs)`);
}

for (const size of [100, 250, 500]) {
    const model = await link('ontology bench\n' + Array.from({ length: size }, (_, i) => `kind K${i}`).join('\n'));
    await measure(`${size} independent kinds, static check`, () => checkStandalone(model,
        [{ source: 'rules.axioms', text: 'invariant ok: all p: K0 | p = p' }]));
}
const model = await link('ontology bench\nkind Person');
const state = 'state S of bench {\n' + Array.from({ length: 100 }, (_, i) => `individual p${i} instanceOf Person`).join('\n') + '\n}';
const axioms = [{ source: 'rules.axioms', text: 'invariant ok: all p,q,r: Person | p = q or p != q' }];
await measure('100 individuals, automatic triple quantifier (100 ms evaluation budget)', async () => {
    const result = await checkStandalone(model, axioms, state.replace('}', 'expect: #Person.instances = 100\n}'), { budget: { milliseconds: 100 } });
    if (!result.incomplete || result.tested) throw new Error('Expected an unfinished evaluation, without a verdict.');
    return result;
});
for (const query of ['some p,q,r: Person | p = q', 'all p,q,r: Person | p != q']) {
    await measure(query, () => checkStandalone(model, [], state, { evaluate: true, queries: [query] }));
}
