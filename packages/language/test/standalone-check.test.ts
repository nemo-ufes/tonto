import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { claudeHookAnswer } from '../src/agent-hook.js';
import { run } from '../src/cli/index.js';
import { readSelections, withSelection } from '../src/state/selection.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const fleet = `ontology fleet
kind Person
kind Bicycle { serial: string }
relation Person (rider) [0..1] -- rides -- [*] (bicycles) Bicycle`;

/** A folder with some files, as the command line finds it. */
function folder(files: Record<string, string>): string {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-axioms-')));
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), text);
    }
    return root;
}
const settings = (axioms: unknown) => JSON.stringify({ axioms }, undefined, 2);

const within = (root: string, file: string) => relative(root, file).replaceAll('\\', '/');

/** What the command line says, by file. */
async function said(root: string, ...paths: string[]): Promise<string[]> {
    const { diagnostics } = await new TontoSession({ workspace: root }).validateSavedFiles((paths.length ? paths : ['.']).map(p => join(root, p)));
    return diagnostics.filter(d => d.severity !== 'hint').map(d => `${within(root, d.file)}:${d.line}:${d.column}-${d.endColumn} ${d.severity} ${d.code}`);
}

describe('checking a folder with axioms and states', () => {
    test('reports each document at the place of its error', async () => {
        const root = folder({
            'fleet.tonto': fleet,
            'rules.axioms': 'axioms rules of fleet\ninvariant a: some Missing.instances\ninvariant b: some Person.instances and',
            'states/Monday.state': 'state Monday of fleet { individual Ana instanceOf Person { age = 3 } }'
        });
        expect(await said(root)).toEqual([
            'rules.axioms:2:19-26 error navigation-end-unresolved',
            'rules.axioms:3:36-39 error syntax-error',
            'states/Monday.state:1:60-63 error navigation-end-unresolved']);
        expect(await said(root, 'fleet.tonto')).toEqual([]);
        expect(await said(root, 'states')).toEqual(['states/Monday.state:1:60-63 error navigation-end-unresolved']);
    });

    test('evaluates the states that say what they expect, each with its own violations', async () => {
        const state = (name: string, serial: string, expected: string) => `state ${name} of fleet {\n    individual Red instanceOf Bicycle { serial = "A1" }\n`
            + `    individual Blue instanceOf Bicycle { serial = "${serial}" }\n    ${expected}\n}`;
        const root = folder({
            'fleet.tonto': fleet, 'tonto.json': settings({ fleet: ['rules.axioms'] }),
            'rules.axioms': 'axioms rules of fleet\ncontext Bicycle { unique serial invariant numbered: serial != "" }',
            'silent.state': state('Silent', 'A1', ''),
            'good.state': state('Good', 'B2', 'expect: #Bicycle.instances = 2'),
            'bad.state': state('Bad', 'A1', 'expect: #Bicycle.instances = 2'),
            'example.state': state('Example', 'A1', 'expect violation of "invariant-violated"'),
            'outdated.state': state('Outdated', 'B2', 'expect violation of numbered')
        });
        expect(await said(root)).toEqual(['bad.state:1:7-10 error invariant-violated', 'outdated.state:4:25-33 error expected-violation-absent']);
    });

    test('checks a document on its own unless the settings list it', async () => {
        const files = {
            'fleet.tonto': fleet,
            'people.axioms': 'axioms people of fleet\nindividual Ana instanceOf Person',
            'rides.axioms': 'axioms rides of fleet\nAna.bicycles = {}',
            'Monday.state': 'state Monday of fleet { individual B1 instanceOf Bicycle { rider = Ana } }'
        };
        expect(await said(folder(files))).toEqual(['Monday.state:1:68-71 error unresolved-reference', 'rides.axioms:2:1-4 error unresolved-reference']);
        const listed = folder({ ...files, 'tonto.json': settings({ fleet: ['people.axioms', 'rides.axioms'] }) });
        expect(await said(listed)).toEqual([]);
        expect(await said(listed, 'rides.axioms')).toEqual([]);
        expect(await said(listed, 'Monday.state')).toEqual([]);
    });

    test('reads a listed document without a header, and a draft beside a finished set', async () => {
        const root = folder({
            'fleet.tonto': fleet,
            'tonto.json': settings({ fleet: ['rules.axioms'] }),
            'rules.axioms': 'invariant one: some Person.instances',
            'draft.axioms': 'axioms draft of fleet\ninvariant one: some Bicycle.instances',
            'lost.axioms': 'invariant: some Person.instances'
        });
        expect(await said(root)).toEqual(['lost.axioms:1:1-10 error axioms-without-ontology']);
    });

    test('does not evaluate a state', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'tonto.json': settings({ fleet: ['rules.axioms'] }),
            'rules.axioms': 'axioms rules of fleet\ninvariant busy: some Bicycle.instances', 'Empty.state': 'state Empty of fleet {}' });
        expect(await said(root)).toEqual([]);
    });

    test('says that an ontology with an error keeps its axioms from being checked', async () => {
        const root = folder({ 'fleet.tonto': fleet + '\nrole Rider specializes Nobody', 'rules.axioms': 'axioms rules of fleet\ninvariant: some Person.instances',
            'other.axioms': 'axioms other of elsewhere' });
        const found = await said(root);
        expect(found).toContain('rules.axioms:1:1-7 error invalid-ontology');
        expect(found).toContain('other.axioms:1:17-26 error unknown-ontology');
    });

    test('keeps the workspaces of a folder apart', async () => {
        const version = (type: string) => ({ tonto: `ontology fleet\nkind ${type}`, axioms: `axioms rules of fleet\ninvariant: some ${type}.instances` });
        const [one, two] = [version('Bicycle'), version('Car')];
        const root = folder({ 'one/tonto.json': '{}', 'one/fleet.tonto': one.tonto, 'one/rules.axioms': one.axioms,
            'two/tonto.json': settings({ fleet: ['rules.axioms'] }), 'two/fleet.tonto': two.tonto, 'two/rules.axioms': two.axioms });
        expect(await said(root)).toEqual([]);
    });

    test('checks a text as the document that it is a version of', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'tonto.json': settings({ fleet: ['people.axioms', 'rides.axioms'] }),
            'people.axioms': 'axioms people of fleet\nindividual Ana instanceOf Person', 'rides.axioms': 'axioms rides of fleet\nAna.bicycles = {}' });
        const session = new TontoSession({ workspace: root });
        const draft = async (text: string) => (await session.validateText(text)).map(d => `${relative(root, d.file)} ${d.line} ${d.code}`);
        expect(await draft('axioms people of fleet\nindividual Ana instanceOf Person\nindividual Bo instanceOf Person')).toEqual([]);
        expect(await draft('axioms people of fleet\nindividual Bo instanceOf Person')).toEqual(['rides.axioms 2 unresolved-reference']);
        // Under another name it is one more document, which is not listed.
        expect((await session.validateText('axioms more of fleet\nAna.bicycles = {}')).map(d => [d.file, d.code])).toEqual([['draft', 'unresolved-reference']]);
        expect((await session.validateText('state S of fleet { Ana.bicycles = {} }')).map(d => d.code)).toEqual([]);
        expect((await session.validateText('state S of fleet { Ana.')).map(d => [d.file, d.line, d.code])).toEqual([['draft', 1, 'syntax-error'], ['draft', 1, 'syntax-error']]);
        expect(await session.formatText('axioms a of fleet\ninvariant :some  Person.instances')).toBe('axioms a of fleet\ninvariant: some Person.instances\n');
        expect(await session.fixText('axioms a of fleet\ninvariant: some Nobody.instances')).toMatchObject({ applied: [], left: [{ code: 'navigation-end-unresolved' }] });
    });

    test('applies the repairs that leave nothing to choose, and any that is asked for by name', async () => {
        const rules = (word: string, type: string) => `axioms rules of fleet\n${word} busy: some ${type}.instances`;
        const root = folder({ 'fleet.tonto': fleet, 'rules.axioms': rules('invarient', 'Persn'), 'S.state': 'state S of fleet {\n    individual Ana instanceof Person\n}',
            'more.axioms': 'axioms more of fleet\ncontext Person { invariant: bicycles.serial = "x" }' });
        const session = new TontoSession({ workspace: root }), file = (name: string) => readFileSync(join(root, name), 'utf8');
        const [{ fixes }] = (await session.validateFiles([join(root, 'S.state')]));
        expect(fixes).toEqual([{ title: 'Change to "instanceOf"', batchSafe: true, changes: [{ file: join(root, 'S.state'),
            edits: [{ range: { start: { line: 1, character: 19 }, end: { line: 1, character: 29 } }, newText: 'instanceOf' }] }] }]);
        // A draft is repaired as text, in as many rounds as it takes.
        const draft = await session.fixText(rules('invarient', 'Persn'));
        expect(draft).toMatchObject({ applied: ['Change to "invariant"'], text: rules('invariant', 'Persn'), left: [{ code: 'navigation-end-unresolved', fixes: [{ title: 'Change to "Person"' }] }] });
        expect(await session.applyFix(draft.text, 'navigation-end-unresolved')).toEqual({ applied: 'Change to "Person"', text: rules('invariant', 'Person'), left: [] });
        await expect(session.applyFix(draft.text, 'syntax-error')).rejects.toThrow('Nothing reports "syntax-error"');
        expect((await session.fixFiles([root])).sort()).toEqual(['Change to "instanceOf"', 'Change to "invariant"']);
        expect(file('rules.axioms')).toBe(rules('invariant', 'Persn'));
        expect(file('S.state')).toContain('instanceOf Person');
        expect(await session.fixFiles([root], new Set(['navigation-end-unresolved']))).toEqual(['Change to "Person"']);
        expect(file('rules.axioms')).toBe(rules('invariant', 'Person'));
    });

    test('a repair that changes the ontology is applied only where the ontology was asked about', async () => {
        const files = { 'fleet.tonto': 'ontology fleet\nkind Person { age: number [0..1] }', 'rules.axioms': 'axioms rules of fleet\ncontext Person { invariant: age > 3 }' };
        const root = folder(files), session = new TontoSession({ workspace: root });
        const [{ code, fixes }] = await session.validateFiles([join(root, 'rules.axioms')]);
        const reaching = fixes.find(f => f.changes.some(c => c.file === join(root, 'fleet.tonto')))!;
        expect([code, reaching.title]).toEqual(['operand-may-be-absent', 'Make Person.age mandatory']);
        await expect(session.applyFix(files['rules.axioms'], code, reaching.title)).rejects.toThrow('which is not this model');
        expect(await session.fixFiles([root])).toEqual([]);
    });

    test('completes a draft at a position, with the axioms that are listed for its ontology', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'tonto.json': settings({ fleet: ['people.axioms'] }), 'people.axioms': 'axioms people of fleet\nindividual Ana instanceOf Person' });
        const session = new TontoSession({ workspace: root });
        const at = async (text: string) => {
            const before = text.slice(0, text.indexOf('§')).split('\n');
            return (await session.completionsAt(text.replace('§', ''), before.length - 1, before.at(-1)!.length)).map(({ label, kind }) => `${label} (${kind})`);
        };
        expect(await at('axioms more of fleet\ncontext §')).toEqual(['Person (class)', 'Bicycle (class)']);
        expect(await at('axioms more of fleet\ncontext Per§')).toEqual(['Person (class)']);
        expect(await at('state S of fleet {\n    individual Red instanceOf Bicycle { rider = §')).toEqual(['Ana (individual)', 'Red (individual)']);
        expect(await at('state S of fleet {\n    Ana.§')).toEqual(['bicycles (end)']);
    });

    test('says what was checked, and reads the files again each time', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'rules.axioms': 'axioms rules of fleet\ninvariant: some Missing.instances' });
        const session = new TontoSession({ workspace: root }), check = async () => session.validateSavedFiles([root]);
        const before = await check();
        expect(before.checked.map(c => relative(root, c.file))).toEqual(['fleet.tonto', 'rules.axioms']);
        expect(before.diagnostics).toHaveLength(1);
        writeFileSync(join(root, 'fleet.tonto'), fleet + '\nkind Missing');
        const after = await check();
        expect(after.diagnostics).toEqual([]);
        expect(after.checked[1]).toEqual(before.checked[1]);
    });
});

describe('where the ontology and the list come from', () => {
    const rules = 'axioms rules of fleet\ninvariant: some Person.instances and some Missing.instances';

    test('a held ontology is one that axioms can be about', async () => {
        for (const session of [new TontoSession(), new TontoSession({ workspace: folder({}) })]) {
            expect((await session.validateText(rules)).map(d => d.code)).toEqual(['unknown-ontology']);
            await session.hold('fleet', fleet);
            expect((await session.validateText(rules)).map(d => [d.file, d.line, d.column, d.code])).toEqual([['draft', 2, 43, 'navigation-end-unresolved']]);
            await expect(session.hold('rules.axioms', rules)).rejects.toThrow('Only .tonto files are held');
        }
    });

    test('a folder is known by the name that it is asked for by', async () => {
        const real = folder({ 'ws/fleet.tonto': fleet, 'ws/rules.axioms': 'individual Ana instanceOf Person', 'ws/tonto.json': settings({ fleet: ['rules.axioms'] }),
            'ws/S.state': 'state S of fleet { Ana.bicycles = {} Bo.bicycles = {} }' });
        symlinkSync(join(real, 'ws'), join(real, 'link'), 'junction');
        const found = ['S.state:1:38-40 error unresolved-reference'];
        for (const name of ['ws', 'link']) {
            expect(await said(join(real, name))).toEqual(found);
            expect(await said(join(real, name), 'S.state')).toEqual(found);
        }
    });

    test('a list is found that did not exist when the session began', async () => {
        const root = folder({ 'fleet.tonto': 'ontology other', 'inner/fleet.tonto': fleet, 'inner/a.axioms': 'axioms a of fleet\nindividual Ana instanceOf Person',
            'inner/S.state': 'state S of fleet { Ana.bicycles = {} }' });
        const session = new TontoSession({ workspace: root }), codes = async () => (await session.validateSavedFiles([root])).diagnostics.map(d => d.code);
        expect(await codes()).toEqual(['unresolved-reference']);
        writeFileSync(join(root, 'inner', 'tonto.json'), settings({ fleet: ['a.axioms'] }));
        expect(await codes()).toEqual([]);
    });
});

describe('the axioms that tonto.json lists', () => {
    const problems = (text: string, files: Record<string, string> = {}) => {
        const root = folder({ ...files, 'tonto.json': text });
        return readSelections([root]).problems.map(p => `${p.line}:${p.column} ${p.message}`);
    };

    test('are read past an entry with a problem, which is reported at its place', () => {
        const files = { 'a.axioms': '', 'b.axioms': '', 'c.txt': '' };
        expect(problems(`{
  "locations": { "https://example.org/a.tonto": "a.tonto" },
  "axioms": {
    "one": ["a.axioms", "gone.axioms", "c.txt", 3, "../x.axioms"],
    "two": "b.axioms",
    "three": ["./b.axioms", "a.axioms"]
  }
}`, files)).toEqual([
            '4:25 There is no file gone.axioms in this folder.',
            '4:40 Give the path of an .axioms file in this folder, relative to tonto.json.',
            '4:49 Give the path of an .axioms file in this folder, relative to tonto.json.',
            '4:52 Give the path of an .axioms file in this folder, relative to tonto.json.',
            '5:5 List the .axioms files of two in brackets, as in "two": ["prices.axioms"].',
            '6:29 a.axioms is already listed for one. A document of axioms is about one ontology.']);
        // Elsewhere the file is missing.
        const spelling = ['darwin', 'win32'].includes(process.platform) ? /^1:23 The file is called a\.axioms\. / : /^1:23 There is no file A\.axioms /;
        expect(problems('{ "axioms": { "one": ["A.axioms"] } }', files)).toEqual([expect.stringMatching(spelling)]);
        expect(problems('{ "axioms": ["a.axioms"] }')).toEqual(['1:3 "axioms" gives the files of each ontology, as in { "axioms": { "shop": ["prices.axioms"] } }.']);
        expect(problems('{ "axioms": ')).toEqual(['1:1 The axioms listed in tonto.json cannot be read, so each document is checked on its own.']);
        expect(problems('{ "locations": {} }')).toEqual([]);
        expect(problems('[]')).toEqual([]);
    });

    test('are written without a change to the other settings', () => {
        const text = '{\n    "locations": {\n        "https://example.org/a.tonto": "a.tonto"\n    }\n}\n';
        const listed = withSelection(text, 'fleet', ['a.axioms', 'b.axioms']);
        expect(JSON.parse(listed)).toEqual({ ...JSON.parse(text), axioms: { fleet: ['a.axioms', 'b.axioms'] } });
        expect(listed).toContain('\n    "axioms"');
        expect(withSelection(listed, 'fleet', [])).toBe(text);
        expect(withSelection(undefined, 'fleet', ['a.axioms'])).toBe('{\n  "axioms": {\n    "fleet": [\n      "a.axioms"\n    ]\n  }\n}\n');
        expect(() => withSelection('{', 'fleet', [])).toThrow('Repair tonto.json first.');
    });

    test('that cannot be used are an error of the folder that has them', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'tonto.json': settings({ fleet: ['gone.axioms'] }) });
        expect(await said(root)).toEqual(['tonto.json:4:7-8 error publication-configuration']);
        expect(await said(root, 'fleet.tonto')).toEqual([]);
    });

    test('are missed only where there are axioms or states', async () => {
        const broken = { 'fleet.tonto': fleet, 'tonto.json': '{' }, reported = 'fleet.tonto:1:10-15 error publication-configuration';
        expect(await said(folder(broken))).toEqual([reported]);
        expect(await said(folder({ ...broken, 'S.state': 'state S of fleet {}' }))).toEqual([
            reported, 'S.state:1:1-6 error invalid-ontology', 'tonto.json:1:1-2 error publication-configuration']);
    });
});

describe('the hosts of the check', () => {
    async function tonto(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
        const out: string[] = [], err: string[] = [], [writeOut, writeErr] = [process.stdout.write, process.stderr.write];
        process.stdout.write = chunk => { out.push(String(chunk)); return true; };
        process.stderr.write = chunk => { err.push(String(chunk)); return true; };
        try {
            return { code: await run(argv), out: out.join(''), err: err.join('') };
        } finally {
            [process.stdout.write, process.stderr.write] = [writeOut, writeErr];
        }
    }

    test('tonto check counts the files and fails for an error in an axiom', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'rules.axioms': 'axioms rules of fleet\ninvariant: some Missing.instances' });
        const { code, out } = await tonto('check', root);
        expect(code).toBe(1);
        expect(out).toMatch(/rules\.axioms:2:17 {2}error {7}navigation-end-unresolved/);
        expect(out).toContain('2 files: 1 error');
        const only = await tonto('check', join(root, 'rules.axioms'), '--json');
        expect(JSON.parse(only.out)).toMatchObject({ diagnostics: [{ line: 2, code: 'navigation-end-unresolved', fixes: [] }], summary: { files: 1, error: 1 } });
        const fixed = await tonto('check', root, '--fix');
        expect([fixed.code, readFileSync(join(root, 'rules.axioms'), 'utf8')]).toEqual([1, 'axioms rules of fleet\ninvariant: some Missing.instances']);
        expect(await tonto('check', folder({ 'notes.md': '' }))).toEqual({ code: 1, out: '', err: 'no .tonto, .axioms or .state files found\n' });
    });

    test('tonto evaluate uses the listed axioms unless it is given others', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'tonto.json': settings({ fleet: ['rules.axioms'] }), 'none.axioms': '',
            'rules.axioms': 'axioms rules of fleet\ninvariant busy: some Bicycle.instances', 'Empty.state': 'state Empty of fleet {}' });
        const args = ['evaluate', join(root, 'fleet.tonto'), join(root, 'Empty.state')];
        expect(await tonto(...args)).toMatchObject({ code: 1, err: expect.stringContaining('rules.axioms:2:1 [invariant-violated]') });
        expect(await tonto(...args, '--axioms=' + join(root, 'none.axioms'))).toMatchObject({ code: 0, out: 'State valid.\n' });
        // Without the missing file, the state would pass for valid.
        writeFileSync(join(root, 'tonto.json'), settings({ fleet: ['gone.axioms'] }));
        expect(await tonto(...args)).toMatchObject({ code: 1, out: '', err: expect.stringMatching(/tonto\.json:4:7 \[publication-configuration] There is no file gone\.axioms/) });
        expect(JSON.parse((await tonto(...args, '--json')).out)).toMatchObject({ diagnostics: [{ code: 'publication-configuration', line: 4 }] });
        // The same goes for a text that is not saved.
        expect((await new TontoSession({ workspace: root }).validateText('state Later of fleet {}')).map(d => [within(root, d.file), d.code])).toEqual([['tonto.json', 'publication-configuration']]);
    });

    test('tonto evaluate finds the axioms of an ontology by any name that a header can have', async () => {
        for (const name of ['bike-fleet', 'förråd']) {
            const root = folder({ 'model.tonto': `// ontology other\nontology ${name}\nkind Bicycle`, 'tonto.json': settings({ [name]: ['rules.axioms'] }),
                'rules.axioms': `axioms rules of ${name}\ninvariant busy: some Bicycle.instances`, 'Empty.state': `state Empty of ${name} {}` });
            expect(await tonto('evaluate', join(root, 'model.tonto'), join(root, 'Empty.state'))).toMatchObject({ code: 1, err: expect.stringContaining('[invariant-violated]') });
        }
    });

    test('the hook of Claude Code reads axioms and states', async () => {
        const root = folder({ 'fleet.tonto': fleet, 'rules.axioms': 'axioms rules of fleet\ninvariant: some Missing.instances', 'Empty.state': 'state Empty of fleet {}' });
        const edited = (name: string) => claudeHookAnswer({ tool_name: 'Edit', tool_input: { file_path: join(root, name) }, cwd: root }, root);
        expect(await edited('rules.axioms')).toMatchObject({ decision: 'block', reason: expect.stringMatching(/^rules\.axioms has 1 error after this edit:\n2:17/) });
        expect(await edited('Empty.state')).toBeUndefined();
        expect(existsSync(join(root, 'tonto.json'))).toBe(false);
    });
});
