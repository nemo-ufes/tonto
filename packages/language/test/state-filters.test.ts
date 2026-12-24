import { describe, expect, test } from 'vitest';
import { evaluateState, type StateRequest } from '../src/index.js';

const ontology = `ontology bikes
type BikeStyle
kind Bicycle { price: number [0..1] }
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle { gears: number }
subkind CityBike (instanceOf BikeStyle) specializes Bicycle
kind Person { name: string scores: number [*] }
role Rider specializes Person
role Racer specializes Person
relation Person [*] -- borrows -- [*] (bikes) Bicycle
relation Person [*] -- prefers -- [0..1] (favorite) Bicycle
relation Person (mentees) [*] -- learnsFrom -- [0..1] (mentor) Person
`;
const state = `state S of bikes {
    individual r1 instanceOf RoadBike { price = 900 gears = 22 }
    individual r2 instanceOf RoadBike { gears = 11 }
    individual c1 instanceOf CityBike { price = 300 }
    individual Ana instanceOf Rider { name = "Ana" scores = {3, 5, 8} bikes = {r1, c1} favorite = r1 }
    individual Bo instanceOf Rider { name = "Bo" scores = {} bikes = {r2} mentor = Ana }
    individual Cy instanceOf Person { name = "Cy" scores = {1} bikes = {} favorite = c1 mentor = Bo }
}`;
const run = (change: Partial<StateRequest>) => evaluateState({ ontology, state, ...change });
const code = async (change: Partial<StateRequest>) => (await run(change)).diagnostics[0]?.code;

// Each pair is a query and its answer.
async function agree(cases: [string, string][]) {
    const result = await run({ queries: cases.map(([q]) => q) });
    expect(result.diagnostics).toEqual([]);
    expect(result.warnings?.filter(w => w.source !== 'ontology')).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(cases.map(([, a]) => a));
}

const warnings = async (query: string) => (await run({ queries: [query] })).warnings!.filter(w => w.source !== 'ontology').map(w => w.code);

describe('filters (relational-extension §5.7)', () => {
    test('by a type, in any place of a path', async () => {
        await agree([
            ['Ana.bikes[RoadBike]', '{r1}'], ['Ana.bikes[RoadBike].gears', '{22}'], ['Person.instances[Rider].bikes[RoadBike].price', '{900}'],
            ['Cy.mentor+[Rider].name', '{"Bo", "Ana"}'], ['(Ana.bikes + Bo.bikes)[CityBike]', '{c1}'], ['Ana.bikes[RoadBike][CityBike]', '{}'],
            ['#Ana.bikes[RoadBike] = 1', 'true'], ['no Bo.bikes[CityBike]', 'true'], ['some b in Ana.bikes[RoadBike] | b.gears > 20', 'true'],
            ['Bo.bikes[RoadBike] + Ana.bikes[CityBike]', '{r2, c1}'], ['{}[RoadBike]', '{}'], ['{ r1, c1 }[CityBike]', '{c1}']
        ]);
    });

    test('by a "let" with one parameter', async () => {
        await agree([
            ['let priced(b: Bicycle) iff some b.price | Bicycle.instances[priced]', '{r1, c1}'],
            ['let high(n: number) iff n > 4 | #Ana.scores[high]', '2'],
            ['let owns(b: Bicycle) iff b in Ana.bikes | Bicycle.instances[RoadBike][owns]', '{r1}'],
            // The test in the body serves what follows the filter.
            ['let priced(b: Bicycle) iff some b.price | some Ana.favorite[priced] and Ana.favorite[priced].price > 5 and Ana.favorite.price > 5', 'true'],
            ['let road(b: Bicycle) iff RoadBike(b) | Ana.bikes[road].gears', '{22}']
        ]);
    });

    test('by a variable that holds a type', async () => {
        await agree([
            ['{ s: BikeStyle | some Ana.bikes[s] }', '{RoadBike, CityBike}'], ['some s: BikeStyle | #Ana.bikes[s] > 1', 'false'],
            ['let on(p: Person, s: BikeStyle) = p.bikes[s] | on(Ana, CityBike)', '{c1}']
        ]);
    });

    test('in an axiom, before a member that begins with a multiplicity', async () => {
        const source = ontology.replace('role Racer specializes Person\n',
            'role Racer specializes Person iff some bikes[RoadBike] {\n    [*] -- supports -- [0..1] (team) Person\n    invariant one: #bikes[RoadBike] < 2\n}\n');
        expect((await run({ ontology: source, queries: ['Racer.instances'] })).answers[0]?.result).toBe('{Ana, Bo}');
        const bare = source.replace('[RoadBike] {', ' {');
        expect((await run({ ontology: bare, queries: ['Racer.instances'] })).answers[0]?.result).toBe('{Ana, Bo}');
    });

    test('presence', async () => {
        await agree([
            ['some Ana.favorite[RoadBike] and Ana.favorite[RoadBike].gears > 5', 'true'],
            ['some Ana.favorite[RoadBike] and Rider(Ana) and Bicycle(Ana.favorite)', 'true']
        ]);
        // A favorite bicycle need not be a road bike.
        expect(await warnings('some Ana.favorite and Ana.favorite[RoadBike].gears > 5')).toEqual(['operand-may-be-absent']);
        expect(await warnings('some Ana.favorite[CityBike] and Ana.favorite[RoadBike].gears > 5')).toEqual(['operand-may-be-absent']);
        expect(await warnings('no Ana.favorite[CityBike] or Ana.favorite.price > 5')).toEqual(['operand-may-be-absent']);
    });

    test('a test under one binding says nothing about another', async () => {
        const over = 'let over(x: number, b: Bicycle) iff let big(c: Bicycle) iff some c.price and c.price > x | ';
        const axioms = `${over}(some Ana.favorite[big] or Ana.favorite[big].price < 5)`.replaceAll('Ana.favorite', 'b.favorites');
        const source = ontology.replace('kind Bicycle {', 'relation Bicycle [*] -- resembles -- [0..1] (favorites) Bicycle\nkind Bicycle {');
        expect(await code({ ontology: source, axioms: `${axioms}\ninvariant a: all b: Bicycle | over(5, b) and over(500, b)` })).toBe('operand-may-be-absent');
    });

    test.each([
        ['Ana.bikes[Missing]', 'unresolved-reference'], ['Ana.bikes[Ana]', 'expected-classifier'], ['Ana.name[Person]', 'expression-type-mismatch'],
        ['Ana.bikes[RoadBike]+', 'syntax-error'], ['Ana.bikes[no price]', 'syntax-error'], ['Ana.bikes[RoadBike', 'syntax-error'],
        ['some p: Person | some Ana.bikes[p]', 'expression-type-mismatch'],
        ['let on(p: Person, b: Bicycle) iff b in p.bikes | Ana.bikes[on]', 'auxiliary-arity-mismatch'],
        ['let few iff no Ana.bikes | Ana.bikes[few]', 'auxiliary-arity-mismatch'],
        ['let priced(b: Bicycle) = b.price | Ana.bikes[priced]', 'expression-type-mismatch'],
        ['let old(p: Person) iff some p.mentor | Ana.bikes[old]', 'expression-type-mismatch']
    ])('%s: %s', async (query, expected) => {
        expect(await code({ queries: [query] })).toBe(expected);
    });

    test('names are resolved where there is nothing to select', async () => {
        expect(await code({ queries: ['{}[Missing]'] })).toBe('unresolved-reference');
        expect(await code({ axioms: 'Rider(p) iff some p.mentees[Rider]' })).toBe('definition-cycle');
    });
});
