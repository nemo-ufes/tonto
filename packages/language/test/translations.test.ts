import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { run } from '../src/cli/index.js';
import { isTranslation, TRANSLATION_CONDITIONS, TRANSLATIONS, translate } from '../src/translations.js';
import { resolveAxioms } from '../src/state/evaluate.js';
import { runTool, type ToolHost } from '../src/tools.js';
import { canonicalPath } from '../src/utils/paths.js';
import { TRANSLATED_STATES } from './translations.fixture.js';

const formats = Object.keys(TRANSLATIONS).filter(isTranslation);
const shop = {
    'shop.tonto': 'ontology shop axioms rules\nkind Person { age: number }\nrole Customer specializes Person\nrelator Purchase {\n    @mediation (purchases) [*] -- bindsBuyer -- [1] (const buyer) Person\n    @mediation (sales) [*] -- bindsSeller -- [1] (const seller) Person\n}\n',
    'rules.axioms': 'axioms rules of shop\ndefinition: Customer iff some purchases\ncontext Purchase { invariant fair: buyer != seller }\n',
    'monday.state': 'state Monday of shop {\n    individual Ana instanceOf Person { age = 30 }\n    individual Bo instanceOf Person { age = 41 }\n    individual P1 instanceOf Purchase { buyer = Ana seller = Bo }\n}\n',
    'tonto.json': '{}'
};

function folder(files: Record<string, string>): string {
    const root = canonicalPath(realpathSync(mkdtempSync(join(tmpdir(), 'tonto-translations-'))));
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), text);
    }
    return root;
}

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

function hostFor(workspace: string): ToolHost {
    const session = new TontoSession({ workspace });
    return { antiPatterns: false, version: '0', files: paths => (paths ?? []).map(path => join(workspace, path)), session: () => session,
        sessionWith: () => session, workspaceRoot: () => workspace, display: file => relative(workspace, file) };
}

describe.each(formats)('the %s export', format => {
    const { extension, name } = TRANSLATIONS[format];

    test('is of an ontology with the axioms that the ontology lists, beside its ontology file', async () => {
        const root = folder(shop), session = new TontoSession({ workspace: root });
        const { files, diagnostics } = await session.translate(format, { files: [root] });
        expect(diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(files).toEqual([{ ontology: 'shop', file: `shop.${extension}`, content: expect.stringContaining('from shop.tonto, rules.axioms.'), source: join(root, 'shop.tonto') }]);
        expect(files[0].content).toContain('fair');
        const without = await session.translate(format, { files: [join(root, 'shop.tonto')] }, { axioms: [] });
        expect(without.files[0].content).not.toContain('fair');
        const text = await session.translate(format, { source: shop['shop.tonto'].replace('ontology shop axioms rules', 'ontology market') });
        expect(text.files).toEqual([{ ontology: 'market', file: `market.${extension}`, content: expect.any(String), source: undefined }]);
    });

    test('is of a state with its facts, saved or not', async () => {
        const root = folder(shop), session = new TontoSession({ workspace: root }), queries = ['Customer.instances'];
        const saved = await session.translate(format, { files: [join(root, 'monday.state')] }, { queries });
        expect(saved.files).toEqual([{ ontology: 'shop', file: `monday.${extension}`, content: expect.stringMatching(/from shop\.tonto, rules\.axioms, monday\.state\.[^]*P1/), source: join(root, 'monday.state') }]);
        const text = await session.translate(format, { source: shop['monday.state'] }, { queries });
        expect(text.files[0]).toMatchObject({ file: `draft.${extension}`, source: undefined });
        const other = await session.translate(format, { files: [join(root, 'monday.state')] }, { queries: ['Customer.'] });
        expect([other.files, other.diagnostics.map(d => [d.file, d.code])]).toEqual([[], [['query 1', 'syntax-error']]]);
    });

    test('says that a fact of the axioms gives all the values that there are', async () => {
        const root = folder({ 'numbers.tonto': 'ontology numbers axioms facts\nabstractum Number { (const previous) [0..1] -- precedes -- [0..1] (const next) Number }',
            'facts.axioms': 'axioms facts of numbers\nindividual zero: Number\nno zero.previous' });
        const { files: [{ content }], diagnostics } = await new TontoSession({ workspace: root }).translate(format, { files: [root] });
        expect(diagnostics).toEqual([]);
        expect(content).toContain('exact-set-mismatch');
    });

    test('is not made from what has an error', async () => {
        const said = async (files: Record<string, string>) => {
            const root = folder({ ...shop, ...files }), { files: made, diagnostics } = await new TontoSession({ workspace: root }).translate(format, { files: [root] });
            return [made.length, diagnostics.map(d => `${relative(root, d.file)}:${d.line} ${d.code}`)];
        };
        expect(await said({ 'rules.axioms': 'axioms rules of shop\ndefinition: Customer iff some sails' })).toEqual([0, ['rules.axioms:2 navigation-end-unresolved']]);
        expect(await said({ 'shop.tonto': shop['shop.tonto'].replace('role Customer specializes Person', 'role Customer specializes Persson') })).toEqual([0, ['shop.tonto:3 linking-error']]);
        expect(await said({ 'shop.tonto': shop['shop.tonto'].replace('rules', 'lost') })).toEqual([0, ['shop.tonto:1 publication-configuration']]);
    });

    test('is written by its command', async () => {
        const root = folder(shop), model = join(root, 'shop.tonto'), state = join(root, 'monday.state');
        const printed = await tonto(format, model);
        expect([printed.code, printed.out]).toEqual([0, expect.stringContaining('fair')]);
        expect((await tonto(format, model, state, '--write'))).toMatchObject({ code: 0, out: '', err: expect.stringContaining(`monday.${extension}`) });
        expect(readFileSync(join(root, `monday.${extension}`), 'utf8')).toContain('P1');
        expect((await tonto(format, root, '--write')).code).toBe(0);
        expect(readFileSync(join(root, `shop.${extension}`), 'utf8')).toBe(printed.out);
        expect((await tonto(format, model, `--out-dir=${join(root, 'made')}`)).code).toBe(0);
        expect(readdirSync(join(root, 'made'))).toEqual([`shop.${extension}`]);
        expect(JSON.parse((await tonto(format, model, '--scope=standalone', '--json')).out)).toMatchObject({ scope: 'standalone', files: [{ ontology: 'shop', content: printed.out }] });
        for (const args of [['--fast'], [model, '--write', '--out=x'], [join(root, 'rules.axioms')], ['-', '--write'], ['--query=']]) {
            expect(await tonto(format, ...args)).toMatchObject({ code: 2, err: expect.stringContaining(`Usage: tonto ${format}`) });
        }
        writeFileSync(join(root, 'other.tonto'), 'ontology other\nkind Thing');
        expect(await tonto(format, root)).toMatchObject({ code: 1, out: '', err: expect.stringContaining(`The ${name} export is 2 files`) });
        expect(await tonto(format, model, `--out=${model}`)).toMatchObject({ code: 2, err: expect.stringContaining('would replace a Tonto model') });
    });

    test('is a tool of agents', async () => {
        const root = folder(shop), host = hostFor(root);
        const shown = await runTool('tonto_translate', { format, paths: ['shop.tonto'] }, host);
        expect(shown.text).toContain('Scope: standalone states.');
        expect(shown.text).toContain(`shop.${extension}\n\`\`\`${format}\n`);
        expect(shown.data).toMatchObject({ scope: 'standalone', files: [{ file: `shop.${extension}`, content: expect.stringContaining('fair') }], written: [] });
        const source = shop['monday.state'] + 'state Tuesday after Monday {}\nstate Alternative like Monday {}';
        const one = await runTool('tonto_translate', { format, source, state: 'Alternative' }, host);
        expect(one.data).toMatchObject({ scope: 'standalone', files: [{ content: expect.stringContaining('Alternative') }] });
        expect(await runTool('tonto_translate', { format, source, state: 'Tuesday' }, host))
            .toMatchObject({ isError: true, text: expect.stringContaining('Unsupported scope "history"') });
        const written = await runTool('tonto_translate', { format, paths: ['monday.state'], write: true }, host);
        expect(written.text).toMatch(new RegExp(`^Scope: standalone states\\. Wrote monday\\.${extension}\\.`));
        // Whoever has the file needs no second copy of its text.
        expect(JSON.parse(JSON.stringify(written.data))).toMatchObject({ scope: 'standalone', files: [{ file: `monday.${extension}` }], written: [{ path: join(root, `monday.${extension}`) }] });
        expect(JSON.stringify(written.data)).not.toContain('"content"');
        expect(await runTool('tonto_translate', { format, source: 'state Monday of shop { P1.buyer = Ana }' }, host)).toMatchObject({ isError: true, text: expect.stringMatching(/^Nothing was exported\./) });
        expect(await runTool('tonto_translate', { format, source: shop['shop.tonto'], write: true }, host)).toMatchObject({ isError: true });
        expect(await runTool('tonto_translate', { format, paths: ['rules.axioms'] }, host)).toMatchObject({ isError: true, text: expect.stringContaining('wrong list') });
    });

    test('is the same text each time', async () => {
        for (const request of TRANSLATED_STATES) {
            const texts = await Promise.all([0, 1].map(async () => translate((await resolveAxioms(request)).theory!, format, 'a', 'b').text));
            expect(texts[0]).toBe(texts[1]);
        }
    });
});

test('the document of these exports has each format and each condition', () => {
    const text = readFileSync(new URL('../../../docs/logic-exports.md', import.meta.url), 'utf8');
    for (const format of formats) for (const word of [`tonto ${format} `, `shop.${TRANSLATIONS[format].extension}`]) expect(text).toContain(word);
    for (const condition of TRANSLATION_CONDITIONS) expect(text).toContain(`-${condition}\``);
});

test('an unknown format is refused with the ones there are', async () => {
    expect(await runTool('tonto_translate', { format: 'prolog', paths: ['shop.tonto'] }, hostFor(folder(shop)))).toMatchObject({ isError: true, text: expect.stringContaining('Give one of datalog') });
});
