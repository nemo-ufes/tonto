import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { evaluateState, resolveAxioms, type StateRequest } from '../src/state/evaluate.js';
import { translate } from '../src/translations.js';
import { TRANSLATED_STATES } from './translations.fixture.js';

const souffle = spawnSync('souffle', ['--version']).status === 0;
const folder = mkdtempSync(join(tmpdir(), 'tonto-datalog-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function program(request: Omit<StateRequest, 'state'> & { state?: string }) {
    const { found, theory } = await resolveAxioms(request as StateRequest);
    expect(found.diagnostics).toEqual([]);
    return translate(theory!, 'datalog', 'shop.dl', 'shop.tonto');
}

/** A value as Soufflé writes it, where a state marks a string and a date. */
const plain = (value: string) => /^"/.test(value) ? JSON.parse(value) as string : /^\w+ "(.*)"$/.exec(value)?.[1] ?? (/^-?[\d.]+$/.test(value) ? String(Number(value)) : value);
const members = (answer: string) => answer.startsWith('{') ? answer.slice(1, -1).split(', ').filter(Boolean) : [answer];

describe.runIf(souffle)('a Datalog program finds what the evaluator finds', () => {
    test.each(TRANSLATED_STATES)('$name', async request => {
        const expected = await evaluateState(request), { text, warnings } = await program(request);
        expect(warnings).toEqual([]);
        const out = mkdtempSync(join(folder, 'run-')), file = join(out, 'program.dl');
        writeFileSync(file, text);
        const { stderr, status } = spawnSync('souffle', ['-w', '-D', out, file], { encoding: 'utf8' });
        expect([status, stderr]).toEqual([0, '']);
        const rows = (name: string) => readFileSync(join(out, `${name}.csv`), 'utf8').split('\n').slice(0, -1);
        expect([...new Set(rows('violation').map(row => row.split('\t')[0]))].sort()).toEqual([...new Set([...expected.diagnostics.map(d => d.code), ...request.also ?? []])].sort());
        for (const [i, { result }] of expected.answers.entries()) expect(rows(`answer_${i + 1}`).map(plain).sort()).toEqual(members(result).map(plain).sort());
    });
});

test('every state of the fixture has an answer for each query or a violation', async () => {
    for (const request of TRANSLATED_STATES) {
        const { diagnostics, answers } = await evaluateState(request);
        expect([request.name, diagnostics.length > 0]).toEqual([request.name, !request.queries.length]);
        expect(answers.length).toBe(diagnostics.length ? 0 : request.queries.length);
    }
});

test('a claim is kept apart from what is computed', async () => {
    const { text } = await program(TRANSLATED_STATES.find(s => s.state.includes('state Census'))!);
    expect(text).toContain('claimed_Adult("Bo").');
    expect(text).toContain('Adult(adult) :- Person(adult)');
    expect(text).toContain('violation("membership-contradicts-definition", "Adult", x) :- claimed_Adult(x), !Adult(x).');
    expect(text).not.toMatch(/^Adult\("Bo"\)\.$/m);
});

test('whole numbers stay exact, and decimals are approximated with a notice', async () => {
    const whole = await program({ ontology: 'ontology shop\nkind Order { total: number }', axioms: 'context Order { invariant: total > 0 }' });
    expect(whole.text).toContain('.decl Order_total(x: symbol, y: number)');
    expect(whole.information).toEqual([]);
    const decimal = await program({ ontology: 'ontology shop\nkind Order { total: number }', axioms: 'context Order { invariant: total > 0.5 }' });
    expect(decimal.text).toContain('.decl Order_total(x: symbol, y: float)');
    expect(decimal.information.map(d => d.code)).toEqual(['datalog-numbers-approximated']);
});

test('an axiom without a translation is reported, with what depends on it', async () => {
    const { text, warnings } = await program({
        ontology: 'ontology shop\ndatatype Bill { due: date amount: number }\nkind Order { total: number bill: Bill }',
        axioms: 'context Order {\n    definition: bill = Bill { due = date "2026-01-31" amount = total }\n    invariant payable: bill.amount > 0\n}'
    });
    expect(warnings.map(d => [d.code, d.line, d.message.split(', since')[0]])).toEqual([
        ['datalog-axiom-withheld', 2, 'The Datalog export leaves out bill'],
        ['datalog-axiom-withheld', 3, 'The Datalog export leaves out Order.bill [1]'],
        ['datalog-axiom-withheld', 3, 'The Datalog export leaves out payable']
    ]);
    expect(text).not.toContain('payable');
});

test('a value below a class that only an equation puts together is reported, with what depends on it', async () => {
    const { warnings } = await program({
        ontology: 'ontology school\nabstractum Grade\ndatatype PointGrade specializes Grade { points: const number }\nkind Exam { points: number (exams) [*] -- gradedWith -- [0..1] (grade) Grade }',
        axioms: 'context Exam {\n    definition: grade = PointGrade { points = points }\n    invariant enough: points > 4\n}'
    });
    expect(warnings.map(d => d.message)).toEqual([
        'The Datalog export leaves out grade, since it puts together a value of PointGrade, and a rule selects among the values that there are.',
        'The Datalog export leaves out Exam.grade [0..1], since it depends on grade, for which there are no rules here.'
    ]);
});
