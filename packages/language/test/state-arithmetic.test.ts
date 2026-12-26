import { describe, expect, test } from 'vitest';
import { evaluateState } from './documents.js';

const ontology = `ontology shop
kind Order {
    subtotal: number
    shippingCost: number [0..1]
    units: number
    prices: number [*]
    total: number
    discount: number [0..1]
    codes: string [1..*]
}`;
const state = `state S of shop {
    individual A instanceOf Order { subtotal = 10 units = 3 total = 10.00 codes = {"a", "b"} }
    individual B instanceOf Order { subtotal = 0.1 shippingCost = 0.2 units = 0 total = 0.30 codes = "b" }
}`;
const run = (queries: string[], axioms = '') => evaluateState({ ontology, state, queries, axioms });

test('exact arithmetic shares numeric identity with facts, sets and comparisons', async () => {
    const result = await run([
        '1 / 3', '(1 / 3) * 3 = 1', '2 / -6', '1 / 3 > 0.333333333333333333333333333333',
        '0.1 + 0.2 = 0.3', '1 / 8', '1 / 8 - 0.125', '#{0.5, 1 / 2, 2 / 4, 1 / 3, 2 / 6}',
        '9007199254740993 * 2', 'A.total', 'B.total', '-A.units*2 + -(-B.subtotal)', '8 / 2 / 2', '-#A.prices'
    ], 'context Order { definition: total = subtotal + (shippingCost else 0) }');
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
    'some shippingCost and shippingCost != 0 implies total / shippingCost > 0',
    // A count differs from zero where its path is present (§8.4.3).
    'total / #codes > 0', 'some prices implies total / #prices > 0', '#prices > 0 implies total / #prices > 0',
    '#prices = 0 or total / #prices > 0', 'no prices or total / #self.prices > 0', '0 != #prices implies total / #prices > 0',
    'let n = #prices | n > 0 implies total / n > 0', 'let n = #codes | total / n > 0'
])('safe arithmetic in an invariant: %s', async body => {
    expect((await run([], 'context Order { invariant: ' + body + ' }')).diagnostics).toEqual([]);
});

test.each([
    ['definition: total = shippingCost', 'mandatory-value-may-be-absent'],
    ['definition: total = subtotal + shippingCost', 'mandatory-value-may-be-absent'],
    ['definition: total = (subtotal + shippingCost) * 2', 'mandatory-value-may-be-absent'],
    ['definition: total = subtotal / shippingCost', 'mandatory-value-may-be-absent'],
    // An optional total could stay absent, but nothing says that it should.
    ['definition: discount = subtotal + shippingCost', 'operand-may-be-absent'],
    // The quotient is itself an operand here, and no bound answers for it.
    ['definition: total = 1 + subtotal / units', 'operand-may-be-absent'],
    ['invariant: subtotal / #prices > 3', 'operand-may-be-absent'],
    ['invariant: some shippingCost implies subtotal / #prices > 3', 'operand-may-be-absent'],
    ['invariant: #prices < 3 implies subtotal / #prices > 3', 'operand-may-be-absent'],
    ['invariant: subtotal / units > 3', 'operand-may-be-absent'],
    ['invariant: shippingCost != 0 implies subtotal / shippingCost > 0', 'operand-may-be-absent'],
    ['invariant: some shippingCost implies subtotal / shippingCost > 0', 'operand-may-be-absent'],
    ['definition: total = prices + units', 'operand-may-be-multivalued'],
    ['definition: total = "price" * "cost"', 'expression-type-mismatch']
])('check arithmetic on an empty domain: %s', async (body, code) => {
    const result = await evaluateState({ ontology, state: 'state Empty of shop {}', axioms: 'context Order { ' + body + ' }' });
    expect(result.diagnostics[0]?.code).toBe(code);
});

test.each([
    ['subtotal / units > 3', 'Test the divisor first, as in "units != 0 implies …", or give a default, as in "((total / units) else 0)".', 'units != 0 implies subtotal / units > 3'],
    ['subtotal / (units - 1) > 3', 'Give a default, as in "((total / units) else 0)".', '((subtotal / (units - 1)) else 0) > 3'],
    ['let q = subtotal / units | some q implies q > 3', 'Test the divisor first, as in "units != 0 implies …", or give a default, as in "((total / units) else 0)".',
        'let q = ((subtotal / units) else 0) | q > 3']
])('what to write for a divisor that may be zero: %s', async (body, advice, instead) => {
    const check = (text: string) => run([], 'context Order { invariant: ' + text + ' }');
    const [found] = (await check(body)).diagnostics;
    expect(found).toMatchObject({ code: 'operand-may-be-absent', message: expect.stringContaining('because the divisor may be zero. ' + advice) });
    // A test with "some" would leave the error.
    expect(found.repairs).toBeUndefined();
    expect((await check(instead)).diagnostics.filter(d => d.code !== 'invariant-violated')).toEqual([]);
});

describe('an equation with a divisor that may be zero (relational-extension §8.4.3)', () => {
    const shop = ontology + '\nrole Bulk specializes Order';
    const average = 'context Order { definition: total = subtotal / units }';
    const untotaled = state.replace(/ total = [\d.]+/g, '');

    test('no order can have zero units', async () => {
        const result = await evaluateState({ ontology, state: untotaled, axioms: average });
        expect(result.diagnostics).toMatchObject([{ code: 'multiplicity-violated', message: 'B.total requires [1], found {}.' }]);
        const { diagnostics, answers } = await evaluateState({ ontology, axioms: average, queries: ['A.total', '3 * A.total = 10'],
            state: untotaled.replace('units = 0', 'units = 1') });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['10/3', 'true']);
    });

    test('the condition of a type vouches for a count in it', async () => {
        const use = 'invariant: all b: Bulk | b.total / #b.prices > 0';
        expect((await evaluateState({ ontology: shop, state, axioms: 'definition: Bulk iff #prices > 0\n' + use })).diagnostics).toEqual([]);
        expect((await evaluateState({ ontology: shop, state, axioms: 'definition: Bulk iff some prices\n' + use })).diagnostics).toEqual([]);
        expect((await evaluateState({ ontology: shop, state, axioms: 'definition: Bulk iff #prices < 9\n' + use })).diagnostics[0]?.code).toBe('operand-may-be-absent');
    });
});
