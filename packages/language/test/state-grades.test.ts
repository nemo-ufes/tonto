import { describe, expect, test } from 'vitest';
import { checkAxioms, evaluateHistory, evaluateState, type AxiomRequest, type SimulationHistory, type StateRequest } from '../src/index.js';

const ontology = `ontology school
abstractum Grade { remark: const string [0..1] }
subkind PassingGrade specializes Grade
enum LetterGrade specializes Grade { A, B, C, F }
enum PassFail specializes Grade { Passed, F }
kind Exam {
    points: number [0..1]
    [*] -- gradedWith -- [0..1] (grade) Grade
    [*] -- lettered -- [0..1] (letter subsets grade) LetterGrade specializes gradedWith
    [*] -- passedWith -- [0..1] (passing) PassingGrade
}`;
/** With a datatype too, the instances of Grade cannot be listed. */
const pointed = ontology + '\ndatatype PointGrade specializes Grade { points: const number }\ndatatype FineGrade specializes PointGrade { decimals: const number }';

const said = ({ diagnostics }: { diagnostics: { code: string; message: string }[] }) => diagnostics.map(d => `${d.code}: ${d.message}`);
const run = (body: string, request: Partial<StateRequest> = {}) => evaluateState({ ontology, state: `state S of school {\n${body}\n}`, ...request });
const stated = async (body: string, request?: Partial<StateRequest>) => said(await run(body, request));
const ask = async (body: string, queries: string[], request?: Partial<StateRequest>) => {
    const { diagnostics, answers } = await run(body, { ...request, queries });
    expect(diagnostics).toEqual([]);
    return answers.map(a => a.result);
};
const checked = async (axioms: string, request: Partial<AxiomRequest> = {}) => said(await checkAxioms({ ontology, axioms, ...request }));
const exam = (fact: string, name = 'e') => `individual ${name}: Exam {\n${fact}\n}`;

describe('the literals of an enumeration below a class', () => {
    test('are instances of it in every state', async () => {
        expect(await ask('', ['LetterGrade.instances', 'Grade.instances', '#Grade.instances', 'Grade(LetterGrade.A)', 'LetterGrade.A.types'])).toEqual([
            '{LetterGrade.A, LetterGrade.B, LetterGrade.C, LetterGrade.F}',
            '{LetterGrade.A, LetterGrade.B, LetterGrade.C, LetterGrade.F, PassFail.Passed, PassFail.F}', '6', 'true', '{LetterGrade, Grade}']);
    });

    test('are written where the class is expected, without the enumeration if only one has it', async () => {
        const body = [exam('grade = A'), exam('LetterGrade.B in grade', 'f'), exam('letter = F', 'g'), exam('grade = Passed', 'h'), 'individual i: Exam\ngradedWith(i, C)'].join('\n');
        expect(await ask(body, ['e.grade', 'f.grade', 'g.grade', 'h.grade', 'i.grade'])).toEqual(['{LetterGrade.A}', '{LetterGrade.B}', '{LetterGrade.F}', '{PassFail.Passed}', '{LetterGrade.C}']);
        expect(await stated(exam('grade = F'))).toEqual([expect.stringMatching(/^unresolved-reference: Unknown entity F\. For the literal, write LetterGrade\.F or PassFail\.F\./)]);
        expect(await ask(exam('grade = PassFail.F'), ['e.grade'])).toEqual(['{PassFail.F}']);
    });

    test('give way to an individual with their name', async () => {
        expect(await ask('individual A: Grade\n' + exam('grade = A'), ['e.grade'])).toEqual(['{A}']);
        expect(await ask('individual A: Grade\n' + exam('grade = LetterGrade.A'), ['e.grade'])).toEqual(['{LetterGrade.A}']);
    });

    test('are tested for and selected as the instances of a class are', async () => {
        const axioms = `context Exam {
    invariant noF: LetterGrade.F not in grade
    invariant lettered: some grade implies LetterGrade(grade)
    definition: points = 10 * #{ l: LetterGrade | l in grade and l = LetterGrade.A }
}`;
        expect(await ask(exam('grade = A'), ['e.points', 'e.grade[LetterGrade]', 'e.grade[PassFail]', 'some l: LetterGrade | l in e.grade'], { axioms })).toEqual(['10', '{LetterGrade.A}', '{}', 'true']);
        const { diagnostics } = await run([exam('grade = LetterGrade.F'), exam('grade = Passed', 'f')].join('\n'), { axioms });
        expect(diagnostics.map(d => [d.code, d.message])).toEqual([['invariant-violated', expect.stringMatching(/^noF fails for e, where grade = LetterGrade\.F/)],
            ['invariant-violated', expect.stringMatching(/^lettered fails for f, where grade = PassFail\.Passed/)]]);
        expect(await checked('context Exam { invariant: letter[PassFail] = {} }')).toEqual([expect.stringContaining('LetterGrade and PassFail have no value in common')]);
    });

    test('are counted at the other end, whether or not something has them', async () => {
        const bounded = ontology.replace('[*] -- lettered', '(exams) [1..*] -- lettered');
        const { diagnostics } = await run([exam('letter = A'), exam('letter = B', 'f'), exam('letter = C', 'g')].join('\n'), { ontology: bounded });
        expect(diagnostics.map(d => d.message)).toEqual(['LetterGrade.F.exams requires [1..*], found {}.']);
    });

    test('have attributes that facts give, also permanently in the axioms', async () => {
        const axioms = 'LetterGrade.A.remark = "excellent"\nindividual Merit: Grade { remark = "with merit" }';
        expect(await ask('LetterGrade.B.remark = "good"\n' + exam('grade = A'), ['e.grade.remark', '{ l: LetterGrade | some l.remark }', 'Merit.remark'], { axioms }))
            .toEqual(['"excellent"', '{LetterGrade.A, LetterGrade.B}', '"with merit"']);
        expect(await stated('LetterGrade.A.remark = "poor"', { axioms })).toEqual(['exact-set-mismatch: LetterGrade.A.remark has unexpected {"poor"}.']);
        expect(await stated('LetterGrade.D.remark = "good"')).toEqual([expect.stringMatching(/^unresolved-reference: LetterGrade has no literal D\. It has A, B, C, F\./)]);
    });

    test('are the only instances of the enumeration, while the class has individuals of its own', async () => {
        expect(await ask('individual Honors: Grade\n' + exam('grade = Honors'), ['e.grade', 'Grade.instances - LetterGrade.instances - PassFail.instances', 'LetterGrade(e.grade)'])).toEqual(['{Honors}', '{Honors}', 'false']);
        for (const claim of ['individual Honors: LetterGrade', 'individual Honors: Grade\nLetterGrade(Honors)']) {
            expect(await stated(claim)).toEqual(['expected-classifier: LetterGrade is an enumeration. Only a class fits here.']);
        }
    });

    test('can come to be instances of a class beside the enumeration', async () => {
        expect(await ask(exam('passing = A'), ['PassingGrade.instances', '#LetterGrade.A.types'])).toEqual(['{LetterGrade.A}', '3']);
        expect(await ask('', ['PassingGrade.instances', '{ l: LetterGrade | PassingGrade(l) }'], { axioms: 'definition: PassingGrade iff LetterGrade(self) and self != LetterGrade.F' }))
            .toEqual(['{LetterGrade.A, LetterGrade.B, LetterGrade.C}', '{LetterGrade.A, LetterGrade.B, LetterGrade.C}']);
    });

    test.each([
        ['grade = LetterGrade', 'expression-type-mismatch: LetterGrade is an enumeration and no value. Name one of its literals, as in LetterGrade.A.'],
        ['letter = Passed', 'expression-type-mismatch: Expected a literal of LetterGrade for e.letter, found Passed. It has A, B, C, F.'],
        ['grade = 3', 'expression-type-mismatch: Expected Grade for e.grade, found 3.']
    ])('a state cannot say %s', async (fact, message) => {
        expect(await stated(exam(fact))).toEqual([message]);
    });
});

describe('the values of a datatype below a class', () => {
    const request = { ontology: pointed };

    test('are written where the class is expected, with the name of the datatype', async () => {
        const body = [exam('grade = PointGrade { points = 8 }'), exam('grade = FineGrade { points = 5 decimals = 1 remark = "narrow" }', 'f'), exam('grade = A', 'g')].join('\n');
        expect(await ask(body, ['e.grade', 'e.grade[PointGrade].points', 'f.grade.remark', 'PointGrade(f.grade)', 'FineGrade(e.grade)', 'e.grade = PointGrade { points = 4 + 4 }', 'Exam.instances.grade[PointGrade].points'], request))
            .toEqual(['{PointGrade { points = 8 }}', '8', '"narrow"', 'true', 'false', 'true', '{8, 5}']);
    });

    test('are values, so that equal attributes make one and a value has no other fact', async () => {
        const body = [exam('grade = PointGrade { points = 8 }'), exam('grade = PointGrade { points = 8 }', 'f')].join('\n');
        expect(await ask(body, ['e.grade = f.grade', '#Exam.instances.grade'], request)).toEqual(['true', '1']);
        expect(await stated(exam('grade = PointGrade { }'), request)).toEqual(['multiplicity-violated: PointGrade.points requires [1], found {}.']);
        expect((await stated('individual p: PointGrade', request)).length).toBe(1);
    });

    test.each([
        ['invariant: all g: Grade | some g', 'Grade'],
        ['invariant: #Grade.instances > 3', 'Grade'],
        ['context Grade { invariant: some remark }', 'Grade'],
        ['definition: PassingGrade iff some remark', 'Grade']
    ])('keep the instances of the class from being listed: %s', async axioms => {
        expect(await checked(axioms, request)).toEqual([expect.stringMatching(/^binding-over-datatype: .*(The values of the datatype PointGrade are among the instances of Grade, and cannot be listed\.)/)]);
        expect(await checked('invariant: all g: LetterGrade | g != LetterGrade.F or true', request)).toEqual([]);
        expect(await checked('invariant: all g in Exam.instances.grade[PointGrade] | g.points >= 0', request)).toEqual([]);
    });

    test('can be put together by an equation', async () => {
        const axioms = 'context Exam { definition: grade = PointGrade { points = (points else 0) } }';
        expect(await ask(exam('points = 7') + '\nindividual f: Exam', ['e.grade', 'f.grade'], { ...request, axioms })).toEqual(['{PointGrade { points = 7 }}', '{PointGrade { points = 0 }}']);
    });

    test('can be said to be instances of another class below that one', async () => {
        const body = `PassingGrade(PointGrade { points = 9 })\n${exam('grade = PointGrade { points = 9 }')}\n${exam('grade = PointGrade { points = 2 }', 'f')}`;
        expect(await ask(body, ['PassingGrade(e.grade)', 'PassingGrade(f.grade)', 'Exam.instances.grade[PassingGrade]'], request)).toEqual(['true', 'false', '{PointGrade { points = 9 }}']);
        expect(await stated('PassingGrade(9)', request)).toEqual(['syntax-error: PassingGrade(…) classifies an individual, and this is a value.']);
        expect(await stated('PassingGrade(PointGrade { })', request)).toEqual(['multiplicity-violated: PointGrade.points requires [1], found {}.']);
        expect(await stated('Exam(PointGrade { points = 9 })', request)).toEqual(['expression-type-mismatch: Expected Exam for the argument of Exam, but PointGrade and Exam are of different kinds.']);
        expect(await stated('LetterGrade(PointGrade { points = 9 })', request)).toEqual(['expected-classifier: LetterGrade is an enumeration. Only a class fits here.']);
    });

    test('are not numbers, even if the datatype says that they are both', async () => {
        const mixed = 'ontology school\nabstractum Quantity\ndatatype Weight specializes Quantity, number\nenum Size specializes Quantity { small, large }\n' +
            'kind Box { weight: Weight [0..1] [*] -- hasAmount -- [0..1] (amount) Quantity }';
        const box = (fact: string) => run(`individual b: Box {\n${fact}\n}`, { ontology: mixed, queries: ['b.weight + 1'] });
        expect(said(await box('amount = 3'))).toEqual(['expression-type-mismatch: Expected Quantity for b.amount, found 3. A value of Weight is a number, which only an attribute or an end typed by Weight takes.']);
        expect((await box('weight = 3\namount = small')).answers.map(a => a.result)).toEqual(['4']);
        expect(said(await checkAxioms({ ontology: mixed, axioms: 'invariant: all q: Quantity | some q' }))).toEqual([expect.stringMatching(/^binding-over-datatype: The values of the datatype Weight are among/)]);
    });
});

describe('literals and values in a history', () => {
    const relation = 'rel:school::Exam->school::Grade::gradedWith';
    const at = (targets: unknown[], request: { axioms?: string; queries?: string[] } = {}) => evaluateHistory({ ontology: pointed, position: targets.length - 1, queries: ['e.grade'], ...request,
        history: { states: targets.map(target => ({ types: {}, individuals: { e: { id: 'e', nature: 'endurant', status: 'mutable', classes: ['school::Exam'], values: {} } },
            links: [{ relation, source: 'e', target, status: 'present' }] })) } as SimulationHistory });

    test('are written by a simulator as a name, or as an object with the attributes', async () => {
        for (const [target, result] of [['LetterGrade.F', 'LetterGrade.F'], ['A', 'LetterGrade.A'], [{ points: 8 }, 'PointGrade { points = 8 }']] as const) {
            expect(await at([target])).toMatchObject({ diagnostics: [], answers: [{ result: `{${result}}` }] });
        }
        expect(said(await at(['F']))).toEqual([`invalid-history: F can be LetterGrade.F or PassFail.F in a link of ${relation}. Give the enumeration too.`]);
    });

    test('keep what the axioms say of them at every position', async () => {
        expect(await at(['A', 'B'], { axioms: 'LetterGrade.B.remark = "good"', queries: ['e.grade.remark'] })).toMatchObject({ diagnostics: [], answers: [{ result: '"good"' }] });
    });
});
