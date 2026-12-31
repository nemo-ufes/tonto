import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { TOOLS, ToolError, VSCODE_CAPABILITIES, runTool, vscodeToolContributions } from '../src/tools.js';
import type { ToolHost } from '../src/tools.js';
import { canonicalPath } from '../src/utils/paths.js';

/** A host as the MCP server is one: files named relative to a workspace, none by default. */
function hostFor(workspace?: string): ToolHost {
    const session = new TontoSession({ workspace });
    return {
        antiPatterns: false,
        version: '0.1.73',
        files(paths) {
            if (!paths) throw new ToolError('Give either source or paths.');
            return paths.map(path => resolve(workspace ?? '.', path));
        },
        session: () => session,
        sessionWith: options => new TontoSession({ workspace, ...options }),
        workspaceRoot() {
            if (!workspace) throw new ToolError('No workspace.');
            return workspace;
        },
        display: file => workspace ? relative(workspace, file) : file
    };
}

describe('the tools agents call, defined once for every host', () => {
    test('are what VS Code declares: npm run tools:sync in packages/extension writes them', () => {
        const manifest = JSON.parse(readFileSync(new URL('../../extension/package.json', import.meta.url), 'utf8'));
        expect(manifest.contributes.languageModelTools).toEqual(vscodeToolContributions(VSCODE_CAPABILITIES));
    });

    test('say first when to use them, and fit in a small part of an agent\'s context', () => {
        expect(new Set(TOOLS.map(tool => tool.name)).size).toBe(TOOLS.length);
        for (const tool of TOOLS) {
            expect(tool.description(VSCODE_CAPABILITIES), tool.name).toMatch(/^(Use|Read|Run)\b/);
            expect(tool.description(VSCODE_CAPABILITIES).length, tool.name).toBeLessThan(600);
        }
        const declared = JSON.stringify(TOOLS.map(tool => ({ name: tool.name, description: tool.description(VSCODE_CAPABILITIES), input: tool.input })));
        // Raised from 12,000 for tonto_owl, the plain OWL export, whose input
        // is tonto_gufo's: its description says only how it differs. Again
        // from 13,500 for tonto_evaluate, a question no other tool answers, and
        // from 14,300 for tonto_translate, which is one tool for every language,
        // from 16,000 for tonto_prove, which says what holds in every state,
        // from 17,000 for tonto_examples, which shows what the axioms allow, and
        // from 18,000 for the name of a state, of which a file can have several,
        // and from 18,200 for tonto_explore, which browses distinct states.
        expect(declared.length).toBeLessThan(19_600);
    });

    test('are the ones that the documents count and list', () => {
        const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
        const [agents, page, others] = [read('AGENTS.md'), read('packages/documentation/content/tools/agents.mdx'),
            [read('docs/editor-and-tooling.md'), read('packages/documentation/content/index.mdx')]];
        const count = `twenty-${['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][TOOLS.length - 20]}`;
        for (const text of [agents, page, ...others]) expect(text.toLowerCase()).toContain(count);
        for (const text of [agents, page]) {
            expect([...text.matchAll(/^\| `(tonto_\w+)` \|/gm)].map(match => match[1]).sort()).toEqual(TOOLS.map(tool => tool.name).sort());
        }
    });

    test('an empty folder cannot establish a valid saved model', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'tonto-empty-'));
        const result = await runTool('tonto_validate', { paths: ['.'] }, hostFor(folder));
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining('No .tonto, .axioms or .state files') });
    });

    test('axioms and states are validated and formatted like a model', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'tonto-axioms-')), rules = 'axioms rules of shop\ninvariant: some Missing.instances\n';
        writeFileSync(join(folder, 'shop.tonto'), 'ontology shop\nkind Person\n');
        writeFileSync(join(folder, 'rules.axioms'), rules);
        const saved = await runTool('tonto_validate', { paths: ['rules.axioms'] }, hostFor(folder));
        expect(saved.text).toMatch(/rules\.axioms:2:17 {2}error {2}navigation-end-unresolved/);
        expect((await runTool('tonto_validate', { source: rules }, hostFor(folder))).text).toMatch(/^2:17 {2}error {2}navigation-end-unresolved/);
        expect((await runTool('tonto_format', { source: 'state Now of shop{}' }, hostFor(folder))).data).toEqual({ text: 'state Now of shop {}\n' });
    });

    describe('evaluate a state', () => {
        const shop = {
            'shop.tonto': 'ontology shop axioms rules\nkind Person {\n    age: number [0..1]\n}\nrole Customer specializes Person\nrelator Purchase {\n    price: number\n'
                + '    @mediation (purchases) [1..*] -- [1] (const buyer) Customer\n    @mediation [*] -- [1] (const seller) Person\n}\n',
            'rules.axioms': 'axioms rules of shop\ndefinition: Customer iff some purchases\ncontext Purchase {\n    invariant notFree: price > 0\n}\n',
            'good.state': 'state Good of shop {\n    individual Ana instanceOf Person\n    individual Bo instanceOf Person\n'
                + '    individual P1 instanceOf Purchase { buyer = Ana seller = Bo price = 5 }\n}\n',
            'tonto.json': '{}'
        };
        const wrong = shop['good.state'].replace('price = 5', 'price = 0');
        function workspace(changes: Partial<Record<keyof typeof shop | 'other.axioms', string | undefined>> = {}): string {
            const folder = realpathSync(mkdtempSync(join(tmpdir(), 'tonto-evaluate-')));
            for (const [name, text] of Object.entries({ ...shop, ...changes })) if (text !== undefined) writeFileSync(join(folder, name), text);
            return folder;
        }

        test('with the axioms that the ontology lists, and answer queries about it', async () => {
            const host = hostFor(workspace()), queries = ['Customer.instances', 'Customer(Bo)', 'Bo.age > 17'];
            const saved = await runTool('tonto_evaluate', { path: 'good.state', queries }, host);
            expect(saved.text).toMatch(/^The state is valid\. It was evaluated with rules\.axioms\.\n\nCustomer\.instances = \{Ana\}\nCustomer\(Bo\) = false\nBo\.age > 17 = false\n\nquery 3:1:8 {2}warning {2}operand-may-be-absent\n/);
            expect(saved.isError).toBeUndefined();
            expect(saved.data).toMatchObject({ valid: true, axioms: ['rules.axioms'], answers: [{ query: 'Customer.instances', result: '{Ana}' }, {}, {}],
                diagnostics: [{ file: 'query 3', line: 1, code: 'operand-may-be-absent' }] });
            expect((await runTool('tonto_evaluate', { source: shop['good.state'], queries }, host)).text).toBe(saved.text);
            expect((await runTool('tonto_evaluate', { path: 'good.state' }, host)).text).toBe('The state is valid. It was evaluated with rules.axioms.');
        });

        test('and say what it violates, where that is written', async () => {
            const host = hostFor(workspace());
            const broken = await runTool('tonto_evaluate', { source: wrong, queries: ['Customer.instances'] }, host);
            expect(broken.text).toMatch(/^1 error, so no query is answered\.\n\nrules\.axioms:4:5 {2}error {2}invariant-violated\n.*P1/);
            expect(broken).toMatchObject({ data: { valid: false, answers: [] } });
            expect(broken.isError).toBeUndefined();
            const misspelled = await runTool('tonto_evaluate', { source: shop['good.state'].replace('Purchase', 'Purchse') }, host);
            expect(misspelled.text).toMatch(/^1 error\.\n\n4:30 {2}error {2}unresolved-reference/);
            expect((await runTool('tonto_evaluate', { path: 'good.state', queries: ['Ana.purchases', 'Ana.'] }, host)).text)
                .toMatch(/^1 error, so no query is answered\.\n\nquery 2:1:5 {2}error {2}syntax-error/);
        });

        test('and whether it gives what it expects', async () => {
            const host = hostFor(workspace());
            const expecting = (state: string, ...lines: string[]) => state.replace(/}\n$/, lines.map(line => `    ${line}\n`).join('') + '}\n');
            const good = await runTool('tonto_evaluate', { source: expecting(shop['good.state'], 'expect: Customer.instances = {Ana}', 'expect: no Bo.age') }, host);
            expect(good.text).toBe('The state is valid. Its 2 expectations hold. It was evaluated with rules.axioms.');
            const invalid = await runTool('tonto_evaluate', { source: expecting(wrong, 'expect violation of notFree') }, host);
            expect(invalid.text).toMatch(/^The state is invalid, as it expects to be\. It was evaluated with rules\.axioms\.\n\nExpected:\nrules\.axioms:4:5 {2}information {2}invariant-violated\n/);
            expect(invalid.data).toMatchObject({ valid: false, asExpected: true, diagnostics: [] });
            const failing = await runTool('tonto_validate', { source: expecting(shop['good.state'], 'expect: Customer(Bo)') }, host);
            expect(failing.text).toMatch(/^5:5 {2}error {2}expectation-failed\n/);
        });

        test('with other axioms, or none', async () => {
            const folder = workspace({ 'other.axioms': 'axioms other of shop\ncontext Purchase { invariant: price = 0 }' }), host = hostFor(folder);
            expect((await runTool('tonto_evaluate', { path: 'good.state', axioms: ['other.axioms'] }, host)).text).toContain('other.axioms:2:20  error  invariant-violated');
            expect((await runTool('tonto_evaluate', { source: wrong, axioms: ['other.axioms'] }, host)).text).toBe('The state is valid. It was evaluated with other.axioms.');
            expect((await runTool('tonto_evaluate', { source: wrong, axioms: [] }, host)).text).toBe('The state is valid. It was evaluated without axioms.');
            expect((await runTool('tonto_evaluate', { source: wrong }, hostFor(workspace({ 'shop.tonto': shop['shop.tonto'].replace(' axioms rules', '') })))).text)
                .toBe('The state is valid. It was evaluated without axioms, since its ontology lists none.');
        });

        test('only when each listed file can be read', async () => {
            const host = hostFor(workspace({ 'shop.tonto': shop['shop.tonto'].replace('axioms rules', 'axioms rules, lost') }));
            expect((await runTool('tonto_evaluate', { path: 'good.state', queries: ['Customer.instances'] }, host)).text)
                .toMatch(/^1 error, so no query is answered\.\n\nshop\.tonto:1:29 {2}error {2}publication-configuration\n.*lost\.axioms/);
            expect((await runTool('tonto_evaluate', { path: 'good.state', axioms: ['rules.axioms'] }, host)).data).toMatchObject({ valid: true });
        });

        test('as the files are at that moment', async () => {
            const folder = workspace(), host = hostFor(folder), valid = async () => (await runTool('tonto_evaluate', { path: 'good.state' }, host)).data?.valid;
            expect(await valid()).toBe(true);
            writeFileSync(join(folder, 'rules.axioms'), shop['rules.axioms'].replace('> 0', '< 0'));
            expect(await valid()).toBe(false);
            writeFileSync(join(folder, 'rules.axioms'), shop['rules.axioms']);
            writeFileSync(join(folder, 'shop.tonto'), shop['shop.tonto'].replace('role Customer', 'role Client'));
            expect(await valid()).toBe(false);
        });

        test('of an ontology that is only held', async () => {
            const host = hostFor();
            await runTool('tonto_hold', { name: 'shop.tonto', source: shop['shop.tonto'] }, host);
            expect((await runTool('tonto_evaluate', { source: shop['good.state'], queries: ['#Purchase.instances'] }, host)).text).toContain('#Purchase.instances = 1');
        });

        test('and nothing else', async () => {
            const host = hostFor(workspace()), refused = async (input: Record<string, unknown>) => {
                const { isError, text } = await runTool('tonto_evaluate', input, host);
                expect(isError).toBe(true);
                return text;
            };
            expect(await refused({})).toBe('Give a state as source, or the path of a .state file.');
            expect(await refused({ source: shop['good.state'], path: 'good.state' })).toBe('Give either source or path, not both.');
            expect(await refused({ path: 'rules.axioms' })).toBe('Give the path of one .state file, not rules.axioms. Other files are checked by tonto_validate.');
            expect(await refused({ path: '.' })).toContain('not a folder');
            expect(await refused({ path: 'good.state', axioms: ['shop.tonto'] })).toBe('Give .axioms files as axioms, not shop.tonto.');
            expect(await refused({ source: shop['rules.axioms'] })).toBe('Begin the state with "state <name> of <ontology> {".');
            expect(await refused({ path: 'good.state', queries: 'Ana' })).toBe('"queries" must be a list of strings.');
        });
    });

    test('answer in compact text, with the whole structure as data', async () => {
        const validated = await runTool('tonto_validate', { source: 'ontology shop\nkind Person\nkind Student specializes Person\n' }, hostFor());
        expect(validated.text).toMatch(/^3:\d+ {2}error {2}stereotype-cannot-specialize\n {4}.*\n {4}repairs: Change "Student" to subkind/);
        expect(validated.text.length).toBeLessThan(800);
        expect(JSON.stringify(validated.data)).toContain('"changes"');
    });

    test('agent guidance uses snapshot as a tool parameter for both formats', async () => {
        const template = readFileSync(new URL('../../extension/templates/agent-instructions.md', import.meta.url), 'utf8');
        expect(template).not.toContain('@snapshot');
        expect(template).toContain('snapshot: true');
        for (const tool of ['tonto_gufo', 'tonto_owl']) {
            const result = await runTool(tool, { source: 'ontology people\nkind Person', snapshot: true }, hostFor());
            expect(result.data?.files).toHaveLength(3);
        }
    });

    test('the diagnostic comparison and the model comparison travel together', async () => {
        const before = 'ontology vehicles\nkind Bicycle\nkind Wheel\n@componenthood relation Bicycle [1] <>-- [2] Wheel';
        const result = await runTool('tonto_diff', { before, after: before.replace('[2]', '[3]') }, hostFor());
        expect(result.text).toContain('target multiplicity  [2] → [3]');
        expect(result.data).toMatchObject({ introduced: [], resolved: [], left: [], changes: [{ before: '[2]', after: '[3]' }] });
    });

    test('do not return a partial AST as structured data when the source has errors', async () => {
        const result = await runTool('tonto_ast', { source: 'package p\nkind' }, hostFor());
        expect(result.isError).toBe(true);
        expect(result.text).toContain('partial tree is not returned as a model');
        expect(result.data).toHaveProperty('diagnostics');
        expect(result.data).not.toHaveProperty('ast');
    });

    test('say what is wrong with a call rather than failing', async () => {
        const host = hostFor();
        expect(await runTool('tonto_validate', { source: 'ontology a', paths: ['a.tonto'] }, host)).toMatchObject({ isError: true, text: expect.stringContaining('not both') });
        expect(await runTool('tonto_validate', {}, host)).toMatchObject({ isError: true, text: 'Give either source or paths.' });
        expect(await runTool('tonto_gufo', { source: 'ontology a', write: true }, host)).toMatchObject({ isError: true, text: expect.stringContaining('saved files') });
        expect(await runTool('tonto_rules', { code: 'no-such-rule' }, host)).toMatchObject({ isError: true });
        expect(await runTool('tonto_apply', { source: 'ontology a' }, host)).toMatchObject({ isError: true, text: '"code" is required.' });
        expect(await runTool('tonto_nothing', {}, host)).toMatchObject({ isError: true });
        // Axioms and states are no model, and an empty one would be the wrong answer about them.
        for (const tool of ['tonto_digest', 'tonto_ast', 'tonto_gufo', 'tonto_owl']) {
            expect(await runTool(tool, { source: 'state S of a {}' }, host)).toEqual({ isError: true, text: 'This tool reads a model, and the source is a state. Use tonto_validate or tonto_evaluate for it.' });
            expect(await runTool(tool, { source: 'axioms rules of a' }, host)).toMatchObject({ isError: true, text: expect.stringContaining('a document of axioms') });
        }
        expect(await runTool('tonto_gufo', { source: '' }, host)).toMatchObject({ text: expect.stringContaining('Nothing to export') });
    });

    test('write an export beside its ontology file, and list the workspace\'s ontologies', async () => {
        const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'tonto-tools-')));
        mkdirSync(join(workspace, 'parts'));
        writeFileSync(join(workspace, 'shop.tonto'), '/// @namespace https://example.org/shop#\nontology shop bundles\n    core from <parts/core.tonto>\n');
        writeFileSync(join(workspace, 'parts', 'core.tonto'), 'package core in shop\nkind Person\n');
        const host = hostFor(workspace);
        expect((await runTool('tonto_ontologies', {}, host)).text).toBe('shop  shop.tonto  https://example.org/shop#');
        const written = await runTool('tonto_gufo', { paths: ['parts/core.tonto'], write: true }, host);
        expect(written.text).toMatch(/^Wrote 1 file:\n- shop\.ttl/);
        expect(readFileSync(join(workspace, 'shop.ttl'), 'utf8')).toContain('<https://example.org/shop> a owl:Ontology');
        // The plain OWL export, beside it rather than over it.
        const plain = await runTool('tonto_owl', { paths: ['shop.tonto'], write: true }, host);
        expect(plain.text).toMatch(/^Wrote 1 file:\n- shop\.owl\.ttl/);
        expect(plain.text).toContain('owl-no-ufo-semantics');
        const turtle = readFileSync(join(workspace, 'shop.owl.ttl'), 'utf8');
        expect(turtle).toContain('<https://example.org/shop> a owl:Ontology');
        expect(turtle).not.toContain('gufo');
        expect(readFileSync(join(workspace, 'shop.ttl'), 'utf8')).toContain('owl:imports <http://purl.org/nemo/gufo#>');
        expect(TOOLS.find(tool => tool.name === 'tonto_owl')!.input.properties).not.toHaveProperty('directSpecializations');
    });

    test('ask the host for the files of the model where only those can be exported', async () => {
        const asked: unknown[] = [];
        const host: ToolHost = { ...hostFor(), files(paths, only) { asked.push([paths, only]); throw new ToolError('No files.'); } };
        for (const tool of ['tonto_gufo', 'tonto_owl', 'tonto_validate']) await runTool(tool, {}, host);
        expect(asked).toEqual([[undefined, 'models'], [undefined, 'models'], [undefined, undefined]]);
    });

    test('validation says how many conjectures no prover has checked', async () => {
        const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'tonto-tool-conjectures-'))), host = hostFor(workspace);
        const axioms = 'axioms rules of shop\nconjecture: some Person.instances\ncontext Person { conjecture named: some self }';
        writeFileSync(join(workspace, 'shop.tonto'), 'ontology shop axioms rules\nkind Person');
        writeFileSync(join(workspace, 'rules.axioms'), axioms);
        const count = '2 conjectures, not checked by a prover. tonto_prove asks one.';
        expect(await runTool('tonto_validate', { paths: ['.'] }, host)).toMatchObject({ text: expect.stringMatching(count), data: { unprovedConjectures: 2 } });
        expect(await runTool('tonto_validate', { source: axioms }, host)).toMatchObject({ text: expect.stringMatching(count), data: { unprovedConjectures: 2 } });
        expect((await runTool('tonto_validate', { paths: ['shop.tonto'] }, hostFor(workspace))).data).toMatchObject({ unprovedConjectures: 2 });
        for (const [more, said] of [['independence: true', '2 conjectures and 1 independence claim, not checked by a prover. tonto_prove asks one.'], ['independence a: true independence b: true', '2 conjectures and 2 independence claims, not']]) {
            expect(await runTool('tonto_validate', { source: `${axioms}\n${more}` }, host)).toMatchObject({ text: expect.stringContaining(said), data: { unprovedConjectures: 2, unprovedIndependences: more.split('true').length - 1 } });
        }
        expect(await runTool('tonto_validate', { source: 'ontology shop\nkind Person' }, host)).toMatchObject({ text: expect.not.stringContaining('conjecture'), data: { unprovedConjectures: 0 } });
    });

    test('an export that is written returns no second copy of its text', async () => {
        const workspace = canonicalPath(realpathSync(mkdtempSync(join(tmpdir(), 'tonto-tool-export-'))));
        writeFileSync(join(workspace, 'shop.tonto'), '/// @namespace https://example.org/shop#\nontology shop\nkind Person');
        for (const [tool, file] of [['tonto_gufo', 'shop.ttl'], ['tonto_owl', 'shop.owl.ttl']]) {
            const shown = await runTool(tool, { paths: ['shop.tonto'] }, hostFor(workspace));
            expect(shown.data).toMatchObject({ files: [{ file, content: expect.stringContaining('Person') }], written: [] });
            const { data } = await runTool(tool, { paths: ['shop.tonto'], write: true }, hostFor(workspace));
            expect(data).toMatchObject({ files: [{ file }], written: [{ path: join(workspace, file) }] });
            expect(JSON.stringify(data)).not.toContain('"content"');
        }
    });

    test('fence the model text they return, so the text cannot end the fence', async () => {
        const formatted = await runTool('tonto_format', { source: 'ontology shop\n/// ```\nkind Person' }, hostFor());
        expect(formatted.text.startsWith('````tonto\n')).toBe(true);
    });

    test('start an ontology and add a package to it, inside the workspace only', async () => {
        const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'tonto-tool-new-')));
        const host = hostFor(workspace);
        const started = await runTool('tonto_new', { ontology: 'shop' }, host);
        expect(started).toMatchObject({ text: 'Wrote shop.tonto, the one-file ontology "shop". It starts with a sample class, as a workspace\'s first ontology does.' });
        const added = await runTool('tonto_new', { ontology: 'shop', package: 'sales', folder: 'sales' }, host);
        expect(added.isError).toBeUndefined();
        expect(added.text).toBe('"shop" was a one-file ontology: its declarations are now package "core", in core.tonto.\n'
            + `Wrote ${host.display(join(workspace, 'sales', 'sales.tonto'))}, package "sales" of "shop", bundled in shop.tonto.`);
        expect((await runTool('tonto_validate', { paths: ['.'] }, host)).text).toMatch(/^No diagnostics\. The model is valid\.\n\nChecked [^,]+, [^,]+, [^,]+\.$/);
        expect(await runTool('tonto_new', { ontology: 'other', folder: '../outside' }, host)).toMatchObject({ isError: true, text: expect.stringMatching(/outside the workspace/) });
        expect(await runTool('tonto_new', { ontology: 'other', folder: '/tmp' }, host)).toMatchObject({ isError: true, text: expect.stringMatching(/relative to the workspace/) });
        expect(await runTool('tonto_new', { ontology: 'shop' }, host)).toMatchObject({ isError: true, text: expect.stringMatching(/already has an ontology "shop"/) });
        expect(await runTool('tonto_new', { ontology: 'shop' }, hostFor())).toMatchObject({ isError: true, text: 'No workspace.' });
    });
});
