import { join } from 'node:path';
import { EmptyFileSystem, URI } from 'langium';
import { describe, expect, test } from 'vitest';
import { checkAxioms, createTontoServices, standaloneOntology } from '../src/index.js';
import { standaloneSymbols } from '../src/lsp/standalone-completion.js';
import { validateStandalone } from '../src/lsp/standalone.js';
import { publicationWorkspace } from '../src/publication/workspace.js';

const ontology = `ontology hiring
/// A person on the payroll or eligible for hire.
kind Person { name: string }
role Employee specializes Person
kind Company { registration: string }
relation Person (staff) [*] -- worksFor -- [*] (employers) Company`;
const axioms = 'axioms staff of hiring\ninvariant staffed: some Employee.instances';
const source = 'file:///example/staff.axioms';
const state = 'file:///example/Today.state';

async function workspace(files: Record<string, string> = { 'hiring.tonto': ontology }) {
    const { shared } = createTontoServices(EmptyFileSystem);
    const { workspace } = shared;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const docs = Object.entries(files).map(([name, text]) => {
        const doc = workspace.LangiumDocumentFactory.fromString(text, URI.file(join(process.cwd(), name)));
        workspace.LangiumDocuments.addDocument(doc);
        return doc;
    });
    await workspace.DocumentBuilder.build(docs, { validation: true });
    return publicationWorkspace(shared);
}

describe('standalone checking without a state', () => {
    test('a nonempty extension and required values are commitments, not missing facts', async () => {
        const result = await checkAxioms({ ontology, axioms: axioms + '\ncontext Employee { invariant: name != "" }' });
        expect(result.diagnostics).toEqual([]);
        const invalid = await checkAxioms({ ontology, axioms: 'context Employee { invariant: registration != "" }' });
        expect(invalid.diagnostics[0].code).toBe('navigation-end-unresolved');
    });

    test('checks equations, cycles, and both sites of a duplicate across documents', async () => {
        const body = 'context Person { definition: name = "A" }';
        const result = await checkAxioms({ ontology, axioms: ['first', 'second'].map(source => ({ source, text: body })) });
        expect(result.diagnostics.map(d => d.source).sort()).toEqual(['first', 'second']);
        for (const [expr, code] of [['name', 'definition-cycle'], ['1', 'expression-type-mismatch']]) {
            const error = await checkAxioms({ ontology, axioms: body.replace('"A"', expr) });
            expect(error.diagnostics[0].code).toBe(code);
        }
    });
});

describe('standalone language server requests', () => {
    test('headers use the grammar tokens, including comments and contextual keywords', async () => {
        expect(standaloneOntology('// axioms x of hidden\n axioms a /* test */ of hiring')).toBe('hiring');
        expect(standaloneOntology('definition: axioms(x, y) iff x = y')).toBeUndefined();
        const ws = await workspace();
        const check = (text: string, ontology?: string) => validateStandalone(ws, { document: { source, text }, ontology });
        expect((await check('invariant: true')).diagnostics[0].code).toBe('axioms-without-ontology');
        expect((await check('invariant: true', 'hiring')).diagnostics).toEqual([]);
        expect((await check('axioms a of other', 'hiring')).diagnostics[0].code).toBe('wrong-ontology');
        expect((await check('axioms a of other')).diagnostics[0].code).toBe('unknown-ontology');
        expect((await check('axioms a of')).diagnostics[0].code).toBe('syntax-error');
    });

    test('checks the selected files together, and reports at a state what an evaluation finds in an axiom', async () => {
        const ws = await workspace();
        const request = { document: { source: state, text: 'state Today of hiring {}' }, axioms: [{ source, text: axioms }] };
        expect((await validateStandalone(ws, request)).diagnostics).toMatchObject([{ source: state, line: 1, column: 7, code: 'invariant-violated' }]);
        expect((await validateStandalone(ws, { ...request, evaluate: true })).diagnostics)
            .toMatchObject([{ source, line: 2, code: 'invariant-violated' }]);
        const missing = { source: state, text: 'state Today of hiring { individual Ana instanceOf Person }' };
        for (const evaluate of [false, true]) expect((await validateStandalone(ws, { document: missing, evaluate })).diagnostics)
            .toMatchObject([{ source: state, code: 'multiplicity-violated' }]);
    });

    test('state-local classifiers see unsaved packages and never enter the structural workspace', async () => {
        const ws = await workspace({
            'fleet.tonto': 'ontology fleet bundles cars from <cars.tonto>',
            'cars.tonto': 'package cars in fleet kind Car type Model @instantiation relation Car [*] -- hasModel -- [1] Model'
        });
        const text = 'state S of fleet { subkind Sedan (instanceOf Model) specializes Car individual c instanceOf Sedan }';
        const result = await validateStandalone(ws, { document: { source: state, text }, evaluate: true });
        expect(result.diagnostics).toEqual([]);
        const another = await validateStandalone(ws, { document: { source: state, text: 'state T of fleet { individual c instanceOf Sedan }' } });
        expect(another.diagnostics[0]).toMatchObject({ source: state, code: 'unresolved-reference' });
    });

    test('navigation and completion use inherited members and the owner of each end', async () => {
        const ws = await workspace();
        const complete = (text: string) => standaloneSymbols(ws, { document: { source, text }, offset: text.length });
        const body = 'axioms a of hiring\ncontext Employee { invariant: ';
        const self = complete(body + 'self.');
        expect(self.map(s => s.label)).toContain('employers');
        expect(self.map(s => s.label)).not.toContain('registration');
        expect(self.find(s => s.label === 'name')?.location).toMatchObject({ line: 2, character: 14 });
        expect(complete(body + 'employers.').map(s => s.label)).toContain('registration');
        expect(complete('axioms a of hiring\nworksFor(employee, company) iff company.').map(s => s.label)).toContain('registration');
        expect(complete('axioms a of ').map(s => s.label)).toEqual(['hiring']);
        expect(complete(body).find(s => s.label === 'Person')?.documentation).toContain('payroll');
    });
});

describe('expression scope at the cursor', () => {
    async function editor() {
        const ws = await workspace({ 'hiring.tonto': ontology.replace('specializes Person', 'specializes Person { badge: string }') });
        return (body: string) => {
            const text = 'axioms a of hiring\n' + body;
            return standaloneSymbols(ws, { document: { source, text: text.replace('§', '') }, offset: text.indexOf('§') });
        };
    }

    test('an individual and its classifier have different navigation steps', async () => {
        const symbols = await editor();
        const labels = (path: string) => symbols('invariant: some ' + path + '.§').map(s => s.label);
        expect(labels('Person').sort()).toEqual(['instances', 'subtypes', 'supertypes', 'types']);
        expect(labels('Person.instances').sort()).toEqual(['employers', 'name', 'types']);
        expect(labels('Person.instances.name')).toEqual([]);
        expect(labels('(Person.instances + Company.instances)')).toEqual(['types']);
        expect(labels('Person.instances[Employee]')).toContain('badge');
    });

    test('a path, a comma binding, a comprehension and a helper parameter all supply receivers', async () => {
        const symbols = await editor();
        for (const fragment of [
            'invariant: all p in Person.instances | some p.§',
            'invariant: some Missing.instances\ninvariant: all p in Person.instances | some p.§',
            'invariant: all p, q: Person | p.§',
            'invariant: some { p in Person.instances | some p.§',
            'let works(p: Person) iff some p.§',
            'invariant: let p = Person.instances | some p.§',
            'let workers = Employee.instances\ninvariant: some workers.§',
            'context Person { invariant: all company in employers | some company.staff.§'
        ]) {
            const names = symbols(fragment).map(s => s.label);
            expect(names, fragment).toContain('name');
            expect(names, fragment).not.toContain('registration');
        }
    });

    test('guards refine the receiver on either side, including during hover', async () => {
        const symbols = await editor();
        const badges = (body: string) => symbols('invariant: all p: Person | ' + body).filter(s => s.label === 'badge');
        expect(badges('Employee(p) implies some p.§')).toHaveLength(1);
        expect(badges('some p.§badge and Employee(p)')[0].location?.line).toBe(3);
        expect(badges('Employee(p) or some p.§')).toHaveLength(0);
    });

    test('variables, block helpers and document helpers navigate only within their scopes', async () => {
        const symbols = await editor();
        const body = `let workers = Employee.instances
context Employee {
    let workplace = employers
    invariant: all c in workplace | some §c.registration
}
context Company { invariant: some workers }`;
        const names = (s: string) => new Map(symbols(s).map(item => [item.label, item.location]));
        const inside = names(body);
        expect(inside.get('workers')).toMatchObject({ line: 1, character: 4 });
        expect(inside.get('workplace')).toMatchObject({ line: 3, character: 8 });
        expect(inside.get('c')).toMatchObject({ line: 4, character: 19 });
        const outside = names(body.replace('§', '').replace('some workers', 'some §workers'));
        expect(outside.has('workers')).toBe(true);
        expect(outside.has('workplace')).toBe(false);
        expect(outside.has('c')).toBe(false);
    });

    test('an instantiation base determines the steps after the second instances', async () => {
        const ws = await workspace({ 'fleet.tonto': `ontology fleet
kind Car { vin: string }
type CarModel
@instantiation relation Car [*] -- hasModel -- [*] CarModel` });
        const names = (body: string) => {
            const text = 'axioms a of fleet\ninvariant: ' + body;
            return standaloneSymbols(ws, { document: { source, text }, offset: text.length }).map(s => s.label);
        };
        expect(names('some CarModel.instances.')).toContain('instances');
        expect(names('some CarModel.instances.')).not.toContain('vin');
        expect(names('some CarModel.instances.instances.')).toContain('vin');
        expect(names('all m: CarModel | some m.instances.')).toContain('vin');
        expect(names('some CarModel.instances+.')).not.toContain('instances');
    });

    test('the definition of a rigid type is offered only what cannot change', async () => {
        const ws = await workspace({ 'fleet.tonto': `ontology fleet
kind Bicycle { powertrain: const string color: string }
subkind ElectricBicycle specializes Bicycle
phase RedBicycle specializes Bicycle` });
        const names = (body: string) => {
            const text = 'axioms a of fleet\n' + body;
            return standaloneSymbols(ws, { document: { source, text }, offset: text.length }).map(s => s.label);
        };
        expect(names('ElectricBicycle iff some self.')).toEqual(['powertrain']);
        expect(names('ElectricBicycle iff some Bicycle.')).toEqual(['supertypes']);
        expect(names('RedBicycle iff some self.').sort()).toEqual(['color', 'powertrain', 'types']);
        expect(names('invariant: all b: ElectricBicycle | some b.').sort()).toEqual(['color', 'powertrain', 'types']);
    });

    test('an individual of any selected axioms is offered, with the members of its type', async () => {
        const ws = await workspace();
        const other = { source: 'file:///example/names.axioms', text: 'axioms names of hiring\nindividual Acme instanceOf Company { registration = "1" }' };
        const symbols = (source: string, body: string) => {
            const text = body.replace('§', '');
            return standaloneSymbols(ws, { document: { source, text }, axioms: [other, { source, text: 'individual Old instanceOf Person' }], offset: body.indexOf('§') });
        };
        const head = 'axioms a of hiring\nindividual Ana instanceOf Person\n';
        const names = symbols(source, head + 'invariant: §');
        expect(names.find(s => s.label === 'Ana')).toMatchObject({ detail: 'individual Ana', location: { uri: source, line: 1, character: 11 } });
        expect(names.find(s => s.label === 'Acme')?.location).toEqual({ uri: other.source, line: 1, character: 11 });
        // What the editor holds replaces the file.
        expect(names.some(s => s.label === 'Old')).toBe(false);
        for (const body of [head + 'invariant: some Acme.§', head + 'Acme.§']) {
            expect(symbols(source, body).map(s => s.label), body).toContain('registration');
            expect(symbols(source, body).map(s => s.label), body).not.toContain('name');
        }
        expect(symbols(source, head + 'individual Bo instanceOf Person { § }').map(s => s.label)).toContain('name');
        expect(symbols(state, 'state Today of hiring { Acme.§ }').map(s => s.label)).toContain('registration');
        expect(symbols(source, '§').map(s => s.label)).toEqual(expect.arrayContaining(['axioms', 'individual']));
    });

    test('the attributes of a value, and the literals of an enumeration', async () => {
        const ws = await workspace({ 'town.tonto': `ontology town
enum Color { red, green }
datatype Address { street: const string city: const string }
datatype ForeignAddress specializes Address { country: const string }
kind Person { home: Address name: string }
relation Person (fans) [*] -- likes -- [*] (favorites) Color
relation Person (residents) [*] -- livesAt -- [*] (addresses) Address` });
        const names = (body: string, source = 'file:///example/a.axioms') => {
            const text = (source.endsWith('.state') ? 'state S of town { ' : 'axioms a of town\n') + body;
            return standaloneSymbols(ws, { document: { source, text: text.replace('§', '') }, offset: text.indexOf('§') });
        };
        const labels = (body: string, source?: string) => names(body, source).map(s => s.label);
        const members = ['street', 'city', 'country', 'residents', 'home', 'name', 'fans', 'favorites', 'addresses'];
        const offered = (body: string, source?: string) => labels(body, source).filter(l => members.includes(l)).sort();
        expect(labels('context Person { invariant: home.§')).toEqual(['street', 'city', 'residents']);
        expect(labels('context Person { invariant: some home.city.§')).toEqual([]);
        expect(labels('invariant: all p: Person | some p.favorites.§')).toEqual(['fans']);
        expect(labels('invariant: some Color.§')).toEqual(['red', 'green']);
        // The values of a datatype cannot be listed, so it has no "instances".
        expect(labels('invariant: some Address.§')).toEqual([]);
        // What is related to a value is no part of it.
        for (const body of ['invariant: some Address { § }', 'invariant: some Address { street = "x" §', 'individual x instanceOf Person { home = Address { § } }']) {
            expect(offered(body), body).toEqual(['city', 'street']);
        }
        expect(offered('x.home = ForeignAddress { § } }', state)).toEqual(['city', 'country', 'street']);
        expect(offered('individual x instanceOf Person { home = Address { city = "x" } § } }', state)).toEqual(['addresses', 'favorites', 'home', 'name']);
        // The value of an attribute is an expression about the context.
        expect(offered('context Person { invariant: some Address { city = § } }')).toEqual(['addresses', 'favorites', 'home', 'name']);
        expect(names('invariant: §').filter(s => ['Address', 'Color.red'].includes(s.label)).map(s => [s.detail, s.location?.line])).toEqual([['Color.red', 1], ['datatype Address', 2]]);
    });

    test('an incomplete buffer never throws during completion', async () => {
        const symbols = await editor();
        const sample = 'context Employee { let jobs = employers invariant: all co in jobs | some co.staff.name }';
        for (let i = 0; i <= sample.length; i++) expect(() => symbols(sample.slice(0, i) + '§')).not.toThrow();
    });
});
