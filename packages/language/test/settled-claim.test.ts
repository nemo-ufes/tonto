import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { afterAll, describe, expect, test } from 'vitest';
import { standaloneProof } from '../src/lsp/standalone-proof.js';
import { ProofMemory } from '../src/proof-memory.js';
import { settledClaim } from '../src/settled-claim.js';
import { theoryOf } from '../src/standalone-check.js';
import { createTontoServices } from '../src/tonto-module.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;
const folders: string[] = [];
afterAll(() => { for (const folder of folders) rmSync(folder, { recursive: true }); });

const fleet = `ontology fleet axioms rules
kind Person { age: number }
role Borrower specializes Person
kind Bicycle
relator Loan {
    @mediation (loans) [*] -- involvesBorrower -- [1] (const borrower) Person
    @mediation (loan) [0..1] -- involvesBike -- [1] (const bike) Bicycle
}`, header = 'axioms rules of fleet\n';

async function workspace(axioms: string) {
    const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-settled-'))), uri = (name: string) => URI.file(join(folder, name));
    folders.push(folder);
    for (const [name, text] of [['fleet.tonto', fleet], ['rules.axioms', axioms]]) writeFileSync(join(folder, name), text);
    const { shared } = createTontoServices(NodeFileSystem);
    await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'model', uri: URI.file(folder).toString() }]);
    await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
    return { shared, root: shared.workspace.LangiumDocuments.getDocument(uri('fleet.tonto'))!, source: uri('rules.axioms').toString() };
}
const applied = (text: string, edits: Parameters<typeof TextDocument.applyEdits>[1]) => TextDocument.applyEdits(TextDocument.create('', '', 0, text), edits);

/** The axioms after the first independence claim in them has been replaced, given what its formula always is. */
async function settled(axioms: string, isTrue: boolean): Promise<string | undefined> {
    const text = header + axioms, { shared, root, source } = await workspace(text), documents = [{ source, text }];
    const { theory, findings } = await theoryOf(shared, root, documents);
    expect(findings).toEqual([]);
    const found = await settledClaim(shared, { root, theory: theory!, axioms: documents }, theory!.independences[0].at, isTrue);
    if (!found) return undefined;
    const after = applied(text, found.edits);
    expect(found.title).toBe(isTrue ? 'Turn into a conjecture' : 'Turn into a conjecture that says the opposite');
    // What is shown is what is written, which can be on lines of its own.
    expect(after.replace(/\s+/g, ' ')).toContain(found.text.replace(/\s+/g, ' '));
    return after.slice(header.length);
}

describe('the conjecture in place of an independence claim that is wrong', () => {
    test('says the same if that is always true', async () => {
        for (const claim of [' someLoan: some Loan.instances', ': all p: Person | p.age > 3'])
            expect(await settled(`independence${claim} // as before\n`, true)).toBe(`conjecture${claim} // as before\n`);
        expect(await settled('context Person {\n    independence biked: Borrower(self) implies some loans.bike\n}\n', true)).toBe('context Person {\n    conjecture biked: Borrower(self) implies some loans.bike\n}\n');
    });

    test.each([
        [' few: #Loan.instances < 5', ' notFew: not (#Loan.instances < 5)'],
        [' loans: some Loan.instances', ' notLoans: no Loan.instances'],
        [' notLent: no Loan.instances', ' lent: some Loan.instances'],
        [' nothing: some Loan.instances', ' notNothing: no Loan.instances'],
        [': all p: Person | p.age > 3', ': some p: Person | not (p.age > 3)'],
        [': all p: Person, l: p.loans | p.age > 3', ': some p: Person, l: p.loans | not (p.age > 3)'],
        [': all p: Person | some p.loans', ': some p: Person | no p.loans'],
        [': some p: Person | p.age > 3 or some p.loans', ': no p: Person | p.age > 3 or some p.loans'],
        [': some Loan.instances and\n    // Both\n    some Bicycle.instances', ': not (some Loan.instances and\n    // Both\n    some Bicycle.instances)'],
        [': one p: Person | p.age > 3', ': not (one p: Person | p.age > 3)']
    ])('says the opposite if that is always false, as of%s', async (claim, opposite) => {
        expect(await settled(`// Said before.\nindependence${claim} // and after\ninvariant: some Bicycle.instances\n`, false))
            .toBe(`// Said before.\nconjecture${opposite} // and after\ninvariant: some Bicycle.instances\n`);
    });

    test('speaks of one of the instances outside of the context', async () => {
        expect(await settled('context Person {\n    invariant: age > 1\n\n    // Everybody is grown up.\n    independence grownUp: age > 17 // We think.\n}\n', false))
            .toBe('context Person {\n    invariant: age > 1\n}\n\n// Everybody is grown up.\nconjecture notGrownUp: some p: Person | not (p.age > 17) // We think.\n');
        expect(await settled('context Person { independence: all l: loans | l.borrower = self }\n', false)).toBe('conjecture: some p: Person, l: p.loans | not (l.borrower = p)\n');
    });

    test('is not offered where the name that it would have is taken', async () => {
        expect(await settled('independence lent: some Loan.instances\nconjecture notLent: some Bicycle.instances\n', false)).toBeUndefined();
        expect(await settled('independence lent: some Loan.instances\nconjecture notLent: some Bicycle.instances\n', true)).toBe('conjecture lent: some Loan.instances\nconjecture notLent: some Bicycle.instances\n');
    });

    test.runIf(isInstalled)('is proved, which is known without asking again', async () => {
        const rules = `${header}definition: Borrower iff some loans
individual Ana: Person { age = 3 }
invariant few: #Loan.instances < 5
context Person { independence biked: Borrower(self) implies some loans.bike }
independence many: #Loan.instances = 6
independence old: all p: Person | p.age > 3
independence idle: all p: Person | p.age > 3 and p.age < 2 implies p.age = 0
independence open: some Loan.instances
`;
        const { shared, source } = await workspace(rules), memory = new ProofMemory();
        const ask = async (text: string, isRecall: boolean) => (await standaloneProof(shared, { source, unsaved: [{ source, text }], isRecall, seconds: 10 }, memory)).found!;
        const { claims } = await ask(rules, false), instead = claims.flatMap(({ name, instead }) => instead ? [[name, instead.text]] : []);
        // What cannot be about anything would say nothing as a conjecture either.
        expect(instead).toEqual([
            ['Person.biked', 'conjecture biked: Borrower(self) implies some loans.bike'],
            ['many', 'conjecture notMany: not (#Loan.instances = 6)'],
            ['old', 'conjecture notOld: some p: Person | not (p.age > 3)']
        ]);
        const after = applied(rules, claims.flatMap(claim => claim.instead?.edits ?? [])), known = await ask(after, true);
        expect(known.claims.map(({ kind, name, verdict }) => `${kind} ${name} ${verdict}`)).toEqual(['conjecture Person.biked proved', 'conjecture notMany proved', 'conjecture notOld proved', 'independence idle refuted', 'independence open independent']);
        expect(known.open?.claims).toEqual([]);
    }, 60_000);
});
