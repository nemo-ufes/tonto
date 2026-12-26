import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { StateRequest } from '../src/index.js';
import { evaluateState, example } from './documents.js';

const read = (path: string) => readFileSync(new URL('../../../docs/' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const ontology = example('fleet/fleet');
const state = read('examples/fleet/S1.state');
const queries = ['Person.instances', 'Borrower.instances', 'Ana.bikes', 'Bo.bikes', 'BikeStyle.instances',
    'bike17.style', 'MountainBike.fleetSize', '{MountainBike, RoadBike}.instances'];
const expected = ['{Ana, Bo}', '{Ana}', '{bike17}', '{}', '{MountainBike, RoadBike}', '{MountainBike}', '1', '{bike17, bike41}'];
const structural = ontology.replace('definition: Borrower iff some loans', '').replace(/context BikeStyle \{[^}]*\}/, '');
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
    test('the downloadable inputs are the three examples verbatim', () => {
        const spec = read('instances-extension.md');
        for (const file of ['fleet.tonto', 'fleet.axioms', 'S1.state']) {
            expect(spec).toContain('```tonto\n' + read('examples/fleet/' + file) + '```');
        }
    });

    test('all eight queries', async () => {
        expect(await results()).toEqual(expected);
    });

    test('standalone definitions and contexts have the same meaning', async () => {
        const equation = 'context BikeStyle { definition: fleetSize = #instances }';
        for (const definition of ['definition: Borrower iff some loans', 'definition: Borrower iff some self.loans']) {
            expect(await results({ ontology: structural, axioms: definition + '\n' + equation })).toEqual(expected);
        }
    });

    describe('standalone axioms', () => {
        const axioms = 'definition: Borrower iff some loans\ncontext BikeStyle { definition: fleetSize = #instances }';

        test.each([axioms, 'axioms rentals of fleet\n' + axioms, '// rentals\naxioms rentals of fleet ' + axioms,
            axioms.replace('some loans', 'some self.loans')])('a type definition reads as it does in the model: %s', async axioms => {
            expect(await results({ ontology: structural, axioms })).toEqual(expected);
        });

        test('the axioms in the fleet README', async () => {
            const section = read('examples/fleet/README.md').split('## Several documents of axioms')[1].split('\n## ')[0];
            const files = ['lending.axioms', 'inventory.axioms'];
            const shown = [...section.matchAll(/```tonto\n([^`]*)```/g)].map(([, text], i) => ({ source: files[i], text }));
            expect(shown).toHaveLength(2);
            for (const file of files) expect(section).toContain('--axioms=' + file);
            expect(await results({ ontology: read('examples/fleet/fleet.tonto'), axioms: shown })).toEqual(expected);
        });

        test('the bicycle without a borrower in the fleet README', async () => {
            const code = async (formula: string) => (await evaluateState({ ontology, state,
                axioms: `context Bicycle { invariant claim: ${formula} }` })).diagnostics[0]?.code;
            const readme = read('examples/fleet/README.md');
            for (const [formula, expected] of [['some borrower and Borrower(borrower)', 'invariant-violated'],
                ['some borrower implies Borrower(borrower)', undefined]] as const) {
                expect(readme).toContain('`' + formula + '`');
                expect(await code(formula)).toBe(expected);
            }
            expect(await code('Borrower(borrower)')).toBe('operand-may-be-absent');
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
            ['definition: borrows iff some loans', 'definition-target-unresolved'],
            ['definition: lends(p, b) iff b in p.bikes', 'definition-target-unresolved'],
            ['definition: borrows(p, p) iff p in p.bikes', 'relation-participant-repeated'],
            // Each of these reads like a fact about one entity and would define every one.
            ['definition: borrows(Person, b) iff b in Person.bikes', 'parameter-names-declaration'],
            ['definition: borrows(p, Bicycle) iff Bicycle in p.bikes', 'parameter-names-declaration']
        ])('rejects %s', async (axioms, code) => {
            await invalid({ ontology: structural, axioms }, code);
        });
    });

    describe('several documents of axioms', () => {
        const documents = (...texts: string[]) => texts.map((text, i) => ({ source: `${'ab'[i]}.axioms`, text }));
        const places = async (change: Partial<StateRequest>) => (await evaluateState({ ontology: structural, state, ...change }))
            .diagnostics.map(d => [d.code, d.source, d.line]);

        test('contribute to one ontology, whatever their order', async () => {
            const [borrower, size] = ['axioms lending of fleet\ndefinition: Borrower iff some loans', 'context BikeStyle { definition: fleetSize = #instances }'];
            for (const axioms of [documents(borrower, size), documents(size, borrower)]) {
                expect(await results({ ontology: structural, axioms })).toEqual(expected);
            }
        });

        test.each([
            ['definition: Borrower iff some loans', '\ndefinition: Borrower iff no loans'],
            ['context BikeStyle { definition: fleetSize = #instances }', '\ncontext BikeStyle { definition: fleetSize = 7 }'],
            ['definition: borrows(p, b) iff b in p.loans.bike', '\ncontext Person { definition: bikes = loans.bike }'],
            ['context Bicycle { definition: borrower = loan.borrower }', '\ncontext Person { definition: bikes = loans.bike }']
        ])('two definitions are reported at both places: %s', async (first, second) => {
            const code = 'definition-duplicate';
            expect(await places({ axioms: documents(first, second) })).toEqual([[code, 'b.axioms', 2], [code, 'a.axioms', 1]]);
            expect(await places({ axioms: first + second })).toEqual([[code, 'axioms', 2], [code, 'axioms', 1]]);
        });

        test('two invariants of one classifier, or of none, need distinct names', async () => {
            const code = 'invariant-name-duplicate', axioms = 'definition: Borrower iff some loans\n';
            const named = (owner: string) => `context ${owner} { invariant a: true = true }`;
            expect(await places({ axioms: documents(axioms + named('Person'), named('Person')) })).toEqual([[code, 'b.axioms', 1], [code, 'a.axioms', 2]]);
            expect(await places({ axioms: axioms + 'invariant a: true = true\ninvariant a: true = true' })).toEqual([[code, 'axioms', 3], [code, 'axioms', 2]]);
            // A subtype, the top level and an invariant without a name are apart.
            const apart = [named('Person'), named('Borrower'), named('Loan'), 'invariant a: true = true',
                'invariant: true = true', 'invariant: true = true'].join('\n');
            expect(await places({ ontology, axioms: apart })).toEqual([]);
        });

        test('each has its own auxiliaries and header', async () => {
            const few = 'let few(p: Person) iff #p.loans < 2';
            expect(await places({ ontology, axioms: documents(few + '\ninvariant: all p: Person | few(p)', few) })).toEqual([]);
            expect(await places({ axioms: documents(few, 'invariant: all p: Person | few(p)') })).toEqual([['predicate-unresolved', 'b.axioms', 1]]);
            expect(await places({ axioms: documents('axioms x of fleet', '\naxioms y of store') })).toEqual([['wrong-ontology', 'b.axioms', 2]]);
        });

        test('none can name an individual of the state, even one from a file named like it', async () => {
            const text = 'invariant: no Bo.bikes';
            expect(await results({ queries: ['no Bo.bikes'] })).toEqual(['true']);
            for (const source of ['state', 'query 1', 'history[0]']) {
                expect(await places({ ontology, axioms: [{ source, text }] })).toEqual([['navigation-end-unresolved', source, 1]]);
            }
        });
    });

    test('neither a type definition nor an attribute equation has a parameter', async () => {
        const type = await invalid({ ontology: structural, axioms: 'definition: Borrower(p) iff some p.loans' }, 'syntax-error');
        expect(type.message).toContain('"definition: Borrower iff …", with "self" in place of p');
        const attribute = await invalid({ ontology: structural, axioms: 'fleetSize(s) = #s.instances' }, 'syntax-error');
        expect(attribute.message).toContain('"context … { definition: fleetSize = … }"');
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
        [unclassified, 'navigation-end-unresolved'],
        [unclassified.replace('RoadBike.terrain = "roads"', ''), 'invalid-ultimate-sortal'],
        [withFact('kind Company'), 'invalid-ultimate-sortal'],
        [withFact('individual X instanceOf Person, Bicycle'), 'invalid-ultimate-sortal'],
        [withFact('individual X instanceOf BikeStyle'), 'invalid-ultimate-sortal'],
        [withFact('BikeStyle(Bicycle)'), 'instance-is-its-own-base'],
        [withFact('BikeStyle(Person)'), 'instance-not-specializing-base'],
        [withFact('individual X instanceOf Unknown'), 'unresolved-reference'],
        [withFact('Ana.loans = Bo.loans'), 'unresolved-reference'],
        [state.replace('specializes Bicycle', 'specializes Bicycle iff some loans'), 'syntax-error'],
        [state.replace('of fleet', 'of store'), 'wrong-ontology'],
        [state.replace('"roads"', '3'), 'expression-type-mismatch']
    ])('rejects invalid state %#', async (changed, code) => {
        await invalid({ state: changed }, code);
    });

    test('a name declared twice is reported at both places', async () => {
        const places = async (change: Partial<StateRequest>) => (await evaluateState({ ontology, state, ...change }))
            .diagnostics.map(d => [d.code, d.source, d.line]);
        const code = 'duplicate-name', line = state.trimEnd().split('\n').length;
        const [ana, person] = ['individual Ana', 'kind Person'].map(text => ontology.split('\n').findIndex(l => l.startsWith(text)) + 1);
        expect(await places({ state: withFact('individual Ana instanceOf Person') })).toEqual([[code, 'state', line], [code, 'axioms', ana]]);
        expect(await places({ axioms: [{ source: 'more.axioms', text: 'individual Ana instanceOf Person' }] }))
            .toEqual([[code, 'more.axioms', 1], [code, 'axioms', ana]]);
        expect(await places({ axioms: [{ source: 'more.axioms', text: 'individual Person' }] }))
            .toEqual([[code, 'more.axioms', 1], [code, 'ontology', person]]);
        expect((await places({ state: withFact('subkind MountainBike specializes Bicycle') }))[0][1]).toBe('state');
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
        await invalid({ queries: ['Ana.bikes subsets Bo.bikes subsets Bicycle.instances'] }, 'syntax-error');
    });

    test('unresolved references and ill-typed expressions fail even over empty domains', async () => {
        await invalid({ axioms: 'invariant hidden: some Bo.bikes' }, 'navigation-end-unresolved');
        await invalid({ state: withoutLoan, queries: ['Borrower.instances.typo'] }, 'navigation-end-unresolved');
        await invalid({ state: withoutLoan, axioms: 'context Loan { invariant bad: some missing }' }, 'navigation-end-unresolved');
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
        expect(diagnostics).toMatchObject([{ source: 'ontology', line: 12 }]);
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
            state: boolean
            individual: boolean
        }`) + `
        context Person {
            definition: state = some loans
            definition: individual = state
            invariant consistent: not individual or some loans
        }`;
        expect(await results({ ontology: model, queries: ['Ana.individual', 'Bo.state'] })).toEqual(['true', 'false']);
    });
});

describe('operands that may be absent (relational-extension §8.4.3)', () => {
    const library = `ontology library
kind Person {
    name: string
    age: number [0..1]
    shoeSize: number [0..1]
    active: boolean [0..1]
    emails: string [*]
    verified: string [*]
}
kind Animal
subkind Dog specializes Animal
relation Person [*] -- owns -- [0..1] (pet) Animal
relation Person [*] -- admires -- [0..1] (idol) Person
relation Animal [*] -- treatedBy -- [1] (vet) Person
role Fan specializes Person\ndefinition: Fan iff some idol
subkind Adult specializes Person { limit: number }
`;
    const people = `state S of library {
    individual Ana instanceOf Person { name = "Ana" }
    individual Bo instanceOf Person { name = "Bo" age = 4 }
}`;
    const run = (change: Partial<StateRequest>) => evaluateState({ ontology: library, state: people, ...change });
    const code = async (change: Partial<StateRequest>) => (await run(change)).diagnostics[0]?.code;
    // Nobody is an Adult or a Fan, so nothing here depends on a population.
    const adult = (formula: string) => ({ axioms: `context Adult { definition: limit = 3 invariant claim: ${formula} }` });

    test.each(['age < 5', 'age < 5 and age > 3', 'some shoeSize and age < 5', '(age else shoeSize) < 5', 'active', 'not active',
        'active = true', 'active = false', 'age = 3', 'age != 3', 'not (age = 3)',
        '(no age and no shoeSize) or age = shoeSize', '(some age or some shoeSize) and age = shoeSize', 'some age and age = shoeSize',
        'age = shoeSize', 'age != shoeSize', '{age} = {shoeSize}', 'pet in Dog.instances', 'Dog(pet)', 'not Dog(pet)', 'owns(self, pet)',
        'idol.name in emails', 'pet.vet.name in emails', 'some idol or idol.name in emails', 'not (no age and age < 5)',
        // An application does not show that its argument is present.
        'Fan(idol) and Fan(idol)', 'Fan(idol) and idol.name in emails',
        // The admired person need not admire anyone.
        'some idol and idol.idol.name in emails'])('requires a test in %s', async formula => {
        expect(await code(adult(formula))).toBe('operand-may-be-absent');
    });

    test.each(['some age and age < 5', 'age < 5 and some age', 'no age or age < 5', 'not some age or age < 5', 'not (some age and age < 5)',
        '(age else 0) < 5', '(age else shoeSize else 0) < 5', 'active else false', 'some active and active = true', 'some age and age = 3',
        'no age or age = 3', '3 in age', 'age = {}', 'age != {}',
        'some age and some shoeSize and age = shoeSize',
        'some pet and Dog(pet)', 'pet subsets Dog.instances', 'no pet or owns(self, pet)', 'some idol.age and idol.name in emails',
        // Being a fan guarantees an idol, by the condition of Fan.
        'not Fan(self) or idol.name in emails', 'self in Fan.instances and idol.name in emails',
        'some idol and Fan(idol) and idol.idol.name in emails'])('accepts %s', async formula => {
        expect((await run(adult(formula))).diagnostics).toEqual([]);
    });

    test('names the optional step and the repairs', async () => {
        const { diagnostics } = await run(adult('idol.name in emails'));
        expect(diagnostics[0].message).toBe('The value before "in" may be absent, because Person.idol is [0..1]. ' +
            'Test it with "some … and" or "some … implies", or give a default with "(… else …)".');
    });

    test('the condition of a type holds in its context, and its own ends do not hold in its condition', async () => {
        const axioms = 'context Fan { invariant known: idol.name in emails }';
        expect(await code({ axioms })).toBeUndefined();
        expect(await code({ axioms: axioms.replace('Fan', 'Person') })).toBe('operand-may-be-absent');
        const member = (condition: string) => library + `role Member specializes Person\ndefinition: Member iff ${condition}
relator Membership {
    @mediation (membership) [1] -- [1] Member
    @mediation [*] -- [1] Animal
    fee: number
}`;
        expect(await code({ ontology: member('membership.fee > 3') })).toBe('operand-may-be-absent');
        expect(await code({ ontology: member('some age and age > 5'), axioms: 'context Member { invariant paid: membership.fee > 3 and age > 3 }' }))
            .toBeUndefined();
    });

    test('a query reports the same as a warning and is evaluated', async () => {
        const { answers, diagnostics, warnings } = await run({ queries: ['Ana.age < 5', 'Bo.age < 5', 'not Dog(Ana.pet)', 'Ana.age else 3', 'Bo.age else 3'] });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['false', 'true', 'true', '3', '4']);
        expect(warnings!.map(w => [w.source, w.code])).toEqual([1, 2, 3].map(n => [`query ${n}`, 'operand-may-be-absent']));
    });

    test('a default is a whole expression or in parentheses', async () => {
        for (const query of ['Bo.age else 3 < 5', '3 < Bo.age else 5', 'some Bo.age else 3', 'Bo.emails + Ana.emails else "none"',
            '-Bo.age else 3', '#Bo.emails else 0', 'Bo.age else -3',
            // Either could be read as a condition with two cases.
            'Dog(Ana) implies Ana.active else true', 'Dog(Ana) iff Ana.active else true', 'Dog(Ana) implies Ana.active else true iff Dog(Bo)',
            'Ana.active else true implies Dog(Ana)', 'Ana.active else true iff Dog(Ana)']) {
            const { diagnostics } = await run({ queries: [query] });
            expect(diagnostics, query).toMatchObject([{ code: 'syntax-error', message: expect.stringContaining('in parentheses') }]);
        }
        expect((await run({ queries: ['(-Bo.age) else 3', 'Ana.age else (-3)'] })).answers.map(a => a.result)).toEqual(['-4', '-3']);
        for (const formula of ['some age implies active else true', 'some age iff active else true']) {
            expect(await code(adult(formula)), formula).toBe('syntax-error');
        }
        expect((await run({ queries: ['some Ana.age implies (Ana.active else false)', 'some Bo.age implies (Bo.active else false)',
            'some Ana.age iff (Ana.active else false)', 'all p: Person | p.active else true'] })).answers.map(a => a.result))
            .toEqual(['true', 'false', 'true', 'true']);
        // The condition of a definition is a whole expression.
        const cheerful = (condition: string) => code({ axioms: `definition: Fan iff ${condition}`, ontology: library.replace('definition: Fan iff some idol\n', '') });
        expect(await cheerful('active else false')).toBeUndefined();
        expect(await cheerful('some age implies active else false')).toBe('syntax-error');
        expect(await code({ queries: ['Bo.age else "unknown"'] })).toBe('expression-type-mismatch');
        // The bound of a default is the larger of the two.
        expect(await code({ queries: ['(Bo.name else Bo.emails) in Ana.emails'] })).toBe('operand-may-be-multivalued');
    });

    test('the equation of a mandatory attribute needs a value', async () => {
        const limit = (value: string) => code({ axioms: `context Adult { definition: limit = ${value} }` });
        for (const value of ['age', 'idol.age', 'age else shoeSize']) {
            expect(await limit(value), value).toBe('mandatory-value-may-be-absent');
        }
        // What a filter leaves is known only from the population.
        for (const value of ['3', 'age else 18', '#emails', '(age & shoeSize)']) expect(await limit(value), value).toBeUndefined();
        expect(await code({ ontology: library.replace('limit: number', 'limit: number [0..1]'), axioms: 'context Adult { definition: limit = age }' })).toBeUndefined();
    });

    test('a complete set of redefinitions raises the minimum of an end', async () => {
        const model = (sets: string) => `ontology care
kind Person { name: string }
kind Animal
subkind Dog specializes Animal
subkind Cat specializes Animal
${sets}
relation Animal [*] -- treatedBy -- [0..1] (vet) Person
relation Dog [*] -- dogTreatedBy -- [1] (dogVet redefines Animal.vet) Person
relation Cat [*] -- catTreatedBy -- [1] (catVet redefines Animal.vet) Person`;
        const check = (sets: string) => code({ ontology: model(sets), state: 'state S of care {}',
            axioms: 'context Animal { invariant treated: vet.name = "Ana" or Person(vet) }' });
        expect(await check('disjoint complete genset species { general Animal specifics Dog, Cat }')).toBeUndefined();
        expect(await check('disjoint genset species { general Animal specifics Dog, Cat }')).toBe('operand-may-be-absent');
    });
});
