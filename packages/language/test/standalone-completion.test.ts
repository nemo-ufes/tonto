import { join } from 'node:path';
import { EmptyFileSystem, URI } from 'langium';
import { beforeAll, describe, expect, test } from 'vitest';
import { createTontoServices } from '../src/index.js';
import { standaloneSymbols } from '../src/lsp/standalone-completion.js';
import type { StandaloneSymbol } from '../src/lsp/standalone.js';
import { publicationWorkspace } from '../src/publication/workspace.js';

const ontology = `ontology fleet
enum Color { red, green }
datatype Address { street: const string city: const string }
kind Person { married: boolean home: Address born: const date favorite: Color }
role Rider specializes Person
kind Company
kind Bicycle { color: Color price: number }
subkind Tandem specializes Bicycle { price: number }
relation Person (rider) [0..1] -- rides -- [*] (bicycles) Bicycle
relation Person (staff) [*] -- worksFor -- [*] (employers) Company`;

type Completing = (body: string, format?: 'axioms' | 'state') => StandaloneSymbol[];

/** What is proposed at `§` in axioms or in a state of an ontology. */
async function completing(ontology: string, individuals = ''): Promise<Completing> {
    const { shared } = createTontoServices(EmptyFileSystem), { workspace } = shared, [, name] = /^ontology (\w+)/.exec(ontology)!;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const doc = workspace.LangiumDocumentFactory.fromString(ontology, URI.file(join(process.cwd(), `${name}.tonto`)));
    workspace.LangiumDocuments.addDocument(doc);
    await workspace.DocumentBuilder.build([doc], { validation: true });
    const ws = publicationWorkspace(shared);
    return (body, format = 'axioms') => {
        const text = (format === 'state' ? `state S of ${name} {\n` : `axioms a of ${name}\n`) + individuals + body;
        return standaloneSymbols(ws, { document: { source: `file:///example/a.${format}`, text: text.replace('§', '') }, offset: text.indexOf('§') });
    };
}

let complete: Completing;
beforeAll(async () => { complete = await completing(ontology, 'individual Ana instanceOf Person\nindividual Red instanceOf Tandem\n'); });
const labels = (body: string, format?: 'axioms' | 'state') => complete(body, format).map(s => s.label);
const classes = ['Person', 'Rider', 'Company', 'Bicycle', 'Tandem'];
/** What is proposed before everything else. */
const first = (body: string, format?: 'axioms' | 'state') => {
    const found = complete(body, format);
    return found.filter(s => s.rank === found[0]?.rank).map(s => s.label);
};

describe('what completion proposes', () => {
    test.each([
        ['context §', classes],
        ['context Person { invariant: some home }\nindividual Bo instanceOf Person, §', classes],
        ['invariant: all p: §', [...classes, 'Color']],
        ['individual Bo: §', classes],
        ['individual Bo: Person, §', classes],
        ['let cheap(b: Bicycle) iff b.price < 3\nlet both(b: Bicycle, p: Person) iff b.rider = p\ninvariant: some Bicycle.instances[§', ['cheap', ...classes]],
        ['let near(x: §', [...classes, 'Color', 'Address', 'string', 'number', 'boolean', 'date', 'time', 'datetime']]
    ])('only types where a type is due: %s', (body, expected) => {
        expect(labels(body)).toEqual(expected);
    });

    test('a sum, a least and a greatest value where a value can stand', () => {
        const totals = ['sum', 'min', 'max'], offered = (body: string) => labels(body).filter(label => totals.includes(label));
        for (const place of ['context Bicycle { definition: price = §', 'context Person { invariant: §', 'context Person { invariant: 3 < §', 'invariant: all p: Person | #p.bicycles = §', 'context Person { invariant: sum b: bicycles | §']) {
            expect(offered(place), place).toEqual(totals);
        }
        for (const place of ['§', 'invariant: all p: §', 'context Person { invariant: some home §', 'context Person { invariant: sum §', 'context Person { invariant: 3 < sum b: §', 'invariant: all p: Person | p.§', 'context Person { invariant: unique §']) {
            expect(offered(place), place).toEqual([]);
        }
        expect(first('invariant: all p: Person | 100 > sum b: p.bicycles | §')).toEqual(['p', 'b']);
        expect(labels('invariant: all p: Person | 100 > sum b: p.bicycles | b.§')).toEqual(['color', 'price', 'rider', 'types']);
    });

    test('what can be defined, after the word for it', () => {
        expect(labels('definition: §')).toEqual([...classes, 'rides', 'worksFor']);
        expect(labels('definition §')).toEqual([]);
    });

    test.each([
        'individual §', 'let §', 'invariant §', 'context Person { invariant §', 'invariant: all §', 'invariant: all p, §', 'invariant: { p in Person.instances | some home }\nlet f(§'
    ])('nothing where a new name is due: %s', body => {
        expect(labels(body)).toEqual([]);
    });

    test.each([
        ['§', ['definition', 'invariant', 'conjecture', 'independence', 'context', 'let', 'former', 'individual', 'no']],
        ['individual Bo §', ['instanceOf']],
        ['context Person { invariant: some home §', ['and', 'or', 'implies', 'iff', 'else']],
        ['invariant: all p: Person | p.home §', ['in', 'subsets', 'disjoint', 'not', 'and', 'or', 'implies', 'iff', 'else']],
        ['invariant: all p: Person | p.home not §', ['in']],
        ['definition: rides(p, b) §', ['iff']]
    ])('the words that the grammar admits: %s', (body, expected) => {
        expect(complete(body).filter(s => s.kind === 'keyword').map(s => s.label)).toEqual(expected);
    });

    test('a new line can begin another statement or go on with the last one', () => {
        const words = complete('context Person {\n    invariant: some home\n    §').filter(s => s.kind === 'keyword').map(s => s.label);
        expect(words.slice(0, 5).sort()).toEqual(['conjecture', 'definition', 'independence', 'invariant', 'let']);
        expect(words.slice(5)).toEqual(['and', 'or', 'implies', 'iff', 'else']);
    });

    test('the members of the context, and only the ends where a constraint takes ends', () => {
        const attributes = ['married', 'home', 'born', 'favorite'], ends = ['bicycles', 'employers'];
        expect(labels('context Person { definition: §')).toEqual([...attributes, ...ends]);
        expect(labels('context Person { §')).toEqual(['definition', 'invariant', 'conjecture', 'independence', 'let']);
        for (const start of ['invariant:', 'invariant once:', 'conjecture:', 'independence open:']) {
            expect(labels(`context Person { ${start} §`), start).toEqual(expect.arrayContaining(['unique', 'acyclic', 'some']));
            expect(labels(`context Person { ${start} unique §`), start).toEqual([...attributes, ...ends]);
            expect(labels(`context Person { ${start} unique home, §`), start).toEqual([...attributes, ...ends]);
            expect(labels(`context Person { ${start} acyclic §`), start).toEqual(ends);
        }
        // Outside of a context there is nothing that they could be about, and within a formula they are no part of it.
        for (const elsewhere of ['invariant: §', 'context Person { invariant: some home and §', 'context Person { definition: home = §']) expect(labels(elsewhere), elsewhere).not.toContain('unique');
    });

    test('an attribute that is declared again is one member, as the nearest type has it', () => {
        const prices = (body: string) => complete(body).filter(s => s.label === 'price').map(s => s.detail);
        expect(prices('invariant: all t: Tandem | t.§')).toEqual(['Tandem.price: number']);
        expect(prices('invariant: all b: Bicycle | b.§')).toEqual(['Bicycle.price: number']);
    });

    test('variables of earlier domains, in a later one', () => {
        expect(labels('invariant: all p: Person, b in p.§')).toEqual(['married', 'home', 'born', 'favorite', 'bicycles', 'employers', 'types']);
        expect(first('invariant: all p: Person, b in §')).toEqual(['p']);
        expect(first('invariant: some { p: Person | some b in p.bicycles | §')).toEqual(['p', 'b']);
    });

    test('types and paths, for what a variable stands for after a colon', () => {
        const members = ['married', 'home', 'born', 'favorite', 'bicycles', 'employers'];
        expect(labels('invariant: all p: Person, b: §')).toEqual(['p', ...classes, 'Color']);
        expect(labels('context Person { invariant: all b: §')).toEqual([...members, 'self', ...classes, 'Color']);
        for (const path of ['invariant: all p: Person, b: p.§', 'invariant: { p: Person | some b: p.§', 'context Person { invariant: some b: §']) expect(first(path), path).toEqual(expect.arrayContaining(members));
        expect(labels('invariant: all t: Bicycle.§')).toEqual(['types', 'instances', 'supertypes', 'subtypes']);
        expect(labels('expect: all b: Ana.§\n}', 'state')).toEqual([...members, 'types']);
        expect(labels('subkind Van (: §\n}', 'state')).toEqual([...classes, 'Van']);
        // What an axiom says is no domain.
        for (const axiom of ['invariant a: §', 'context Person { invariant: §', 'context Person { invariant a: §']) expect(labels(axiom), axiom).toContain('not');
        expect(labels('expect: §\n}', 'state')).toContain('not');
    });

    test('what an individual can have after its type, however that is written', () => {
        for (const type of [': Person', ' instanceOf Person']) expect(first(`individual Bo${type} { favorite = §`), type).toEqual(['Color.red', 'Color.green']);
    });

    test.each([
        ['context Person { invariant: favorite = §', ['Color.red', 'Color.green']],
        ['invariant: all p: Person, b in p.bicycles | b.color != §', ['Color.red', 'Color.green']],
        ['context Person { invariant: favorite in {Color.red, §', ['Color.red', 'Color.green']],
        ['invariant: all p: Person | p.married = §', ['true', 'false']],
        ['context Bicycle { color = §', ['Color.red', 'Color.green']],
        ['invariant: all p: Person | p = §', ['Ana']]
    ])('first what the other side can be equal to: %s', (body, expected) => {
        expect(first(body)).toEqual(expected);
    });

    test.each([
        ['Ana.favorite = §', ['Color.red', 'Color.green']],
        ['Ana.married = §', ['true', 'false']],
        ['Ana.born = §', ['date']],
        ['Ana.home = §', ['Address']],
        ['Ana.home = Address { §', ['street', 'city']],
        ['Ana.home = Address { street = "x" §', ['street', 'city']],
        ['Ana.bicycles = {§', ['Red', 'individual', 'Ana']],
        ['individual Bo instanceOf Person { favorite = §', ['Color.red', 'Color.green']],
        ['rides(Ana, §', ['Red', 'individual', 'Ana']],
        ['Person(§', ['Ana', 'Red']],
        ['Red in Ana.§', ['married', 'home', 'born', 'favorite', 'bicycles', 'employers']]
    ])('only what a fact can say: %s', (body, expected) => {
        expect(labels(body)).toEqual(expected);
        expect(labels(body + ' }', 'state')).toEqual(expected);
    });

    test('the items and the types of a state', () => {
        expect(complete('§ }', 'state').filter(s => s.kind === 'keyword').map(s => s.label)).toEqual(expect.arrayContaining(['individual', 'expect', 'subkind', 'role']));
        expect(labels('subkind Van §\n}', 'state')).toEqual(['of', 'specializes']);
        expect(labels('subkind Van specializes §\n}', 'state')).toEqual([...classes, 'Van']);
        expect(labels('expect §\n}', 'state')).toEqual(['violation']);
        expect(labels('expect violation of §\n}', 'state')).toEqual(expect.arrayContaining(['Address.street [1]', '"coverage-violated"']));
        expect(first('expect: Ana.favorite = §\n}', 'state')).toEqual(['Color.red', 'Color.green']);
        expect(labels('expect: §\n}', 'state')).not.toContain('self');
    });

    test('a mistake in another statement, before or after, does not matter', () => {
        for (const body of ['invariant: some (Person\ninvariant: all p: Person | p.§', 'invariant: all p: Person | p.§\ninvariant: some Person instances and']) {
            expect(labels(body), body).toEqual(['married', 'home', 'born', 'favorite', 'bicycles', 'employers', 'types']);
        }
        expect(labels('invariant: some )\ncontext §')).toEqual(classes);
    });
});

describe('literals and values below a class of abstract individuals', () => {
    let complete: Completing;
    beforeAll(async () => {
        complete = await completing(`ontology school
abstractum Grade { remark: const string [0..1] }
enum LetterGrade specializes Grade { A, B }
datatype PointGrade specializes Grade { points: const number }
abstractum Level
enum Stage specializes Level { early, late }
enum Color { red }
kind Exam {
    color: Color
    [*] -- gradedWith -- [0..1] (grade) Grade
    [*] -- lettered -- [0..1] (letter subsets grade) LetterGrade specializes gradedWith
}`);
    });
    const first = (body: string, format?: 'axioms' | 'state') => complete(body, format).filter((s, i, all) => s.rank === all[0].rank).map(s => s.label);
    const all = (body: string, format?: 'axioms' | 'state') => complete(body, format).map(s => s.label);

    test('come first where an instance of the class is expected', () => {
        const graded = ['LetterGrade.A', 'LetterGrade.B', 'PointGrade'];
        expect(first('individual e: Exam { grade = § }\n}', 'state')).toEqual(graded);
        expect(first('individual e: Exam\ngradedWith(e, §)\n}', 'state')).toEqual(graded);
        expect(first('context Exam { invariant: some grade and grade = § }')).toEqual(graded);
        // A value of one datatype is no literal of an enumeration, though both are grades.
        expect(first('context Exam { invariant: some letter and letter = § }')).toEqual(['LetterGrade.A', 'LetterGrade.B']);
        expect(first('individual e: Exam { letter = § }\n}', 'state')).toEqual(['LetterGrade.A', 'LetterGrade.B']);
    });

    test('begin facts of their own, which other literals have not', () => {
        expect(all('§')).toEqual(expect.arrayContaining(['LetterGrade.A', 'Stage.early']));
        expect(all('§')).not.toContain('Color.red');
        expect(all('LetterGrade.§')).toEqual(['A', 'B']);
        expect(all('LetterGrade.A.§')).toEqual(['remark']);
        expect(all('Color.§')).toEqual([]);
    });

    test('are gone through by their enumeration, and not by a class that has the values of a datatype too', () => {
        expect(all('invariant: all g: §')).toEqual(expect.arrayContaining(['LetterGrade', 'Level', 'Exam']));
        expect(all('invariant: all g: §')).not.toContain('Grade');
        expect(all('context §')).toEqual(['Level', 'Exam']);
        expect(all('context Exam { invariant: some grade[§] }')).toEqual(['Grade', 'Level', 'Exam', 'LetterGrade', 'PointGrade']);
    });
});

test('an end without a name is proposed by its type in a state, and not in axioms', async () => {
    const at = await completing('ontology shop\nkind Customer\nkind Product\nrelator Purchase {\n    @mediation [*] -- [1] (const) Customer\n    @mediation [*] -- [1] (const) Product\n}', 'individual P1: Purchase\n');
    const all = (body: string, format?: 'axioms' | 'state') => at(body, format).map(s => s.label);
    expect(all('individual P2: Purchase { §', 'state')).toEqual(expect.arrayContaining(['customer', 'product']));
    expect(all('expect: some P1.§', 'state')).toEqual(expect.arrayContaining(['customer', 'product']));
    expect(all('expect violation of Purchase.§', 'state')).toEqual(expect.arrayContaining(['customer [1]', 'product [1]']));
    expect(all('invariant: some P1.§')).not.toContain('customer');
});
