import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AstUtils } from 'langium';
import { afterAll, describe, expect, test } from 'vitest';
import type { Model } from '../src/generated/ast.js';
import { generateGufo, type GufoOptions, type GufoResult } from '../src/gufo.js';
import { evaluateState, resolveAxioms, type StateRequest } from '../src/state/evaluate.js';
import { TRANSLATED_STATES } from './translations.fixture.js';

const command = process.env.PYSHACL ?? 'pyshacl', pyshacl = spawnSync(command, ['--version']).status === 0;
const folder = mkdtempSync(join(tmpdir(), 'tonto-shapes-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** The export of an ontology with its axioms, and with the facts of a state if there is one. */
async function exported(request: Omit<StateRequest, 'state'> & { state?: string }, options: GufoOptions = {}): Promise<GufoResult> {
    const { found, theory } = await resolveAxioms(request as StateRequest);
    expect(found.diagnostics).toEqual([]);
    const { packages, root } = theory!.schema.vocabulary, models = new Set(packages.map(pkg => AstUtils.findRootNode(pkg) as Model));
    const result = generateGufo([...models], { ...options, theories: new Map([[root, theory!]]) });
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return result;
}

async function shapesOf(ontology: string, axioms: string): Promise<{ text: string; result: GufoResult }> {
    const result = await exported({ ontology, axioms }, { snapshot: true });
    return { text: result.files.find(file => file.shapes)!.content, result };
}

/** The rules of an evaluator that a message of the shapes stands for. */
const meanings: [RegExp, string[]][] = [
    [/is stated to be one/, ['membership-contradicts-definition']],
    [/is stated to have/, ['tuple-contradicts-definition', 'exact-set-mismatch']],
    [/without what founds it/, ['definition-exceeds-ground']],
    [/has a value of another type/, ['refined-type-violated']],
    [/has another number|(Less|More) than \d+ values/, ['multiplicity-violated']],
    [/more than one of a disjoint set|exactly one of|at most one of/, ['disjointness-violated']],
    [/none of a complete set|exactly one of|at least one of/, ['coverage-violated']],
    [/not one of the listed types/, ['categorizer-enumeration-violated']],
    [/^The invariant/, ['invariant-violated']],
    [/ is unique, and /, ['unique-violated']],
    [/part of itself/, ['parthood-cycle']],
    [/constitutes itself/, ['constitution-cycle']],
    [/inheres in itself/, ['inherence-cycle']],
    [/depends historically on itself/, ['historical-dependence-cycle']],
    [/binds fewer than two/, ['relator-binds-one']],
    [/depends externally on what it inheres in/, ['depends-on-bearer']],
    [/^Person\.birthDate is not after Person\.deathDate/, ['end-before-beginning']],
    [/^Performance\.\S+ is not after Performance\./, ['part-outside-event', 'end-before-beginning']],
    [/^Person\.\S+ is not after Person\.performances\.|^Person\.performances\./, ['participant-outside-event']],
    [/^\S+ in \S+ does not hold/, ['subsets-violated']],
    [/^\S+ does not hold/, ['redefinition-violated']]
];

/** What the ontologies say already, or RDF cannot: that a state lists all the values of something. */
const elsewhere = new Set(['invalid-ultimate-sortal', 'incompatible-classifications', 'exact-set-mismatch']);

describe.runIf(pyshacl).concurrent('the shapes find what the evaluator finds', () => {
    test.each(TRANSLATED_STATES)('$name', async request => {
        const expected = await evaluateState(request), { state: _, queries: __, ...ontology } = request;
        const shapes = await exported(ontology, { snapshot: true }), data = await exported(request);
        expect(shapes.diagnostics.filter(d => d.code === 'gufo-axiom-withheld')).toEqual([]);
        const at = mkdtempSync(join(folder, 'run-')), [shapesFile, dataFile] = ['shapes.ttl', 'data.ttl'].map(name => join(at, name));
        writeFileSync(shapesFile, shapes.files.find(file => file.shapes)!.content);
        writeFileSync(dataFile, data.files[0].content);
        const report = await new Promise<string>(resolve => void execFile(command, ['-s', shapesFile, '-i', 'rdfs', dataFile], (_error, stdout, stderr) => resolve(stdout + stderr)));
        expect(report).toMatch(/^Conforms: (True|False)$/m);
        const messages = [...report.matchAll(/^\tMessage: (.*)$/gm)].map(([, message]) => message);
        const found = new Set(messages.flatMap(message => meanings.filter(([pattern]) => pattern.test(message)).flatMap(([, codes]) => codes)));
        for (const { code } of expected.diagnostics) if (!elsewhere.has(code) && !request.lostInGraph?.includes(code)) expect([...found], report).toContain(code);
        if (!expected.diagnostics.length && !request.also) expect(messages).toEqual([]);
    }, 60_000);
});

test('what a definition determines is computed in each query, and a claim is only checked', async () => {
    const { text } = await shapesOf('ontology shop\nkind Person { age: number }\nphase Adult specializes Person\nkind Ticket {\n    [*] -- [1] (holder) Person\n}',
        'definition: Adult iff age >= 18\ncontext Ticket { invariant forAdults: Adult(holder) }');
    expect(text).toContain('CONSTRUCT { $this a shop:Adult . }\nWHERE {\n  $this shop:Person.age ?age .\n  FILTER(?age >= 18)\n}');
    expect(text).toContain('Adult: {$this} is stated to be one, and its definition does not give that.');
    // The invariant asks for the age of the holder, not for whether the graph says "Adult".
    const invariant = text.slice(text.indexOf('The invariant forAdults'));
    expect(invariant).toContain('shop:Person.age');
    expect(invariant.slice(0, invariant.indexOf('"""', invariant.indexOf('"""') + 3))).not.toContain('shop:Adult');
    expect(text).toContain('sh:declare');
});

test('counts and classes of something defined are not left to the triples of a graph', async () => {
    const { text } = await shapesOf(`ontology work
kind Person
kind Company
role Employee specializes Person
relator Employment { @mediation [*] -- [1] (const employee) Person @mediation [*] -- [1] (const company) Company }
relation Person [*] -- worksFor -- [0..1] (employer) Company
relation Employee [*] -- uses -- [1] (desk) Desk
kind Desk`, 'definition: worksFor(p, c) iff some e: Employment | e.employee = p and e.company = c\ndefinition: Employee iff some employer');
    expect(text).not.toMatch(/sh:path work:Person\.worksFor/);
    expect(text).not.toMatch(/sh:class work:Employee/);
    expect(text).toContain('Person.employer [0..1]: {$this} has another number of them.');
    expect(text).toContain('Employee.desk [1]: {$this} has another number of them.');
});

test('a closure follows a relation that is defined as a path, and says so where it cannot', async () => {
    const model = `ontology firm
kind Person { grade: number }
relator Supervision { @mediation [*] -- hasBoss -- [1] (const boss) Person @mediation [0..1] -- hasReport -- [1] (const report) Person }
relation Person [*] -- reportsTo -- [0..1] (manager) Person`;
    const path = await shapesOf(model, 'definition: reportsTo(a, b) iff some s: Supervision | s.report = a and s.boss = b\ncontext Person { invariant: acyclic manager }');
    expect(path.text).toContain('$this (^firm:Supervision.hasReport/firm:Supervision.hasBoss)+ $this .');
    expect(path.result.diagnostics.map(d => d.code)).not.toContain('gufo-axiom-withheld');
    const compared = await shapesOf(model, 'definition: reportsTo(a, b) iff a.grade < b.grade\ncontext Person { invariant: acyclic manager }');
    expect(compared.result.diagnostics.filter(d => d.code === 'gufo-axiom-withheld').map(d => [d.severity, d.message])).toEqual([['warning',
        'The shapes leave out the invariant "acyclic manager", since it repeats manager, whose definition says more than which links connect two entities, and a property path cannot.']]);
});
