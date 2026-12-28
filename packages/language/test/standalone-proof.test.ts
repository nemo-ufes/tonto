import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { spareInvariants } from '../src/lsp/spare-invariants.js';
import { ProofMemory } from '../src/proof-memory.js';
import { standaloneProof } from '../src/lsp/standalone-proof.js';
import { applyEdits } from '../src/api.js';
import { axiomsIn, claimsIn } from '../src/standalone-check.js';
import { createTontoServices } from '../src/tonto-module.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const hiring = 'ontology hiring axioms beliefs\n\nkind Person\nrole Employee specializes Person\n';
const beliefs = 'axioms beliefs of hiring\ninvariant alike: all a: Employee, b: Employee | Person(a) and Person(b)\nconjecture employeesArePeople: all e: Employee | Person(e)\ncontext Person {\n    conjecture: no Person.instances\n}\n';

/** Asks as an editor does, whose texts can differ from the files. `proves` is what the prover has to find in a problem to prove it. */
async function editor(files: Record<string, string>, proves = '=> person(E))') {
    const folder = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-proof-'))), program = join(folder, 'vampire');
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    writeFileSync(program, `#!/bin/sh\ncase "$1 $(cat)" in --mode*'${proves}'*) echo "% SZS status Theorem"; echo "tff(f1,axiom,(p),file('p',alike)). tff(f2,conjecture,(q),file('p',goal)).";; *endless*) exec sleep 60;; esac\n`);
    chmodSync(program, 0o755);
    vi.stubEnv('VAMPIRE', program);
    const { shared } = createTontoServices(NodeFileSystem), uri = (name: string) => URI.file(join(folder, name)).toString();
    await shared.workspace.WorkspaceManager.initializeWorkspace([{ name: 'model', uri: URI.file(folder).toString() }]);
    await shared.workspace.DocumentBuilder.build(shared.workspace.LangiumDocuments.all.toArray(), { validation: true });
    return {
        folder, shared,
        ask: (name: string, { unsaved = {}, ...given }: { unsaved?: Record<string, string>; at?: { line: number; column: number }; examples?: boolean } = {}, signal?: AbortSignal) =>
            standaloneProof(shared, { source: uri(name), unsaved: Object.entries(unsaved).map(([one, text]) => ({ source: uri(one), text })), seconds: 1, ...given }, new ProofMemory(), signal)
    };
}

// Windows cannot run the script that stands in for the prover.
test.skipIf(process.platform === 'win32')('an answer names the files that it rests on, so that no other edit puts it in doubt', async () => {
    const { ask } = await editor({
        'people.tonto': 'ontology people axioms names\nkind Person { age: number }\n',
        'names.axioms': 'axioms names of people\ncontext Person { invariant born: age >= 0 }\n',
        'hiring.tonto': 'ontology hiring axioms beliefs\nimport people from <people.tonto>\nrole Employee specializes people.Person\n',
        'beliefs.axioms': 'axioms beliefs of hiring\nconjecture: all e: Employee | people.Person(e)\n',
        'draft.axioms': 'axioms draft of hiring\nconjecture: all e: Employee | people.Person(e)\n',
        'other.tonto': 'ontology other axioms apart\nkind Stone\n',
        'apart.axioms': 'axioms apart of other\nconjecture: no Stone.instances\n'
    });
    const read = async (name: string) => (await ask(name)).reads?.map(file => basename(file)).sort();
    expect(await read('beliefs.axioms')).toEqual(['beliefs.axioms', 'hiring.tonto', 'names.axioms', 'people.tonto']);
    expect(await read('draft.axioms')).toEqual(['draft.axioms', 'hiring.tonto', 'names.axioms', 'people.tonto']);
    expect(await read('apart.axioms')).toEqual(['apart.axioms', 'other.tonto']);
});

test('each conjecture and independence claim is found where it begins', () => {
    const kind = 'conjecture';
    expect(claimsIn(beliefs)).toEqual([{ kind, line: 3, column: 1, said: 'conjecture employeesArePeople : all e : Employee | Person ( e )' }, { kind, line: 5, column: 5, said: 'conjecture : no Person . instances' }]);
    // Also beside an error, and not where a name is only like the word.
    expect(claimsIn('axioms a of b\ninvariant conjecture: 1 +\nconjecture other: true\nconjecture independence: true')).toMatchObject([{ line: 3, column: 1 }, { kind, line: 4 }]);
    // What it says does not depend on comments and spaces.
    expect(claimsIn('axioms a of b\n\n  conjecture  other:true // so\n  and   true\n')).toEqual([{ kind, line: 3, column: 3, said: 'conjecture other : true\nand true' }]);
    expect(claimsIn('axioms a of b\ncontext C {\n    independence: true\n}\nindependence conjecture: true')).toEqual([
        { kind: 'independence', line: 3, column: 5, said: 'independence : true' }, { kind: 'independence', line: 5, column: 1, said: 'independence conjecture : true' }]);
});

test('each axiom that examples can show is found where it begins', () => {
    const text = `axioms a of b
definition: Employee iff some jobs
definition: paid(p, o) iff some j: Job | j.staff = p
Ana.age = 3
individual Ana instanceOf Person { age = 4 }
let old(p: Person) iff p.age > 90
conjecture c: true
context Person {
    let young = age < 9
    invariant adult: age > 17
    invariant: age < 200
    definition: total = 1 + 2
    invariant: unique email, name
    invariant: acyclic parents
}
definition: unique(p) iff p.age = 1
invariant last: true`;
    expect(axiomsIn(text).map(({ line, column }) => `${line}:${column}`)).toEqual(['2:13', '3:13', '10:5', '11:5', '12:17', '13:5', '14:5', '16:13', '17:1']);
});

describe.skipIf(process.platform === 'win32')('an editor', () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    test('asks about one conjecture by its place, or about all of them and the types', async () => {
        const { ask, folder } = await editor({ 'hiring.tonto': hiring, 'beliefs.axioms': beliefs });
        const one = await ask('beliefs.axioms', { at: { line: 3, column: 1 } });
        expect(one).toMatchObject({ found: { ontology: 'hiring', consistency: 'consistent', claims: [{ name: 'employeesArePeople', verdict: 'proved', file: join(folder, 'beliefs.axioms'), line: 3 }] }, reasons: ['From the invariant alike (line 2).'] });
        expect(one.found).not.toHaveProperty('undecided');
        expect((await ask('beliefs.axioms', { at: { line: 5, column: 5 } })).found!.claims.map(c => [c.name, c.line])).toEqual([['Conjecture "no Person.instances"', 5]]);
        // An ontology is asked about with the axioms that it lists.
        for (const name of ['beliefs.axioms', 'hiring.tonto']) expect(await ask(name)).toMatchObject({ found: { claims: [{ line: 3 }, { line: 5 }], undecided: expect.any(Array) } });
        expect(await ask('beliefs.axioms', { at: { line: 4, column: 1 } })).toMatchObject({ found: { claims: [] } });
    });

    test('asks for the examples of one axiom by its place, and is told why there is none', async () => {
        const { ask } = await editor({ 'hiring.tonto': hiring, 'beliefs.axioms': beliefs }, 'nothing of this');
        const { found, view } = await ask('beliefs.axioms', { at: { line: 2, column: 1 }, examples: true });
        expect(found).toMatchObject({ claims: [], examples: [{ name: 'alike', kind: 'invariant', line: 2, satisfied: { verdict: 'undecided', doubt: 'time' }, broken: { verdict: 'undecided' } }] });
        expect(view).toMatchObject({ tests: [], text: `// invariant alike: all a: Employee, b: Employee | Person(a) and Person(b)

// Whether the axioms allow a state that it says something of is undecided. None was found in 1 second.
//     More time may settle it.

// Whether it forbids anything that the other axioms allow is undecided. None was found in 1 second.
//     More time may settle it.
` });
        expect((await ask('beliefs.axioms', { at: { line: 3, column: 1 }, examples: true })).found!.examples).toEqual([]);
    });

    test('can turn redundant invariants into conjectures or remove them, unless an error would be left', async () => {
        const axioms = `axioms beliefs of hiring
invariant alike: #Person.instances < 2
context Person {
    invariant: self = self
    invariant: unique name
}
`;
        const files: Record<string, string> = { 'hiring.tonto': hiring.replace('kind Person', 'kind Person { name: string }'), 'beliefs.axioms': axioms };
        const spare = async (more: Record<string, string>, ...places: [number, number][]) => {
            const { shared, folder } = await editor({ ...files, ...more }), source = URI.file(join(folder, 'beliefs.axioms')).toString();
            const documents = Object.entries({ ...files, ...more }).filter(([name]) => !name.endsWith('.tonto')).map(([name, text]) => ({ source: URI.file(join(folder, name)).toString(), text }));
            const repairs = await spareInvariants(shared, { places: places.map(([line, column]) => ({ source, line, column })), documents });
            return Object.fromEntries(repairs.map(({ title, edits }) => [title, applyEdits(axioms, { textDocument: TextDocument.create('', '', 0, axioms) }, edits)]));
        };
        const turned = 'Turn into a conjecture, which is tested and constrains nothing';
        expect(await spare({}, [2, 1])).toEqual({ [turned]: axioms.replace('invariant alike', 'conjecture alike'), 'Remove the invariant': axioms.replace(/invariant alike.*\n/, '') });
        expect(await spare({}, [4, 5])).toEqual({ [turned]: axioms.replace('invariant:', 'conjecture:'), 'Remove the invariant': axioms.replace(/ {4}invariant:.*\n/, '') });
        expect(await spare({}, [5, 5])).toEqual({ [turned]: axioms.replace('invariant: unique', 'conjecture: unique'), 'Remove the invariant': axioms.replace(/ {4}invariant: unique.*\n/, '') });
        expect(Object.keys(await spare({}, [2, 1], [4, 5], [5, 5]))).toEqual(['Turn 3 redundant invariants into conjectures', 'Remove 3 redundant invariants']);
        // A state can expect a violation of a conjecture, and not of something that is gone.
        const state = (...names: string[]) => ({ 'odd.state': `state Odd of hiring {\n${names.map(name => `    individual ${name} instanceOf Person { name = "${name}" }\n`).join('')}    expect violation of alike\n}\n` });
        expect(Object.keys(await spare(state('Ana', 'Bob'), [2, 1]))).toEqual([turned]);
        // What was wrong before is no reason to refuse.
        expect(Object.keys(await spare(state('Ana'), [2, 1]))).toEqual([turned]);
        expect(await spare({}, [3, 1])).toEqual({});
    });

    test('is answered about what it shows, saved or not', async () => {
        const { ask, shared } = await editor({ 'hiring.tonto': hiring, 'beliefs.axioms': beliefs, 'draft.axioms': 'axioms draft of hiring\n' }), announced = vi.fn();
        shared.workspace.DocumentBuilder.onBuildPhase(6, announced);
        expect((await ask('beliefs.axioms', { unsaved: { 'beliefs.axioms': 'axioms beliefs of hiring\nconjecture other: true' } })).found!.claims.map(c => c.name)).toEqual(['other']);
        expect((await ask('hiring.tonto', { unsaved: { 'beliefs.axioms': 'axioms beliefs of hiring\nconjecture other: true' } })).found!.claims.map(c => c.name)).toEqual(['other']);
        // A draft stands on its own.
        expect((await ask('draft.axioms', { unsaved: { 'draft.axioms': 'axioms draft of hiring\nconjecture mine: true' } })).found!.claims.map(c => c.name)).toEqual(['mine']);
        // Nothing was built, which an editor would take for a change of the ontology.
        expect(announced).not.toHaveBeenCalled();
    });

    test('is told what keeps a conjecture from being asked', async () => {
        const { ask, folder } = await editor({ 'hiring.tonto': hiring.replace('beliefs', 'beliefs, gone'), 'beliefs.axioms': beliefs, 'sales.tonto': 'ontology sales\nkind Product', 'stray.axioms': 'axioms stray of nowhere', 'lost.tonto': 'package lost\nkind Lost' });
        expect(await ask('beliefs.axioms')).toEqual({ problem: { message: expect.stringContaining('gone.axioms'), at: { file: join(folder, 'hiring.tonto'), line: 1, column: 33 } } });
        expect(await ask('stray.axioms')).toEqual({ problem: { message: 'No ontology file declares nowhere in this workspace.', at: { file: join(folder, 'stray.axioms'), line: 1, column: 17 } } });
        expect(await ask('sales.tonto')).toMatchObject({ found: { ontology: 'sales', claims: [] } });
        expect(await ask('stray.axioms', { unsaved: { 'stray.axioms': 'axioms stray of sales\nconjecture wrong: some Missing.instances' } })).toEqual({ problem: { message: expect.stringContaining('Missing'), at: { file: join(folder, 'stray.axioms'), line: 2, column: 24 } } });
        expect(await ask('lost.tonto')).toEqual({ problem: { message: expect.stringMatching(/^No ontology has this file\./), isProverMissing: false } });
        vi.stubEnv('VAMPIRE', join(folder, 'missing'));
        expect(await ask('sales.tonto')).toMatchObject({ found: { reasoningNotice: expect.stringContaining('Vampire is unavailable') } });
    });

    test('can stop the prover', async () => {
        const { ask } = await editor({ 'hiring.tonto': hiring, 'beliefs.axioms': 'axioms beliefs of hiring\nconjecture endless: true' }, 'nothing of this'), stop = new AbortController(), start = performance.now();
        const asked = ask('beliefs.axioms', {}, stop.signal);
        setTimeout(() => stop.abort(), 300);
        await expect(asked).rejects.toThrow('aborted');
        expect(performance.now() - start).toBeLessThan(900);
    });
});
