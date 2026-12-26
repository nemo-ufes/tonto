import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { TontoSession } from '../src/api.js';
import { canonicalRealPath } from '../src/utils/paths.js';
import { evaluateState, resolveAxioms } from '../src/state/evaluate.js';
import { runTool, type ToolHost } from '../src/tools.js';
import { translate } from '../src/translations.js';

const session = new TontoSession();
const host: ToolHost = { antiPatterns: false, version: '0', files: paths => paths ?? [], session: () => session, sessionWith: () => session, workspaceRoot: () => undefined, display: file => file };
const reported = async (body: string) => (await session.validateText(`ontology registry\n${body}`)).filter(d => /unique/.test(d.code) || d.severity === 'error');

describe('the modifier "unique" of an attribute', () => {
    test('comes after the other constraints and before "derived"', async () => {
        const body = 'kind Person {\n    id: const unique string [0..1]\n    nicknames: ordered addOnly unique string [*]\n    code: unique derived number\n    plate: unique string\n}';
        expect(await reported(body)).toEqual([]);
        for (const wrong of ['unique const string', 'unique ordered string', 'derived unique string', 'unique unique string']) {
            expect((await reported(`kind Person { id: ${wrong} }`)).map(d => d.severity), wrong).toContain('error');
        }
        expect(await session.formatText(`ontology registry\nkind Person {\n    id:const   unique   string\n}\n`)).toBe('ontology registry\nkind Person {\n    id: const unique string\n}\n');
    });

    test('is offered where it can be written, and not for the values of a datatype', async () => {
        const offered = async (line: string) => (await session.completionsAt(`ontology registry\n${line}  }`, 1, line.length)).map(p => p.label);
        for (const before of ['', 'ordered ', 'const ', 'ordered addOnly ']) expect(await offered(`kind Person { id: ${before}`), before).toContain('unique');
        for (const before of ['unique ', 'derived ', 'const unique ']) expect(await offered(`kind Person { id: ${before}`), before).not.toContain('unique');
        expect(await offered('datatype Plate { code: ')).not.toContain('unique');
    });

    test('is no modifier of a datatype, whose values are what their attributes make them', async () => {
        const [found, ...others] = await reported('datatype Address { street: string zip: const unique string }');
        expect(others).toEqual([]);
        expect([found.severity, found.code, found.fixes.map(f => f.title)]).toEqual(['error', 'unique-on-datatype', ['Remove "unique"']]);
        expect(found.message).toContain('there are no two instances to tell apart by it');
    });

    test('holds for a declaration in a more specific type, which has to say so', async () => {
        const model = (own: string) => `category Item of functional-complexes { id: unique string [0..1] }\nkind Book specializes Item { id: ${own} }`;
        expect(await reported(model('unique string'))).toEqual([]);
        // One type can be stricter than what it specializes.
        expect(await reported(model('unique string').replace('id: unique string [0..1]', 'id: string [0..1]'))).toEqual([]);
        const [found, ...others] = await reported(model('string'));
        expect(others).toEqual([]);
        expect([found.severity, found.code]).toEqual(['warning', 'unique-not-propagated']);
        expect(found.fixes.map(f => f.changes.flatMap(c => c.edits.map(e => e.newText)))).toEqual([['unique ']]);
    });

    test('is a change of the model', async () => {
        const model = (modifiers: string) => `ontology registry\nkind Person { id: ${modifiers}string }`;
        const { text } = await runTool('tonto_diff', { before: model(''), after: model('unique ') }, host);
        expect(text).toMatch(/id[^\n]*unique/);
    });
});

const catalog = `ontology catalog
category Item of functional-complexes {
    id: unique string [0..1]
    codes: unique number [*]
}
kind Book specializes Item { id: const unique string }
kind Map specializes Item
kind Shelf { title: unique string  row: number }`;

const evaluate = (facts: string, axioms = '') => evaluateState({ ontology: catalog, axioms, state: `state Today of catalog {\n${facts}\n}` });
const found = async (facts: string, axioms?: string) => (await evaluate(facts, axioms)).diagnostics.map(d => `${d.code}: ${d.message}`);

describe('a state of an ontology with unique attributes', () => {
    test('violates the declaration where two instances share a value', async () => {
        expect(await found('individual a: Book { id = "1" }\nindividual b: Book { id = "2" }\nindividual c: Map\nindividual d: Map')).toEqual([]);
        expect(await found('individual a: Book { id = "1" }\nindividual b: Map { id = "1" }')).toEqual(['unique-violated: Item.id is unique. a and b have the same id "1".']);
        expect(await found('individual a: Map { codes = {1, 2} }\nindividual b: Map { codes = {2, 3} }\nindividual c: Map { codes = 4 }')).toEqual(['unique-violated: Item.codes is unique. a and b share codes 2.']);
        // Those that share another value as well are all in the larger group already.
        expect(await found('individual a: Map { codes = 1 }\nindividual b: Map { codes = {1, 2} }\nindividual c: Map { codes = {1, 2} }')).toEqual(['unique-violated: Item.codes is unique. a, b and c share codes 1.']);
    });

    test('says nothing of another attribute with the same value, or of a type that does not declare it', async () => {
        expect(await found('individual a: Shelf { title = "1" row = 1 }\nindividual b: Shelf { title = "2" row = 1 }\nindividual c: Book { id = "1" }')).toEqual([]);
    });

    test('can expect the violation, as an axiom would be quoted', async () => {
        const same = 'individual a: Book { id = "1" }\nindividual b: Map { id = "1" }', others = 'individual a: Shelf { title = "x" row = 1 }\nindividual b: Shelf { title = "x" row = 1 }';
        for (const entry of ['"unique id"', 'Item."unique id"']) expect(await found(`${same}\nexpect violation of ${entry}`), entry).toEqual([]);
        expect(await found(`${others}\nexpect violation of "unique title"`)).toEqual([]);
        expect(await found(`${same}\nexpect violation of "unique title"`)).toEqual([expect.stringMatching(/^unique-violated/)]);
        expect(await found(`${others.replace('"x" row', '"y" row')}\nexpect violation of "unique title"`)).toEqual([expect.stringMatching(/^expected-violation-absent/)]);
        // Nothing declares this one.
        expect(await found(`${same}\nexpect violation of "unique row"`)).toEqual(['expected-violation-unresolved: No axiom without a name reads "unique row". This state violates "unique id".']);
    });
});

describe('beside axioms', () => {
    const hints = async (item: string, ontology = catalog) => {
        const { hints = [], warnings = [], diagnostics } = await evaluateState({ ontology, axioms: item, state: 'state Empty of catalog {}' });
        expect(diagnostics).toEqual([]);
        return [...warnings, ...hints].filter(h => /unique/.test(h.code));
    };

    test('an invariant about one attribute of its own context belongs to the declaration', async () => {
        const [found, ...others] = await hints('context Shelf { invariant: unique row }');
        expect(others).toEqual([]);
        expect([found.code, found.message]).toEqual(['unique-belongs-to-declaration', 'The ontology can say this of one attribute, as in "row: unique number".']);
        const [repair] = found.repairs!;
        expect([repair.title, repair.edits.map(e => [e.source, e.newText])]).toEqual(['Declare Shelf.row "unique" instead', expect.arrayContaining([['ontology', 'unique ']])]);
        const [said] = await hints('context Shelf { invariant: unique title }');
        expect([said.message, said.repairs!.map(r => r.title)]).toEqual(['Shelf.title is declared "unique" in the ontology already. Remove this invariant.', ['Remove the invariant']]);
    });

    test('its context goes with it, unless something else is there', async () => {
        const left = async (axioms: string) => {
            const [found] = await hints(axioms), [edit] = found.repairs![0].edits.filter(e => e.source !== 'ontology');
            return TextDocument.applyEdits(TextDocument.create('', '', 0, axioms), [edit]);
        };
        expect(await left('invariant: 1 < 2\n\ncontext Shelf {\n    invariant: unique row\n}\n\ninvariant: 2 < 3\n')).toBe('invariant: 1 < 2\n\ninvariant: 2 < 3\n');
        expect(await left('context Shelf {\n    invariant: unique row\n}\n')).toBe('');
        expect(await left('context Shelf {\n    // Rows are numbered.\n    invariant: unique row\n}\n')).toBe('context Shelf {\n    // Rows are numbered.\n}\n');
        expect(await left('context Shelf {\n    invariant: unique row\n    invariant: row > 0\n}\n')).toBe('context Shelf {\n    invariant: row > 0\n}\n');
    });

    test('one that says more, or only something about part of the instances, stays', async () => {
        for (const item of ['context Shelf { invariant: unique title, row }', 'context Shelf { invariant oncePerRow: unique row }', 'context Shelf { conjecture: unique row }', 'context Map { invariant: unique id }']) {
            expect(await hints(item), item).toEqual([]);
        }
    });

    test('the declaration is an axiom for what reasons with them', async () => {
        const text = async (format: 'datalog' | 'alloy' | 'tptp') => {
            const { theory, found: { diagnostics } } = await resolveAxioms({ ontology: catalog, axioms: '' });
            expect(diagnostics).toEqual([]);
            return translate(theory!, format, 'catalog', 'catalog.tonto').text;
        };
        expect(await text('datalog')).toContain('violation("unique-violated"');
        expect(await text('tptp')).toContain('% unique-violated: Item.id is unique');
        expect(await text('alloy')).toMatch(/unique/);
    });

    test('the shapes check it, and the ontology says why it does not state it', async () => {
        const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-unique-'))), file = join(folder, 'catalog.tonto');
        writeFileSync(file, catalog);
        const own = new TontoSession({ workspace: folder });
        const plain = await own.gufoFiles([file], { namespaceIri: 'https://example.org/catalog#' }), layered = await own.gufoFiles([file], { namespaceIri: 'https://example.org/catalog#', snapshot: true });
        const notes = ({ diagnostics }: typeof plain) => diagnostics.filter(d => d.code === 'gufo-axiom-only-in-shapes').map(d => d.message);
        expect(notes(plain)[0]).toBe('The ontology does not state that Item.id is unique, since two individuals can have the same value at different times. The shapes of the snapshot layer check a state for that.');
        expect(notes(layered)[0]).toMatch(/The shapes check a state for that\.$/);
        // What a more specific type declares again is the same attribute.
        expect(notes(plain).map(note => /that (\S+) is unique/.exec(note)![1])).toEqual(['Item.id', 'Item.codes', 'Shelf.title']);
        expect(layered.files.find(f => f.shapes)!.content).toContain('Item.id is unique, and {$this} shares a value of it with another.');
        for (const { content } of [...plain.files, ...layered.files]) expect(content).not.toContain('owl:hasKey');
    });
});
