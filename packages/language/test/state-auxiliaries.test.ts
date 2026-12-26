import { describe, expect, test } from 'vitest';
import type { StateRequest } from '../src/index.js';
import { evaluateState } from './documents.js';

const ontology = `ontology bikes
type BikeStyle
kind Bicycle { price: number [0..1] }
subkind RoadBike (instanceOf BikeStyle) specializes Bicycle
subkind CityBike (instanceOf BikeStyle) specializes Bicycle
kind Person { name: string }
role Rider specializes Person
role Found specializes Person
role Fan specializes Person
relation Person [*] -- borrows -- [*] (bikes) Bicycle
relation Person [*] -- prefers -- [0..1] (favorite) Bicycle
relation Person (mentees) [*] -- learnsFrom -- [0..1] (mentor) Person
`;
const state = `state S of bikes {
    individual r1 instanceOf RoadBike { price = 900 }
    individual r2 instanceOf RoadBike
    individual c1 instanceOf CityBike { price = 300 }
    individual Ana instanceOf Rider { name = "Ana" bikes = {r1, c1} favorite = r1 }
    individual Bo instanceOf Rider { name = "Bo" bikes = {r2} mentor = Ana }
    individual Cy instanceOf Person { name = "Cy" bikes = {} }
}`;
const run = (change: Partial<StateRequest>) => evaluateState({ ontology, state, ...change });
const code = async (change: Partial<StateRequest>) => (await run(change)).diagnostics[0]?.code;

// `Found` is the type that the axioms define, and its instances the answer.
async function found(axioms: string, condition: string) {
    const result = await run({ axioms: `${axioms}\ndefinition: Found iff ${condition}`, queries: ['Found.instances'] });
    expect(result.diagnostics).toEqual([]);
    return result.answers[0].result;
}

describe('auxiliaries with parameters and reusable ones (relational-extension §6.4)', () => {
    test('a value and a formula, in any order, one using the other', async () => {
        expect(await found('let share(p: Person, q: Person) iff some (roads(p) & roads(q))\nlet roads(p: Person) = p.bikes & RoadBike.instances',
            'share(self, self)')).toBe('{Ana, Bo}');
        expect(await found('let pricey = { b: Bicycle | some b.price and b.price > 500 }', 'some (self.bikes & pricey)')).toBe('{Ana}');
        expect(await found('', 'let owns(b: Bicycle) iff b in self.bikes | some b: CityBike | owns(b)')).toBe('{Ana}');
    });

    test('an auxiliary of a context reads its self', async () => {
        const result = await run({ axioms: `let roads(p: Person) = p.bikes & RoadBike.instances
            context Person {
                let mine = roads(self)
                let owns(b: Bicycle) iff b in bikes
                invariant some: name = "Cy" or some mine
                invariant own: all b in mine | owns(b)
            }` });
        expect(result.diagnostics).toEqual([]);
    });

    test('one context does not see those of another', async () => {
        const axioms = 'context Person { let mine = bikes invariant few: #mine < 2 }';
        const result = await run({ axioms });
        expect(result.diagnostics.map(d => d.message)).toEqual([expect.stringMatching(/^few fails for Ana, where bikes = \{\w+, \w+\}\.$/)]);
        expect(await code({ axioms: axioms + '\ncontext Person { invariant a: some mine }' })).toBe('navigation-end-unresolved');
    });

    test('an argument keeps the scope in which it is written', async () => {
        // `q` names a participant in both places.
        expect(await found('let taught(p: Person, by: Person) iff some q in p.mentor | q = by', 'some q: Person | taught(self, q)')).toBe('{Bo}');
    });

    test('an empty argument is an empty set', async () => {
        expect(await found('let absent(p: Person) iff no p', 'absent(self.mentor)')).toBe('{Ana, Cy}');
    });

    test('a test in the body serves the caller', async () => {
        const axioms = 'let priced(b: Bicycle) iff some b.price';
        expect(await found(axioms, 'some b in self.bikes | priced(b) and b.price > 500')).toBe('{Ana}');
        expect(await code({ axioms: `${axioms}\ninvariant a: all b: Bicycle | b.price > 5` })).toBe('operand-may-be-absent');
        // What the body needs is reported where the call does not provide it.
        const cheap = 'let cheap(b: Bicycle) iff b.price < 500';
        expect(await code({ axioms: cheap })).toBeUndefined();
        expect(await code({ axioms: `${cheap}\ninvariant a: no b: Bicycle | cheap(b)` })).toBe('operand-may-be-absent');
        expect(await found(cheap, 'some b in self.bikes | some b.price and cheap(b)')).toBe('{Ana}');
    });

    test.each([
        ['let f(p: Person) = p.name\ninvariant a: some f', 'auxiliary-arity-mismatch'],
        ['let f(p: Person) = p.name\ninvariant a: all p: Person | some f(p, p)', 'auxiliary-arity-mismatch'],
        ['let few iff no Person.instances\ninvariant a: all p: Person | few(p)', 'auxiliary-arity-mismatch'],
        ['let f(p: Person) = p.name\ninvariant a: all b: Bicycle | some f(b)', 'expression-type-mismatch'],
        ['let f(p: Rider) = p.name\ninvariant a: all p: Person | some f(p)', 'expression-type-mismatch'],
        ['let f(b: Bicycle) = b.price\ninvariant a: all p: Person | some f(p.bikes)', 'operand-may-be-multivalued'],
        ['let f(p: Person) = p.missing', 'navigation-end-unresolved'],
        ['let f(p: Missing) = p', 'unresolved-reference'],
        ['let f(p: Person, p: Person) = p', 'binding-name-conflict'],
        ['let f(p: Person) = g(p)\nlet g(p: Person) = f(p)', 'definition-cycle'],
        ['let f = Person.instances\nlet f = Bicycle.instances', 'binding-name-conflict'],
        ['let f = Person.instances\ncontext Person { let f = bikes }', 'binding-name-conflict'],
        ['let f = Person.instances\ninvariant a: some f: Person | Rider(f)', 'binding-name-conflict'],
        ['let Person = Bicycle.instances', 'binding-name-conflict'],
        ['let Rider(p: Person) iff some p.bikes', 'binding-name-conflict'],
        ['context Person { let bikes = mentor.bikes }', 'binding-name-conflict'],
        ['let bikes = Bicycle.instances\ncontext Person { invariant a: some bikes }', 'binding-name-conflict'],
        ['context Person { let f = bikes }\ncontext Person { invariant a: no f }', 'navigation-end-unresolved'],
        ['let f = r1', 'navigation-end-unresolved']
    ])('%s: %s', async (axioms, expected) => {
        expect(await code({ axioms })).toBe(expected);
    });

    test('a member after a dot is no use of an auxiliary', async () => {
        expect(await found('let mentor(p: Person) iff some p.mentor', 'mentor(self)')).toBe('{Bo}');
    });

    test('an individual of the state does not conflict with an axiom', async () => {
        expect(await found('let Ana = Bicycle.instances', 'self.bikes subsets Ana and some self.mentor')).toBe('{Bo}');
    });
});

describe('a variable that holds a type as a predicate (relational-extension §3.5)', () => {
    const styles = (p: string) => `{ s: BikeStyle | some b in ${p}.bikes | s(b) }`;

    test('the result', async () => {
        const result = await run({ queries: [styles('Ana'), styles('Bo'), 'some s: BikeStyle | #{ b in Ana.bikes | s(b) } > 1'] });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(['{RoadBike, CityBike}', '{RoadBike}', 'false']);
        expect(await found('let rides(p: Person, s: BikeStyle) iff some b in p.bikes | s(b)', 'rides(self, CityBike)')).toBe('{Ana}');
    });

    test('it shows nothing about members', async () => {
        expect(await code({ axioms: 'definition: Fan iff some favorite\nlet f(style: BikeStyle, p: Person) iff style(p) and RoadBike(p.favorite)\n' +
            'invariant a: all s: BikeStyle, p: Person | f(s, p)' })).toBe('operand-may-be-absent');
    });

    // In `some RoadBike: BikeStyle | RoadBike(b)` either reading is legal (§6.2).
    test.each(['invariant a: some RoadBike: BikeStyle | some b: Bicycle | RoadBike(b)', 'invariant a: all p, Rider: Person | p = p',
        'invariant a: some { Fan: Person | some Fan.bikes }', 'invariant a: let f(Fan: Person) = Fan.bikes | some p: Person | some f(p)',
        'let f(Fan: Person) = Fan.bikes', 'context Person { let f(Fan: Person) = Fan.bikes }'
    ])('no variable has the name of a type: %s', async axioms => {
        expect(await code({ axioms })).toBe('parameter-names-declaration');
        expect(await code({ axioms, state: 'state Empty of bikes {}' })).toBe('parameter-names-declaration');
    });

    test('a variable can have the name of an individual, or of a type that only the state declares', async () => {
        const local = state.replace('individual r1', 'subkind Tandem (instanceOf BikeStyle) specializes Bicycle individual r1');
        expect(await code({ state: local, axioms: 'invariant a: all Ana, Tandem: Person | Ana = Tandem or Ana != Tandem' })).toBeUndefined();
        expect(await code({ state: local, queries: ['some Tandem: Person | some Tandem.bikes'] })).toBe('parameter-names-declaration');
    });

    test('only for a type', async () => {
        expect(await code({ queries: ['some p: Person | p(Ana)'] })).toBe('expression-type-mismatch');
    });

    test('two arguments name a relation, even one with the name of the variable', async () => {
        expect(await code({ queries: ['some s: BikeStyle | s(Ana, Bo)'] })).toBe('predicate-unresolved');
        const result = await run({ queries: ['all borrows: BikeStyle | borrows(Ana, r1)', 'some borrows: BikeStyle | borrows(r1) and borrows(Ana, r1)'] });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(['true', 'true']);
        // The analysis of what a definition reads takes it for the relation too.
        const { diagnostics, warnings = [] } = await run({ ontology: ontology + 'phase Cyclist specializes Person',
            axioms: 'definition: Cyclist iff some borrows: BikeStyle, b: Bicycle | borrows(b) and borrows(self, b)' });
        expect(diagnostics).toEqual([]);
        expect(warnings.map(w => w.code)).toContain('phase-definition-not-intrinsic');
    });
});
