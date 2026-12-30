import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { evaluateState, resolveAxioms, type StateRequest } from '../src/state/evaluate.js';
import { translate } from '../src/translations.js';
import { CLASSIFICATIONS, TRANSLATED_STATES } from './translations.fixture.js';

const CASES = TRANSLATED_STATES.filter(one => !one.notInAlloy);

const jar = process.env.ALLOY_JAR ?? '/Applications/Alloy.app/Contents/Resources/org.alloytools.alloy.dist.jar';
const folder = mkdtempSync(join(tmpdir(), 'tonto-alloy-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function model(request: Omit<StateRequest, 'state'> & { state?: string }) {
    const { found, theory } = await resolveAxioms(request as StateRequest);
    expect(found.diagnostics).toEqual([]);
    return translate(theory!, 'alloy', 'shop.als', 'shop.tonto');
}

/** The commands of some models with what they found, the answers and the warnings, for each model in its place. */
async function execute(name: string, texts: readonly string[]): Promise<Map<string, string>[]> {
    const files = texts.map((text, i) => {
        const file = join(folder, `${name}${i}.als`);
        writeFileSync(file, text);
        return file;
    });
    const out = await new Promise<string>((resolve, reject) => void execFile('java', ['-Djava.awt.headless=true', '-cp', jar, fileURLToPath(new URL('./fixtures/alloy/Execute.java', import.meta.url)), ...files],
        { maxBuffer: 1e8 }, (error, stdout) => error ? reject(error) : resolve(stdout)));
    const rows = out.split('\n').slice(0, -1).map(line => line.split('\t'));
    return files.map((_, i) => new Map(rows.filter(([file]) => file === `${name}${i}.als`).map(([, label, result]) => [label, result])));
}

/** The name of a value in a model, where a text or a value with attributes has one without its content. */
function atomOf(value: string): string {
    if (/^"/.test(value)) return 'Text';
    const [, sort, time] = /^(date|time|datetime) "(.*)"$/.exec(value) ?? [];
    if (sort) return `${{ date: 'Date', time: 'Time', datetime: 'Moment' }[sort]}_${time.replace(/\W/g, '_')}`;
    if (/^-?[\d./]+$/.test(value)) return `Number_${value.replace('-', 'minus_').replace(/[./]/g, '_')}`;
    return /^(true|false)$/.test(value) ? value[0].toUpperCase() + value.slice(1) : value.replace(/^(\w+) \{.*$/, '$1').replace('.', '_');
}

describe.runIf(existsSync(jar)).concurrent('an Alloy model', () => {
    let states: Map<string, string>[], ontologies: Map<string, string>[], texts: string[];
    beforeAll(async () => {
        const models = await Promise.all(CASES.map(async ({ state, queries, ...ontology }) => [await model({ ...ontology, state, queries }), await model(ontology)]));
        for (const { warnings } of models.flat()) expect(warnings).toEqual([]);
        texts = models.map(([own]) => own.text);
        [states, ontologies] = await Promise.all([execute('state', texts), execute('ontology', models.map(([, own]) => own.text))]);
    }, 240_000);

    test.each(CASES.map((request, i) => ({ ...request, i })))('of a state finds what the evaluator finds: $name', async ({ i, ...request }) => {
        const expected = await evaluateState(request), found = states[i], codeOf = (command: string) => new RegExp(`// ([a-z-]+): .*\npred ${command.slice(0, -'_holds'.length)} \\{`).exec(texts[i])![1];
        expect([found.get('error'), found.get('warning'), found.get('state')]).toEqual([undefined, undefined, 'SAT']);
        const failed = [...found].filter(([command, result]) => command.endsWith('_holds') && command !== 'everything_holds' && result === 'SAT').map(([command]) => codeOf(command));
        expect([...new Set(failed)].sort()).toEqual([...new Set([...expected.diagnostics.map(d => d.code), ...request.also ?? []])].sort());
        for (const [k, { result }] of expected.answers.entries()) {
            const members = result.startsWith('{') ? result.slice(1, -1).split(', ').filter(Boolean) : [result];
            expect(found.get(`answer_${k + 1}`)!.split(' ').filter(Boolean).map(atom => atom.replace(/^Text_.*/, 'Text').replace(/_type$/, '').replace(/^(PointGrade)_\d+$/, '$1')).sort()).toEqual(members.map(atomOf).sort());
        }
    });

    test.each(CASES.map((request, i) => ({ name: request.name, i })))('of an ontology has an example with each of its types: $name', ({ i }) => {
        expect([...ontologies[i]].filter(([, result]) => result !== 'SAT')).toEqual([]);
        expect(ontologies[i].get('example')).toBe('SAT');
    });

    test('of an ontology shows what the axioms exclude and what they admit', async () => {
        const { text } = await model({
            ontology: 'ontology shop\nkind Person { age: number }\nrole Customer specializes Person\nrole Reseller specializes Person\nrelator Purchase {\n    @mediation (purchases) [*] -- bindsBuyer -- [1] (const buyer) Person\n    @mediation (sales) [*] -- bindsSeller -- [1] (const seller) Person\n    price: number\n}',
            axioms: 'definition: Customer iff some purchases\ndefinition: Reseller iff some purchases and no purchases\ncontext Purchase { invariant fair: buyer != seller invariant paid: price * 2 > 7 }\nconjecture sellersBuy: all p: Purchase | some p.seller.purchases\nconjecture: all p: Purchase | p.buyer in Customer.instances'
        });
        const scope = text.slice(text.lastIndexOf(' for '));
        const checks = `check buyersAreCustomers { valid implies all p: Purchase | p.buyer in Customer and p.seller != p.buyer }${scope}\ncheck sellersAreCustomers { valid implies all p: Purchase | p.seller in Customer }${scope}\nrun cheap { valid and some p: Purchase | p.price < 4 }${scope}`;
        const [found] = await execute('shop', [`${text}\n${checks}`]);
        expect(Object.fromEntries(found)).toEqual({ example: 'SAT', Person_possible: 'SAT', Customer_possible: 'SAT', Reseller_possible: 'UNSAT', Purchase_possible: 'SAT', buyersAreCustomers: 'UNSAT', sellersAreCustomers: 'SAT', cheap: 'UNSAT',
            // A counterexample refutes a conjecture, and there is none to the other.
            sellersBuy_follows: 'SAT', conjecture_2_follows: 'UNSAT' });
    }, 60_000);
});

test('a type is a signature or a subset, and a definition is a fact', async () => {
    const { text, information } = await model({
        ontology: 'ontology shop\nkind Person { age: number }\nrole Customer specializes Person\nrelator Purchase {\n    @mediation (purchases) [*] -- bindsBuyer -- [1] (const buyer) Person\n    @mediation (sales) [*] -- bindsSeller -- [1] (const seller) Person\n}',
        axioms: 'definition: Customer iff some purchases\ncontext Purchase { invariant grownUp: buyer.age >= 18 }'
    });
    for (const line of ['sig Person extends Thing {\n    age: set Number\n}', 'sig Customer in Person {}', '    Customer = { customer: Person | some buyer.customer }',
        '    all purchase: Purchase | some purchase.buyer.age & Number_18.*next_number', '// invariant-violated: grownUp\npred grownUp {', '    all purchase: Purchase | one purchase.buyer', 'run Customer_possible { valid and some Customer } for ']) {
        expect(text).toContain(line);
    }
    // A number that is only compared needs none of Alloy's integers.
    expect(text).toContain('Number_below_18');
    expect(information).toEqual([]);
});

test('a number that an axiom calculates with is an integer, and each of them can stand for a fraction', async () => {
    const { text, information } = await model({ ontology: 'ontology shop\nkind Order { net: number total: number }', axioms: 'context Order { definition: total = net + 0.5 invariant dear: net != 0 implies total / net > 1.5 }' });
    expect(text).toContain('one order.total and order.total = plus[order.net, 1]');
    expect(text).toContain('(order.net > 0 => mul[order.total, 2] > mul[order.net, 3] else mul[order.total, 2] < mul[order.net, 3])');
    expect(information.map(d => [d.code, d.message])).toEqual([['alloy-numbers-approximated', expect.stringContaining('each worth 1/2')]]);
    const large = await model({ ontology: 'ontology shop\nkind Order { net: number total: number }', axioms: 'context Order { definition: total = net + 1000 }' });
    expect(large.warnings.map(d => [d.code, d.message])).toEqual([['alloy-axiom-withheld', 'The Alloy export leaves out total, since it calculates with 1000, and Alloy has to list every whole number up to there.']]);
});

test('what an ontology leaves to those that import it has a signature of its own', async () => {
    const { text } = await model({ ontology: 'ontology base\ncategory Agent of functional-complexes\nroleMixin Client specializes Agent\nevent Meeting', axioms: '' });
    expect(text).toContain('sig Other extends Thing {}');
    expect(text).toContain('Agent in Other');
    const complete = await model({ ontology: 'ontology base\ncategory Agent of functional-complexes\nkind Person specializes Agent', axioms: '' });
    expect(complete.text).not.toContain('Other');
});

test.runIf(existsSync(jar))('enforces the declared joint classifications in exports', async () => {
    const { ontology, axioms, state } = CLASSIFICATIONS;
    const exported = await model({ ontology, axioms }), given = await model({ ontology, axioms, state });
    const scope = 'for 4 but 10 Thing, 6 Int';
    const commands = [
        `run celestialGalaxy { some (Galaxy & CelestialBody) } ${scope}`,
        `run celestialSystem { some (PlanetarySystem & CelestialBody) } ${scope}`,
        `run celestialStar { some (Star & CelestialBody) } ${scope}`
    ].join('\n');
    const [bare, stated] = await execute('classification', [`${exported.text}\n${commands}`, given.text]);
    expect([bare.get('error'), bare.get('celestialGalaxy'), bare.get('celestialSystem'), bare.get('celestialStar')]).toEqual([undefined, 'UNSAT', 'UNSAT', 'SAT']);
    expect([stated.get('error'), stated.get('state'), stated.get('everything_holds')]).toEqual([undefined, 'SAT', 'SAT']);
    expect((await evaluateState(CLASSIFICATIONS)).diagnostics.map(d => d.code)).toEqual(['missing-common-subtype']);
}, 40_000);
