import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { evaluateState } from '../src/index.js';

const spec = readFileSync(new URL('../../../docs/instances-extension.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const examples = [...spec.matchAll(/```tonto\n([\s\S]*?)```/g)].map(m => m[1]);
function example(head: string): string {
    const source = examples.find(block => block.startsWith(head));
    if (!source) throw new Error('Missing example ' + head);
    return source;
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
            for (const [path, code] of [['CarModel.instances.vin', 'navigation-end-unresolved'], ['Car.instances.instances', 'expression-type-mismatch']]) {
                const result = await evaluateState({ ontology, state: empty, queries: [path] });
                expect(result.diagnostics).toMatchObject([{ code }]);
            }
        }
    });

    const relational = readFileSync(new URL('../../../docs/relational-extension.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const declarations = [...relational.matchAll(/```tonto\n([\s\S]*?)```/g)].find(m => m[1].includes('ratedPayloadKg: const number'))![1];
    const trucks = 'ontology trucks\n' + declarations;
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
