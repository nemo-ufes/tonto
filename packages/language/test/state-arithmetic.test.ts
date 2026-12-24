import { expect, test } from 'vitest';
import { evaluateState } from '../src/index.js';

const ontology = `ontology shop
kind Order {
    subtotal: number
    shippingCost: number [0..1]
    units: number
    prices: number [*]
    total: number
}`;
const state = `state S of shop {
    individual A instanceOf Order { subtotal = 10 units = 3 total = 10.00 }
    individual B instanceOf Order { subtotal = 0.1 shippingCost = 0.2 units = 0 total = 0.30 }
}`;
const run = (queries: string[], axioms = '') => evaluateState({ ontology, state, queries, axioms });

test('exact arithmetic shares numeric identity with facts, sets and comparisons', async () => {
    const result = await run([
        '1 / 3', '(1 / 3) * 3 = 1', '2 / -6', '1 / 3 > 0.333333333333333333333333333333',
        '0.1 + 0.2 = 0.3', '1 / 8', '1 / 8 - 0.125', '#{0.5, 1 / 2, 2 / 4, 1 / 3, 2 / 6}',
        '9007199254740993 * 2', 'A.total', 'B.total', '-A.units*2 + -(-B.subtotal)', '8 / 2 / 2', '-#A.prices'
    ], 'context Order { total = subtotal + (shippingCost else 0) }');
    expect(result.diagnostics).toEqual([]);
    expect(result.warnings).toBeUndefined();
    expect(result.answers.map(a => a.result)).toEqual([
        '1/3', 'true', '-1/3', 'true', 'true', '0.125', '0', '2', '18014398509481986', '10', '0.3', '-5.9', '2', '0'
    ]);
});

test('a missing operand or zero divisor yields no value', async () => {
    const result = await run(['A.total / B.units', '1 / 0', '(1 / 0) else 7', 'A.total - A.shippingCost', '-A.shippingCost']);
    expect(result.answers.map(a => a.result)).toEqual(['{}', '{}', '7', '{}', '{}']);
    expect(result.warnings?.map(w => w.code)).toEqual(['operand-may-be-absent', 'operand-may-be-absent']);
});

test.each(['units > 0 implies total / units > 0', 'units = 0 or total / units > 0',
    'units != 0 implies total / units > 0', 'total / (-2) < 0',
    'some shippingCost and shippingCost != 0 implies total / shippingCost > 0'
])('safe arithmetic in an invariant: %s', async body => {
    expect((await run([], 'context Order { invariant: ' + body + ' }')).diagnostics).toEqual([]);
});

test.each([
    ['total = subtotal / units', 'mandatory-value-may-be-absent'],
    ['invariant: subtotal / units > 3', 'operand-may-be-absent'],
    ['invariant: shippingCost != 0 implies subtotal / shippingCost > 0', 'operand-may-be-absent'],
    ['invariant: some shippingCost implies subtotal / shippingCost > 0', 'operand-may-be-absent'],
    ['total = prices + units', 'operand-may-be-multivalued'],
    ['total = "price" * "cost"', 'expression-type-mismatch']
])('check arithmetic on an empty domain: %s', async (body, code) => {
    const result = await evaluateState({ ontology, state: 'state Empty of shop {}', axioms: 'context Order { ' + body + ' }' });
    expect(result.diagnostics[0]?.code).toBe(code);
});
