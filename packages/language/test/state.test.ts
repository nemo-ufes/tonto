import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { evaluateState, type StateRequest } from '../src/index.js';

const read = (path: string) => readFileSync(new URL('../../../docs/' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const ontology = read('examples/fleet/fleet.ontology');
const state = read('examples/fleet/S1.state');
const queries = ['Person.instances', 'Borrower.instances', 'Ana.bikes', 'Bo.bikes', 'BikeStyle.instances',
    'bike17.style', 'MountainBike.fleetSize', '{MountainBike, RoadBike}.instances'];
const expected = ['{Ana, Bo}', '{Ana}', '{bike17}', '{}', '{MountainBike, RoadBike}', '{MountainBike}', '1', '{bike17, bike41}'];
const withFact = (text: string) => state.replace(/\}\s*$/, text + '\n}');
const withoutLoan = state.slice(0, state.indexOf('individual L1')) + '}';
const unclassified = state.replace(' (instanceOf BikeStyle)', '');

async function results(change: Partial<StateRequest> = {}) {
    const evaluation = await evaluateState({ ontology, state, queries, ...change });
    expect(evaluation.diagnostics).toEqual([]);
    return evaluation.answers.map(a => a.result);
}

async function invalid(change: Partial<StateRequest>, code: string) {
    const evaluation = await evaluateState({ ontology, state, queries, ...change });
    expect(evaluation.answers).toEqual([]);
    expect(evaluation.diagnostics).toMatchObject([{ code }]);
    return evaluation.diagnostics[0];
}

describe('the fleet in instances-extension §1', () => {
    test('the downloadable inputs are the two examples verbatim', () => {
        const spec = read('instances-extension.md');
        for (const input of [ontology, state]) expect(spec).toContain('```tonto\n' + input + '```');
    });

    test('all eight queries', async () => {
        expect(await results()).toEqual(expected);
    });

    test('standalone definitions and contexts have the same meaning', async () => {
        const structural = ontology.replace('iff some loans', '').replace(' = #instances', '');
        for (const equation of ['fleetSize(s) = #s.instances', 'context BikeStyle { fleetSize = #instances }']) {
            expect(await results({ ontology: structural, axioms: 'Borrower(p) iff some p.loans\n' + equation })).toEqual(expected);
        }
    });

    describe('standalone axioms', () => {
        const structural = ontology.replace('iff some loans', '').replace(' = #instances', '');
        const axioms = 'Borrower iff some loans\ncontext BikeStyle { fleetSize = #instances }';

        test.each([axioms, 'axioms rentals of fleet\n' + axioms, '// rentals\naxioms rentals of fleet ' + axioms,
            axioms.replace('some loans', 'some self.loans')])('a type definition reads as it does in the model: %s', async axioms => {
            expect(await results({ ontology: structural, axioms })).toEqual(expected);
        });

        test('the axioms in the fleet README', async () => {
            const [, shown] = /```tonto\n(axioms [^`]*)```/.exec(read('examples/fleet/README.md'))!;
            expect(await results({ ontology: structural, axioms: shown })).toEqual(expected);
        });

        test('a member comes before an individual of the same name', async () => {
            const named = structural + '\nindividual loans instanceOf Person';
            expect(await results({ ontology: named, axioms, queries: ['Borrower.instances'] })).toEqual(['{Ana}']);
        });

        test('the header must name the ontology being evaluated', async () => {
            const found = await invalid({ ontology: structural, axioms: '\naxioms rentals of store\n' + axioms }, 'wrong-ontology');
            expect(found).toMatchObject({ source: 'axioms', line: 2, column: 1 });
        });

        test.each([
            [axioms + '\naxioms rentals of fleet', 'syntax-error'],
            ['axioms of fleet\n' + axioms, 'syntax-error'],
            ['context Person { Borrower iff some loans }', 'syntax-error'],
            ['borrows iff some loans', 'unresolved-reference'],
            [axioms + '\nBorrower iff no loans', 'duplicate-definition'],
            // Each of these reads like a fact about one entity and would define every one.
            ['fleetSize(Bicycle) = 7', 'parameter-names-declaration'],
            ['borrows(Person, b) iff b in Person.bikes', 'parameter-names-declaration'],
            ['borrows(p, Bicycle) iff Bicycle in p.bikes', 'parameter-names-declaration']
        ])('rejects %s', async (axioms, code) => {
            await invalid({ ontology: structural, axioms }, code);
        });
    });

    test.each([
        withFact('Ana.loans = {L1, L1}'),
        withFact('hasStyle(bike17, MountainBike)'),
        withFact('MountainBike.fleetSize = 1.0'),
        withFact('bike17 in Ana.bikes no Bo.loans'),
        state.replace('instanceOf MountainBike', 'instanceOf Bicycle\nhasStyle(bike17, MountainBike)'),
        state.replace('instanceOf MountainBike', 'instanceOf Bicycle, MountainBike'),
        state.replace('Bo instanceOf Person', 'Bo Person(Bo)'),
        unclassified.replace('individual Bo', 'BikeStyle(RoadBike) individual Bo'),
        state.replace('borrower = Ana', '').replace('individual L1', 'Ana.loans = L1 individual L1'),
        state.replace('borrower = Ana', 'Ana in borrower'),
        state.replace('RoadBike.terrain', '/* individual fake */ RoadBike.terrain')
    ])('equivalent presentation %#', async changed => {
        expect(await results({ state: changed })).toEqual(expected);
    });

    test('material links join at one loan, in either direction', async () => {
        const changed = withFact('individual L2 instanceOf Loan { borrower = Bo bike = bike41 }');
        expect(await results({ state: changed, queries: [
            'Ana.bikes', 'Bo.bikes', 'bike41.borrower', 'borrows(Ana, bike41)', 'Borrower(Bo)', '#Person.instances.bikes'
        ] })).toEqual(['{bike17}', '{bike41}', '{Bo}', 'false', 'true', '2']);
    });

    test('empty populations, simultaneous calls and stable ontology scope', async () => {
        const [a, b, c] = await Promise.all([
            results({ state: withoutLoan, queries: ['Borrower.instances', 'no Ana.bikes', 'Borrower(Ana)'] }),
            results({ state: state.replace('individual bike41 instanceOf RoadBike', ''), queries: ['RoadBike.fleetSize'] }),
            results({ state: withFact('individual loans instanceOf Person'), queries: ['Borrower.instances'] })
        ]);
        expect([a, b, c]).toEqual([['{}', 'true', 'false'], ['0'], ['{Ana}']]);
    });

    test('violated bounds report the witnesses', async () => {
        const changed = withFact('individual L2 instanceOf Loan { borrower = Bo bike = bike17 }');
        const result = await evaluateState({ ontology, state: changed, queries });
        expect(result.answers).toEqual([]);
        expect(result.diagnostics).toMatchObject([
            { code: 'multiplicity-violated', source: 'state', line: 6, message: expect.stringMatching(/bike17\.loan.*L1, L2/) },
            { code: 'multiplicity-violated', source: 'state', line: 6, message: expect.stringMatching(/bike17\.borrower.*Ana, Bo/) }
        ]);
        const styles = await invalid({ state: withFact('RoadBike(bike17)') }, 'multiplicity-violated');
        expect(styles.message).toMatch(/bike17\.style.*MountainBike.*RoadBike/);
    });

    test.each([
        [state.replace('bike = bike17', ''), 'multiplicity-violated'],
        [withoutLoan.replace('}', 'Borrower(Ana) }'), 'membership-contradicts-definition'],
        [withFact('borrows(Bo, bike41)'), 'tuple-contradicts-definition'],
        [withFact('Bo.bikes = {bike41}'), 'tuple-contradicts-definition'],
        [withFact('MountainBike.fleetSize = 2'), 'tuple-contradicts-definition'],
        [withFact('Ana.loans = {}'), 'exact-set-mismatch'],
        [withFact('no Ana.bikes'), 'exact-set-mismatch'],
        [unclassified, 'unresolved-member'],
        [unclassified.replace('RoadBike.terrain = "roads"', ''), 'invalid-ultimate-sortal'],
        [withFact('kind Company'), 'invalid-ultimate-sortal'],
        [withFact('individual Ana instanceOf Person'), 'duplicate-name'],
        [withFact('individual X instanceOf Person, Bicycle'), 'invalid-ultimate-sortal'],
        [withFact('individual X instanceOf BikeStyle'), 'invalid-ultimate-sortal'],
        [withFact('BikeStyle(Bicycle)'), 'instance-is-its-own-base'],
        [withFact('BikeStyle(Person)'), 'instance-not-specializing-base'],
        [withFact('individual X instanceOf Unknown'), 'unresolved-reference'],
        [withFact('Ana.loans = Bo.loans'), 'syntax-error'],
        [state.replace('specializes Bicycle', 'specializes Bicycle iff some loans'), 'syntax-error'],
        [state.replace('of fleet', 'of store'), 'wrong-ontology'],
        [state.replace('"roads"', '3'), 'expression-type-mismatch']
    ])('rejects invalid state %#', async (changed, code) => {
        await invalid({ state: changed }, code);
    });

    test('invariant on the style population also covers unpopulated types', async () => {
        const axioms = 'invariant availableStyles: BikeStyle.instances = {MountainBike}';
        const error = await invalid({ axioms, state: state.replace('individual bike41 instanceOf RoadBike', '') }, 'invariant-violated');
        expect(error.message).toContain('RoadBike');
        expect(await results({ axioms: 'invariant availableStyles: {MountainBike} subsets BikeStyle.instances' })).toEqual(expected);
    });

    test('in tests one element and subsets compares sets', async () => {
        const queries = ['bike17 in Ana.bikes', 'bike41 in Ana.bikes', 'MountainBike in BikeStyle.instances',
            'MountainBike.instances subsets Bicycle.instances', 'Bicycle.instances subsets MountainBike.instances',
            // Nobody has borrowed bike41, and Bo has no bikes.
            'bike41.borrower in Borrower.instances', 'Borrower(bike41.borrower)', 'bike41.borrower subsets Borrower.instances',
            'Bo.bikes subsets MountainBike.instances', 'some (Bo.bikes & MountainBike.instances)', 'not bike41.borrower in Person.instances'];
        expect(await results({ queries })).toEqual(['true', 'false', 'true', 'true', 'false', 'false', 'false', 'true', 'true', 'false', 'true']);
        // The bound decides, not how many bikes Ana happens to have.
        await invalid({ queries: ['Ana.bikes in MountainBike.instances'] }, 'operand-may-be-multivalued');
        await invalid({ queries: ['{MountainBike} in BikeStyle.instances'] }, 'expression-type-mismatch');
        await invalid({ queries: ['Ana.bikes subsets 3'] }, 'expression-type-mismatch');
        await invalid({ queries: ['Ana.bikes subsets Bo.bikes subsets Bicycle.instances'] }, 'expression-type-mismatch');
    });

    test('unresolved references and ill-typed expressions fail even over empty domains', async () => {
        await invalid({ axioms: 'invariant hidden: some Bo.bikes' }, 'unresolved-reference');
        await invalid({ state: withoutLoan, queries: ['Borrower.instances.typo'] }, 'unresolved-member');
        await invalid({ state: withoutLoan, axioms: 'context Loan { invariant bad: some missing }' }, 'unresolved-reference');
        await invalid({ queries: ['Person.instances = 3'] }, 'expression-type-mismatch');
        await invalid({ queries: ['BikeStyle(bike17)'] }, 'expression-type-mismatch');
        await invalid({ queries: ['Bo.bikes unexpected'] }, 'syntax-error');
        await invalid({ ontology: ontology.replace('#instances', '"many"') }, 'expression-type-mismatch');
        await invalid({ ontology: ontology.replace('#instances', 'fleetSize') }, 'definition-cycle');
        await invalid({ ontology: ontology.replace('some loans', 'Borrower(self)') }, 'definition-cycle');
    });

    test('structural errors and invalid ontology references stay in the original scope', async () => {
        const bad = ontology.replace('specializes Bicycle', 'specializes RoadBike');
        const { diagnostics } = await evaluateState({ ontology: bad, state });
        expect(diagnostics).toMatchObject([{ source: 'ontology', line: 13 }]);
    });

    test('proper supertypes and subtypes are transitive', async () => {
        const result = await results({
            ontology: ontology + '\nsubkind TrailBike specializes MountainBike',
            queries: ['TrailBike.supertypes', 'TrailBike in Bicycle.subtypes', 'TrailBike in TrailBike.supertypes',
                'Bicycle.subtypes+ = Bicycle.subtypes', 'TrailBike.supertypes+ = TrailBike.supertypes']
        });
        expect(result).toEqual(['{Bicycle, MountainBike}', 'true', 'false', 'true', 'true']);
    });

    test('memberships from facts cannot create an instantiation cycle', async () => {
        await invalid({ ontology: 'ontology fleet type A type B', state: 'state S of fleet { A(B) B(A) }' }, 'instantiation-cycle');
    });

    test('a link can establish the type needed by an earlier member fact', async () => {
        const changed = state.replace('individual L1 instanceOf Loan {', 'individual L1 {')
            .replace('bike = bike17\n    }', 'bike = bike17\n    } Ana.loans = L1');
        expect(await results({ state: changed })).toEqual(expected);
    });

    test('defined booleans, attributes named state and individual, and a class invariant', async () => {
        const model = ontology.replace('kind Person', `kind Person {
            state: boolean = some loans
            individual: boolean = state
            invariant consistent: not individual or some loans
        }`);
        expect(await results({ ontology: model, queries: ['Ana.individual', 'Bo.state'] })).toEqual(['true', 'false']);
    });
});
