import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { afterEach, describe, expect, test } from 'vitest';
import { createTontoServices } from '../src/tonto-module.js';
import { readingOf } from '../src/lsp/standalone-names.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach(folder => rmSync(folder, { recursive: true, force: true })));

async function editor() {
    const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'axiom-cache-')));
    folders.push(folder);
    const files = {
        'people.tonto': 'ontology people axioms people\nkind Person { age: number }',
        'people.axioms': 'context Person { invariant adult: age >= 18 }',
        'shop.tonto': 'ontology shop axioms shop\nimport people from <people.tonto>\nkind Order',
        'shop.axioms': 'context Order { invariant exists: some types }'
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const uri = (name: string) => URI.file(join(folder, name));
    const { shared } = createTontoServices(NodeFileSystem), { workspace } = shared;
    await workspace.WorkspaceManager.initializeWorkspace([{ name: 'cache', uri: URI.file(folder).toString() }]);
    await workspace.DocumentBuilder.build(workspace.LangiumDocuments.all.toArray(), { validation: true });
    const publication = publicationWorkspace(shared);
    const read = (unsaved = new Map<string, string>()) => readingOf(shared, publication.units.find(u => u.name === 'shop')!, unsaved);
    return { read, uri, folder, workspace };
}

describe('shared axiom readings', () => {
    test('repeated and concurrent requests reuse a reading', async () => {
        const { read } = await editor();
        const [first, second] = await Promise.all([read(), read()]);
        expect(first).toBeDefined();
        expect(first?.diagnostics).toEqual([]);
        expect(second).toBe(first);
        expect(await read()).toBe(first);
    });

    test('saved and unsaved own axioms invalidate their reading', async () => {
        const { read, uri, folder } = await editor();
        const first = await read();
        const second = await read(new Map([[uri('shop.axioms').toString(), 'context Order { invariant changed: some types }']]));
        expect(second).not.toBe(first);
        expect(second?.insight?.stated.some(s => s.name === 'changed')).toBe(true);
        writeFileSync(join(folder, 'shop.axioms'), 'context Order { invariant saved: some types }');
        const third = await read();
        expect(third).not.toBe(first);
        expect(third?.insight?.stated.some(s => s.name === 'saved')).toBe(true);
    });

    test('an edit to imported axioms invalidates the importer too', async () => {
        const { read, uri, folder } = await editor();
        const first = await read();
        const second = await read(new Map([[uri('people.axioms').toString(), 'context Person { invariant bad: age = "text" }']]));
        expect(second).not.toBe(first);
        expect(second?.diagnostics.some(d => d.code === 'imported-axioms-invalid')).toBe(true);
        writeFileSync(join(folder, 'people.axioms'), 'context Person { invariant bad: age = "text" }');
        const saved = await read();
        expect(saved).not.toBe(first);
        expect(saved?.diagnostics.some(d => d.code === 'imported-axioms-invalid')).toBe(true);
    });

    test('a structural rebuild does not retain a reading of the old ontology', async () => {
        const { read, uri, folder, workspace } = await editor();
        const first = await read();
        writeFileSync(join(folder, 'people.tonto'), 'ontology people axioms people\nkind Person { years: number }');
        await workspace.DocumentBuilder.update([uri('people.tonto')], []);
        const second = await read();
        expect(second).not.toBe(first);
        expect(second?.diagnostics.length).toBeGreaterThan(0);
    });
});
