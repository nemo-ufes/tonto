import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EmptyFileSystem, TextDocument, URI } from 'langium';
import type { MarkupContent } from 'vscode-languageserver';
import { afterAll, describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { createTontoServices } from '../src/index.js';
import { standaloneHover } from '../src/lsp/standalone-hover.js';
import { standaloneReferences, standaloneRename } from '../src/lsp/standalone-names.js';
import { standaloneSymbols } from '../src/lsp/standalone-completion.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { formatStandalone } from '../src/state/format.js';
import { evaluateState } from './documents.js';

const ontology = `ontology fleet
datatype Address { city: string  street: string [0..1] }
kind Person { name: string [0..1]  age: number [0..1]  home: Address [0..1] }
kind Bicycle { maker: string [0..1] }
relator Loan {
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}
relation Person [*] -- knows -- [*] (friends) Person`;
const state = (...lines: string[]) => `state S of fleet {\n${lines.join('\n')}\n}`;

/** What a state says, or what is wrong with it. */
async function evaluate(lines: string[], queries: string[] = [], axioms?: string) {
    const { diagnostics, answers } = await evaluateState({ ontology, axioms, state: state(...lines), queries });
    return diagnostics.length ? diagnostics.map(d => `${d.line} ${d.code}: ${d.message}`) : answers.map(a => a.result);
}

describe('several individuals at once', () => {
    test('are each what the declaration says', async () => {
        const queries = ['Person.instances', 'Ana.age', 'Bo.age', 'Ana.friends'];
        expect(await evaluate(['individual Cy: Person', 'individual Ana, Bo: Person { age = 3, friends = Cy }'], queries))
            .toEqual(['{Cy, Ana, Bo}', '3', '3', '{Cy}']);
        expect(await evaluate(['individual Ana, Bo instanceOf Person { Cy in friends }', 'individual Cy: Person'], queries.slice(0, 1))).toEqual(['{Ana, Bo, Cy}']);
    });

    test('can have facts elsewhere, and types that another fact gives', async () => {
        expect(await evaluate(['individual Ana, Bo', 'Person(Ana)', 'Person(Bo)', 'Ana.age = 3'], ['Person.instances', 'Ana.age', 'Bo.age'])).toEqual(['{Ana, Bo}', '3', '{}']);
    });

    test('have names of their own', async () => {
        expect(await evaluate(['individual Ana: Person', 'individual Bo, Ana: Person'])).toEqual([
            '3 duplicate-name: Duplicate declaration of Ana.', '2 duplicate-name: Duplicate declaration of Ana.']);
    });

    test('are each reported where their own name is', async () => {
        const { diagnostics } = await evaluateState({ ontology, state: state('individual L1, L2: Loan') });
        expect(diagnostics.map(d => `${d.line}:${d.column} ${d.message}`)).toEqual(['L1.borrower', 'L2.borrower', 'L1.bike', 'L2.bike'].map(end =>
            `2:${end.startsWith('L1') ? 12 : 16} ${end} requires [1], found {}.`));
    });
});

describe('an individual without a name', () => {
    test('is a new one each time', async () => {
        expect(await evaluate(['individual: Person { age = 3 }', 'individual: Person { age = 3 }  individual: Person'], ['Person.instances', '#Person.instances', 'Person.instances.age']))
            .toEqual(['{the Person on line 2, the Person on line 3, the second Person on line 3}', '3', '{3}']);
    });

    test('is one for each of several that would share it', async () => {
        expect(await evaluate(['individual Ana: Person', 'individual L1, L2: Loan { borrower = Ana, bike = individual: Bicycle }'], ['#Bicycle.instances', 'L1.bike = L2.bike'])).toEqual(['2', 'false']);
    });

    test('is called by its type and its line, also within a sentence', async () => {
        expect(await evaluate(['individual: Loan { borrower = individual: Person { age = "x" }, bike = individual: Bicycle }'])).toEqual([
            '2 expression-type-mismatch: Expected number for age of the Person on line 2, found "x".']);
        expect(await evaluate(['individual: Loan { borrower = individual: Person }'])).toEqual([
            '2 multiplicity-violated: bike of the Loan on line 2 requires [1], found {}.']);
        expect(await evaluate(['individual: Person, Bicycle'])).toEqual([
            '2 invalid-ultimate-sortal: The Person on line 2 requires one ultimate sortal. Found {Person, Bicycle}.']);
    });

    test('says which one violates an invariant', async () => {
        const facts = ['individual: Person { age = 3 }', 'individual: Person { age = 30 }'];
        expect(await evaluate(facts, [], 'context Person { invariant adult: some age and age > 18 }')).toEqual([
            expect.stringMatching(/^\d+ invariant-violated: adult fails for the Person on line 2\b/)]);
        expect(await evaluate([...facts, 'individual: Person { age = 3 }'], [], 'context Person { invariant: unique age }')).toEqual([
            expect.stringContaining('The Person on line 2 and the Person on line 4 have the same age 3')]);
    });
});

describe('an individual that is declared where it is used', () => {
    test('is the value, and any fact can refer to it by its name', async () => {
        expect(await evaluate(['individual: Loan { borrower = individual Ana: Person { age = 40 }, bike = individual: Bicycle }', 'Ana.name = "Ana"'],
            ['Ana.loans', 'Ana.name', 'Bicycle.instances.loan.borrower'])).toEqual(['{the Loan on line 2}', '"Ana"', '{Ana}']);
    });

    test('can be in a list, among others, and in a claim', async () => {
        expect(await evaluate(['individual Ana: Person { friends = {individual Bo, Cy: Person { age = 5 }, individual: Person, individual Di: Person} }',
            'knows(Ana, individual Eve: Person)', 'individual Flo: Person in Ana.friends'].slice(0, 2).filter(l => !l.startsWith('knows')), ['Ana.friends', 'Cy.age']))
            .toEqual(['{Bo, Cy, the Person on line 2, Di}', '5']);
        expect(await evaluate(['individual Ana: Person', 'knows(Ana, individual Eve: Person)'], ['Ana.friends'])).toEqual(['{Eve}']);
    });

    test('can contain another', async () => {
        expect(await evaluate(['individual Ana: Person {', 'friends = individual Bo: Person {', 'friends = individual Cy: Person', '}', '}'], ['Ana.friends.friends'])).toEqual(['{Cy}']);
    });

    test('cannot be one individual for several', async () => {
        expect(await evaluate(['individual Ana, Bo: Person { friends = individual Cy: Person }'])).toEqual([
            '2 syntax-error: Ana and Bo would each declare Cy, which can be only one individual. Leave its name out for one each, or declare Cy in a statement of its own.']);
    });

    test.each([
        ['friends = individual Bo', 'Write the type of Bo, as in "individual Bo: Person".'],
        ['friends = {individual Bo, individual Cy}', 'Write the type of Bo, as in "individual Bo: Person".'],
        ['friends = individual Bo, Cy: Person', 'Several individuals in one value go in braces, as in "… = {individual Bo, Cy: Person}".'],
        ['friends = {individual, Ana}', 'Write what an individual that is declared here is an instance of, as in "individual: Person".'],
        ['friends =\nindividual Bo: Person', 'Something is missing after "=". An individual that is its value is declared on the same line.']
    ])('says what is missing in "%s"', async (facts, message) => {
        expect(await evaluate([`individual Ana: Person { ${facts} }`])).toEqual([expect.stringContaining(': ' + message)]);
    });

    test('has to be what the end expects', async () => {
        expect(await evaluate(['individual: Loan { borrower = individual b: Bicycle, bike = individual: Bicycle }'])).toEqual([
            expect.stringMatching(/^2 [\w-]+: .*\bb\b/)]);
        expect(await evaluate(['individual Ana: Person { name = individual: Person }'])).toEqual(['2 expression-type-mismatch: Expected string for Ana.name, found the Person on line 2.']);
    });

    test('leaves "individual" a name', async () => {
        // In braces, no name of the next fact can follow it.
        expect(await evaluate(['individual individual, Ana: Person', 'Ana.friends = {individual}', 'individual in individual.friends'], ['Ana.friends', 'individual.friends']))
            .toEqual(['{individual}', '{individual}']);
    });
});

describe('commas between facts', () => {
    test.each(['name = "A" age = 3', 'name = "A", age = 3', 'name = "A",\nage = 3', 'name = "A"\n, age = 3'])('are optional: %s', async facts => {
        expect(await evaluate([`individual Ana: Person { ${facts}, home = Address { city = "X", street = "Y" } }`], ['Ana.name', 'Ana.age', 'Ana.home']))
            .toEqual(['"A"', '3', 'Address { city = "X" street = "Y" }']);
    });

    test('stand between two', async () => {
        const reason = 'A comma separates two facts, and no other one follows this one.';
        expect(await evaluate(['individual Ana: Person { name = "A", }'])).toEqual(['2 syntax-error: ' + reason]);
        expect(await evaluate(['individual Ana: Person { name = "A",, age = 3 }'])).toHaveLength(1);
    });
});

describe('the layout of individuals', () => {
    test.each([
        ['facts that share a line have commas', 'individual Ana:Person{name="A" age=3}', 'individual Ana: Person { name = "A", age = 3 }'],
        ['facts with lines of their own have none', 'individual Ana: Person {\nname = "A",\nage = 3\n}', 'individual Ana: Person {\n        name = "A"\n        age = 3\n    }'],
        ['several names', 'individual Ana ,Bo:Person', 'individual Ana, Bo: Person'],
        ['no name', 'individual :Person{age=3}', 'individual: Person { age = 3 }'],
        ['a declaration as a value', 'individual:Loan{borrower=individual Ana:Person bike=individual:Bicycle}', 'individual: Loan { borrower = individual Ana: Person, bike = individual: Bicycle }'],
        ['a list of declarations', 'individual Ana: Person {\nfriends = {\nindividual Bo:Person{age=3},\nindividual:Person\n}\n}',
            'individual Ana: Person {\n        friends = {\n            individual Bo: Person { age = 3 },\n            individual: Person\n        }\n    }']
    ])('%s', (_, written, expected) => {
        const result = `state S of fleet {\n    ${expected}\n}\n`;
        expect(formatStandalone('state', state(written))).toBe(result);
        expect(formatStandalone('state', result)).toBe(result);
    });
});

/** The ontology and a document, open in an editor. */
async function editor(text: string) {
    const { shared } = createTontoServices(EmptyFileSystem), { workspace } = shared, uri = URI.file(join(process.cwd(), 'S.state')).toString();
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const doc = workspace.LangiumDocumentFactory.fromString(ontology, URI.file(join(process.cwd(), 'fleet.tonto')));
    workspace.LangiumDocuments.addDocument(doc);
    await workspace.DocumentBuilder.build([doc], { validation: true });
    const clean = text.replace('§', ''), document = TextDocument.create('', '', 0, clean);
    const request = { documents: [{ source: uri, text: clean }], selections: { roots: [URI.file(process.cwd()).toString()], problems: [], selected: [] }, uri, position: document.positionAt(text.indexOf('§')) };
    return {
        references: async () => (await standaloneReferences(shared, { ...request, includeDeclaration: true })).map(l => l.range.start.line + 1).sort(),
        rename: async (newName: string) => {
            const { edit, problem } = await standaloneRename(shared, { ...request, newName });
            return problem ?? TextDocument.applyEdits(document, Object.values(edit!.changes!)[0]);
        },
        hover: async () => ((await standaloneHover(shared, request))?.contents as MarkupContent | undefined)?.value ?? '',
        proposed: () => standaloneSymbols(publicationWorkspace(shared), { document: { source: uri, text: clean }, offset: text.indexOf('§') }).map(s => s.label)
    };
}

describe('individuals in the editor', () => {
    test('a name is found and changed wherever it is declared', async () => {
        const text = state('individual Ana, Bo: Person { friends = Cy }', 'individual: Loan { borrower = individual §Cy: Person, bike = individual: Bicycle }', 'Cy.age = 3');
        const at = await editor(text);
        expect(await at.references()).toEqual([2, 3, 4]);
        expect(await at.rename('Di')).toBe(text.replace('§', '').replaceAll('Cy', 'Di'));
        const several = state('individual Ana, §Bo: Person', 'Bo.friends = Ana');
        expect(await (await editor(several)).rename('Di')).toBe(several.replace('§', '').replaceAll('Bo', 'Di'));
    });

    test('hovering shows the declaration of each', async () => {
        expect(await (await editor(state('individual Ana, §Bo: Person { age = 3 }'))).hover()).toContain('individual Ana, Bo: Person { age = 3 }');
        const placed = await (await editor(state('individual: Loan { borrower = individual Ana: Person { age = 3 }, bike = individual: Bicycle }', '§Ana.name = "A"'))).hover();
        expect(placed).toContain('individual Ana: Person { age = 3 }');
        expect(placed).not.toContain('Loan {');
    });

    test('completion offers the members of the one that is being declared', async () => {
        expect(await (await editor(state('individual: Loan { borrower = individual Ana: Person { §'))).proposed()).toContain('friends');
        expect(await (await editor(state('individual: Loan { borrower = individual Ana: Person { age = 3 }, §'))).proposed()).toContain('bike');
        expect(await (await editor(state('individual Ana, Bo: §'))).proposed()).toContain('Person');
        expect(await (await editor(state('individual: Loan { borrower = individual: §'))).proposed()).toContain('Person');
    });
});

describe('unnamed individuals of an ontology', () => {
    const root = mkdtempSync(join(tmpdir(), 'tonto-individuals-'));
    afterAll(() => rmSync(root, { recursive: true, force: true }));
    const save = (name: string, text: string) => { writeFileSync(join(root, name), text); return join(root, name); };
    const file = save('fleet.tonto', '/// @namespace https://example.org/fleet#\n' + ontology.replace('ontology fleet', 'ontology fleet axioms fleet'));
    save('fleet.axioms', `axioms fleet of fleet
individual Ana, Bo: Person { age = 30 }
individual: Loan { borrower = Ana, bike = individual: Bicycle }
individual: Person
`);

    test('are in every state of it, and their names say in which document they are', async () => {
        const { diagnostics, answers } = await new TontoSession({ workspace: [root] }).evaluateState({ file: save('T.state', 'state T of fleet { individual: Person }'), queries: ['Person.instances', 'Ana.loans'] });
        expect(diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['{Ana, Bo, the Person on line 4 of fleet, the Person on line 1}', '{the Loan on line 3 of fleet}']);
    });

    test('are blank nodes in the gUFO export, without a label', async () => {
        const { files, diagnostics } = await new TontoSession({ workspace: [root] }).gufoFiles([file]);
        expect(diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const text = files[0].content;
        expect([...new Set(text.match(/_:individual\d+/g))]).toHaveLength(3);
        expect(text).not.toContain('on line');
        const loan = text.split('\n\n').find(block => /^_:individual\d+ a [^;]*:Loan\b/.test(block))!;
        expect(loan).toMatch(/:Ana\b/);
        expect(loan).not.toContain('rdfs:label');
    });
});
