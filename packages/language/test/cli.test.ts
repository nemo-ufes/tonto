import { describe, expect, test, vi } from 'vitest';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { TontoSession } from '../src/api.js';
import { explainText, run } from '../src/cli/index.js';
import { SAMPLE, SAMPLE_AXIOMS, SAMPLE_STATE, SAMPLE_VARIANTS } from '../src/cli/guide.js';
import { inOntologyInPlace } from './in-ontology.js';
import { canonicalPath } from '../src/utils/paths.js';
import { bundledZ3, stopWasm } from '../src/z3-wasm.js';

/** Captures whatever the command writes, and its exit code. */
async function tonto(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
    const written: string[] = [];
    const complained: string[] = [];
    const writeOut = process.stdout.write.bind(process.stdout);
    const writeErr = process.stderr.write.bind(process.stderr);
    process.stdout.write = (chunk: string | Uint8Array): boolean => {
        written.push(String(chunk));
        return true;
    };
    process.stderr.write = (chunk: string | Uint8Array): boolean => {
        complained.push(String(chunk));
        return true;
    };
    try {
        const code = await run(argv);
        return { code, out: written.join(''), err: complained.join('') };
    } finally {
        process.stdout.write = writeOut;
        process.stderr.write = writeErr;
    }
}

function project(source: string): string {
    const directory = canonicalPath(mkdtempSync(join(tmpdir(), 'tonto-cli-')));
    writeFileSync(join(directory, 'model.tonto'), inOntologyInPlace(source));
    return directory;
}

describe('the command-line interface', () => {
    test('prove reports solver capabilities without an ontology', async () => {
        for (const name of ['VAMPIRE', 'Z3', 'CVC5']) vi.stubEnv(name, '/missing/' + name);
        vi.stubEnv('TONTO_Z3_WASM', '0');
        try {
            const { code, out, err } = await tonto('prove', '--capabilities', '--json');
            expect({ code, err }).toEqual({ code: 0, err: '' });
            const report = JSON.parse(out);
            expect(report.engines).toMatchObject([
                { name: 'Vampire', problem: expect.stringContaining('VAMPIRE override') },
                { name: 'Z3', problem: expect.stringContaining('Z3 override') },
                { name: 'cvc5', problem: expect.stringContaining('CVC5 override') },
                { name: 'Bundled Z3 WASM', bundled: true, problem: 'Disabled by TONTO_Z3_WASM=0.' }
            ]);
            expect(report.builtIn.join(' ')).toContain('cached proofs');
            const plain = await tonto('prove', '--capabilities');
            expect(plain.code).toBe(0);
            expect(plain.out).toContain('Always available');
            expect((await tonto('prove', '--capabilities', '--query=true')).code).toBe(2);
        } finally { vi.unstubAllEnvs(); }
    });

    test('explore distinguishes the result limit, exhaustion, and timeout', async () => {
        const dir = project('ontology people axioms rules\nkind Person\nkind Animal');
        const axioms = join(dir, 'rules.axioms');
        writeFileSync(axioms, 'axioms rules of people\ninvariant: some Person.instances\n');
        const args = ['explore', axioms, '--engine=tonto'];
        const limited = await tonto(...args, '--limit=1', '--json');
        expect(limited.code).toBe(0);
        expect(limited.err).toBe('');
        expect(JSON.parse(limited.out)).toMatchObject({ status: 'limit-reached', states: [{ target: { name: 'Animal' },
            state: expect.stringContaining(': Person'), contents: { status: 'satisfies' } }] });
        const exhausted = await tonto(...args, '--limit=3', '--json');
        expect(exhausted.code).toBe(0);
        expect(JSON.parse(exhausted.out)).toMatchObject({ status: 'exhausted', coverage: { total: 2, attempted: 2, skipped: 0 },
            states: [{ target: { name: 'Animal' }, contents: { name: 'Instance1' } }, { target: { name: 'Person' }, contents: { name: 'Instance2' } }] });
        const plain = await tonto(...args, '--limit=2');
        expect(plain.out.match(/^state \S+/gm)).toEqual(['state Instance1', 'state Instance2']);
        expect(plain.err).toContain('Reached the limit');
        expect((await tonto(...args, '--where=some Person.instances')).code).toBe(2);
        expect((await tonto(...args, '--limit=0')).code).toBe(2);

        const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('Time is up.', 'TimeoutError')));
        try {
            const timedOut = await tonto(...args, '--json');
            expect(timedOut.code).toBe(1);
            expect(JSON.parse(timedOut.out)).toMatchObject({ status: 'timeout', states: [] });
        } finally { timer.mockRestore(); }
    });

    test.skipIf(!bundledZ3({ TONTO_Z3_WASM: '1' }))('explore enumerates and verifies distinct projections with bundled Z3', async () => {
        vi.stubEnv('TONTO_Z3_WASM', '1');
        try {
            const dir = project('ontology people\nkind Person { active: boolean }');
            const result = await tonto('explore', join(dir, 'model.tonto'), '--where=#Person.instances = 1',
                '--scope=1, Person=1', '--vary=Person.active', '--json');
            expect(result.code, result.err).toBe(0);
            const { status, maximum, states } = JSON.parse(result.out);
            expect({ status, maximum }).toEqual({ status: 'exhausted', maximum: 1 });
            expect(states.map(({ state }: { state: string }) => /active = (true|false)/.exec(state)?.[1]).sort()).toEqual(['false', 'true']);
            expect(states.every(({ contents }: { contents: { status: string } }) => contents.status === 'satisfies')).toBe(true);
        } finally {
            stopWasm();
            vi.unstubAllEnvs();
        }
    });

    test('diff compares two snapshots in one workspace and reports invalid versions without spurious deletions', async () => {
        const original = 'ontology fleet\nimport parts from <parts.tonto>\nkind Bicycle\n@componenthood relation Bicycle [1] <>-- [2] parts.Wheel\n';
        const dir = project(original), before = join(dir, 'model.tonto'), after = join(dir, 'after.tonto');
        writeFileSync(join(dir, 'parts.tonto'), 'ontology parts\nkind Wheel\n');
        writeFileSync(after, original.replace('[2]', '[3]'));
        const args = ['diff', before, after];
        const valid = await tonto(...args, '--json');
        expect(valid.code, valid.err).toBe(0);
        expect(JSON.parse(valid.out)).toMatchObject({ introduced: [], resolved: [], left: [], changes: [
            { element: 'relation Bicycle → parts.Wheel', property: 'target multiplicity', before: '[2]', after: '[3]' }
        ] });
        expect((await tonto(...args)).out).toContain('target multiplicity  [2] → [3]');
        writeFileSync(after, original.replace('parts.Wheel', 'parts.Missing'));
        const invalid = await tonto(...args, '--json');
        expect(invalid.code).toBe(1);
        expect(JSON.parse(invalid.out)).toMatchObject({ changes: null, introduced: [
            expect.objectContaining({ file: after, severity: 'error' })
        ] });
    });

    test('diff links packages in each version\'s own workspace', async () => {
        const version = (bound: number) => {
            const dir = project('ontology fleet bundles\n    inventory from <inventory.tonto>\n');
            writeFileSync(join(dir, 'inventory.tonto'), `package inventory in fleet\nkind Bicycle { serial: string [${bound}] }\n`);
            return join(dir, 'model.tonto');
        };
        const result = await tonto('diff', version(1), version(2), '--json');
        expect(result.code, result.err).toBe(0);
        expect(JSON.parse(result.out)).toMatchObject({ introduced: [], resolved: [], left: [],
            changes: [{ property: 'multiplicity', before: '[1]', after: '[2]' }] });
    });

    test('evaluate reads separate inputs and distinguishes false, invalid data and usage errors', async () => {
        const dir = project('ontology people\nkind Person');
        const ontology = join(dir, 'model.tonto'), state = join(dir, 'S.state'), axioms = join(dir, 'rules.axioms');
        writeFileSync(state, 'state S of people {}');
        writeFileSync(axioms, 'invariant populated: some Person.instances\nindividual Ana instanceOf Person');
        const args = ['evaluate', ontology, state, '--axioms=' + axioms];
        const result = await tonto(...args, '--query=no Person.instances', '--query=Person.instances', '--json');
        expect(result.code).toBe(0);
        expect(JSON.parse(result.out)).toEqual({ diagnostics: [], answers: [
            { query: 'no Person.instances', result: 'false' },
            { query: 'Person.instances', result: '{Ana}' }
        ] });
        expect((await tonto(...args)).out).toBe('State valid.\n');
        expect((await tonto(...args, '--bad-option')).code).toBe(2);
        expect(await tonto('evaluate', axioms, state)).toEqual({ code: 2, out: '', err: `tonto: expected the ontology in a .tonto file, found ${axioms}\n` });
        expect(await tonto('evaluate', ontology, axioms)).toEqual({ code: 2, out: '', err: `tonto: expected a state in a .state file, found ${axioms}\n` });
        for (const file of [axioms, state]) expect(await tonto('ast', file)).toMatchObject({ code: 2, out: '', err: expect.stringContaining('expected a model') });
        const more = join(dir, 'more.axioms');
        writeFileSync(more, 'invariant alone: #Person.instances = 1\n\ninvariant populated: some Person.instances');
        const repeated = await tonto(...args, '--axioms=' + more);
        expect(repeated.code).toBe(1);
        expect(repeated.err).toContain(more + ':3:1 [invariant-name-duplicate]');
        expect(repeated.err).toContain(axioms + ':1:1 [invariant-name-duplicate]');
        writeFileSync(more, 'invariant alone: #Person.instances = 1');
        expect((await tonto(...args, '--axioms=' + more)).out).toBe('State valid.\n');
        expect((await tonto(...args, '--axioms=')).code).toBe(2);
        writeFileSync(state, 'state S of people {\n Person(nobody)\n}');
        const invalid = await tonto(...args, '--query=Person.instances');
        expect(invalid.code).toBe(1);
        expect(invalid.err).toContain(state + ':2:9 [unresolved-reference]');
        expect(invalid.out).toBe('');
    });

    test('evaluate reads the three formats and uses the entry file for bundles and imports', async () => {
        const fleet = join(import.meta.dirname, '../../..', 'docs/examples/fleet');
        const example = await tonto('evaluate', join(fleet, 'fleet.tonto'), join(fleet, 'S1.state'), '--axioms=' + join(fleet, 'fleet.axioms'), '--query=Ana.bikes');
        expect(example).toEqual({ code: 0, out: 'Ana.bikes = {bike17}\n', err: '' });

        const dir = project('ontology fleet bundles vehicles from <vehicles.tonto>\nimport people from <registry.tonto>');
        const file = (name: string, text: string) => {
            writeFileSync(join(dir, name), text);
            return join(dir, name);
        };
        file('registry.tonto', 'ontology registry\nkind Person');
        file('vehicles.tonto', `package vehicles in fleet
            kind Bicycle { riderCount: number }
            relation Bicycle [*] -- usedBy -- [*] (riders) people.Person`);
        const state = file('S.state', 'state S of fleet { individual Ana instanceOf people.Person individual B instanceOf Bicycle { riders = Ana } }');
        const count = file('count.axioms', 'axioms counts of fleet\ncontext vehicles.Bicycle { definition: riderCount = #riders }');
        const check = file('check.axioms', 'context people.Person { invariant: some b: Bicycle | self in b.riders }');
        const args = ['evaluate', join(dir, 'model.tonto'), state, '--axioms=' + check, '--axioms=' + count];
        expect(await tonto(...args, '--query=B.riderCount')).toEqual({ code: 0, out: 'B.riderCount = 1\n', err: '' });
        file('check.axioms', 'definition: usedBy(b, p) iff b = b');
        const warning = await tonto(...args, '--json');
        expect(JSON.parse(warning.out).warnings).toMatchObject([{ source: check, code: 'relation-participant-unused' }]);
    });

    test('evaluate selects a zero-based simulator position and diagnoses invalid input', async () => {
        const dir = project('ontology people\nkind Person');
        const history = join(dir, 'history.json');
        const args = ['evaluate', join(dir, 'model.tonto'), history, '--query=Person.instances'];
        writeFileSync(history, '{}');
        expect((await tonto(...args, '--at=0')).code).toBe(1);
        writeFileSync(history, JSON.stringify({ states: [{ individuals: {}, types: {}, links: [] }] }));
        expect((await tonto(...args, '--at=0')).out).toBe('Person.instances = {}\n');
        expect((await tonto(...args, '--at=1')).err).toContain('[invalid-history]');
        expect((await tonto(...args, '--at=0', '--at=1')).code).toBe(2);
        expect((await tonto(...args, '--at=-1')).code).toBe(2);
        writeFileSync(history, '{');
        expect((await tonto(...args, '--at=0')).code).toBe(2);
    });

    test('evaluate warns about a missing base without failing valid queries', async () => {
        const dir = project('ontology cars\ntype CarModel');
        const state = join(dir, 'S.state');
        writeFileSync(state, 'state S of cars {}');
        const result = await tonto('evaluate', join(dir, 'model.tonto'), state, '--query=CarModel.instances.instances');
        expect(result.code).toBe(0);
        expect(result.err).toContain(':2:6 warning [higher-order-type-without-base]');
        expect(result.out).toBe('CarModel.instances.instances = {}\n');
    });

    test('publication checking/export and explicit fetch are available without network dependencies', async () => {
        const directory = project('/// @namespace https://example.org/people#\nontology people\nkind Person');
        const fetched = await tonto('fetch', directory, `--workspace=${directory}`, '--publication', '--json');
        expect(fetched.code).toBe(0);
        expect(JSON.parse(fetched.out)).toEqual({ retrieved: [], cached: [], added: [], changed: [], removed: [] });
        expect((await tonto('check', directory, `--workspace=${directory}`, '--publication', '--json')).code).toBe(0);
        const exported = await tonto('gufo', directory, `--workspace=${directory}`, '--publication', '--json');
        expect(exported.code).toBe(0);
        expect(JSON.parse(exported.out).publicationVerified).toBe(true);
    });

    test('a duplicate repair on one line preserves the classifier and its other members', async () => {
        const folder = project('ontology people\nkind Person { name: string name: string age: number }\nkind Other');
        expect((await tonto('check', folder, '--fix')).code).toBe(0);
        expect(readFileSync(join(folder, 'model.tonto'), 'utf8').replace(/\s+/g, ' '))
            .toBe('ontology people kind Person { name: string age: number } kind Other');
    });

    test('creating packages checks names before splitting and reserves the destination file', async () => {
        const folder = project('ontology shop\nkind Person\n');
        for (const name of ['event', 'domain.event']) {
            expect((await tonto('new', 'package', name, '--workspace=' + folder)).code).not.toBe(0);
            expect(readFileSync(join(folder, 'model.tonto'), 'utf8')).toBe('ontology shop\nkind Person\n');
        }
        expect((await tonto('new', 'package', 'domain.core', '--workspace=' + folder)).code).toBe(0);
        expect(readFileSync(join(folder, 'core.tonto'), 'utf8')).toContain('package domain.core in shop');
        expect(readFileSync(join(folder, 'core2.tonto'), 'utf8')).toContain('kind Person');
        expect((await tonto('new', 'package', 'sales', join(folder, 'My Models #1'), '--workspace=' + folder)).code).toBe(0);
        expect(readFileSync(join(folder, 'model.tonto'), 'utf8')).toContain('<My%20Models%20%231/sales.tonto>');
        expect((await tonto('check', folder)).code).toBe(0);
    });

    test.each(['owl', 'gufo'])('%s --out protects model files and aliases', async command => {
        const original = 'ontology demo\nkind Person\n';
        const folder = project(original);
        const model = join(folder, 'model.tonto');
        const alias = join(folder, 'alias.ttl');
        linkSync(model, alias);
        for (const path of [model, join(folder, 'other.TONTO'), alias]) {
            const result = await tonto(command, model, '--out=' + path);
            expect(result.code).toBe(2);
            expect(result.err).toContain('Tonto model');
            expect(readFileSync(model, 'utf8')).toBe(original);
            expect(readFileSync(alias, 'utf8')).toBe(original);
        }
        const output = join(folder, 'export.ttl');
        expect((await tonto(command, model, '--out=' + output)).code).toBe(0);
        expect(readFileSync(output, 'utf8')).toContain('demo:Person');
    });

    test('a blocked snapshot output leaves the previous core file untouched', async () => {
        const folder = project('ontology shop\nkind Person\n');
        const output = join(folder, 'out');
        mkdirSync(join(output, 'shop.snapshot.ttl'), { recursive: true });
        writeFileSync(join(output, 'shop.ttl'), 'previous');
        expect((await tonto('gufo', folder, '--snapshot', '--out-dir=' + output)).code).not.toBe(0);
        expect(readFileSync(join(output, 'shop.ttl'), 'utf8')).toBe('previous');
    });

    test('reports nothing and exits zero on a model that holds', async () => {
        const { code, out } = await tonto('check', project('package ok\nkind Person\n'));
        expect(out).toContain('0 error');
        expect(code).toBe(0);
    });

    test('with no path at all, checks the working directory', async () => {
        // The files were found and the workspace was not, so the session
        // loaded nothing and the summary said `0 error` about a model with
        // one -- a silence indistinguishable from a clean bill of health.
        const directory = project('package cwd\nkind A\nkind B specializes A\n');
        const was = process.cwd();
        process.chdir(directory);
        try {
            const { code, out } = await tonto('check');
            expect(out).toContain('stereotype-cannot-specialize');
            expect(out).toContain('1 file: 1 error');
            expect(code).toBe(1);
        } finally {
            process.chdir(was);
        }
    });

    test('exits non-zero when something is an error', async () => {
        const { code, out } = await tonto('check', project('package bad\nkind A\nkind B specializes A\n'));
        expect(out).toContain('stereotype-cannot-specialize');
        expect(code).toBe(1);
    });

    test('--fix= says which code no rule has, rather than repairing nothing', async () => {
        // Repairing nothing is what a model with nothing to repair looks like,
        // so a typo in the code read as a clean run.
        const directory = project('package ty\nkind carro\n');
        const wrong = await tonto('check', directory, '--fix=type-name-cas');
        expect(wrong.code).toBe(2);
        expect(readFileSync(join(directory, 'model.tonto'), 'utf8')).toContain('kind carro');
        expect((await tonto('check', directory, '--fix=')).code).toBe(2);

        const right = await tonto('check', directory, '--fix=type-name-case');
        expect(right.out).toContain('1 repaired');
    });

    test('--isolated checks the file and not its neighbors', async () => {
        // It loaded the directory each named file sits in, which is the
        // model, not the file: an isolated check still reported what the
        // file beside it declares.
        // Two files of one ontology, a draft of it since no entry is written.
        const directory = project('package dup in shop\nkind Person\n');
        writeFileSync(join(directory, 'other.tonto'), 'package dup in shop\nkind Other\n');
        const file = join(directory, 'model.tonto');

        expect((await tonto('check', file, '--isolated')).out).toContain('0 error');
        expect((await tonto('check', file)).out).toContain('duplicate-package-across-files');
    });

    test('--workspace names that directory, and not one above it', async () => {
        // It was passed through `workspaceRootOf`, which walks up while the parent
        // still holds `.tonto` files -- so naming a directory could load a
        // tree far above it, and in a crowded parent (a temp directory, say)
        // that is a great deal of unrelated model.
        const directory = project('package ws\nkind Person\n');
        const nested = join(directory, 'inner');
        mkdirSync(nested);
        writeFileSync(join(nested, 'inner.tonto'), 'package inner\nkind Thing\n');

        const { out } = await tonto('check', nested, `--workspace=${nested}`, '--json');
        expect(JSON.parse(out).summary.files).toBe(1);
    });

    test('--json carries the code, the position and every repair', async () => {
        const { out } = await tonto('check', project('package js\nkind carro\n'), '--json');
        const { diagnostics, summary } = JSON.parse(out);
        expect(summary).toMatchObject({ files: 1, warning: 1 });
        expect(diagnostics[0]).toMatchObject({ line: 2, column: 6, severity: 'warning', code: 'type-name-case' });
        expect(diagnostics[0].fixes[0].title).toContain('Carro');
        expect(diagnostics[0].fixes[0].changes[0].edits[0].newText).toBe('Carro');
    });

    test('--fix applies a repair the rule forces, and leaves one that decides', async () => {
        // Two diagnostics, one repair each. Capitalizing a name is how the
        // model is written; dropping `isPowerType` from a type that
        // classifies nothing is a choice between that and writing the
        // instantiation nobody has written yet.
        const directory = project('ontology fx\nkind carro\ntype T isPowerType\n');
        const { out } = await tonto('check', directory, '--fix');
        expect(out).toContain('1 repaired');
        expect(readFileSync(join(directory, 'model.tonto'), 'utf8'))
            .toBe('ontology fx\nkind Carro\ntype T isPowerType\n');

        // Named, it is applied: naming a rule is choosing.
        await tonto('check', directory, '--fix=powertype-without-base');
        expect(readFileSync(join(directory, 'model.tonto'), 'utf8'))
            .toBe('ontology fx\nkind Carro\ntype T\n');
    });

    test('and leaves a choice alone', async () => {
        // Two diamonds are both admissible, so only the modeler can pick.
        const source = 'ontology ch\nkind Car\nkind Wheel\n@componenthood relation Car [1] -- [4] Wheel\n';
        const directory = project(source);
        const { out } = await tonto('check', directory, '--fix');
        expect(out).toContain('parthood-without-diamond');
        expect(readFileSync(join(directory, 'model.tonto'), 'utf8')).toBe(source);
    });

    test('the anti-patterns stay off unless asked for', async () => {
        const source = 'package ap\nkind Person\nrole Employee specializes Person\n'
            + 'relation Employee [0..*] -- reportsTo -- [0..*] Employee\n';
        expect((await tonto('check', project(source))).out).not.toContain('BinOver');
        expect((await tonto('check', project(source), '--anti-patterns')).out).toContain('BinOver');
    });

    test('tables prints what the checks consult', async () => {
        const { code, out } = await tonto('tables');
        const tables = JSON.parse(out);
        expect(code).toBe(0);
        expect(tables.relationEnds.membership).toContain('collective:functional-complex');
        expect(tables.classStereotypes.abstractum.natures).toEqual(['abstract-individuals']);
        // A process's parts are processes; what it gains from events is its
        // constitution, which is a different table entry.
        expect(tables.parthoodPairs).toContain('process:process');
        expect(tables.parthoodPairs).not.toContain('process:event');
        expect(tables.relationEnds.constitution).toContain('process:event');
    });

    test('the guide\'s catalogs are printed from the tables', async () => {
        const { out } = await tonto('guide');
        // The catalogs below are printed from the tables. The banner must not
        // claim that of the principles, which are prose.
        expect(out).toContain('The principles are prose beside them.');
        expect(out).not.toContain('Generated from the tables the validator reads.');
        expect(out).toContain('@membership           collective → substantial');
        expect(out).toContain('@instantiation        anything → type');
        expect(out).toContain('abstractum (abstract-individuals)');
        expect(out).toContain('@constitution');
        // A process's parts are processes, so the crossing list is the
        // collective's alone.
        expect(out).toContain('collective → functional-complex');
        expect(out).not.toContain('process → event');
    });

    test('principle 5 says what the taxonomy enforces, not a stricter founding rule', async () => {
        // The principle list is prose, not read off a table, so this is what
        // keeps it from forbidding a historicalRole under a role or a phase.
        const { out } = await tonto('guide');
        expect(out.replace(/\s+/g, ' ')).toContain(
            'an intrinsic condition cannot narrow one that depends on something else');
        expect(out).not.toContain('only a relationally founded one');
    });

    test('a lone phase is a hint, and a participational portion has one required participant', async () => {
        // Both sentences had read as stricter than the checks: one phase is
        // not yet a missing partition, and two required participations are
        // already two participants.
        const { out } = await tonto('guide');
        const prose = out.replace(/\s+/g, ' ');
        expect(prose).toContain('`lone-phase` only hints');
        expect(prose).toContain('participational-portion-two-participants');
    });

    test('an anti-rigid type classifies what can change, not only endurants', async () => {
        // Prose again, and it had drifted from the natures: a process does not
        // endure, and an anti-rigid type may classify one all the same.
        const { out } = await tonto('guide');
        expect(out.replace(/\s+/g, ' ')).toContain(
            'an anti-rigid one only what can change — an endurant, or a process, whose constitution varies in time');
        expect(out).not.toContain('an anti-rigid one only endurants');
    });

    test('and its worked example validates', async () => {
        // The first tonto anyone reads. Documentation that does not parse is
        // worse than none.
        const { code, out } = await tonto('check', project(SAMPLE));
        expect(out).toContain('0 error, 0 warning, 0 information, 0 hint');
        expect(code).toBe(0);
    });

    /** The axioms that a section of the guide quotes in its prose. */
    const quotedIn = async (heading: string) => {
        const section = (await tonto('guide')).out.split(/^(?=#{2,3} )/m).find(text => text.startsWith(`${heading}\n`))!;
        return { section, quoted: [...section.replace(/\s+/g, ' ').matchAll(/`((?:invariant|conjecture|independence)(?: \w+)?: [^`]+)`/g)].map(match => match[1]) };
    };

    test('its section on datatypes quotes an axiom that its example can have', async () => {
        const { section, quoted } = await quotedIn('### Datatypes and values');
        expect(quoted).toHaveLength(1);
        const example = section.match(/^ {4}datatype[^]*?^ {4}kind House \{[^]*?^ {4}\}/m)![0];
        const folder = project(`ontology houses axioms colors\n${example}\nsubkind BrickHouse specializes House\nabstractum Shade\n`
            + `${section.replace(/\s+/g, ' ').match(/`(enum Color specializes Shade [^`]+)`/)![1].replace('Color', 'Hue')}`);
        writeFileSync(join(folder, 'colors.axioms'), `axioms colors of houses\ncontext BrickHouse { ${quoted[0]} }\n`);
        expect(await new TontoSession({ workspace: folder }).validateFiles([folder])).toEqual([]);
    });

    describe('its section on axioms and states', () => {
        const evaluated = async (queries: string[], { axioms = SAMPLE_AXIOMS, state = SAMPLE_STATE } = {}) => {
            const folder = project(SAMPLE.replace('ontology sales', 'ontology sales axioms rules'));
            writeFileSync(join(folder, 'rules.axioms'), axioms);
            writeFileSync(join(folder, 'monday.state'), state);
            const session = new TontoSession({ workspace: folder });
            const checked = await session.validateFiles([folder]);
            const { answers, diagnostics } = await session.evaluateState({ file: join(folder, 'monday.state'), queries });
            return { checked, results: Object.fromEntries(answers.map(a => [a.query, a.result])), codes: diagnostics.map(d => d.code) };
        };

        test('gives the results that its example has', async () => {
            const results = { 'Customer.instances': '{Ana}', 'P1.total': '7.5', 'buys(Ana, Bread)': 'true' };
            expect(await evaluated(Object.keys(results))).toEqual({ checked: [], results, codes: [] });
            const prose = (await tonto('guide')).out.replace(/\s+/g, ' ');
            for (const [query, result] of Object.entries(results)) expect(prose).toContain(`\`${query}\` is \`${result}\``);
        });

        test('lists expressions that mean what it says', async () => {
            const results = {
                'Ana.types': '{Person, Customer}', 'Customer(Bo)': 'false', 'one Ana.purchases': 'true', '#Person.instances': '2',
                'P1 in Ana.purchases': 'true', 'Customer.instances subsets Person.instances': 'true', 'Person.instances - Customer.instances': '{Bo}',
                '{Ana} + {Bo}': '{Ana, Bo}', 'P1.units - 1': '2', '{ p: Person | p not in Customer.instances }': '{Bo}', 'Person.instances[Customer]': '{Ana}',
                'all p: Purchase | p.units > 0': 'true', 'no p in Ana.purchases | p.total > 8': 'true', 'let n = P1.units | n * n': '9',
                'true or true and false': 'true', 'false implies false iff false': 'false'
            };
            expect((await evaluated(Object.keys(results))).results).toEqual(results);
        });

        test('quotes axioms and claims that its example can have', async () => {
            const { quoted } = await quotedIn('## Axioms and states (preview)');
            expect(quoted.map(text => text.split(/[ :]/)[0])).toEqual(['invariant', 'invariant', 'conjecture', 'independence']);
            const placed = quoted.map(text => /: unique /.test(text) ? `context Purchase { ${text} }` : text);
            const { checked, codes } = await evaluated([], { axioms: `${SAMPLE_AXIOMS}${placed.join('\n')}\n` });
            // The invariant says at document level what the example says in a context.
            expect([checked.map(d => d.code), codes]).toEqual([['invariant-redundant'], []]);
        });

        test('has variants of its state that give what they say', async () => {
            const { section } = await quotedIn('## Axioms and states (preview)'), quoted = [...section.replace(/\s+/g, ' ').matchAll(/`(without \w[^`]*)`/g)].map(match => match[1]);
            expect(quoted).toEqual(['without P1, Bo', 'without P1 in Ana.purchases']);
            const folder = project(SAMPLE.replace('ontology sales', 'ontology sales axioms rules'));
            writeFileSync(join(folder, 'rules.axioms'), SAMPLE_AXIOMS);
            writeFileSync(join(folder, 'monday.state'), `${SAMPLE_STATE}\n${SAMPLE_VARIANTS}\nstate One like Monday { ${quoted[0]} }\nstate Two like Monday { ${quoted[1]} Bo in P1.buyer }`);
            expect(await new TontoSession({ workspace: folder }).validateFiles([folder])).toEqual([]);
        });

        test('says what a state has to give', async () => {
            const with_ = (fact: string) => SAMPLE_STATE.replace(/}\n$/, `    ${fact}\n}\n`);
            const codes = async (state: string, axioms?: string) => (await evaluated([], { state, axioms })).codes;
            expect(await codes(with_('Ana.purchases = {P1}'))).toEqual([]);
            expect(await codes(with_('P1 in Ana.purchases'))).toEqual([]);
            expect(await codes(with_('P1.total = 8'))).toEqual(['tuple-contradicts-definition']);
            expect(await codes(SAMPLE_STATE.replace('units = 3', 'units = 0'))).toEqual(['invariant-violated']);
            expect(await codes(SAMPLE_STATE.replace('units = 3', ''))).toContain('multiplicity-violated');
            expect(await codes(SAMPLE_STATE, `definition: ${SAMPLE_AXIOMS}Person iff some name\n`)).toContain('ultimate-sortal-with-definition');
            expect(await codes(SAMPLE_STATE, `definition: ${SAMPLE_AXIOMS}Customer iff no purchases\n`)).toContain('definition-duplicate');
            expect(await codes(SAMPLE_STATE, `${SAMPLE_AXIOMS}individual Cy instanceOf Person\ncontext Purchase { invariant: unique buyer, product }\n`)).toEqual([]);
        });
    });

    test('rules takes a code, and refuses one it does not have', async () => {
        const { out } = await tonto('rules', 'parthood-crosses-natures');
        expect(out).toContain('parthood-crosses-natures  [Relations, error]');
        expect(out).not.toContain('type-name-case');

        const written: string[] = [];
        const write = process.stderr.write.bind(process.stderr);
        process.stderr.write = (chunk: string | Uint8Array): boolean => (written.push(String(chunk)), true);
        try {
            expect(await run(['rules', 'nope'])).toBe(2);
        } finally {
            process.stderr.write = write;
        }
        expect(written.join('')).toContain('no rule "nope"');
    });

    test('check reads a model from stdin', async () => {
        const restore = process.stdin;
        Object.defineProperty(process, 'stdin', {
            value: Readable.from([Buffer.from('ontology p\nkind carro\n')]), configurable: true
        });
        try {
            const { code, out } = await tonto('check', '-');
            expect(out).toContain('-:2:6');
            expect(out).toContain('type-name-case');
            expect(code).toBe(0);
        } finally {
            Object.defineProperty(process, 'stdin', { value: restore, configurable: true });
        }
    });

    /** Runs a command with `source` on stdin, restoring the real one after. */
    async function piped(source: string, ...argv: string[]): Promise<{ code: number; out: string }> {
        const restore = process.stdin;
        Object.defineProperty(process, 'stdin', {
            value: Readable.from([Buffer.from(inOntologyInPlace(source))]), configurable: true
        });
        try {
            return await tonto(...argv);
        } finally {
            Object.defineProperty(process, 'stdin', { value: restore, configurable: true });
        }
    }

    test('a draft on stdin resolves its imports against the workspace', async () => {
        // The case `--workspace` exists for: a draft with no file of its own,
        // so nothing else can say which model its imports belong to. The flag
        // was read on the path form and ignored here, which answered a
        // resolvable import with a linking error.
        const directory = project('package base in school\nkind Person\n');
        const draft = 'use base\npackage draft in school\nrole Student specializes base.Person\n';
        const { code, out } = await piped(draft, 'check', '-', `--workspace=${directory}`);
        expect(out).not.toContain('linking-error');
        expect(out).not.toContain('parsing-error');
        expect(code).toBe(0);
    });

    test('and --fix still exits 1 on an error it could not repair', async () => {
        // Repairing a model does not make an error no repair answers go away.
        const broken = 'package p\nkind A\nkind B specializes A\n';
        expect((await piped(broken, 'check', '-')).code).toBe(1);
        expect((await piped(broken, 'check', '-', '--fix')).code).toBe(1);
        expect((await piped('package p\nkind A\n', 'check', '-', '--fix')).code).toBe(0);
    });

    test('stdin --fix --json returns the repaired model inside one JSON value', async () => {
        const { code, out } = await piped('ontology fx\nkind carro\n', 'check', '-', '--fix', '--json');
        const result = JSON.parse(out);
        expect(code).toBe(0);
        expect(result.text).toBe('ontology fx\nkind Carro\n');
        expect(result.diagnostics).toEqual([]);
        expect(result.summary).toMatchObject({ files: 1, error: 0, warning: 0 });
    });

    test('help after a command is the usage, not a file to read', async () => {
        for (const command of ['format', 'check', 'gufo']) {
            const { code, out } = await tonto(command, '--help');
            expect(code).toBe(0);
            expect(out).toContain('tonto check [paths...]');
        }
    });

    test('format reads axioms and states by their extension, and says where a syntax error is', async () => {
        const directory = project('ontology hiring\nkind Person');
        writeFileSync(join(directory, 'rules.axioms'), 'invariant :some  Person.instances');
        writeFileSync(join(directory, 'Today.state'), 'state Today of hiring{a.b=}');
        expect(await tonto('format', join(directory, 'rules.axioms'))).toMatchObject({ code: 0, out: 'invariant: some Person.instances\n' });
        const { code, out, err } = await tonto('format', join(directory, 'Today.state'));
        expect([code, out]).toEqual([1, '']);
        expect(err).toContain('Today.state:1:26  Something is missing after "=".');
    });

    test('format lays a model out canonically', async () => {
        const directory = project('ontology p\n  kind   Person{name:String}\ndatatype String\n');
        const { out } = await tonto('format', join(directory, 'model.tonto'));
        expect(out).toBe('ontology p\nkind Person {\n    name: String\n}\ndatatype String\n');
    });

    test('ast prints the parsed model', async () => {
        const directory = project('package p\nkind Person\n');
        const { out } = await tonto('ast', join(directory, 'model.tonto'));
        const model = JSON.parse(out);
        expect(model.packages[0].declarations[0]).toMatchObject({ stereotype: 'kind', name: 'Person' });
    });

    test('gufo writes Turtle or an atomic output file', async () => {
        const directory = project('package p\nkind Person\n');
        const direct = await tonto('gufo', directory, '--namespace-iri=https://example.org/model#');
        expect(direct.code).toBe(0);
        expect(direct.out).toContain('<https://example.org/model> a owl:Ontology');
        expect(direct.out).toContain('p:Person a owl:Class, gufo:Kind');

        const output = join(directory, 'model.ttl');
        const written = await tonto('gufo', directory, '--namespace-iri=https://example.org/model#', `--out=${output}`, '--json');
        expect(written.code).toBe(0);
        expect(JSON.parse(written.out).output).toBe(output);
        expect(readFileSync(output, 'utf8')).toBe(direct.out);
    });

    test('owl writes the plain OWL export, beside the gUFO export and not over it', async () => {
        const directory = project('ontology p\nkind Person\n');
        const direct = await tonto('owl', directory, '--namespace-iri=https://example.org/model#');
        expect(direct.code).toBe(0);
        expect(direct.out).toContain('# Written by `tonto owl`');
        expect(direct.out).toContain('p:Person a owl:Class ;');
        expect(direct.out).not.toContain('gufo');
        expect(direct.err).toContain('owl-no-ufo-semantics');

        const written = await tonto('owl', join(directory, 'model.tonto'), '--namespace-iri=https://example.org/model#', '--write', '--snapshot', '--json');
        expect(written.code).toBe(0);
        expect(JSON.parse(written.out).outputs.map((output: { path: string }) => basename(output.path)).sort())
            .toEqual(['p.owl.shapes.ttl', 'p.owl.snapshot.ttl', 'p.owl.ttl']);
        // gufoshapes reads only the gUFO export.
        expect((await tonto('owl', directory, '--direct-specializations')).code).toBe(2);
    });

    test('gufo accepts an exact namespace for one ontology whose header has none', async () => {
        const directory = project('package conferences\nkind Person\n');
        const result = await tonto('gufo', directory,
            '--namespace-iri=http://nemo.inf.ufes.br/jpalmeida/conferences#');
        expect(result.code).toBe(0);
        expect(result.out).toContain('<http://nemo.inf.ufes.br/jpalmeida/conferences> a owl:Ontology');
        expect(result.out).toContain('@prefix conferences: <http://nemo.inf.ufes.br/jpalmeida/conferences#>');
        expect(result.err).not.toContain('gufo-placeholder-namespace');
    });

    test('gufo writes the direct specializations only when asked', async () => {
        const directory = project('package p\nkind Person\nclass Agentive of functional-complexes specializes Person\nsubkind Worker specializes Agentive\n');
        const plain = await tonto('gufo', directory, '--namespace-iri=https://example.org/model#');
        const asked = await tonto('gufo', directory, '--namespace-iri=https://example.org/model#', '--direct-specializations');
        expect(plain.code).toBe(0);
        expect(asked.code).toBe(0);
        // Within the block about Worker, which ends at a blank line.
        expect(plain.out).not.toMatch(/p:Worker a(?:(?!\n\n)[\s\S])*rdfs:subClassOf[^;.]*p:Person/);
        expect(asked.out).toMatch(/p:Worker a(?:(?!\n\n)[\s\S])*rdfs:subClassOf p:Agentive, p:Person/);
    });

    test('gufo writes an ontology of several packages as one document', async () => {
        const directory = project('ontology model\npackage p\nkind Person\npackage q\nkind Car\n');
        const plain = await tonto('gufo', directory, '--namespace-iri=https://example.org/model#');
        expect(plain.code).toBe(0);
        expect(plain.out).toContain('model:Car a owl:Class');
        const output = join(directory, 'out');
        const written = await tonto('gufo', directory, '--namespace-iri=https://example.org/model#', `--out-dir=${output}`, '--json');
        expect(written.code).toBe(0);
        expect(JSON.parse(written.out).outputs.map((entry: { path: string }) => basename(entry.path)))
            .toEqual(['model.ttl']);
        expect(readFileSync(join(output, 'model.ttl'), 'utf8')).toContain('<https://example.org/model> a owl:Ontology');
    });

    test('gufo --write puts each ontology beside its ontology file, whichever of its files was named', async () => {
        const directory = canonicalPath(realpathSync(mkdtempSync(join(tmpdir(), 'tonto-cli-'))));
        mkdirSync(join(directory, 'parts'));
        writeFileSync(join(directory, 'shop.tonto'), '/// @namespace https://example.org/shop#\nontology shop bundles\n    core from <parts/core.tonto>\n');
        writeFileSync(join(directory, 'parts', 'core.tonto'), 'package core in shop\nkind Person\n');
        writeFileSync(join(directory, 'people.tonto'), '/// @namespace https://example.org/people#\nontology people\nkind Human\n');
        const written = await tonto('gufo', join(directory, 'parts', 'core.tonto'), '--write', '--json');
        expect(written.code).toBe(0);
        expect(JSON.parse(written.out).outputs.map((entry: { path: string }) => entry.path)).toEqual([join(directory, 'shop.ttl')]);
        expect(readFileSync(join(directory, 'shop.ttl'), 'utf8')).toContain('<https://example.org/shop> a owl:Ontology');
        const both = await tonto('gufo', directory, '--write', '--json');
        expect(JSON.parse(both.out).outputs.map((entry: { path: string }) => entry.path).sort())
            .toEqual([join(directory, 'people.ttl'), join(directory, 'shop.ttl')]);
        expect((await tonto('gufo', directory, '--write', `--out-dir=${directory}`)).code).toBe(2);
    });

    test('ontologies lists what the workspace authors', async () => {
        const directory = canonicalPath(mkdtempSync(join(tmpdir(), 'tonto-cli-')));
        writeFileSync(join(directory, 'shop.tonto'), '/// @namespace https://example.org/shop#\nontology shop\nkind Product\n');
        writeFileSync(join(directory, 'people.tonto'), 'ontology people\nkind Human\n');
        const listed = await tonto('ontologies', directory, '--json');
        expect(listed.code).toBe(0);
        expect(JSON.parse(listed.out).map((ontology: { name: string; namespace?: string }) => [ontology.name, ontology.namespace]))
            .toEqual([['people', undefined], ['shop', 'https://example.org/shop#']]);
    });

    test('gufo --snapshot writes each ontology\'s snapshot module beside it', async () => {
        const directory = project('package p\nkind Person {\nname: string\n}\n');
        const output = join(directory, 'out');
        const written = await tonto('gufo', directory, '--namespace-iri=https://example.org/model#', '--snapshot',
            `--out-dir=${output}`, '--json');
        expect(written.code).toBe(0);
        expect(JSON.parse(written.out).outputs.map((entry: { path: string }) => basename(entry.path)))
            .toEqual(['p.ttl', 'p.snapshot.ttl', 'p.shapes.ttl']);
        expect(readFileSync(join(output, 'p.snapshot.ttl'), 'utf8'))
            .toContain('owl:imports <https://example.org/model>');
    });

    test('and carries the documentation, which is a hidden token otherwise', async () => {
        const directory = project('package p\n/// Someone who buys, or could.\n/// Identity is their own.\nkind Person\nkind Plain\n');
        const { out } = await tonto('ast', join(directory, 'model.tonto'));
        const declarations = JSON.parse(out).packages[0].declarations;
        expect(declarations[0].$documentation).toEqual({
            text: 'Someone who buys, or could.\nIdentity is their own.'
        });
        expect(declarations[1]).not.toHaveProperty('$documentation');
    });

    test('--fix takes codes, so one repair does not drag the others in', async () => {
        const directory = project('package p\nkind Person {\nlabel { @en "Person" }\n}\nevent Concert\n'
            + '@participation relation Person [1] -- performedIn -- [*] (addOnly) Concert\n');
        const { out } = await tonto('check', join(directory, 'model.tonto'), '--fix=legacy-text-block');
        expect(out).toContain('1 repaired');
        const written = readFileSync(join(directory, 'model.tonto'), 'utf8');
        expect(written).toContain('/// @label:en Person');
        expect(written).toContain('relation Person [1] -- performedIn');
    });

    test('batch repair preserves approval withdrawal and an accumulating citation history', async () => {
        const exam = readFileSync(new URL('../../../docs/examples/settlement/examinations.tonto', import.meta.url), 'utf8');
        const directory = project(exam + '\nkind Paper\nabstractum Theorem\n'
            + 'relation Paper (addOnly citations) [*] -- cites -- [*] Theorem\n');
        const file = join(directory, 'model.tonto');
        const before = readFileSync(file, 'utf8');
        const { code, out } = await tonto('check', file, '--fix', '--isolated');
        expect(code, out).toBe(0);
        expect(readFileSync(file, 'utf8')).toBe(before);
    });

    test('a file is checked as part of the model it belongs to', async () => {
        // Half the checks read what points at a class, and that is usually
        // written in another file: `Student` has a relator, one directory up.
        const directory = project('package base in school\nkind Person\n');
        mkdirSync(join(directory, 'sub'));
        writeFileSync(join(directory, 'sub', 'roles.tonto'),
            'use base\npackage roles in school\nrole Student specializes base.Person\n'
            + 'relator Enrollment {\n@mediation [1..*] -- [1] (const) Student\n'
            + '@mediation [0..*] -- [1] (const) base.Person\n}\n');
        const one = await tonto('check', join(directory, 'sub', 'roles.tonto'), '--json');
        expect(JSON.parse(one.out).summary).toMatchObject({ files: 1, error: 0, hint: 0 });

        // And `--isolated` asks for the file alone, where the supertype is out
        // of reach and the model looks broken.
        const alone = await tonto('check', join(directory, 'sub', 'roles.tonto'), '--isolated', '--json');
        expect(JSON.parse(alone.out).summary.error).toBeGreaterThan(0);
    });

    test.each(['check', 'format', 'ast'])('%s says so when a path is not there', async command => {
        // It used to reach the terminal as a Node stack trace, which is noise
        // for a person and unparseable for an agent expecting a diagnostic.
        const written: string[] = [];
        const write = process.stderr.write.bind(process.stderr);
        process.stderr.write = (chunk: string | Uint8Array): boolean => (written.push(String(chunk)), true);
        try {
            expect(await run([command, join(tmpdir(), 'tonto-nothing-here.tonto')])).toBe(2);
        } finally {
            process.stderr.write = write;
        }
        expect(written.join('')).toContain('cannot read');
    });

    test('explain refuses a word that is not a nature, rather than answering "no"', async () => {
        // "kind" is a stereotype. Passed where a nature belongs, it was not
        // found in the table and the answer came back as a fact about
        // mediation rather than a question that could not be read.
        expect((await tonto('explain', '@mediation', 'relator', 'kind')).code).toBe(2);
        expect((await tonto('explain', '@mediation', 'relator', 'functional-complex')).code).toBe(0);
    });

    test('and answers without printing, which is what the MCP server needs', async () => {
        // That server speaks its protocol over stdout, so an answer collected
        // by borrowing the stream swallowed whatever the transport wrote.
        const written: string[] = [];
        const write = process.stdout.write.bind(process.stdout);
        process.stdout.write = (chunk: string | Uint8Array): boolean => (written.push(String(chunk)), true);
        try {
            expect((await explainText(['subkind', 'kind'])).text).toContain('Yes');
        } finally {
            process.stdout.write = write;
        }
        expect(written).toEqual([]);
    });

    test('explain answers from the tables, and its exit code is the answer', async () => {
        expect(await tonto('explain', 'subkind', 'kind')).toMatchObject({ code: 0 });
        const refused = await tonto('explain', 'phase', 'role');
        expect(refused.code).toBe(1);
        expect(refused.out).toContain('intrinsic condition cannot narrow one that depends on something else');

        const association = await tonto('explain', '@membership', 'functional-complexes', 'collectives');
        expect(association.code).toBe(1);
        // A functional complex is at neither end of a membership as its
        // whole, so what it runs from is the answer.
        expect(association.out).toContain('It runs from collective.');
        expect((await tonto('explain', '@membership', 'collectives', 'quantities')).code).toBe(0);
    });

    test('and it answers by the pairs, not by the two margins', async () => {
        // What may bear an extrinsic mode is narrower than what may bear a
        // quality, so the union of the firsts and the union of the seconds
        // says something the table denies: that an extrinsic mode may inhere
        // in a process.
        const refused = await tonto('explain', '@characterization', 'extrinsic-mode', 'process');
        expect(refused.code).toBe(1);
        const reaches = refused.out.split('\n').find(line => line.includes('it runs to')) ?? '';
        expect(reaches).toContain('From an extrinsic-mode it runs to');
        expect(reaches).not.toContain('process');
        expect((await tonto('explain', '@characterization', 'quality', 'process')).code).toBe(0);

        // And the listing keeps the two apart.
        const listed = await tonto('explain', '@characterization');
        expect(listed.out).toMatch(/from extrinsic-mode\n\s+to [^\n]*(?<!process)\n/);
        expect(listed.out).toContain('from intrinsic-mode, quality');
    });

    test('an unknown option is refused rather than ignored', async () => {
        const written: string[] = [];
        const write = process.stderr.write.bind(process.stderr);
        process.stderr.write = (chunk: string | Uint8Array): boolean => (written.push(String(chunk)), true);
        try {
            expect(await run(['check', '--nope'])).toBe(2);
        } finally {
            process.stderr.write = write;
        }
        expect(written.join('')).toContain('unknown option --nope');
    });

    test('malformed --locations is a usage error, not a crash', async () => {
        const written: string[] = [];
        const write = process.stderr.write.bind(process.stderr);
        process.stderr.write = (chunk: string | Uint8Array): boolean => (written.push(String(chunk)), true);
        const directory = project('package ok\nkind Person\n');
        try {
            expect(await run(['check', directory, '--locations={bad'])).toBe(2);
            expect(await run(['gufo', directory, '--locations={"example.org/x":"y"}'])).toBe(2);
            expect(await run(['fetch', directory, '--locations=[]'])).toBe(2);
        } finally {
            process.stderr.write = write;
        }
        expect(written.join('')).toMatch(/--locations is not JSON[\s\S]*mapping key "example\.org\/x" is not an absolute HTTP\(S\) URL[\s\S]*must be a JSON object/);
    });
});
