import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { EmptyFileSystem, TextDocument, URI } from 'langium';
import type { MarkupContent } from 'vscode-languageserver';
import { afterAll } from 'vitest';
import { createTontoServices, TontoSession } from '../src/index.js';
import { standaloneHover } from '../src/lsp/standalone-hover.js';
import { standaloneMeaning, standaloneReferences, standaloneRename } from '../src/lsp/standalone-names.js';

/** The bicycles of docs/related-states.md, for tests of files with several states. */
export const fleet = `ontology fleet axioms rentals
kind Person
kind Bicycle
subkind MountainBike specializes Bicycle
relator Loan {
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- [1] (const bike) Bicycle
}
role Borrower specializes Person
@material relation Person (borrower) [0..1] -- borrows -- [*] (bikes) Bicycle derivedFrom Loan
`;
export const rentals = `axioms rentals of fleet
individual Ana: Person
definition: Borrower iff some loans
conjecture idle: no Loan.instances
`;

const folders: string[] = [];
afterAll(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });

/** A folder with this ontology, its axioms and further files. */
export function workspace(files: Record<string, string>) {
    const folder = mkdtempSync(join(tmpdir(), 'tonto-states-'));
    folders.push(folder);
    for (const [name, text] of Object.entries({ 'tonto.json': '{}', 'fleet.tonto': fleet, 'rentals.axioms': rentals, ...files })) writeFileSync(join(folder, name), text);
    return { folder, session: new TontoSession({ workspace: folder }), at: (name: string) => join(folder, name) };
}

/** What an editor shows in one file with these states, at a fragment in which `§` marks the cursor. */
export async function editor(text: string) {
    const uri = (name: string) => URI.file(join(process.cwd(), name)).toString(), root = URI.file(process.cwd()).toString();
    const { shared } = createTontoServices(EmptyFileSystem);
    await shared.workspace.WorkspaceManager.initializeWorkspace([]);
    const model = shared.workspace.LangiumDocumentFactory.fromString(fleet, URI.parse(uri('fleet.tonto')));
    shared.workspace.LangiumDocuments.addDocument(model);
    await shared.workspace.DocumentBuilder.build([model], { validation: true });
    const documents = [{ source: uri('rentals.axioms'), text: rentals }, { source: uri('two.state'), text }];
    const selections = { roots: [root], problems: [], selected: [{ root, ontology: 'fleet', files: [uri('rentals.axioms')], at: { source: uri('fleet.tonto'), line: 1, column: 1 } }] };
    const at = (fragment: string) => ({ documents, selections, uri: uri('two.state'), position: TextDocument.create('', '', 0, text).positionAt(text.indexOf(fragment.replace('§', '')) + fragment.indexOf('§')) });
    return {
        hover: async (fragment: string) => ((await standaloneHover(shared, at(fragment)))?.contents as MarkupContent | undefined)?.value,
        meaning: async (fragment: string) => (await standaloneMeaning(shared, at(fragment))).map(({ detail, location }) => `${detail} ${basename(location!.uri)}:${location!.line + 1}`),
        references: async (fragment: string) => (await standaloneReferences(shared, { ...at(fragment), includeDeclaration: true })).map(({ uri, range }) => `${basename(uri)}:${range.start.line + 1}`).sort(),
        rename: async (fragment: string, newName: string) => {
            const { edit, problem } = await standaloneRename(shared, { ...at(fragment), newName }), edits = edit?.changes?.[uri('two.state')];
            return problem ?? TextDocument.applyEdits(TextDocument.create('', '', 0, text), edits ?? []);
        }
    };
}
