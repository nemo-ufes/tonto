import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { expect, test } from 'vitest';
import { exampleState, exampleStateTargets } from '../src/lsp/example-state.js';
import { createTontoServices } from '../src/tonto-module.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const model = `ontology shop axioms rules
kind Person {
    age: number [0..1]
    [*] -- owns -- [*] (books) Book
}
kind Book
`;

async function inShop(check: (shared: ReturnType<typeof createTontoServices>['shared'], source: string, rules: string) => Promise<void>): Promise<void> {
    const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-example-state-'))), file = join(folder, 'shop.tonto'), ruleFile = join(folder, 'rules.axioms');
    try {
        writeFileSync(file, model);
        writeFileSync(ruleFile, 'axioms rules of shop\n');
        const { shared } = createTontoServices(NodeFileSystem);
        await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'shop', uri: URI.file(folder).toString() }]);
        await check(shared, URI.file(file).toString(), URI.file(ruleFile).toString());
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

test('uses linked declarations and the end under the cursor for example targets', async () => {
    await inShop(async (shared, source) => {
        for (const [line, word, kind, where] of [
            [1, 'Person', 'type', 'some Person.instances'],
            [2, 'age', 'attribute', 'some x: Person | some x.age'],
            [3, 'owns', 'relation', 'some x: Person, y: Book | Person.owns(x, y)'],
            [3, 'books', 'relation', 'some x: Person | some x.books']
        ] as const) {
            const answer = await exampleStateTargets(shared, { source, unsaved: [], at: { line, character: model.split('\n')[line].indexOf(word) } });
            expect(answer).toMatchObject({ status: 'targets', contextual: { kind, where } });
            if (answer.status !== 'targets') throw new Error(answer.message);
            expect(answer.targets.map(d => d.name)).toEqual(['Book', 'Person', 'Person.age', 'Person.owns']);
            if (kind === 'relation') expect(await exampleState(shared, { source, unsaved: [], where })).toMatchObject({ status: 'constructed' });
        }
    });
});

test('constructs with unsaved axioms and rechecks a preview when asked to save it', async () => {
    await inShop(async (shared, source, rules) => {
        const request = { source, where: 'some Person.instances', unsaved: [{ source: rules, text: 'axioms rules of shop\ninvariant: some Book.instances\n' }] };
        const result = await exampleState(shared, request);
        expect(result).toMatchObject({ status: 'constructed', ontology: source, isDraft: false,
            reads: expect.arrayContaining([source, rules]), state: expect.stringMatching(/individual \w+: Book/) });
        if (result.status !== 'constructed') throw new Error('No example to recheck.');
        const edited = [{ source: rules, text: 'axioms rules of shop\ninvariant: no Book.instances\n' }];
        expect(await exampleState(shared, { ...request, state: result.state, unsaved: edited })).toMatchObject({ status: 'stalled', message: expect.stringContaining('fails') });
        expect(await exampleState(shared, { ...request, state: result.state })).toMatchObject({ status: 'constructed', state: result.state });
        expect(await exampleState(shared, { ...request, state: result.state + '\nstate Extra of shop {}\n' })).toMatchObject({ status: 'stalled' });
        expect(await exampleState(shared, request, () => true)).toEqual({ status: 'canceled' });
    });
});

test('marks a state made with unlisted draft axioms and reports invalid formulas', async () => {
    await inShop(async (shared, source) => {
        const draft = new URL('draft.axioms', source).href, unsaved = [{ source: draft, text: 'axioms draft of shop\ninvariant: some Book.instances\n' }];
        const request = { source: draft, unsaved, where: 'some Person.instances' };
        expect(await exampleState(shared, request)).toMatchObject({ status: 'constructed', ontology: source, isDraft: true,
            reads: expect.arrayContaining([source, draft]), state: expect.stringMatching(/individual \w+: Book/) });
        expect(await exampleState(shared, { ...request, where: 'some Unknown.instances' })).toMatchObject({ status: 'problem' });
        expect(await exampleState(shared, { ...request, where: 'no Person.instances' })).toMatchObject({ status: 'unsupported' });
    });
});
