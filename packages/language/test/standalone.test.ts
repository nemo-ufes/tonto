import { join } from 'node:path';
import { EmptyFileSystem, URI } from 'langium';
import { describe, expect, test } from 'vitest';
import { checkAxioms, createTontoServices, standaloneOntology } from '../src/index.js';
import { standaloneSymbols, validateStandalone } from '../src/lsp/standalone.js';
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
        const body = 'context Person { name = "A" }';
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
        expect(standaloneOntology('axioms(x, y) iff x = y')).toBeUndefined();
        const ws = await workspace();
        const check = (text: string, ontology?: string) => validateStandalone(ws, { document: { source, text }, ontology });
        expect((await check('invariant: true')).diagnostics[0].code).toBe('axioms-without-ontology');
        expect((await check('invariant: true', 'hiring')).diagnostics).toEqual([]);
        expect((await check('axioms a of other', 'hiring')).diagnostics[0].code).toBe('wrong-ontology');
        expect((await check('axioms a of other')).diagnostics[0].code).toBe('unknown-ontology');
        expect((await check('axioms a of')).diagnostics[0].code).toBe('syntax-error');
    });

    test('checks the selected files together and reports violations only on evaluation', async () => {
        const ws = await workspace();
        const request = { document: { source: state, text: 'state Today of hiring {}' }, axioms: [{ source, text: axioms }] };
        expect((await validateStandalone(ws, request)).diagnostics).toEqual([]);
        expect((await validateStandalone(ws, { ...request, evaluate: true })).diagnostics)
            .toMatchObject([{ source, line: 2, code: 'invariant-violated' }]);
        const missing = { source: state, text: 'state Today of hiring { individual Ana instanceOf Person }' };
        expect((await validateStandalone(ws, { document: missing })).diagnostics).toEqual([]);
        expect((await validateStandalone(ws, { document: missing, evaluate: true })).diagnostics)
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
