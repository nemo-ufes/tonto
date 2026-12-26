import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EmptyFileSystem } from 'langium';
import { describe, expect, test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { TontoSession } from '../src/api.js';
import { checkAxiomExample } from '../src/cli/rules.js';
import { evaluateState, resolveAxioms } from '../src/state/evaluate.js';
import { statementsOf, type Statement } from '../src/state/examples.js';
import { formatStandalone } from '../src/state/format.js';
import { createTontoServices } from '../src/tonto-module.js';
import { translate, type TranslationName } from '../src/translations.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const ontology = `ontology shop
kind Product { price: const number }
kind Order {
    total: number [0..1]
    shipping: number [0..1]
    paid: boolean
    grades: number [*]
    marks: ordered number [*]
    @componenthood [1] <>-- [*] (items) Item
}
kind Item {
    units: number
    discount: number [0..1]
    addedOn: date
    @historicalDependence [*] -- [1] (product) Product
}`;
const facts = `
    individual pen: Product { price = 2 }
    individual ink: Product { price = 2 }
    individual pad: Product { price = 3.5 }
    individual A: Order { paid = true grades = {1, 2, 3} items = {a, b, c} }
    individual a: Item { units = 1 addedOn = date "2026-01-07" product = pen discount = 0.5 }
    individual b: Item { units = 2 addedOn = date "2026-01-05" product = ink }
    individual c: Item { units = 3 addedOn = date "2026-01-06" product = pad discount = 1 }
    individual B: Order { paid = false }`;
const ask = (queries: string[], axioms = '', content = facts) => evaluateState({ ontology, axioms: axioms && `axioms rules of shop\n${axioms}`, state: `state S of shop {${content}\n}`, queries });
const answers = async (...queries: string[]) => {
    const { diagnostics, answers } = await ask(queries);
    expect(diagnostics.map(d => d.message)).toEqual([]);
    return answers.map(a => a.result);
};
/** What is said of a formula about an order before there is any. */
const said = async (formula: string) => {
    const { diagnostics, warnings = [] } = await ask([], `context Order { invariant a: ${formula} }`, '');
    return [...diagnostics, ...warnings].map(d => [d.code, d.message]);
};

describe('a sum, a least and a greatest value', () => {
    test('take one number for each thing, so that equal ones all count', async () => {
        expect(await answers('sum i: A.items | i.product.price', 'sum p: A.items.product | p.price', 'sum p: A.items.product.price | p', 'min i: A.items | i.product.price', 'max i: A.items | i.units'))
            .toEqual(['7.5', '7.5', '5.5', '2', '3']);
    });

    test('take one for each combination of several variables, of which a later one can depend on those before', async () => {
        expect(await answers('sum o: Order, i: o.items | i.units', 'sum i, j: A.items | i.units * j.units', 'sum i: A.items, g: A.grades | g', 'max o: Order, i: o.items | i.units * i.product.price', 'sum i: A.items, d: i.discount | d'))
            .toEqual(['6', '36', '18', '10.5', '1.5']);
    });

    test('of nothing are zero and absent', async () => {
        expect(await answers('sum i: B.items | i.units', 'min i: B.items | i.units', '((max i: B.items | i.units) else 7)', 'some (min i: B.items | i.units)')).toEqual(['0', '{}', '7', 'false']);
    });

    test('are exact, and the least and the greatest can be dates', async () => {
        expect(await answers('sum x: {0.1, 0.2} | x', '(sum i: A.items | i.units / 3) = 2', 'min i: A.items | i.addedOn', 'max i: A.items | i.addedOn'))
            .toEqual(['0.3', 'true', 'date "2026-01-05"', 'date "2026-01-07"']);
    });

    test('end before a comparison and take in what is calculated', async () => {
        expect(await answers('sum i: A.items | i.units <= 6', 'sum i: A.items | i.units + 1', '(sum i: A.items | i.units) + 1', '2 * sum i: A.items | i.units', '-sum i: A.items | i.units', 'sum i: A.items | sum j: A.items | i.units * j.units',
            '(sum i: A.items | i.units) / #A.items', '{ o: Order | sum i: o.items | i.units > 5 }')).toEqual(['true', '9', '7', '12', '-6', '36', '2', '{A}']);
    });

    test('define an attribute', async () => {
        const { diagnostics, answers } = await ask(['A.total', 'B.total'], 'context Order { definition: total = (sum i: items | i.units * i.product.price) + (shipping else 0) }');
        expect([diagnostics, answers.map(a => a.result)]).toEqual([[], ['16.5', '0']]);
    });
});

test('sum, min and max are names wherever no variable follows', async () => {
    const own = `ontology limits
kind Range { min: number max: number sum: number [0..1] }`;
    const { diagnostics, answers } = await evaluateState({
        ontology: own, state: 'state S of limits { individual sum: Range { min = 1 max = 5 sum = 6 } }',
        axioms: 'axioms rules of limits\ncontext Range { definition: sum = min + max invariant ordered: min <= max and max > min }\ninvariant widest: all min: Range | min.max < 10',
        queries: ['sum.min', 'sum.sum', 'max min: Range | min.max', 'sum max: Range | max.sum + max.min']
    });
    expect([diagnostics, answers.map(a => a.result)]).toEqual([[], ['1', '6', '5', '7']]);
});

describe('what is wrong with a sum is said', () => {
    test.each([
        ['sum i: items | i.discount > 0', 'operand-may-be-absent', 'Give a default, as in "(i.discount else 0)", or leave out what has none, as in "sum i: …, x: i.discount | x".'],
        ['sum i: items | i.product > 0', 'expression-type-mismatch', '"sum" adds numbers. Write one after "|"'],
        ['sum i: items | i.addedOn > 0', 'expression-type-mismatch', '"sum" adds numbers.'],
        ['max i: items | i.product = 0', 'expression-type-mismatch', '"max" gives the greatest of some numbers, dates, times or datetimes.'],
        ['sum o: Order | o.grades > 0', 'operand-may-be-multivalued', 'Let another variable range over them, as in "sum o: …, x: o.grades | x".'],
        ['sum o: Order | o.paid > 0', 'expression-type-mismatch', '"sum" adds numbers.'],
        // Nothing is the least of nothing.
        ['(min i: items | i.units) > 0', 'operand-may-be-absent', 'Write "some items and …" or "some items implies …" before it, or give a default, as in "((min … | …) else …)".'],
        ['sum p: items.product.price | p > 0', 'sum-of-equal-values', 'Let a variable range over items.product, as in "sum x: items.product, p: x.price | …".'],
        ['sum m: marks | m > 0', 'sum-of-equal-values', 'marks can list a value more than once, and it is a set here']
    ])('%s', async (formula, code, message) => {
        const [[found, text]] = await said(formula);
        expect(found).toBe(code);
        expect(text).toContain(message);
    });

    test.each([
        'sum g: grades | g > 0 or no grades', 'sum i: items, d: i.discount | d >= 0', 'sum i: items | (i.discount else 0) >= 0', 'some items implies (min i: items | i.units) > 0',
        'no items or (max i: items | i.units) > 0', '((min i: items | i.units) else 1) > 0', 'sum i: items | i.units >= max i: items | i.units or no items', 'max x: {1, #items} | x >= 1'
    ])('and nothing of %s', async formula => expect((await said(formula))).toEqual([]));
});

const services = createTontoServices(EmptyFileSystem);
let n = 0;
/** A formula about an order after each repair of the first finding. */
async function repairs(formula: string): Promise<string[]> {
    await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
    const before = 'axioms rules of shop\ncontext Order { invariant a: ', axioms = `${before}${formula} }`, { result: { diagnostics, warnings = [] } } = await checkAxiomExample(services, ++n, { ontology, axioms });
    return ([...diagnostics, ...warnings][0]?.repairs ?? []).map(({ edits }) => TextDocument.applyEdits(TextDocument.create('', '', 0, axioms), edits).slice(before.length, -2));
}

test('a repair gives a missing amount a default, or lets a variable range over the amounts or the things', async () => {
    expect(await repairs('sum i: items | i.discount > 0')).toEqual(['sum i: items, x: i.discount | x > 0', 'sum i: items | (i.discount else 0) > 0']);
    expect(await repairs('sum o: Order | o.grades > 0')).toEqual(['sum o: Order, x: o.grades | x > 0']);
    expect(await repairs('sum p: items.product.price | p > 0')).toEqual(['sum x: items.product | x.price > 0']);
    expect(await repairs('(min i: items | i.units) > 0')).toEqual(expect.arrayContaining(['some items implies (min i: items | i.units) > 0', 'some items and (min i: items | i.units) > 0']));
});

test('a violated invariant says what each sum comes to', async () => {
    const { diagnostics } = await ask([], 'context Order {\n    invariant small: sum i: items | i.units <= 5\n    invariant close: some items implies (max i: items | i.units) - (min i: items | i.units) < 2\n}');
    expect(diagnostics.map(d => d.message)).toEqual([
        'small fails for A, where (sum i: items | i.units) = 6.',
        'close fails for A, where items = {a, b, c} and (max i: items | i.units) - (min i: items | i.units) = 2.'
    ]);
});

test('a sum can change with what it goes over, and with each amount', async () => {
    const flags = async (part: string, price: string) => {
        const { diagnostics, hints = [], warnings = [] } = await evaluateState({
            ontology: `ontology kits\nkind Kit {\n    total: const number\n    @componenthood [1] <>-- [1..*] (${part}) Part\n}\nkind Part { price: ${price} }`,
            axioms: 'axioms rules of kits\ncontext Kit { definition: total = sum p: parts | p.price }', state: 'state S of kits {}'
        });
        return [...diagnostics, ...warnings, ...hints].map(d => `${d.code}: ${d.message}`);
    };
    expect(await flags('const parts', 'const number')).toEqual([]);
    expect(await flags('const parts', 'number')).toEqual([expect.stringMatching(/^definition-flag-not-implied: .*Part\.price can change/)]);
    expect(await flags('parts', 'const number')).toEqual([expect.stringMatching(/^definition-flag-not-implied: .*Kit\.parts can change/)]);
});

test('the layout of a sum is that of a quantifier', () => {
    expect(formatStandalone('axioms', 'axioms r of shop\ncontext Order{\ninvariant a:total=sum  i :items ,j: items|i.units*j.units\ninvariant b: -min i:items|i.units<sum\n}'))
        .toBe('axioms r of shop\ncontext Order {\n    invariant a: total = sum i: items, j: items | i.units * j.units\n    invariant b: -min i: items | i.units < sum\n}\n');
});

/** What the examples of some axioms are to show, all of which have to be readable. */
async function wanted(axioms: string): Promise<Record<string, string>> {
    let statements: Statement[] = [];
    const { found, theory } = await resolveAxioms({ ontology, axioms: `axioms rules of shop\n${axioms}` }, undefined, schema => (statements = statementsOf(schema)).flatMap(s => s.wanted.map(w => w.formula)));
    expect(found.diagnostics.map(d => d.message)).toEqual([]);
    const known = new Set(theory!.queries.map(q => q.text));
    expect(statements.flatMap(s => s.wanted.map(w => w.formula)).filter(formula => !known.has(formula))).toEqual([]);
    return Object.fromEntries(statements.map(s => [s.name, s.wanted[0].formula]));
}

test('an example of a sum has two amounts that differ, since a sum of nothing says little', async () => {
    expect(await wanted(`context Order {
    definition: total = sum i: items | i.units * i.product.price
    invariant a: sum i: items, i2: items | i.units * i2.units <= 100
    invariant b: some items implies (max i: items | i.units) < 9
}`)).toEqual({
        'Order.total': 'some o: Order | some o.total and some o.items and (some i: o.items, i2: o.items | i.units * i.product.price < i2.units * i2.product.price)',
        'Order.a': 'some o: Order | some o.items and (some i: o.items, i2: o.items, i3: o.items, i22: o.items | i.units * i2.units < i3.units * i22.units)',
        'Order.b': 'some o: Order | some o.items and (some i: o.items, i2: o.items | i.units < i2.units)'
    });
});

describe('an export', () => {
    const warnings = async (name: TranslationName, axioms: string, state?: string, queries: string[] = []) => {
        const { found, theory } = await resolveAxioms({ ontology, axioms: `axioms rules of shop\n${axioms}`, ...state !== undefined && { state: `state S of shop {${state}\n}` }, queries });
        expect(found.diagnostics.map(d => d.message)).toEqual([]);
        const { warnings, information } = translate(theory!, name, 'shop', 'shop.tonto');
        return [...warnings, ...information].map(w => w.code);
    };
    const total = 'context Order { definition: total = sum i: items | i.units }';

    test('to TPTP says that it describes a sum by what follows from it', async () => {
        expect(await warnings('tptp', total)).toEqual(['tptp-sums-approximated']);
        // A state lists the amounts, unless they are calculated.
        expect(await warnings('tptp', total, facts)).toEqual([]);
        expect(await warnings('tptp', total, facts, ['sum t: Order.instances.total | t'])).toEqual(['tptp-sums-approximated']);
        // The least and the greatest have a definition in logic.
        expect(await warnings('tptp', 'context Order { definition: total = max i: items | i.units }')).toEqual([]);
    });

    test('to Alloy leaves out a sum in a state, whose numbers are names there', async () => {
        expect(await warnings('alloy', total)).toEqual(['alloy-numbers-approximated']);
        // The definition and the multiplicity of what it defines.
        expect(await warnings('alloy', total, facts)).toEqual(['alloy-axiom-withheld', 'alloy-axiom-withheld']);
    });
});

describe.runIf(spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0)('a claim about a sum', () => {
    const prove = async (axioms: string) => {
        const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-sums-')));
        writeFileSync(join(root, 'shop.tonto'), ontology.replace('ontology shop', 'ontology shop axioms rules'));
        writeFileSync(join(root, 'rules.axioms'), `axioms rules of shop\n${axioms}\n`);
        const { ontologies: [found], diagnostics } = await new TontoSession({ workspace: root }).prove([root], { seconds: 10 });
        expect(diagnostics.map(d => d.message)).toEqual([]);
        return Object.fromEntries(found.claims.map(c => [c.name, c.verdict]));
    };

    test('is proved from what is known of all sums', async () => {
        expect(await prove(`invariant positive: all i: Item | i.units > 0
conjecture none: all o: Order | no o.items implies sum i: o.items | i.units = 0
conjecture single: all o: Order | one o.items implies sum i: o.items | i.units = o.items.units
conjecture each: all o: Order, i: o.items | i.units <= sum j: o.items | j.units`)).toEqual({ none: 'proved', single: 'proved', each: 'proved' });
    }, 60_000);

    test('is refuted by a state, also about a sum over numbers and over dates', async () => {
        expect(await prove(`conjecture few: all o: Order | sum i: o.items | i.units < 3
conjecture graded: all o: Order | #o.grades = 2 implies sum g: o.grades | g > 0
conjecture days: all o: Order | sum d: o.items.addedOn | 2 < 4`)).toEqual({ few: 'refuted', graded: 'refuted', days: 'refuted' });
    }, 60_000);
});
