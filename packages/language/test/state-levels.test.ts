import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { Slot } from '../src/state/schema.js';
import { evaluateState } from './documents.js';

const spec = readFileSync(new URL('../../../docs/instances-extension.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const examples = [...spec.matchAll(/```tonto\n([\s\S]*?)```/g)].map(m => m[1]);
/** An example of the specification. An ontology comes with its axioms, without their header. */
function example(head: string): string {
    const source = examples.find(block => block.startsWith(head));
    if (!source) throw new Error('Missing example ' + head);
    const name = /^ontology (\w+)\b/.exec(source)?.[1];
    const header = new RegExp(`^axioms \\w+ of ${name}\\n`);
    return source + (examples.find(block => header.test(block))?.replace(header, '') ?? '');
}

async function answers(ontology: string, state: string, ...queries: string[]) {
    const result = await evaluateState({ ontology, state, queries });
    expect(result.diagnostics).toEqual([]);
    return result.answers.map(a => a.result);
}

async function invalid(ontology: string, state: string, code: string) {
    const result = await evaluateState({ ontology, state, queries: ['no {}'] });
    expect(result.diagnostics).toMatchObject([{ code }]);
    expect(result.answers).toEqual([]);
    return result.diagnostics[0].message;
}

describe('classifier instances in §3.4', () => {
    const transport = example('ontology transport');
    const category = example('type VehicleCategory');
    const state = example('state T of transport');
    const grounded = state.replace('Scooter specializes', 'Scooter (instanceOf VehicleCategory) specializes');

    test('the base and ontology specializations need no other identity for automatic memberships', async () => {
        const model = transport + 'subkind Bus specializes Vehicle\n';
        for (const fact of ['', 'VehicleType(Vehicle) VehicleType(Bus)']) {
            expect(await answers(model, `state T of transport { ${fact} }`,
                'VehicleType.instances', 'Vehicle.types', 'VehicleType(Vehicle)')).toEqual(['{Vehicle, Bus}', '{VehicleType}', 'true']);
        }
    });

    test.each([state, state.replace('individual scooter17 instanceOf Scooter', '')])('a state-local subtype still needs identity %#', async t => {
        expect(await invalid(transport, t, 'invalid-ultimate-sortal')).toContain('Scooter');
    });

    test('the power type includes the base, its descendants and no individuals', async () => {
        expect(await answers(transport + category, grounded, 'VehicleType.instances', 'VehicleCategory.instances',
            'VehicleType.instances = Vehicle.subtypes*', 'VehicleCategory.supertypes* = {VehicleCategory, VehicleType}',
            'scooter17.types', 'hasType(scooter17, Vehicle)', 'hasType(scooter17, Scooter)',
            'categoryOf(scooter17, Vehicle)', 'categoryOf(scooter17, Scooter)', '#Scooter.types'))
            .toEqual(['{Vehicle, Scooter}', '{Scooter}', 'true', 'true',
                '{Scooter, Vehicle}', 'true', 'true', 'false', 'true', '2']);
        await invalid(transport + category, grounded.replace('}', 'VehicleCategory(Vehicle) }'), 'instance-is-its-own-base');
        await invalid(transport, 'state T of transport { individual v instanceOf VehicleType }', 'invalid-ultimate-sortal');
    });

    test('canonicality supplies the semantic supertype when omitted', async () => {
        const model = transport + category.replace(' specializes VehicleType', '');
        expect(await answers(model, grounded, 'VehicleCategory.supertypes', 'VehicleType.subtypes', 'VehicleType.instances'))
            .toEqual(['{VehicleType}', '{VehicleCategory}', '{Vehicle, Scooter}']);
    });

    test('several inline memberships, separate facts and redundant claims have the same result', async () => {
        for (const t of [grounded, grounded.replace('instanceOf VehicleCategory', 'instanceOf VehicleCategory, VehicleType'),
            state.replace('}', 'VehicleCategory(Scooter) VehicleType(Scooter) }')]) {
            expect(await answers(transport + category, t, '#Scooter.types', '#VehicleType.instances')).toEqual(['2', '2']);
        }
    });

    test('exemption includes ancestors but excludes independent higher-order claims', async () => {
        const model = 'ontology transport\ncategory Scheme of types\ncategory Listed of types\n' +
            transport.slice(transport.indexOf('kind Vehicle')).replace('isPowerType', 'isPowerType specializes Scheme');
        expect(await answers(model, 'state T of transport { Scheme(Vehicle) }', 'Scheme.instances')).toEqual(['{Vehicle}']);
        await invalid(model, 'state T of transport { Listed(Vehicle) }', 'invalid-ultimate-sortal');
    });

    test('the two levels of examination classification are independent of declaration order', async () => {
        const exams = example('ontology examinations'), finals = example('state Finals');
        const reversed = finals.replace(/(    type .*\n)(    subkind .*\n)/, '$2$1');
        for (const t of [finals, reversed]) {
            expect(await answers(exams, t, 'ExaminationClassificationScheme.instances', 'ExaminationFormat.instances',
                'FormatX.instances', 'Ana.exams', 'exam1.candidates')).toEqual(['{ExaminationFormat}', '{FormatX}', '{exam1}', '{exam1}', '{Ana}']);
        }
        const missing = finals.replace(' (instanceOf ExaminationClassificationScheme)', '');
        expect(await invalid(exams, missing, 'invalid-ultimate-sortal')).toContain('ExaminationFormat');
    });

    test('an acyclic classification cannot mix orders', async () => {
        const model = 'ontology exams kind Exam type Format type Scheme';
        await invalid(model, 'state S of exams { Scheme(Exam) Scheme(Format) }', 'order-conflict');
        expect(await answers(model, 'state S of exams { Format(Exam) Scheme(Format) }', 'Scheme.instances'))
            .toEqual(['{Format}']);
    });
});

describe('generalization sets in §3.5', () => {
    const vehicles = example('ontology vehicles'), v = example('state V of vehicles');
    const complete = vehicles.replace('disjoint genset', 'disjoint complete genset');

    test('completeness and disjointness constrain the members of the general', async () => {
        expect(await answers(vehicles, v, 'Vehicle(v)', 'Car(v)', 'Bicycle(v)')).toEqual(['true', 'false', 'false']);
        await invalid(complete, v, 'coverage-violated');
        await invalid(vehicles, v.replace('Vehicle\n', 'Car, Bicycle\n'), 'disjointness-violated');
        for (const model of [vehicles, complete]) {
            await invalid(model, v.replace('instanceOf Vehicle', 'instanceOf Car subkind Scooter specializes Vehicle'), 'invalid-ultimate-sortal');
        }
    });

    test('a higher-order generalization set checks styles, independently of bicycle populations', async () => {
        const model = example('ontology fleet') + example('subkind RacingStyle');
        const full = model.replace('disjoint genset', 'disjoint complete genset');
        const state = example('state S1');
        expect(await answers(model, state, 'RacingStyle.instances')).toEqual(['{}']);
        expect(await invalid(full, state, 'coverage-violated')).toContain('MountainBike, RoadBike');
        const classified = state.trimEnd().slice(0, -1) + example('LeisureStyle(MountainBike)') + '}';
        expect(await answers(full, classified, 'LeisureStyle.instances', 'RacingStyle.instances', 'bike17.style'))
            .toEqual(['{MountainBike}', '{RoadBike}', '{MountainBike}']);
    });

    test('the categorizer classifies each specific even when there are no individuals', async () => {
        const model = vehicles.slice(0, vehicles.indexOf('disjoint genset')) + `type VehicleKind
            disjoint genset byKind { general Vehicle categorizer VehicleKind specifics Car, Bicycle }`;
        expect(await answers(model, 'state T of vehicles {}', 'VehicleKind.instances')).toEqual(['{Car, Bicycle}']);
    });
});

describe('common types and identity in §3.7', () => {
    const organizations = example('ontology organizations'), registry = example('state Registry');
    const implicit = registry.replace('Corporation(Acme)', '');

    test('state-local kinds contribute to inference without binding names in the ontology', async () => {
        const inline = organizations.replace('Agent\nLegalEntity(Acme)', 'Agent, LegalEntity');
        for (const model of [organizations, inline]) {
            for (const state of [registry, implicit]) {
                expect(await answers(model, state, 'Corporation(Acme)', 'OrganizationKind.instances', '#Acme.types'))
                    .toEqual(['true', '{Corporation}', '3']);
            }
        }
        await invalid(organizations + 'Corporation(Acme)', implicit, 'unresolved-reference');
        await invalid(organizations, 'state Registry of organizations {}', 'invalid-ultimate-sortal');
    });

    test('two eligible ultimate sortals require a choice', async () => {
        const both = implicit.replace('}', 'kind Foundation (instanceOf OrganizationKind) specializes Agent, LegalEntity }');
        await invalid(organizations, both, 'invalid-ultimate-sortal');
        for (const kind of ['Corporation', 'Foundation']) {
            expect(await answers(organizations, both.replace('}', kind + '(Acme) }'), kind + '(Acme)')).toEqual(['true']);
        }
        await invalid(organizations, both.replace('}', 'Corporation(Acme) Foundation(Acme) }'), 'invalid-ultimate-sortal');
    });

    test('a shared supertype permits an ultimate sortal outside the direct descendants', async () => {
        const model = `ontology people
            category SocialEntity of functional-complexes
            category Agent of functional-complexes specializes SocialEntity
            kind Organization specializes SocialEntity
            kind Person specializes Agent`;
        await invalid(model, 'state S of people { individual A instanceOf Agent }', 'invalid-ultimate-sortal');
        expect(await answers(model, 'state S of people { individual A instanceOf Agent, Organization }', 'Person(A)')).toEqual(['false']);
        await invalid(model, 'state S of people { individual A }', 'invalid-ultimate-sortal');
    });
});

const relational = readFileSync(new URL('../../../docs/relational-extension.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const declarations = [...relational.matchAll(/```tonto\n([\s\S]*?)```/g)].find(m => m[1].includes('ratedPayloadKg: const number'))![1];
const trucks = 'ontology trucks\n' + declarations;

describe('navigation through higher-order types in relational §8.2', () => {
    const model = `ontology cars
        kind Car { vin: const string }
        type CarModel { modelName: const string }`;
    const base = '@instantiation relation Car [*] -- hasModel -- [*] CarModel';
    const corolla = 'subkind Corolla (instanceOf CarModel) specializes Car';
    const empty = 'state Empty of cars {}';
    const cars = `state Cars of cars {
        ${corolla}
        Corolla.modelName = "Corolla"
        individual c instanceOf Corolla { vin = "ABC" }
    }`;

    test('the current model population cannot supply a missing base', async () => {
        for (const state of [empty, cars]) {
            const result = await evaluateState({ ontology: model, state, queries: ['CarModel.instances.instances'] });
            expect(result.warnings).toMatchObject([{ code: 'higher-order-type-without-base', line: 3, column: 14 }]);
            expect(result.answers[0].result).toBe(state === empty ? '{}' : '{c}');
            const invalidPath = await evaluateState({ ontology: model, state, queries: ['CarModel.instances.instances.vin'] });
            expect(invalidPath.diagnostics).toMatchObject([{ code: 'navigation-end-unresolved' }]);
            expect(invalidPath.warnings).toEqual(result.warnings);
        }
    });

    test('closure reaches other levels without asserting direct membership', async () => {
        expect(await answers(model, cars, 'CarModel in c.types', 'CarModel in c.types+', 'c in CarModel.instances+',
            'CarModel.instances* = {CarModel, Corolla, c}', 'c.types* = {Car, Corolla, CarModel, c}'))
            .toEqual(['false', 'true', 'true', 'true', 'true']);
        const result = await evaluateState({ ontology: model, state: empty, queries: ['(CarModel.instances+).instances'] });
        expect(result.diagnostics).toMatchObject([{ code: 'expression-type-mismatch' }]);
    });

    test('spacing tells a closure from a union', async () => {
        expect(await answers(model, cars, 'c.types+ + CarModel = c.types+', 'c.types+CarModel = c.types + CarModel',
            'c.types +{CarModel} = c.types+{CarModel}', '#c.types+ // every level', 'c.types+ - CarModel = c.types'))
            .toEqual(['true', 'true', 'true', '3', 'true']);
        for (const [query, code] of [['c.types+ CarModel', 'syntax-error'], ['c.types +', 'syntax-error'],
            ['c.vin+', 'closure-not-repeatable'], ['c.vin* = {}', 'closure-not-repeatable']]) {
            const result = await evaluateState({ ontology: model, state: cars, queries: [query] });
            expect(result.diagnostics, query).toMatchObject([{ code }]);
        }
    });

    // The operand used to be looked for past the end of the axiom, so the
    // name beginning the next one was read as the right side of a union.
    test('an axiom may end in a closure, whatever the next one begins with', async () => {
        const next = ['invariant other: some CarModel.instances', 'context CarModel { invariant some_: some instances }'];
        for (const axiom of next) {
            const result = await evaluateState({
                ontology: model, state: cars, axioms: 'invariant reached: some CarModel.instances+\n' + axiom
            });
            expect(result.diagnostics, axiom).toEqual([]);
        }
    });

    test('one warning per ungrounded type even without queries', async () => {
        const result = await evaluateState({ ontology: model + '\ntype CarFinish\ncategory CatalogEntry of types', state: empty });
        expect(result.warnings?.map(d => d.line)).toEqual([3, 4]);
        const inherited = model.replace('type CarModel', 'category Model of types\ntype CarModel specializes Model');
        const valid = await evaluateState({ ontology: inherited + '\n' + base.replace('CarModel', 'Model'), state: empty });
        expect(valid).toEqual({ answers: [], diagnostics: [] });
    });

    test('a declared base types the second step independently of the association lower bound', async () => {
        for (const rule of [base, base.replace('[*] CarModel', '[1..*] CarModel')]) {
            const ontology = model + '\n' + rule;
            const query = 'CarModel.instances.instances.vin';
            expect(await answers(ontology, cars, query, 'CarModel.instances.modelName')).toEqual(['{"ABC"}', '{"Corolla"}']);
            expect(await answers(ontology, empty, query)).toEqual(['{}']);
            for (const [path, code] of [['CarModel.instances.vin', 'member-navigated-from-classifier'], ['Car.instances.instances', 'expression-type-mismatch']]) {
                const result = await evaluateState({ ontology, state: empty, queries: [path] });
                expect(result.diagnostics).toMatchObject([{ code }]);
            }
        }
    });

    const population = `state T of trucks {
        subkind ET (instanceOf TruckModel, BatteryElectricModel) specializes Truck, BatteryElectricVehicle
        individual t instanceOf ET { ratedPayloadKg = 7500 batteryCapacityKWh = 430 }
    }`;

    test.each(['state T of trucks {}', population])('several bases and set operations %#', async state => {
        const truck = 'TruckModel.instances', electric = 'BatteryElectricModel.instances';
        const payload = '.instances.ratedPayloadKg', capacity = '.instances.batteryCapacityKWh';
        const intersection = `(${truck} & ${electric})`, union = `(${truck} + ${electric})`;
        const difference = `(${truck} - ${electric})`;
        expect(await answers(trucks, state, intersection + payload, intersection + capacity, difference + payload,
            'ElectricTruckModel.instances' + payload, 'ElectricTruckModel.instances' + capacity))
            .toEqual([state === population ? '{7500}' : '{}', state === population ? '{430}' : '{}', '{}', '{}', '{}']);
        for (const path of [union + payload, union + capacity, difference + capacity]) {
            const result = await evaluateState({ ontology: trucks, state, queries: [path] });
            expect(result.diagnostics).toMatchObject([{ code: 'navigation-end-unresolved' }]);
        }
    });
});

describe('vehicle models and their vehicles (relational §11.5)', () => {
    const ontology = 'ontology vehicles\n' + declarations;
    const empty = 'state Empty of vehicles {}';
    const fleet = `state Fleet of vehicles {
        subkind City (instanceOf TruckModel, BatteryElectricModel) specializes Truck, BatteryElectricVehicle
        subkind LongRange (instanceOf TruckModel, BatteryElectricModel) specializes Truck, BatteryElectricVehicle
        individual diesel instanceOf Truck { ratedPayloadKg = 6000 }
        individual bus instanceOf BatteryElectricVehicle { batteryCapacityKWh = 300 }
        individual t400 instanceOf City { ratedPayloadKg = 7000 batteryCapacityKWh = 400 }
        individual t450 instanceOf City { ratedPayloadKg = 8000 batteryCapacityKWh = 450 }
    }`;
    const zero = fleet.replace('KWh = 450', 'KWh = 0');
    const payload = '.instances.ratedPayloadKg', capacity = '.instances.batteryCapacityKWh';
    const truck = 'TruckModel.instances', electric = 'BatteryElectricModel.instances';
    const checks = ['BatteryElectricVehicle(v)', 'v in BatteryElectricVehicle.instances', 'BatteryElectricVehicle in v.types'];

    async function rejects(query: string, state = empty, model = ontology, code = 'navigation-end-unresolved') {
        const result = await evaluateState({ ontology: model, state, queries: [query] });
        expect(result.diagnostics, query).toMatchObject([{ code }]);
    }

    test('a named intersection requires its own classification, even when every model meets both criteria', async () => {
        const queries = ['ElectricTruckModel.instances', 'ElectricTruckModel.instances.instances',
            'ElectricTruckModel.instances.instances subsets (Truck.instances & BatteryElectricVehicle.instances)',
            'all m: ElectricTruckModel | some m.instances.ratedPayloadKg and some m.instances.batteryCapacityKWh'];
        for (const state of [fleet, fleet.replace('instanceOf TruckModel, BatteryElectricModel', 'instanceOf ElectricTruckModel')]) {
            const result = await evaluateState({ ontology, state, queries });
            expect(result.diagnostics).toEqual([]);
            expect(result.warnings).toBeUndefined();
            expect(result.answers.map(a => a.result)).toEqual(state === fleet
                ? ['{}', '{}', 'true', 'true'] : ['{City}', '{t400, t450}', 'true', 'true']);
        }
        await rejects('all m: ElectricTruckModel | some m.ratedPayloadKg', empty, ontology, 'member-navigated-from-classifier');
    });

    test('intersection and difference in both directions, with and without a named subtype', async () => {
        const paths = [`(${truck} & ${electric})`, `(${electric} & ${truck})`, truck + '[BatteryElectricModel]'];
        for (const model of [ontology, ontology.replace(/subkind ElectricTruckModel[^\n]*/, '')]) {
            for (const state of [empty, fleet]) {
                const queries = paths.flatMap(x => [x + payload, x + capacity]);
                expect(await answers(model, state, ...queries)).toEqual(paths.flatMap(() =>
                    state === empty ? ['{}', '{}'] : ['{7000, 8000}', '{400, 450}']));
            }
            for (const [a, b, valid, invalid] of [[truck, electric, payload, capacity], [electric, truck, capacity, payload]]) {
                expect(await answers(model, fleet, `(${a} - ${b})` + valid)).toEqual(['{}']);
                await rejects(`(${a} - ${b})` + invalid, fleet, model);
                await rejects(`(${a} + ${b})` + invalid, fleet, model);
            }
        }
    });

    test('three membership spellings refine a comprehension even when no model qualifies', async () => {
        const conditions = ['BatteryElectricModel(m)', 'm in BatteryElectricModel.instances', 'BatteryElectricModel in m.types'];
        const sets = conditions.flatMap(c => [c, c + ' and some m.instances', 'some m.instances and ' + c]).map(c => `{ m: TruckModel | ${c} }`);
        const queries = sets.flatMap(x => [x, x + payload, x + capacity]);
        expect(await answers(ontology, empty, ...queries)).toEqual(queries.map(() => '{}'));
        expect(await answers(ontology, fleet, ...queries)).toEqual(sets.flatMap((_, i) =>
            [i % 3 ? '{City}' : '{City, LongRange}', '{7000, 8000}', '{400, 450}']));
        for (const c of ['not BatteryElectricModel(m)', 'BatteryElectricModel(m) or some m.instances']) {
            const set = `{ m: TruckModel | ${c} }`;
            expect(await answers(ontology, fleet, set + payload)).toEqual([c.startsWith('not') ? '{}' : '{7000, 8000}']);
            await rejects(set + capacity, fleet);
        }
    });

    test('refinement is local to a variable and does not narrow the domain of all', async () => {
        const high = 'v.batteryCapacityKWh > 400';
        const bodies = checks.flatMap(c => [`${c} and ${high}`, `${high} and ${c}`]);
        const queries = bodies.flatMap(body => [`{ v: Truck | ${body} }`, `all v: Truck | ${body}`]);
        expect(await answers(ontology, fleet, ...queries)).toEqual(bodies.flatMap(() => ['{t450}', 'false']));
        const justDieselAnd450 = fleet.replace(/individual t400.*\n/, '');
        expect(await answers(ontology, justDieselAnd450, ...queries)).toEqual(bodies.flatMap(() => ['{t450}', 'false']));
        const onlyElectric = fleet.replace(/individual diesel.*\n/, '');
        await rejects(`all v: Truck | ${high}`, onlyElectric);
        await rejects(`all v, w: Truck | BatteryElectricVehicle(w) and ${high}`, onlyElectric);
    });

    test('implication, its contrapositive and either disjunct order guard the same read', async () => {
        const positive = 'v.batteryCapacityKWh > 0';
        const bodies = checks.flatMap(c => [`${c} implies ${positive}`, `not (${positive}) implies not ${c}`,
            `not ${c} or ${positive}`, `${positive} or not ${c}`]);
        const queries = bodies.map(body => 'all v: Truck | ' + body);
        for (const state of [empty, fleet, zero]) {
            expect(await answers(ontology, state, ...queries)).toEqual(queries.map(() => String(state !== zero)));
        }
        for (const body of bodies.slice(0, 4)) {
            const set = `{ v: Truck | ${body} }`;
            expect(await answers(ontology, fleet, 'diesel in ' + set)).toEqual(['true']);
            await rejects(set + '.batteryCapacityKWh');
        }
        for (const body of [`${positive} implies ${checks[0]}`, `${checks[0]} iff ${positive}`, `${positive} or ${checks[0]}`,
            `${checks[0]} or ${positive}`, `not BatteryElectricVehicle(w) or ${positive}`]) {
            await rejects('all v, w: Truck | ' + body);
        }
    });

    test('a guarded read never consults the battery capacity of the diesel truck', async () => {
        const original = Slot.prototype.read;
        const seen = new Set<string>();
        const spy = vi.spyOn(Slot.prototype, 'read').mockImplementation(function (this: Slot, entity: string) {
            if (this.name === 'batteryCapacityKWh') seen.add(entity);
            return original.call(this, entity);
        });
        try {
            await answers(ontology, fleet,
                '{ v: Truck | v.batteryCapacityKWh > 400 and BatteryElectricVehicle(v) }',
                'all v: Truck | not (v.batteryCapacityKWh > 0) implies not BatteryElectricVehicle(v)',
                'all v: Truck | v.batteryCapacityKWh > 0 or not BatteryElectricVehicle(v)');
            expect(seen.has('diesel')).toBe(false);
            expect(seen.has('t450')).toBe(true);
        } finally {
            spy.mockRestore();
        }
    });

    test('two independent guards, including all six disjunct orders', async () => {
        const a = 'Truck(v)', b = checks[0], ratings = '(v.ratedPayloadKg > 0 and v.batteryCapacityKWh > 0)';
        const bodies = [`not (${a} and ${b}) or ${ratings}`];
        for (const [x, y] of [[a, b], [b, a]]) {
            bodies.push(`${x} and ${y} implies ${ratings}`, `not ${x} or not ${y} or ${ratings}`,
                `not ${x} or ${ratings} or not ${y}`, `${ratings} or not ${x} or not ${y}`);
            await rejects(`all v: Vehicle | ${x} implies ${ratings}`);
        }
        for (const state of [fleet, zero, fleet.replace('Kg = 7000', 'Kg = 0')]) {
            expect(await answers(ontology, state, ...bodies.map(b => 'all v: Vehicle | ' + b))).toEqual(bodies.map(() => String(state === fleet)));
        }
    });

    test('a shared supertype and composed guarantees survive only for the same variable', async () => {
        const model = ontology.replace('kind Vehicle', 'category Asset of functional-complexes\nkind Vehicle specializes Asset { vin: string }\nsubkind Car specializes Vehicle');
        for (const c of ['Car(v) or Truck(v)', 'not (not Car(v) and not Truck(v))']) {
            const set = `{ v: Asset | ${c} }`;
            expect(await answers(model, empty, set + '.vin')).toEqual(['{}']);
            await rejects(set + '.ratedPayloadKg', empty, model);
        }
        await rejects('all w: Asset | some { v: Asset | Car(v) or Truck(w) }.vin', empty, model);
        for (const c of ['not (Truck(v) implies not BatteryElectricVehicle(v))', 'not (not Truck(v) or not BatteryElectricVehicle(v))']) {
            const set = `{ v: Vehicle | ${c} }`;
            expect(await answers(ontology, fleet, set + '.ratedPayloadKg', set + '.batteryCapacityKWh')).toEqual(['{7000, 8000}', '{400, 450}']);
        }
        const set = '{ v: Vehicle | not BatteryElectricVehicle(v) implies BatteryElectricVehicle(v) }';
        expect(await answers(ontology, fleet, set + '.batteryCapacityKWh')).toEqual(['{300, 400, 450}']);
    });
});
