import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import type { MarkupContent } from 'vscode-languageserver';
import { afterEach, describe, expect, test } from 'vitest';
import { createTontoServices } from '../src/index.js';
import { setCompanionBuffers } from '../src/lsp/axiom-references.js';
import { axiomsAbout } from '../src/lsp/stated-axioms.js';
import type { TontoHoverProvider } from '../src/lsp/tonto-hover-provider.js';
import { publicationWorkspace } from '../src/publication/workspace.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach(folder => rmSync(folder, { recursive: true, force: true })));

/** What the language server shows at a fragment, in which `§` marks the cursor. */
async function editor(files: Record<string, string>, unsaved: Record<string, string> = {}, isServer = true) {
    const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'hover-')));
    folders.push(folder);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const uri = (name: string) => URI.file(join(folder, name)), { Tonto, shared } = createTontoServices(NodeFileSystem), { workspace } = shared;
    publicationWorkspace(shared).configure([folder]);
    setCompanionBuffers(publicationWorkspace(shared), new Map(Object.entries(unsaved).map(([name, text]) => [uri(name).toString(), text])));
    await workspace.WorkspaceManager.initializeWorkspace([{ name: 'hover', uri: URI.file(folder).toString() }]);
    await workspace.DocumentBuilder.build(workspace.LangiumDocuments.all.toArray(), { validation: true });
    const provider = Tonto.lsp.HoverProvider as TontoHoverProvider;
    if (isServer) provider.axiomsAbout = (document, nodes) => axiomsAbout(shared, document, nodes);
    return async (name: string, fragment: string) => {
        const document = workspace.LangiumDocuments.getDocument(uri(name))!, start = files[name].indexOf(fragment.replace('§', ''));
        if (start < 0) throw new Error(`${fragment} is not in ${name}.`);
        const position = document.textDocument.positionAt(start + Math.max(0, fragment.indexOf('§')));
        const hover = await provider.getHoverContent(document, { textDocument: { uri: uri(name).toString() }, position });
        return ((hover?.contents as MarkupContent | undefined)?.value ?? '').replaceAll(URI.file(folder).toString(), '');
    };
}

const files = {
    'library.tonto': 'ontology library\nbundles\n    people from <people.tonto>\n    lending from <lending.tonto>\naxioms rules, limits\n',
    'people.tonto': `package people in library
/// A person, in the everyday sense.
kind Person {
    name: string
    limit: number
}
role Borrower specializes Person
`,
    'lending.tonto': `package lending in library
use people
kind Book { isbn: string [0..1] }
relator Loan {
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loans) [*] -- [1..5] (const books) Book
}
@material relation Person (readers) [*] -- hasBorrowed -- [*] (borrowed) Book derivedFrom Loan
kind Branch
@componenthood relation Branch (parent) [0..1] <>-- [*] (branches) Branch
`,
    'rules.axioms': `axioms rules of library
definition: Borrower iff some loans
definition: hasBorrowed(p, b) iff b in p.loans.books
context Person {
    /// Nobody borrows too much.
    invariant few: #loans <= limit
    invariant: some name
}
context Book { invariant: unique isbn }
context Branch { invariant: acyclic parent }
`,
    'limits.axioms': 'axioms limits of library\ncontext Person { definition: limit = 10 }\n',
    'draft.axioms': 'axioms draft of library\ncontext Person { invariant: unique name }\n'
};

/** Everything after the card, which says what the declaration is. */
const axioms = (text: string) => text.slice(text.search(/\n\n\*(defined in|constrained in|invariants)\*?/)).trim();
const few = '[few](/rules.axioms#L6), [line 7](/rules.axioms#L7)', inherited = `*invariants inherited from* \`Person\`: ${few}`;
const defined = '*defined in* [rules.axioms:3](/rules.axioms#L3)\n```tonto-axioms\ndefinition: hasBorrowed(p, b) iff b in p.loans.books\n```';

describe('the axioms in the hover of an ontology', () => {
    test.each([
        ['a type', 'people.tonto', 'role §Borrower', '*defined in* [rules.axioms:2](/rules.axioms#L2)\n```tonto-axioms\ndefinition: Borrower iff some loans\n```\n\n' + inherited],
        ['the invariants of a type', 'people.tonto', 'kind §Person', '*invariants*: ' + few],
        ['a use in another file', 'lending.tonto', '(const borrower) §Person', '*invariants*: ' + few],
        ['an attribute, from the second file', 'people.tonto', '§limit', '*defined in* [limits.axioms:2](/limits.axioms#L2)\n```tonto-axioms\ndefinition: limit = 10\n```'],
        ['a constraint', 'lending.tonto', '§isbn', '*constrained in* [rules.axioms:9](/rules.axioms#L9)\n```tonto-axioms\ninvariant: unique isbn\n```'],
        ['a relation', 'lending.tonto', '-- §hasBorrowed', defined], ['its one end', 'lending.tonto', '(§readers)', defined], ['its other end', 'lending.tonto', '(§borrowed)', defined],
        ['a relation without a name, by its end', 'lending.tonto', '[0..1] §<>--', '*constrained in* [rules.axioms:10](/rules.axioms#L10)\n```tonto-axioms\ninvariant: acyclic parent\n```']
    ])('%s', async (_, name, place, expected) => {
        const text = await (await editor(files))(name, place);
        expect(axioms(text)).toBe(expected);
        // What the declaration is still comes first.
        expect(text).toMatch(/^\*\*(kind|role|attribute|relation|relation end)\*\*/);
    });

    test('the invariants of supertypes come after its own, those of the nearest first', async () => {
        const hover = await editor({ ...files,
            'people.tonto': files['people.tonto'] + 'category Agent of functional-complexes\nkind Company specializes Agent\nsubkind Bank specializes Company\nsubkind Shop specializes Company\n',
            'limits.axioms': `context Agent { invariant acts: some types }
context Bank { invariant pays: some types }
context Company { invariant sells: some types invariant: some types }
` });
        expect(axioms(await hover('people.tonto', 'subkind §Bank'))).toBe(`*invariants*: [pays](/limits.axioms#L2)

*invariants inherited from* \`Company\`: [sells](/limits.axioms#L3), [line 3](/limits.axioms#L3)

*invariants inherited from* \`Agent\`: [acts](/limits.axioms#L1)`);
        expect(await hover('people.tonto', 'subkind §Shop')).not.toContain('pays');
        expect(axioms(await hover('people.tonto', 'category §Agent'))).toBe('*invariants*: [acts](/limits.axioms#L1)');
    });

    test('nothing is added where no axiom that the ontology lists says anything', async () => {
        const hover = await editor(files);
        expect(await hover('people.tonto', '§name')).toBe('**attribute** `name`: `string`');
        expect(await hover('lending.tonto', '(§branches)')).not.toContain('axioms');
    });

    test('unsaved axioms count as they are', async () => {
        const hover = await editor(files, { 'limits.axioms': '\ncontext Person { definition: limit = 20 - #loans }\n' });
        expect(await hover('people.tonto', '§limit')).toContain('[limits.axioms:2](/limits.axioms#L2)\n```tonto-axioms\ndefinition: limit = 20 - #loans\n```');
    });

    test('an error in one axiom, or a file that is missing, leaves the others', async () => {
        const hover = await editor({ ...files, 'limits.axioms': 'context Person { definition: limit = nothing }\ncontext Book { invariant: some }\n' });
        expect(axioms(await hover('people.tonto', 'role §Borrower'))).toContain('definition: Borrower iff some loans');
        const { 'limits.axioms': _, ...rest } = files;
        expect(axioms(await (await editor(rest))('people.tonto', 'role §Borrower'))).toContain('definition: Borrower iff some loans');
    });

    test('an error in the ontology leaves its declarations', async () => {
        const hover = await editor({ ...files, 'lending.tonto': files['lending.tonto'] + 'kind Shelf specializes Nothing\n' });
        expect(await hover('people.tonto', 'role §Borrower')).toMatch(/^\*\*role\*\* `Borrower`(?![^]*axioms)/);
    });

    test('an import brings its axioms along, and the ontology that is imported knows nothing of others', async () => {
        const hover = await editor({ ...files,
            'school.tonto': 'ontology school axioms pupils\nimport library from <library.tonto>\nrole Pupil specializes library.Person\n',
            'pupils.axioms': 'axioms pupils of school\ncontext library.Person { invariant reads: some loans }\n' });
        expect(await hover('school.tonto', 'library.§Person')).toMatch(/\*invariants\*: .*\[few\]\(\/rules\.axioms#L6\)/);
        expect(await hover('school.tonto', 'library.§Person')).toContain('[reads](/pupils.axioms#L2)');
        expect(await hover('people.tonto', 'kind §Person')).not.toContain('reads');
        const pupil = await hover('school.tonto', 'role §Pupil');
        expect(pupil).toContain('*invariants inherited from* `library.Person`: ');
        for (const name of ['few', 'reads']) expect(pupil).toContain(`[${name}]`);
    });

    test('an ontology that is imported by an import has its types named without it', async () => {
        const hover = await editor({ ...files, 'school.tonto': 'ontology school\nimport library from <library.tonto>\nrole Pupil specializes library.Person\n',
            'city.tonto': 'ontology city\nimport school from <school.tonto>\nrole Commuter specializes school.Pupil\n' });
        expect(axioms(await hover('city.tonto', 'role §Commuter'))).toBe(inherited);
    });

    test('a host that cannot read axioms shows the declaration', async () => {
        expect(await (await editor(files, {}, false))('people.tonto', 'role §Borrower')).toMatch(/^\*\*role\*\* `Borrower`(?![^]*axioms)/);
    });

    test('the many constraints on one declaration are counted', async () => {
        const contexts = Array.from({ length: 6 }, () => 'context Book { invariant: unique isbn }').join('\n');
        const text = axioms(await (await editor({ ...files, 'limits.axioms': contexts }))('lending.tonto', '§isbn'));
        expect(text.match(/unique isbn/g)).toHaveLength(4);
        expect(text).toContain('*also in*: [limits.axioms:4]');
    });
});
