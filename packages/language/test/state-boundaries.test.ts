import { describe, expect, test } from 'vitest';
import { evaluateState } from '../src/index.js';

// Ana knows two people and is known by one. What varies is the member of
// Person before the association, and so whose multiplicity `[*]` is.
const model = (before: string, relation = '[*] -- knows -- [*] (known) Person') => `ontology people
kind Person {
    ${before}
    ${relation}
}`;
const state = (values = '') => `state S of people {
    individual Ana instanceOf Person { ${values} known = {Bo, Cy} }
    individual Bo instanceOf Person { ${values} known = Cy }
    individual Cy instanceOf Person { ${values} }
}`;
const run = (ontology: string, values?: string, queries = ['Ana.known']) => evaluateState({ ontology, state: state(values), queries });

describe('where an axiom ends in a class body (relational-extension §5.3)', () => {
    test.each(['age: number\n invariant adult: age > 3', 'age: number invariant: age > 3', 'age: number\n unique age, known',
        'age: number let old iff age > 3', 'age: number\n let old iff age > 3\n invariant: old', 'age: number acyclic known',
        'age: number invariant: age > 3 // [*]\n'
    ])('an axiom gives the next bracket to the association: %s', async before => {
        const result = await run(model(before), 'age = 5');
        // Everyone else has just one value, so `unique` holds for no pair by age alone.
        expect(result).toMatchObject({ diagnostics: [], answers: [{ result: '{Bo, Cy}' }] });
        expect(result.warnings).toBeUndefined();
        const missing = await run(model(before));
        expect(missing.diagnostics[0]).toMatchObject({ code: 'multiplicity-violated', message: 'Ana.age requires [1], found {}.' });
    });

    test('so does the equation of the attribute, however short', async () => {
        for (const before of ['age: number = 3', 'age: number =3', 'age: number=3']) for (const gap of ['\n', ' ', '']) {
            const result = await evaluateState({ ontology: model(before).replace(/\n\s*\[/, gap + '['), state: state(), queries: ['Ana.known', 'Ana.age'] });
            expect(result.diagnostics, before + gap).toEqual([]);
            expect(result.answers.map(a => a.result)).toEqual(['{Bo, Cy}', '3']);
        }
    });

    test('later declarations keep their places', async () => {
        const text = model('age: number\n    invariant: age > 3', '[*] -- knows -- [*] (known) Missing');
        const { diagnostics: [error] } = await run(text, 'age = 5');
        expect(error).toMatchObject({ source: 'ontology', line: 5 });
        expect(text.split('\n')[4].slice(error.column - 1)).toBe('Missing');
    });

    test.each(['active', 'some known', 'no known or active', 'self.active'])('an end decorator begins the next association after %s', async formula => {
        for (const relation of ['(peers) [*] -- knows -- [*] (known) Person', '(peers) -- knows -- [*] (known) Person', '(addOnly peers) [*] <>-- [*] (known) Person']) {
            const ontology = model(`active: boolean invariant enabled: ${formula}`, relation.replace('<>--', relation.includes('<>') ? '--' : ''));
            const { diagnostics, answers } = await evaluateState({ ontology, state: state('active = true').replace('Cy instanceOf Person { active = true',
                'Cy instanceOf Person { active = true known = Ana'), queries: ['Cy.peers'] });
            if (relation.startsWith('(peers) --')) expect(diagnostics[0].code).toBe('multiplicity-violated');
            else expect([diagnostics, answers[0]?.result]).toEqual([[], '{Ana, Bo}']);
        }
    });

    test('the arguments of an application are not an end decorator', async () => {
        const ready = 'active: boolean let ready(p: Person) iff p.active let same(a: Person, b: Person) iff a = b invariant enabled: ';
        for (const formula of ['ready(self)', 'same(self, self)', 'no known or all p in known | (ready(p))', 'Person(self)']) {
            const { diagnostics, answers } = await run(model(ready + formula), 'active = true');
            expect(diagnostics, formula).toEqual([]);
            expect(answers[0].result).toBe('{Bo, Cy}');
        }
        // Here `(p)` could be either, and an end is what the spec chooses.
        const { diagnostics } = await run(model(ready + 'all p in known | ready(p)'), 'active = true');
        expect(diagnostics[0].code).toBe('auxiliary-arity-mismatch');
    });

    test.each(['(const peers)', '(peers subsets Person.known)', '(addOnly peers redefines known)', '(subsets known)', '(const)'])('%s is one', async end => {
        // Langium resolves the end, which says that the projection kept it.
        const { diagnostics } = await run(model('active: boolean invariant enabled: active', end + ' [*] -- knows -- [*] (known) Person'), 'active = true');
        expect(diagnostics.map(d => d.code)).not.toContain('syntax-error');
        expect(diagnostics.map(d => d.message).join()).not.toMatch(/Unknown entity|Expected/);
    });
});

describe('a multiplicity on the next line', () => {
    test('belongs to the attribute, with a warning', async () => {
        const result = await run(model('age: number'), 'age = {5, 6}', ['Ana.age']);
        expect(result.warnings).toMatchObject([{ source: 'ontology', line: 4, column: 5, code: 'multiplicity-on-next-line' }]);
        // Cy is known twice, where the association now has [1] at that end.
        expect(result.diagnostics.map(d => d.code)).toEqual(['multiplicity-violated', 'multiplicity-violated']);
    });

    test.each(['age: number [1]', 'age: number [1]\n    // the people someone knows'])('is the association\'s after %s', async before => {
        const result = await run(model(before), 'age = 5');
        expect(result.diagnostics).toEqual([]);
        expect(result.warnings).toBeUndefined();
    });

    test('is not doubted on the same line, or without an association after it', async () => {
        const known = '-- knows -- [*] (known) Person';
        for (const text of [model('age: number [*]', known), model('age: number\n    [*]', 'name: string [*] ' + known)]) {
            expect((await run(text, 'age = 5')).warnings).toBeUndefined();
        }
    });
});
