import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SimulationHistory } from '../src/index.js';
import { checkAxioms, evaluateHistory, evaluateState } from './documents.js';

const spec = readFileSync(new URL('../../../docs/relational-extension.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const blocks = [...spec.matchAll(/```tonto\n([\s\S]*?)```/g)].map(m => m[1]);

const run = async (ontology: string, facts: string, queries: string[] = [], axioms?: string) => {
    const name = /ontology (\w+)/.exec(ontology)![1];
    const { diagnostics, answers } = await evaluateState({ ontology, state: `state S of ${name} {\n${facts}\n}`, queries, axioms });
    return { found: diagnostics.map(d => `${d.code}: ${d.message}`), answers: answers.map(a => a.result) };
};

describe('parts of endurants', () => {
    const units = 'ontology units\n' + blocks.find(b => b.startsWith('kind OrganizationalUnit'))!;
    const ancestors = blocks.find(b => b.startsWith('definition: hasAncestor(unit, ancestor) iff'))!;
    const three = `individual University instanceOf OrganizationalUnit { children = Faculty }
individual Faculty instanceOf OrganizationalUnit { children = Department }
individual Department instanceOf OrganizationalUnit`;

    test('the ancestors of the specification (relational-extension §7.2)', async () => {
        const queries = ['Department.ancestors', 'University.descendants', 'Department.parent', 'contains(University, Department)'];
        expect(await run(units, three, queries, ancestors)).toEqual({ found: [], answers: ['{University, Faculty}', '{Faculty, Department}', '{Faculty}', 'false'] });
    });

    test('every kind of parthood, and what an endurant is constituted by', async () => {
        const ontology = `ontology harbor
kind Ship {
    @componenthood [0..1] <>-- [*] (engines) Engine
}
kind Engine
collective Fleet {
    @membership (fleets) [*] <>-- [2..*] (ships) Ship
    @subCollection [1] <>-- [1] (const escort) Escort
}
collective Escort { @membership [*] <>-- [2..*] (escorts) Ship }
quantity Brine {
    @subQuantity [1] <>-- [1] (const salt) Salt
}
quantity Salt
quantity Steel
@constitution relation Ship [0..1] -- isConstitutedOf -- [*] (material) Steel`;
        const facts = `individual a instanceOf Ship { engines = e material = s }
individual b instanceOf Ship
individual e instanceOf Engine
individual f instanceOf Fleet { ships = {a, b} escort = g }
individual g instanceOf Escort { escorts = {a, b} }
individual w instanceOf Brine { salt = n }
individual n instanceOf Salt
individual s instanceOf Steel`;
        expect(await run(ontology, facts, ['f.ships.engines', 'f.escort', 'w.salt', 'a.material', 'a.fleets']))
            .toEqual({ found: [], answers: ['{e}', '{g}', '{n}', '{s}', '{f}'] });
    });

    test('the bounds at both ends count', async () => {
        const ontology = 'ontology cars kind Car { @componenthood (car) [0..1] <>-- hasEngine -- [1] (engine) Engine } kind Engine';
        const { found } = await run(ontology, `individual a instanceOf Car { engine = e } individual b instanceOf Car { engine = e }
individual c instanceOf Car individual e instanceOf Engine`);
        expect(found).toEqual(['multiplicity-violated: c.engine requires [1], found {}.', 'multiplicity-violated: e.car requires [0..1], found {a, b}.']);
    });

    test('a definition can say which parts there are (relational-extension §8.7)', async () => {
        const sky = `ontology sky
kind Galaxy {
    @componenthood [1] <>-- [2..*] (stars) Star
    @componenthood [1] <>-- [0..*] (systems) PlanetarySystem
}
kind PlanetarySystem { @componenthood [0..1] <>-- [1..*] (stars) Star }
kind Star`;
        const facts = (alpha: string) => `individual MilkyWay instanceOf Galaxy { systems = {Solar, Alpha} }
individual Solar instanceOf PlanetarySystem { stars = Sun }
individual Alpha instanceOf PlanetarySystem { stars = ${alpha} }
individual Sun instanceOf Star
individual Proxima instanceOf Star`;
        for (const axioms of ['context Galaxy { definition: stars = systems.stars }', 'context PlanetarySystem { invariant: true }\ncontext Galaxy { definition: stars = { s in Star.instances | s in systems.stars } }']) {
            expect(await run(sky, facts('Proxima'), ['MilkyWay.stars'], axioms)).toEqual({ found: [], answers: ['{Sun, Proxima}'] });
        }
        // The bounds at both ends hold of what is computed.
        expect((await run(sky, facts('{}'), [], 'context Galaxy { definition: stars = systems.stars }')).found.filter(f => !f.includes('Alpha'))).toEqual([
            'multiplicity-violated: MilkyWay.stars requires [2..*], found {Sun}.', 'multiplicity-violated: Proxima requires [1] Galaxy through Galaxy.stars, found {}.']);
        expect((await run(sky, facts('Proxima') + '\nindividual Andromeda instanceOf Galaxy { stars = {Sun, Proxima} }', [], 'context Galaxy { definition: stars = systems.stars }')).found[0])
            .toBe('tuple-contradicts-definition: Andromeda.stars is missing {Sun, Proxima}.');
    });
});

describe('nothing is a part of itself', () => {
    const units = 'ontology units kind Unit { @componenthood (parent) [0..1] <>-- [*] (subunits) Unit }';
    const two = 'individual A instanceOf Unit { subunits = B } individual B instanceOf Unit { subunits = A }';
    const cycle = (path: string) => `parthood-cycle: The parts form a cycle, ${path}. Nothing is a part of itself, so one of these links is wrong.`;

    test('directly, or through others', async () => {
        expect((await run(units, 'individual A instanceOf Unit { subunits = A }')).found).toEqual([cycle('A → A')]);
        expect((await run(units, two)).found).toEqual([cycle('A → B → A')]);
        expect((await run(units, 'individual A instanceOf Unit { parent = B } individual B instanceOf Unit { parent = A }')).found).toEqual([cycle('B → A → B')]);
    });

    test('a cycle is reported once, at an individual in it', async () => {
        const facts = `individual Top instanceOf Unit { subunits = A } individual C instanceOf Unit { subunits = D }
individual D instanceOf Unit { subunits = C } ` + two;
        const shared = units.replace('[0..1]', '[*]');
        const { diagnostics } = await evaluateState({ ontology: shared, state: `state S of units { ${facts} }` });
        expect(diagnostics.map(d => d.message.slice(24, 33))).toEqual(['C → D → C', 'A → B → A']);
        expect(diagnostics.every(d => d.source === 'state')).toBe(true);
    });

    test('two wholes with one part, and a diamond of links, are no cycle', async () => {
        const facts = `individual A instanceOf Unit { subunits = {B, C} } individual B instanceOf Unit { subunits = D }
individual C instanceOf Unit { subunits = D } individual D instanceOf Unit`;
        expect((await run(units.replace('[0..1]', '[*]'), facts)).found).toEqual([]);
    });

    // Neither membership nor componenthood is transitive, yet each is a parthood.
    test('also where the links are of different kinds', async () => {
        const ontology = `ontology harbor
kind Ship { @componenthood [0..1] <>-- [*] (holds) Hold }
kind Hold { @componenthood [0..1] --<> [0..1] (within) Ship }`;
        const facts = 'individual s instanceOf Ship { holds = h } individual h instanceOf Hold { within = s }';
        expect((await run(ontology, facts)).found).toEqual([]);
        const mixed = `ontology harbor
category Vessel of objects
collective Convoy specializes Vessel { @membership [*] <>-- [*] (vessels) Vessel }
kind Tender specializes Vessel { [*] <>-- [*] (carries) Vessel }`;
        expect((await run(mixed, 'individual c instanceOf Convoy { vessels = t } individual t instanceOf Tender { carries = c }')).found)
            .toEqual([cycle('c → t → c')]);
    });

    test('for a bare diamond, for its inverse and for the parts of events', async () => {
        const bare = units.replace('@componenthood ', '');
        expect((await run(bare, two)).found).toEqual([cycle('A → B → A')]);
        const inverse = 'ontology units kind Unit { [*] <>-- includes -- [*] (subunits) Unit [*] -- belongsTo --<> [*] (parents) Unit inverseOf includes }';
        expect((await run(inverse, 'individual A instanceOf Unit { subunits = B } individual B instanceOf Unit { parents = A }')).found).toEqual([]);
        expect((await run(inverse, 'individual A instanceOf Unit { subunits = B parents = B } individual B instanceOf Unit')).found).toEqual([cycle('A → B → A')]);
        const events = 'ontology matches event Match { @structural [*] <>-- [*] (const parts) Match }';
        expect((await run(events, 'individual a instanceOf Match { parts = b } individual b instanceOf Match { parts = a }')).found).toEqual([cycle('a → b → a')]);
    });

    test('an association that is no parthood can form one', async () => {
        const knows = 'ontology people kind Person { [*] -- knows -- [*] (friends) Person }';
        expect((await run(knows, 'individual A instanceOf Person { friends = B } individual B instanceOf Person { friends = A }')).found).toEqual([]);
    });

    test('among the parts that a definition gives', async () => {
        const defined = 'ontology units kind Unit { @componenthood [*] <>-- [*] (subunits) Unit [*] -- oversees -- [*] (overseen) Unit }';
        const facts = 'individual A instanceOf Unit { overseen = B } individual B instanceOf Unit { overseen = A }';
        expect((await run(defined, facts, [], 'context Unit { definition: subunits = overseen }')).found).toEqual([cycle('A → B → A')]);
    });

    test('axioms alone have no parts to check', async () => {
        expect((await checkAxioms({ ontology: units, axioms: 'context Unit { invariant: #subunits < 9 }' })).diagnostics).toEqual([]);
    });
});

describe('the parts of events that a definition gives', () => {
    // The relay is over at position 3 and its leg already at position 2.
    const declared = (stereotype: string) => `ontology relays
event Relay
event Leg
relation Relay [*] -- planned -- [*] (legsPlanned) Leg
@${stereotype} relation Relay (${stereotype === 'constitution' ? 'addOnly ' : ''}relay) [1] ${stereotype === 'constitution' ? '--' : '<>--'} [1..*] (const legs) Leg`;
    const event = (id: string, type: string, status: string) => ({ id, nature: 'event', status, classes: [`relays::${type}`], values: {} });
    const history = (isPlanned: boolean): SimulationHistory => ({ states: [['occurring', 'occurring'], ['occurring', 'settled'], ['settled', 'settled']].map(([relay, leg]) => ({
        individuals: { r: event('r', 'Relay', relay), l: event('l', 'Leg', leg) }, types: {},
        links: isPlanned && relay === 'settled' ? [{ relation: 'rel:relays::Relay->relays::Leg::planned', source: 'r', target: 'l', status: 'settled' }] : []
    })) });
    const at = async (position: number, stereotype: string, isPlanned = true) => {
        const { diagnostics, answers } = await evaluateHistory({ ontology: declared(stereotype), axioms: 'context Relay { definition: legs = legsPlanned }', history: history(isPlanned), position, queries: ['l.relay', 'r.legs'] });
        return { found: diagnostics.map(d => d.message), answers: answers.map(a => a.result) };
    };

    test.each(['structural', 'temporal', 'participational', 'constitution'])('a leg that is over waits for its relay as a %s part', async stereotype => {
        expect(await at(0, stereotype)).toEqual({ found: [], answers: ['{}', '{}'] });
        expect(await at(1, stereotype)).toEqual({ found: [], answers: ['{}', '{}'] });
        expect(await at(2, stereotype)).toEqual({ found: [], answers: ['{r}', '{l}'] });
    });

    test('and has to have one once no relay goes on', async () => {
        expect((await at(1, 'structural', false)).found).toEqual([]);
        expect((await at(2, 'structural', false)).found[0]).toMatch(/requires \[1/);
    });
});

describe('parts in a history', () => {
    const ontology = `ontology cars
kind Car { @componenthood (car) [0..1] <>-- hasEngine -- [0..1] (engine) Engine }
kind Engine { @componenthood [0..1] <>-- hasSpare -- [0..1] (spare) Engine }`;
    const thing = (id: string, type: string) => ({ id, nature: 'endurant', status: 'mutable', classes: [`cars::${type}`], values: {} });
    const individuals = { a: thing('a', 'Car'), e: thing('e', 'Engine'), f: thing('f', 'Engine') };
    const has = (source: string, target: string, ends = 'cars::Car->cars::Engine:componenthood:hasEngine') => ({ relation: 'rel:' + ends, source, target, status: 'present' });
    const history = (...links: SimulationHistory['states'][number]['links'][]): SimulationHistory => ({ states: links.map(l => ({ individuals, types: {}, links: l })) });
    const at = (h: SimulationHistory, model = ontology) => evaluateHistory({ ontology: model, history: h, position: h.states.length - 1, queries: ['a.engine'] });

    test('an engine can be exchanged, unless the end is const', async () => {
        const exchange = history([has('a', 'e')], [has('a', 'f')]);
        expect(await at(exchange)).toMatchObject({ diagnostics: [], answers: [{ result: '{f}' }] });
        const { diagnostics } = await at(exchange, ontology.replace('(engine)', '(const engine)'));
        expect(diagnostics).toMatchObject([{ code: 'const-changed', message: 'At position 1: a.engine is const. It changed from [e] to [f].' }]);
    });

    test('two states can give opposite parthoods, and one state cannot', async () => {
        const spare = (x: string, y: string) => has(x, y, 'cars::Engine->cars::Engine:componenthood:hasSpare');
        expect((await at(history([spare('e', 'f')], [spare('f', 'e')]))).diagnostics).toEqual([]);
        expect((await at(history([], [spare('e', 'f'), spare('f', 'e')]))).diagnostics).toMatchObject([{ code: 'parthood-cycle', message: expect.stringMatching(/^At position 1: .*e → f → e/) }]);
    });
});
