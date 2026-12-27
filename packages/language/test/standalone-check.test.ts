import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession, withSelection } from '../src/api.js';
import { claudeHookAnswer } from '../src/agent-hook.js';
import { run } from '../src/cli/index.js';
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
const listedFleet = (...names: string[]) => withSelection(fleet, 'fleet', names);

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

    test('evaluates every state, and takes what one violates for an error unless it says so', async () => {
        const state = (name: string, serial: string, expected: string) => `state ${name} of fleet {\n    individual Red instanceOf Bicycle { serial = "A1" }\n`
            + `    individual Blue instanceOf Bicycle { serial = "${serial}" }\n    ${expected}\n}`;
        const root = folder({
            'fleet.tonto': listedFleet('rules'),
            'rules.axioms': 'axioms rules of fleet\ncontext Bicycle { invariant: unique serial invariant numbered: serial != "" }',
            'silent.state': state('Silent', 'A1', ''),
            'good.state': state('Good', 'B2', 'expect: #Bicycle.instances = 2'),
            'bad.state': state('Bad', 'A1', 'expect: #Bicycle.instances = 2'),
            'example.state': state('Example', 'A1', 'expect violation of "unique serial"'),
            'outdated.state': state('Outdated', 'B2', 'expect violation of numbered')
        });
        expect(await said(root)).toEqual(['bad.state:1:7-10 error invariant-violated', 'outdated.state:4:25-33 error expected-violation-absent',
            'silent.state:1:7-13 error invariant-violated']);
    });

    test('offers to expect all that a state violates, which leaves nothing to report', async () => {
        const root = folder({
            'fleet.tonto': listedFleet('rules'),
            'rules.axioms': 'axioms rules of fleet\ncontext Bicycle { invariant: unique serial invariant: serial != "" invariant short: serial != "A1" }',
            'one.state': 'state One of fleet {\n    individual Red instanceOf Bicycle { serial = "A1" }\n}',
            'all.state': 'state All of fleet {\n    individual Red instanceOf Bicycle { serial = "" }\n    individual Blue instanceOf Bicycle { serial = "" }\n    individual Green instanceOf Bicycle { serial = "A1" }\n}'
        });
        const session = new TontoSession({ workspace: root }), found = (await session.validateFiles([root])).filter(d => d.file.endsWith('.state'));
        expect(found.map(d => [relative(root, d.file), d.severity, d.code, d.fixes.map(f => f.title)])).toEqual([
            ...Array.from({ length: 4 }, () => ['all.state', 'error', 'invariant-violated', ['Write "expect violation of …" with all 3 that this state violates']]),
            ['one.state', 'error', 'invariant-violated', ['Write "expect violation of Bicycle.short"']]
        ]);
        await new TontoSession({ workspace: root }).fixFiles([root], new Set(['invariant-violated']));
        expect(await said(root)).toEqual([]);
        expect(readFileSync(join(root, 'all.state'), 'utf8').split('\n').filter(line => line.includes('expect'))).toHaveLength(1);
    });

    test('offers this to a state that expects something else, unless that would leave another error', async () => {
        const state = (name: string, ...expected: string[]) => ({ [`${name}.state`]: `state ${name} of fleet {\n    individual Red instanceOf Bicycle { serial = "A1" }\n${expected.map(line => `    ${line}\n`).join('')}}` });
        const root = folder({
            'fleet.tonto': listedFleet('rules'),
            'rules.axioms': 'axioms rules of fleet\ncontext Bicycle { invariant short: serial != "A1" invariant long: serial != "" invariant other: serial != "A1" }',
            ...state('Absent', 'expect violation of short, long'), ...state('False', 'expect: no Bicycle.instances'),
            ...state('Partial', 'expect violation of short'), ...state('True', 'expect: some Bicycle.instances')
        });
        const session = new TontoSession({ workspace: root }), found = (await session.validateFiles([root])).filter(d => d.file.endsWith('.state'));
        expect([...new Set(found.map(d => `${relative(root, d.file)} ${d.severity} ${d.code}: ${d.fixes.map(f => f.title)}`))]).toEqual([
            'Absent.state error invariant-violated: ', 'False.state error invariant-violated: ',
            'Partial.state error invariant-violated: Write "expect violation of Bicycle.other"',
            'True.state error invariant-violated: Write "expect violation of Bicycle.short, Bicycle.other"'
        ]);
        await new TontoSession({ workspace: root }).fixFiles([root], new Set(['invariant-violated']));
        expect([...new Set((await said(root)).map(d => d.split(':')[0]))]).toEqual(['Absent.state', 'False.state']);
    });

    test('checks a document on its own unless the ontology lists it', async () => {
        const files = {
            'fleet.tonto': fleet,
            'people.axioms': 'axioms people of fleet\nindividual Ana instanceOf Person',
            'rides.axioms': 'axioms rides of fleet\nAna.bicycles = {}',
            'Monday.state': 'state Monday of fleet { individual B1 instanceOf Bicycle { rider = Ana } }'
        };
        expect(await said(folder(files))).toEqual(['Monday.state:1:68-71 error unresolved-reference', 'rides.axioms:2:1-4 error unresolved-reference']);
        const listed = folder({ ...files, 'fleet.tonto': listedFleet('people', 'rides') });
        // Now they are read together, and one of them says that Ana has no bicycle.
        expect(await said(listed)).toEqual(['Monday.state:1:7-13 error exact-set-mismatch']);
        expect(await said(listed, 'rides.axioms')).toEqual([]);
        expect(await said(listed, 'Monday.state')).toEqual(['Monday.state:1:7-13 error exact-set-mismatch']);
    });

    test('reads a listed document without a header, and a draft beside a finished set', async () => {
        const root = folder({
            'fleet.tonto': listedFleet('rules'),
            'rules.axioms': 'invariant one: some Person.instances',
            'draft.axioms': 'axioms draft of fleet\ninvariant one: some Bicycle.instances',
            'lost.axioms': 'invariant: some Person.instances'
        });
        expect(await said(root)).toEqual(['lost.axioms:1:1-10 error axioms-without-ontology']);
    });

    test('evaluates a state without individuals', async () => {
        const root = folder({ 'fleet.tonto': listedFleet('rules'),
            'rules.axioms': 'axioms rules of fleet\ninvariant busy: some Bicycle.instances', 'Empty.state': 'state Empty of fleet {}' });
        expect(await said(root)).toEqual(['Empty.state:1:7-12 error invariant-violated']);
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
            'two/tonto.json': '{}', 'two/fleet.tonto': withSelection(two.tonto, 'fleet', ['rules']), 'two/rules.axioms': two.axioms });
        expect(await said(root)).toEqual([]);
    });

    test('checks a text as the document that it is a version of', async () => {
        const root = folder({ 'fleet.tonto': listedFleet('people', 'rides'),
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
        // An ontology is checked with the axioms that it lists, and a draft of it can take a repair that they ask for.
        const listing = files['fleet.tonto'].replace('fleet', 'fleet axioms rules');
        writeFileSync(join(root, 'fleet.tonto'), listing);
        const drafted = await session.validateText(listing);
        expect(drafted.map(d => [within(root, d.file), d.code])).toEqual([['rules.axioms', code]]);
        expect(await session.applyFix(listing, code, reaching.title)).toEqual({ applied: reaching.title, text: listing.replace('[0..1]', '[1]'), left: [] });
    });

    test('completes a draft at a position, with the axioms that are listed for its ontology', async () => {
        const root = folder({ 'fleet.tonto': listedFleet('people'), 'people.axioms': 'axioms people of fleet\nindividual Ana instanceOf Person' });
        const session = new TontoSession({ workspace: root });
        const at = async (text: string) => {
            const before = text.slice(0, text.indexOf('§')).split('\n');
            return (await session.completionsAt(text.replace('§', ''), before.length - 1, before.at(-1)!.length)).map(({ label, kind }) => `${label} (${kind})`);
        };
        expect(await at('axioms more of fleet\ncontext §')).toEqual(['Person (class)', 'Bicycle (class)']);
        expect(await at('axioms more of fleet\ncontext Per§')).toEqual(['Person (class)']);
        expect(await at('state S of fleet {\n    individual Red instanceOf Bicycle { rider = §')).toEqual(['Ana (individual)', 'individual (keyword)', 'Red (individual)']);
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
        const real = folder({ 'ws/fleet.tonto': listedFleet('rules'), 'ws/rules.axioms': 'individual Ana instanceOf Person', 'ws/tonto.json': '{}',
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
        writeFileSync(join(root, 'inner', 'fleet.tonto'), listedFleet('a'));
        expect(await codes()).toEqual([]);
    });
});

describe('the axioms of an ontology header', () => {
    test('edits both forms without touching the body or bundles', () => {
        for (const text of [fleet, 'ontology fleet bundles\n    core from <core.tonto>\n']) {
            const listed = withSelection(text, 'fleet', ['a.axioms', 'b.axioms']);
            expect(listed).toContain('axioms a, b');
            expect(withSelection(listed, 'fleet', [])).toBe(text);
        }
        expect(() => listedFleet('a/b.axioms')).toThrow();
    });

    test('reports missing or repeated companions and checks listed files with their ontology', async () => {
        const root = folder({ 'fleet.tonto': listedFleet('a', 'a', 'b'), 'a.axioms': 'invariant: some Missing.instances' });
        expect(await said(root, 'fleet.tonto')).toEqual(['a.axioms:1:17-24 error navigation-end-unresolved',
            'fleet.tonto:1:26-27 error publication-configuration', 'fleet.tonto:1:29-30 error publication-configuration']);
    });

    test('the selection survives a split and applies when checking a package', async () => {
        const root = folder({ 'fleet.tonto': listedFleet('rules'), 'rules.axioms': 'axioms rules of fleet\ninvariant: some Person.instances' });
        const session = new TontoSession({ workspace: root });
        await session.splitOntologyFile(join(root, 'fleet.tonto'));
        expect(readFileSync(join(root, 'fleet.tonto'), 'utf8')).toContain('axioms rules');
        expect(await said(root)).toEqual([]);
        writeFileSync(join(root, 'rules.axioms'), 'invariant: some Missing.instances');
        expect(await said(root, 'core.tonto')).toEqual(['rules.axioms:1:17-24 error navigation-end-unresolved']);
    });

    test('a draft header is checked beside its saved companions', async () => {
        const root = folder({ 'fleet.tonto': fleet });
        const session = new TontoSession({ workspace: root });
        expect(await session.validateText(listedFleet('missing'))).toMatchObject([{ file: 'draft', code: 'publication-configuration' }]);
    });

    test('an import alone requires the complete theory', async () => {
        const root = folder({ 'fleet.tonto': listedFleet('missing'), 'shop.tonto': 'ontology shop\nimport fleet from <fleet.tonto>\nkind Shop' });
        expect(await said(root, 'shop.tonto')).toContain('shop.tonto:1:1-9 error imported-axioms-invalid');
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

    test('tonto check says how many conjectures no prover has checked', async () => {
        const root = folder({
            'log.tonto': 'ontology log axioms open, more\nkind Entry\nkind conjecture { size: number }', 'plain/fleet.tonto': fleet,
            'open.axioms': 'axioms open of log\nconjecture: some Entry.instances\ncontext conjecture {\n    conjecture small: size < 9\n    invariant: size > 0\n}',
            'more.axioms': 'axioms more of log\n// conjecture: no Entry.instances\nconjecture one: one Entry.instances'
        });
        expect(await tonto('check', root)).toMatchObject({ code: 0, out: expect.stringMatching(/^4 files: .*\n3 conjectures, not checked by a prover\n$/m) });
        // The ontology brings its axioms along.
        expect(JSON.parse((await tonto('check', join(root, 'log.tonto'), '--json')).out).summary).toMatchObject({ files: 1, unprovedConjectures: 3 });
        expect((await tonto('check', join(root, 'plain'))).out).not.toContain('conjecture');
    });

    test('tonto evaluate uses the listed axioms unless it is given others', async () => {
        const root = folder({ 'fleet.tonto': listedFleet('rules'), 'none.axioms': '',
            'rules.axioms': 'axioms rules of fleet\ninvariant busy: some Bicycle.instances', 'Empty.state': 'state Empty of fleet {}' });
        const args = ['evaluate', join(root, 'fleet.tonto'), join(root, 'Empty.state')];
        expect(await tonto(...args)).toMatchObject({ code: 1, err: expect.stringContaining('rules.axioms:2:1 [invariant-violated]') });
        expect(await tonto(...args, '--axioms=' + join(root, 'none.axioms'))).toMatchObject({ code: 0, out: 'State valid.\n' });
        // Without the missing file, the state would pass for valid.
        writeFileSync(join(root, 'fleet.tonto'), listedFleet('gone'));
        expect(await tonto(...args)).toMatchObject({ code: 1, out: '', err: expect.stringMatching(/fleet\.tonto:1:23 \[publication-configuration] There is no file gone\.axioms/) });
        expect(JSON.parse((await tonto(...args, '--json')).out)).toMatchObject({ diagnostics: [{ code: 'publication-configuration', line: 1 }] });
        // The same goes for a text that is not saved.
        expect((await new TontoSession({ workspace: root }).validateText('state Later of fleet {}')).map(d => [within(root, d.file), d.code])).toEqual([['fleet.tonto', 'publication-configuration']]);
    });

    test('tonto evaluate finds the axioms of an ontology by any name that a header can have', async () => {
        for (const name of ['bike-fleet', 'förråd']) {
            const root = folder({ 'model.tonto': `// ontology other\nontology ${name} axioms rules\nkind Bicycle`,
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
