import { describe, expect, test } from 'vitest';
import { checkAxioms, checkStandalone } from '../src/state/evaluate.js';
import { link } from '../src/state/link.js';
import { and, entity, not, type Formula } from '../src/state/logic.js';
import { Propositions } from '../src/state/propositions.js';

const atom = (name: string): Formula => ({ op: 'instance', of: entity('x'), type: name });

describe('compact exclusion of kinds', () => {
    test('agrees with every pair, including explanation replay', () => {
        for (let size = 0; size <= 6; size++) {
            const members = Array.from({ length: size }, (_, i) => atom('T' + i));
            for (let bits = 0; bits < 1 << size; bits++) {
                const compact = new Propositions(), pairs = new Propositions();
                const rule = compact.state({ exclusive: members });
                pairs.state({ op: 'and', args: members.flatMap((a, i) => members.slice(i + 1).map(b => not(and(a, b)))) });
                const question = atom('Question');
                const questionState = compact.state(question);
                pairs.state(question);
                const assignments = members.map((f, i) => bits & 1 << i ? f : not(f));
                const stated = [rule, questionState, ...assignments.map(f => compact.state(f))];
                assignments.forEach(f => pairs.state(f));
                const answer = compact.ask(question), other = pairs.ask(question);
                expect(answer && 'because' in answer).toBe(other && 'because' in other);
                if (answer && 'because' in answer) {
                    const needed = compact.least(question, stated), replay = new Propositions();
                    if (needed.includes(rule)) replay.state({ exclusive: members });
                    // ask() assumes this proposition; register it even when the core needs no premise about it.
                    replay.state(question);
                    assignments.forEach((f, i) => { if (needed.includes(stated[i + 2])) replay.state(f); });
                    expect(replay.ask(question)).toHaveProperty('because');
                }
            }
        }
    });

    test('500 independent kinds do not overflow the argument stack', async () => {
        const ontology = 'ontology many\n' + Array.from({ length: 500 }, (_, i) => 'kind K' + i).join('\n');
        const result = await checkAxioms({ ontology, axioms: 'invariant same: all p: K0 | p = p' });
        expect(result.diagnostics).toEqual([]);
        expect(result.warnings?.filter(d => d.code === 'type-always-empty') ?? []).toEqual([]);
    });
});

const ontology = 'ontology people\nkind Person';
const state = 'state S of people {\n' + Array.from({ length: 100 }, (_, i) => `individual p${i} instanceOf Person`).join('\n') + '\n}';
const rules = [{ source: 'rules.axioms', text: 'axioms rules of people\ninvariant ok: all p, q, r: Person | p = q or p != q' }];

describe('interactive evaluation limits', () => {
    test('an automatic test stops without reporting a verdict or passing expectations', async () => {
        const model = await link(ontology);
        const result = await checkStandalone(model, rules, state.replace('}', 'expect: #Person.instances = 100\n}'), { budget: { steps: 100 } });
        expect(result.diagnostics).toEqual([]);
        expect(result.incomplete).toBe('Evaluation exceeded its work budget.');
        expect(result.tested).toBeUndefined();
        expect(result.answers).toEqual([]);
        // Budget exhaustion must not leave computed data in the linked ontology.
        const again = await checkStandalone(model, [], state, { evaluate: true, queries: ['#Person.instances'] });
        expect(again.incomplete).toBeUndefined();
        expect(again.answers[0].result).toBe('100');
    });

    test('static findings survive an interrupted second pass', async () => {
        const model = await link(ontology);
        const result = await checkStandalone(model, [{ source: 'rules.axioms', text: 'invariant: all p: Person | some p.types\nconjecture: all p: Person | p = p' }], state,
            { budget: { steps: 0 } });
        expect(result.incomplete).toBeDefined();
        expect(result.diagnostics).toEqual([]);
        expect(result.hints?.some(d => d.code === 'presence-test-redundant')).toBe(true);
    });

    test('what is wrong whatever the state says is reported beside an evaluation that did not end', async () => {
        const model = await link(ontology), late = { source: 'rules.axioms', text: rules[0].text + '\ninvariant hinted: all p: Person | some p.types' };
        const result = await checkStandalone(model, [late], state, { evaluate: true, queries: ['#Person.instances'], budget: { steps: 100 } });
        expect(result.incomplete).toBeDefined();
        expect(result.answers).toEqual([]);
        expect(result.hints?.map(d => d.code)).toContain('presence-test-redundant');
        const wrong = await checkStandalone(model, [{ ...late, text: rules[0].text + '\ninvariant wrong: some p: Person | p.missing = 3' }], state, { evaluate: true, budget: { steps: 100 } });
        expect(wrong.incomplete).toBeDefined();
        expect(wrong.diagnostics.map(d => d.code)).toEqual(['navigation-end-unresolved']);
    });

    test('cancellation and an expired deadline cannot return answers', async () => {
        const model = await link(ontology);
        for (const budget of [{ canceled: () => true }, { milliseconds: 0 }]) {
            const result = await checkStandalone(model, [], state, { evaluate: true, queries: ['#Person.instances'], budget });
            expect(result.incomplete).toBeDefined();
            expect(result.answers).toEqual([]);
        }
    });

    test.each([
        ['some p, q, r: Person | p = q', 'true'],
        ['all p, q, r: Person | p != q', 'false'],
        ['no p, q, r: Person | p = q', 'false'],
        ['one p, q, r: Person | p = q', 'false']
    ])('a total comparison stops when %s is decided', async (query, result) => {
        const model = await link(ontology);
        const checked = await checkStandalone(model, [], state, { evaluate: true, queries: [query], budget: { steps: 100 } });
        expect(checked.incomplete).toBeUndefined();
        expect(checked.diagnostics).toEqual([]);
        expect(checked.answers).toEqual([{ query, result }]);
    });

    test('a later domain is still checked before a comparison may stop', async () => {
        const model = await link(ontology);
        const result = await checkStandalone(model, [], state, { evaluate: true, queries: ['some p: Person, q: Missing | p = p'] });
        expect(result.diagnostics.length).toBeGreaterThan(0);
    });
});
