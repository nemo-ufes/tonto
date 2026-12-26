import { afterEach, describe, expect, test } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TextDocument, URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { createTontoServices, TontoSession } from '../src/index.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { canonicalRealPath } from '../src/utils/paths.js';
import { setCompanionBuffers } from '../src/lsp/axiom-references.js';
import { readSelections } from '../src/state/selection.js';

const roots: string[] = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function editor(text: string) {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'header-')));
    roots.push(root);
    const uri = (name: string) => URI.file(join(root, name));
    const files = {
        'shop.tonto': text,
        'other.tonto': 'ontology other axioms taken',
        'taken.axioms': '',
        'prices.axioms': '/// Prices in euros.\naxioms rates of shop',
        'rules.axioms': 'conjecture: true',
        'other.axioms': 'axioms a of other',
        'kind.axioms': '',
        'two words.axioms': ''
    };
    const { Tonto, shared } = createTontoServices(NodeFileSystem);
    const workspace = publicationWorkspace(shared);
    workspace.configure([root]);
    for (const [name, source] of Object.entries(files)) {
        writeFileSync(join(root, name), source);
        if (name.endsWith('.tonto')) shared.workspace.LangiumDocuments.addDocument(shared.workspace.LangiumDocumentFactory.fromString(source, uri(name)));
    }
    await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
    const doc = shared.workspace.LangiumDocuments.getDocument(uri('shop.tonto'))!;
    const at = (offset: number) => ({ textDocument: { uri: doc.uri.toString() }, position: doc.textDocument.positionAt(offset) });
    const rename = async (from: string, to: string) => {
        const edit = await shared.lsp.FileOperationHandler!.willRenameFiles!({ files: [{ oldUri: uri(from).toString(), newUri: uri(to).toString() }] });
        return TextDocument.applyEdits(doc.textDocument, edit?.changes?.[doc.uri.toString()] ?? []);
    };
    return { root, doc, uri, at, lsp: Tonto.lsp, rename, workspace };
}

describe('references to companions in an ontology header', () => {
    test.each([
        ['ontology shop axioms ', ['prices', 'rules']],
        ['ontology shop axioms prices,', ['rules']],
        ['ontology shop axioms prices, r', ['rules']],
        ['ontology shop bundles core from <core.tonto>\naxioms pr', ['prices']],
        ['ontology shop axioms prices, rules, ', []]
    ] as const)('completion in %s', async (text, expected) => {
        const { doc, at, lsp } = await editor(text);
        const result = await lsp.CompletionProvider!.getCompletion(doc, at(text.length));
        expect(result?.items.map(i => i.label)).toEqual(expected);
    });

    test('completion stays out of comments and the body', async () => {
        const text = 'ontology shop axioms rules\n// axioms pr\nkind axioms ';
        const { doc, at, lsp } = await editor(text);
        for (const offset of [text.indexOf('\nkind'), text.length]) {
            const list = await lsp.CompletionProvider!.getCompletion(doc, at(offset));
            expect(list?.items.some(i => i.label === 'prices')).toBeFalsy();
        }
    });

    test('definition and hover use the file stem, including when the title differs or is absent', async () => {
        const text = 'ontology shop axioms prices, rules';
        const { doc, at, lsp, uri } = await editor(text);
        for (const name of ['prices', 'rules']) {
            const params = at(text.indexOf(name) + 1);
            const links = await lsp.DefinitionProvider!.getDefinition(doc, params);
            expect(links?.[0]).toMatchObject({ targetUri: uri(name + '.axioms').toString(),
                targetSelectionRange: { start: name === 'prices' ? { line: 1, character: 7 } : { line: 0, character: 0 } } });
            const hover = await lsp.HoverProvider!.getHoverContent(doc, params);
            expect(JSON.stringify(hover?.contents)).toContain(name === 'prices' ? 'Prices in euros.' : 'Axioms of shop');
        }
    });

    test('hover and completion follow unsaved edits and revert to disk when the buffer closes', async () => {
        const text = 'ontology shop axioms prices, r';
        const { workspace, uri, doc, at, lsp } = await editor(text);
        const hover = async () => JSON.stringify((await lsp.HoverProvider!.getHoverContent(doc, at(text.indexOf('prices'))))?.contents);
        const labels = async () => (await lsp.CompletionProvider!.getCompletion(doc, at(text.length)))?.items.map(i => i.label);
        setCompanionBuffers(workspace, new Map([
            [uri('prices.axioms').toString(), '/// Changed.\naxioms different of shop'],
            [uri('rules.axioms').toString(), 'axioms rules of other']
        ]));
        expect(await hover()).toContain('Changed.');
        expect(await labels()).toEqual([]);
        setCompanionBuffers(workspace, new Map());
        expect(await hover()).toContain('Prices in euros.');
        expect(await labels()).toEqual(['rules']);
    });

    test('file rename changes just the stem, and only for a representable destination', async () => {
        const text = 'ontology shop axioms prices, rules\nkind prices';
        const { rename } = await editor(text);
        expect(await rename('prices.axioms', 'new-prices.axioms')).toBe(text.replace('prices', 'new-prices'));
        for (const dest of ['other/new.axioms', 'rules.axioms', 'kind.axioms', 'bad name.axioms', 'new.txt']) {
            expect(await rename('prices.axioms', dest)).toBe(text);
        }
    });

    test('a duplicate can be removed without dropping comments', async () => {
        const text = 'ontology shop axioms prices, /* currency */ prices, rules';
        const { doc, workspace, root } = await editor(text);
        const [problem] = readSelections(workspace).problems;
        const [repair] = problem.repairs!;
        expect(repair.batchSafe).toBe(true);
        const after = TextDocument.applyEdits(doc.textDocument, repair.edits);
        expect(after).toContain('/* currency */');
        expect(await new TontoSession({ workspace: root }).validateText(after)).toEqual([]);
    });

    test('batch repair removes a duplicate and leaves a spelling decision to the author', async () => {
        const text = 'ontology shop axioms rules, rules, prics';
        const { root } = await editor(text);
        const session = new TontoSession({ workspace: root });
        expect(await session.fixText(text)).toMatchObject({ text: 'ontology shop axioms rules, prics', applied: ['Remove duplicate "rules"'] });
        const path = join(root, 'shop.tonto');
        expect(await session.fixFiles([path])).toEqual(['Remove duplicate "rules"']);
        expect(await session.validateFiles([path])).toMatchObject([{ fixes: [{ title: 'Change to "prices"', batchSafe: false }] }]);
    });

    test('a typo has an explicit correction and a separate option to create a new companion', async () => {
        const { doc, workspace, root, uri } = await editor('ontology shop axioms prics');
        const [problem] = readSelections(workspace).problems;
        expect(problem.create).toEqual({ uri: uri('prics.axioms').toString(), text: 'axioms prics of shop\n' });
        expect(problem.repairs).toMatchObject([{ title: 'Change to "prices"', batchSafe: false }]);
        const after = TextDocument.applyEdits(doc.textDocument, problem.repairs![0].edits);
        expect(await new TontoSession({ workspace: root }).validateText(after)).toEqual([]);
    });
});
