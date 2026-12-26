import { describe, expect, test } from 'vitest';
// Each document here is as its author writes it, with nothing moved between them.
import { checkAxioms, evaluateState, TontoSession, type StateRequest } from '../src/index.js';

const ontology = `ontology work
kind Person { age: number }
kind Company { site: const string }
role Employee specializes Person
relator Employment {
    @mediation (jobs) [*] -- [1] (const employee) Person
    @mediation (jobs) [*] -- [1] (const employer) Company
}
`;
const state = `state S of work {
    individual Ana instanceOf Person { age = 30 }
    individual e instanceOf Employment { employee = Ana employer = Acme }
}`;
const acme = 'individual Acme instanceOf Company { site = "Oslo" }';
const run = (request: Partial<StateRequest>) => evaluateState({ ontology, state, ...request });
const said = async (request: Partial<StateRequest>) => (await run(request)).diagnostics.map(d => [d.code, d.source, d.line]);

describe('an ontology holds declarations only (relational-extension §1.4)', () => {
    test.each([
        ['role Worker specializes Person iff some jobs', 'Write a definition in an .axioms document'],
        ['definition: Employee iff some jobs', 'Write a definition in an .axioms document'],
        ['kind City { size: number = 3 }', 'Write equations and conditions in an .axioms document'],
        ['definition: mediates(a, b) iff a != b', 'Write a definition in an .axioms document'],
        ['kind City { invariant few: some self }', 'Write an invariant in an .axioms document'],
        ['invariant some: some Person', 'Write an invariant in an .axioms document'],
        ['context Person { definition: age = 3 }', 'Write a context in an .axioms document'],
        ['individual Ana instanceOf Person', 'Declare an individual in an .axioms or a .state document']
    ])('%s', async (text, hint) => {
        const found = await new TontoSession().validateText(ontology + text);
        expect(found.map(d => d.message).join('\n')).toContain(hint);
        // The evaluator reads the ontology as "tonto check" does.
        const { diagnostics } = await run({ ontology: ontology + text });
        expect(diagnostics[0]).toMatchObject({ source: 'ontology', line: 9, message: expect.stringContaining('in an .axioms ') });
    });

    test('the words of the other formats remain names', async () => {
        const names = 'kind context { individual: number invariant: number iff: number }\nkind individual\nkind invariant';
        expect((await new TontoSession().validateText('ontology names\n' + names)).filter(d => d.severity === 'error')).toEqual([]);
    });
});

describe('axioms add no declaration (relational-extension §2.5)', () => {
    test.each([
        ['role Worker specializes Person', 'An axiom adds no role. Write this role in the ontology, and its condition here, as in "definition: Worker iff …".'],
        ['kind City { size: number }', 'An axiom adds no kind. Write this kind in the ontology, and its condition here, as in "definition: City iff …".'],
        ['relation Person -- knows -- Person', 'An axiom adds no relation. Write this relation in the ontology.'],
        ['@material relation Person -- knows -- Person', 'An axiom adds no relation. Write this relation in the ontology.'],
        ['enum Shade { light, dark }', 'An axiom adds no enumeration. Write this enumeration in the ontology.'],
        ['datatype Email specializes string', 'An axiom adds no datatype. Write this datatype in the ontology.'],
        ['disjoint complete genset g { general Person specifics Employee }', 'An axiom adds no generalization set. Write this generalization set in the ontology.']
    ])('%s', async (text, message) => {
        const { diagnostics } = await run({ axioms: `${acme}\n${text}` });
        expect(diagnostics).toMatchObject([{ code: 'syntax-error', source: 'axioms', line: 2, message }]);
    });

    test('a type can have the name of a construct', async () => {
        const words = ['axioms', 'individual', 'context', 'invariant', 'acyclic'];
        const names = 'ontology names\nkind Person { age: number }\nrelation Person [*] -- knows -- [*] (known) Person\n' +
            words.map(name => `phase ${name} specializes Person`).join('\n');
        const axioms = words.map(name => `definition: ${name} iff age > 3`).join('\n');
        const { diagnostics } = await evaluateState({ ontology: names, axioms, state: 'state S of names {}' });
        expect(diagnostics).toEqual([]);
    });
});

describe('permanent individuals and facts (relational-extension §2.5)', () => {
    test('hold in every state, for every document of axioms', async () => {
        const axioms = [{ source: 'rules.axioms', text: 'definition: Employee iff Acme in jobs.employer\ninvariant seat: Acme.site = "Oslo"' }, { source: 'names.axioms', text: acme }];
        const queries = ['Employee.instances', 'Acme.site', 'Company.instances'];
        for (const documents of [axioms, axioms.toReversed()]) {
            const { diagnostics, answers } = await run({ axioms: documents, queries });
            expect(diagnostics).toEqual([]);
            expect(answers.map(a => a.result)).toEqual(['{Ana}', '"Oslo"', '{Acme}']);
        }
        expect(await said({ axioms: axioms.slice(0, 1) })).toEqual([['unresolved-reference', 'state', 3],
            ['navigation-end-unresolved', 'rules.axioms', 1], ['navigation-end-unresolved', 'rules.axioms', 2]]);
    });

    test('can be written apart from the individual', async () => {
        const axioms = 'individual Acme\nCompany(Acme)\nAcme.site = "Oslo"';
        const { diagnostics, answers } = await run({ axioms, queries: ['Acme.site'] });
        expect(diagnostics).toEqual([]);
        expect(answers[0].result).toBe('"Oslo"');
        // The bounds of the ontology hold for these individuals too.
        expect((await said({ axioms: 'individual Acme instanceOf Company' }))[0][0]).toBe('multiplicity-violated');
    });

    test('a fact of a state is not visible to an axiom', async () => {
        expect(await said({ axioms: acme + '\nAna.age = 31' })).toEqual([['unresolved-reference', 'axioms', 2]]);
    });

    test('are checked without a state', async () => {
        expect((await checkAxioms({ ontology, axioms: acme })).diagnostics).toEqual([]);
        expect((await checkAxioms({ ontology, axioms: acme.replace('"Oslo"', '3') })).diagnostics).toMatchObject([{ code: 'expression-type-mismatch', source: 'axioms', line: 1 }]);
        expect((await checkAxioms({ ontology, axioms: acme.replace('Company', 'Firm') })).diagnostics).toMatchObject([{ code: 'unresolved-reference', source: 'axioms', line: 1 }]);
    });

    test('a state defines nothing', async () => {
        for (const text of ['definition: Employee iff some jobs', 'invariant: some Person.instances', 'context Person { definition: age = 3 }']) {
            expect(await said({ axioms: acme, state: state.replace(/\}$/, text + '\n}') }), text).toMatchObject([['syntax-error', 'state', 4]]);
        }
    });
});
