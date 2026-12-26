import { describe, expect, test } from 'vitest';
import { evaluateState } from './documents.js';

describe('restricted instantiation (relational §§3.1.2 and 11.5)', () => {
    const ontology = `ontology cars
kind Car
type CarModel
subkind Corolla (instanceOf CarModel) specializes Car
@instantiation relation Car [*] -- hasModel -- [1] (model) CarModel
@instantiation relation Car [*] -- classifiedBy -- [*] (models) CarModel`;
    const empty = 'state S of cars {}';
    const car = 'individual c instanceOf Car';

    test.each(['Corolla(c)', 'hasModel(c, Corolla)', 'Corolla(c) hasModel(c, Corolla)'])('one model from %s', async fact => {
        const queries = ['Corolla(c)', 'hasModel(c, Corolla)', 'classifiedBy(c, Corolla)', '#c.models', 'c.model = c.types & CarModel.instances',
            'some t: CarModel | t(c)', 'some t: CarModel | c in t.instances', 'some t: CarModel | t in c.types'];
        const result = await evaluateState({ ontology, state: `state S of cars { ${car} ${fact} }`, queries });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(['true', 'true', 'true', '1', 'true', 'true', 'true', 'true']);
    });

    test('the more specific model and its supertype both count, even with one written link', async () => {
        const state = `state S of cars {
            subkind CorollaHybrid (instanceOf CarModel) specializes Corolla
            ${car} hasModel(c, CorollaHybrid)
        }`;
        const result = await evaluateState({ ontology, state });
        expect(result.diagnostics).toMatchObject([{ code: 'multiplicity-violated', message: expect.stringContaining('{CorollaHybrid, Corolla}') }]);
    });

    test('a property tuple cannot supply the evidence for the classification it asserts', async () => {
        const ontology = `ontology cars
kind Car { insured: boolean }
type CoverageType
role Insured (instanceOf CoverageType) specializes Car
@instantiation relation Car (cars) [*] -- hasCoverage -- [*] (coverage) CoverageType`;
        const axioms = 'definition: Insured iff insured';
        for (const claim of ['Insured(c)', 'hasCoverage(c, Insured)', 'Insured.cars = c']) {
            const state = `state S of cars { individual c instanceOf Car { insured = false } ${claim} }`;
            const invalid = await evaluateState({ ontology, state, axioms });
            expect(invalid.diagnostics).toMatchObject([{ code: 'membership-contradicts-definition', message: expect.stringContaining('Insured(c)') }]);
            const valid = await evaluateState({ ontology, state: state.replace('false', 'true'), axioms, queries: ['c.coverage'] });
            expect(valid.answers[0]?.result).toBe('{Insured}');
        }
    });

    test('the minimum determines coverage, independently of static typing', async () => {
        const state = `state S of cars { ${car} }`;
        for (const minimum of ['[1]', '[1..*]', '[*]']) {
            const result = await evaluateState({ ontology: ontology.replace('[1]', minimum), state, queries: ['CarModel.instances.instances'] });
            if (minimum === '[*]') expect(result.answers[0]?.result).toBe('{}');
            else expect(result.diagnostics).toMatchObject([{ code: 'multiplicity-violated' }]);
        }
    });

    test.each(['all c: Car | CarModel(c)', 'all m: CarModel | Car(m)', 'all m: CarModel | m(Corolla)',
        'all c: Car | hasModel(c, c)', 'all m: CarModel | hasModel(m, m)', 'Car.instances[CarModel]'])(
        'an empty population does not license a level error in %s', async query => {
            const result = await evaluateState({ ontology, state: empty, queries: [query] });
            expect(result.diagnostics).toMatchObject([{ code: 'expression-type-mismatch' }]);
        });

    test('a variable can denote a classifier without a known base, but a mixed domain is insufficient', async () => {
        const model = 'ontology cars kind Car type Model category Entity';
        const queries = ['all m: Model, c: Car | m(c)', 'all m: Model | no m.instances'];
        const valid = await evaluateState({ ontology: model, state: empty, queries });
        expect(valid.diagnostics).toEqual([]);
        for (const query of ['all e: Entity | no e.instances', 'all e: Entity, c: Car | e(c)']) {
            const result = await evaluateState({ ontology: model, state: empty, queries: [query] });
            expect(result.diagnostics).toMatchObject([{ code: 'expression-type-mismatch' }]);
        }
    });

    test('an identity test can produce a cycle of instantiation without recursion', async () => {
        const ontology = 'ontology cars type Scheme role Active specializes Scheme';
        const state = 'state S of cars { Scheme(Active) }';
        const result = await evaluateState({ ontology, state, axioms: 'definition: Active iff self = self' });
        expect(result.diagnostics).toMatchObject([{ code: 'instantiation-cycle', message: expect.stringContaining('Active → Active') }]);
    });

    test('a power type needs its own base and gets no extra missing-base warning', async () => {
        const result = await evaluateState({ ontology: 'ontology cars category CarType of types isPowerType', state: empty });
        expect(result.diagnostics).toMatchObject([{ code: 'powertype-without-base' }]);
        expect(result.warnings).toBeUndefined();
    });

    test('canonical power types give the same hierarchy and identity with or without the implied edges', async () => {
        const model = `ontology cars
kind Vehicle
subkind Car specializes Vehicle
category VehicleType of types isPowerType
category CarType of types isPowerType
type CarModel
@instantiation relation Vehicle [*] -- hasType -- [*] VehicleType
@instantiation relation Car [*] -- hasCarType -- [*] CarType
@instantiation relation Car [*] -- hasModel -- [*] CarModel`;
        const queries = ['CarModel.supertypes = {CarType, VehicleType}', 'CarModel in CarType.subtypes',
            'CarModel in VehicleType.subtypes', 'Sedan.types = {CarModel, CarType, VehicleType}', 'CarType.instances = {Car, Sedan}'];
        const reversed = model.replace('VehicleType of types isPowerType', 'VehicleType of types isPowerType specializes CarType');
        const cyclic = await evaluateState({ ontology: reversed, state: empty });
        expect(cyclic.diagnostics[0]?.code).toBe('specialization-cycle');
        for (const car of ['', ' specializes VehicleType']) for (const modelOf of ['', ' specializes CarType']) {
            const ontology = model.replace('isPowerType\ntype CarModel', `isPowerType${car}\ntype CarModel${modelOf}`);
            const state = 'state S of cars { subkind Sedan (instanceOf CarModel) specializes Car }';
            const valid = await evaluateState({ ontology, state, queries });
            expect(valid.diagnostics).toEqual([]);
            expect(valid.answers.map(a => a.result)).toEqual(queries.map(() => 'true'));
            const ungrounded = await evaluateState({ ontology, state: state.replace('(instanceOf CarModel)', '') });
            expect(ungrounded.diagnostics[0]?.code).toBe('invalid-ultimate-sortal');
        }
    });
});

describe('essential and exhaustive categorization (instances §3.6, relational §11.5)', () => {
    const model = `ontology fleet
kind Bicycle { serial: string }
type Style
subkind Mountain specializes Bicycle
subkind Road specializes Bicycle
disjoint complete genset byStyle { general Bicycle categorizer Style specifics Mountain, Road }`;
    const empty = 'state S of fleet {}';
    const extra = 'state S of fleet { subkind Touring (instanceOf Style) specializes Bicycle }';
    const association = (bound: string) => '\n@instantiation relation Bicycle [*] -- hasStyle -- ' + bound + ' Style';
    const closed = 'Style.instances = {Road, Mountain}';

    // The four columns of the structural enumeration table. An empty
    // state with only the listed types is admissible in every valid cell.
    test.each([
        ['[1]',    'enumerated', 'open',   'invalid', 'invalid'],
        ['[0..1]', 'invalid',    'silent', 'invalid', 'invalid'],
        ['[1..*]', 'open',       'open',   'silent',  'open'],
        ['[*]',    'invalid',    'open',   'invalid', 'silent']
    ])('closure and additional types at %s', async (bound, ...expected) => {
        const modifiers = ['disjoint complete ', 'disjoint ', 'complete ', ''];
        for (const [i, modifier] of modifiers.entries()) {
            const ontology = model.replace('disjoint complete ', modifier) + association(bound);
            const evaluate = async (state: string, axioms?: string) => (await evaluateState({ ontology, state, axioms })).diagnostics[0]?.code;
            const ordinary = await evaluate(empty);
            if (expected[i] === 'invalid') {
                expect(ordinary, modifier).toBe('genset-contradicts-instantiation');
                continue;
            }
            expect(ordinary, modifier).toBeUndefined();
            expect(await evaluate(extra), modifier).toBe(expected[i] === 'enumerated' ? 'categorizer-enumeration-violated' : undefined);
            expect(await evaluate(empty, 'invariant: ' + closed), modifier).toBe(expected[i] === 'open' ? 'categorizer-closure-conflict' : undefined);
        }
    });

    test('a categorizer supplies a base without an association, even with no bicycles', async () => {
        const result = await evaluateState({ ontology: model, state: empty, queries: [closed, 'Style.instances.instances.serial'] });
        expect(result.diagnostics).toEqual([]);
        expect(result.warnings).toBeUndefined();
        expect(result.answers.map(a => a.result)).toEqual(['true', '{}']);
        const third = await evaluateState({ ontology: model, state: extra, axioms: 'invariant: ' + closed });
        expect(third.diagnostics).toMatchObject([{ code: 'invariant-violated', message: expect.stringContaining('Touring') }]);
    });

    test('an exact-one partition excludes even an unpopulated third style', async () => {
        for (const bound of ['[1]', '']) {
            const result = await evaluateState({ ontology: model + association(bound), state: extra });
            expect(result.diagnostics).toMatchObject([{ code: 'categorizer-enumeration-violated', message: expect.stringContaining('Touring') }]);
        }
    });

    test('a non-enumerated list can be exhaustive in a state, but cannot be closed by an axiom', async () => {
        const ontology = model + association('[1..*]');
        for (const state of [empty, extra]) {
            const result = await evaluateState({ ontology, state, queries: [closed], axioms: 'invariant: {Mountain, Road} subsets Style.instances' });
            expect(result.diagnostics).toEqual([]);
            expect(result.answers[0].result).toBe(String(state === empty));
        }
        for (const equality of [closed, '{Mountain, Road} = Style.instances']) {
            const invalid = await evaluateState({ ontology, state: empty, axioms: 'invariant: ' + equality });
            expect(invalid.diagnostics[0]?.code).toBe('categorizer-closure-conflict');
        }
    });

    test('essential membership excludes an anti-rigid categorizer', async () => {
        const ontology = model.replace('type Style', 'type Scheme role Style specializes Scheme');
        const result = await evaluateState({ ontology, state: empty });
        expect(result.diagnostics[0]?.code).toBe('categorizer-anti-rigid');
    });

    test('a semi-rigid categorizer can have unlisted members until the enumeration is exhaustive', async () => {
        const ontology = model.replace('type Style', 'category Scheme of types type Model specializes Scheme mixin Style of types specializes Scheme')
            .replaceAll(' specializes Bicycle', ' (instanceOf Model) specializes Bicycle');
        const state = extra.replace('instanceOf Style', 'instanceOf Model, Style');
        for (const s of [empty, state]) {
            const valid = await evaluateState({ ontology, state: s, queries: [closed] });
            expect(valid.diagnostics).toEqual([]);
            expect(valid.answers[0].result).toBe(String(s === empty));
        }
        for (const request of [{ ontology, axioms: 'invariant: ' + closed }, { ontology: ontology + association('[1]') }]) {
            const invalid = await evaluateState({ ...request, state: empty });
            expect(invalid.diagnostics[0]?.code).toBe('categorizer-not-rigid');
        }
    });
});
