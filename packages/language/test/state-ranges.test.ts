import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { StateRequest } from '../src/index.js';
import { TontoSession } from '../src/api.js';
import { evaluateState } from './documents.js';

const ontology = `ontology clinic
type VisitType
kind Person { name: string scores: number [*] }
role Provider specializes Person
kind Case { cost: number }
kind Visit
subkind Urgent (: VisitType) specializes Visit
subkind Planned (instanceOf VisitType) specializes Visit
relation Case [*] -- staffedBy -- [*] (staff) Provider
relation Case [*] -- ledBy -- [0..1] (lead) Provider
relation Visit [*] -- servedBy -- [*] (Case) Provider
enum Level { low, high }`;
const state = `state S of clinic {
    individual Ana: Provider { name = "Ana" scores = {4, 5} }
    individual Bo : Provider, Person { name = "Bo" scores = 7 }
    individual Cy instanceOf Person { name = "Cy" }
    individual c1: Case { cost = 5 staff = {Ana, Bo} lead = Ana }
    individual c2: Case { cost = 9 staff = {} }
    individual v: Urgent { Case = Bo }
}`;
const run = (change: Partial<StateRequest>) => evaluateState({ ontology, state, ...change });
const answers = async (queries: string[], axioms = '') => {
    const { diagnostics, answers } = await run({ queries, axioms });
    expect(diagnostics).toEqual([]);
    return answers.map(a => a.result);
};
const said = async (change: Partial<StateRequest>) => (await run(change)).diagnostics.map(d => `${d.code}: ${d.message}`);

describe('what a variable stands for after a colon (relational-extension §6.1)', () => {
    test('the values of a path, just as after "in"', async () => {
        const formulas = ['all p SIGN c1.staff | some p.scores', '{ p SIGN c1.staff | 7 in p.scores }', 'some c: Case, p SIGN c.staff | p = c.lead', '#{ p SIGN c1.staff + c2.staff | true }',
            'all n SIGN Ana.scores | n > 3', '{ p SIGN { q: Person | some q.scores } | p.name = "Bo" }', 'all c: Case | all p, q SIGN c.staff | p != q implies p.name != q.name',
            '{ t SIGN Visit.subtypes | some t.instances }', '{ p SIGN Case.instances.staff | p != Ana }', 'some p SIGN c1.staff[Provider] | p = Bo', 'let team = c1.staff | #{ p SIGN team | true }',
            'some p SIGN Ana | some p.scores', '{ p SIGN {Ana, Cy} | some p.scores }', 'some n SIGN (Ana.scores else 0) | n = 4'];
        const [colon, word] = await Promise.all([':', 'in'].map(sign => answers(formulas.map(f => f.replace(' SIGN', sign === ':' ? ':' : ' in')))));
        expect(colon).toEqual(word);
        expect(colon).toEqual(['true', '{Bo}', 'true', '2', 'true', '{Bo}', 'true', '{Urgent}', '{Bo}', 'true', '2', 'true', '{Ana}', 'true']);
    });

    test('the instances of a type, before anything else that has its name', async () => {
        // The end of a visit is called like the type.
        const axioms = 'context Visit { let served = { p: self.Case | true } let cases = { c: Case | true } invariant one: #served = 1 and #cases = 2 }';
        expect(await answers(['{ c: Case | c.cost > 5 }', '{ l: Level | true }'], axioms)).toEqual(['{c2}', '{Level.low, Level.high}']);
    });

    test('the members of "self", a parameter and a "let"', async () => {
        const axioms = `let cheap = { c: Case | c.cost < 8 }
            let low(c: Case) = { p: c.staff | some n: p.scores | n < 5 }
            context Case {
                let known = { p: staff | some p.scores }
                invariant a: all p: staff | some p.name
                invariant b: all p: known | p in staff
                invariant c: all p: self.staff, n: p.scores | n > 3
                invariant d: all p: low(self) | p in staff
            }
            individual Eve: Provider { name = "Eve" }
            definition: Provider iff some c: cheap | self in c.staff or self = Eve`;
        expect(await answers(['{ p: Provider | true }', 'Provider.instances = {Eve, Ana, Bo}'], axioms)).toEqual(['{Eve, Ana, Bo}', 'true']);
    });

    test('and nothing that is not there', async () => {
        const axioms = (formula: string) => ({ axioms: `invariant a: ${formula}` });
        expect(await said(axioms('all p: Persn | some p.name'))).toEqual(['unresolved-reference: Unknown entity Persn.']);
        expect(await said(axioms('all c: Case | all p: c.staf | some p.name'))).toEqual(['navigation-end-unresolved: No member staf on Case.']);
        expect(await said(axioms('all p: staff | some p.name'))).toEqual(['unresolved-reference: Unknown entity staff.']);
        expect(await said(axioms('all n: number | n > 0'))).toEqual(['binding-over-datatype: number is a datatype, whose values cannot be listed. Name the values, as in "x: ages".']);
        // A variable is not visible where its own domain is written.
        expect(await said(axioms('all p: p.staff | p = p'))).toEqual(['unresolved-reference: Unknown entity p.staff.']);
        for (const domain of ['5 = 5', 'some Case.instances']) expect((await said(axioms(`all x: (${domain}) | x = x`)))[0], domain).toContain('expression-type-mismatch');
    });

    test('and not a type itself, where its instances are meant', async () => {
        const axioms = (formula: string) => ({ axioms: `invariant a: ${formula}` });
        expect(await said(axioms('all k: VisitType, v: k | v = v'))).toEqual(['expression-type-mismatch: k stands for the type itself here. Write "v: k.instances" for each of its instances.']);
        expect(await said(axioms('all k: VisitType | all v: k.instances | Visit(v)'))).toEqual([]);
        expect(await said(axioms('all p: (Person) | some p.name'))).toEqual(['expression-type-mismatch: Person names the type itself here. Write "p: Person" for each of its instances.']);
    });

    test('in the axioms that an import brings along, with the meaning that they have there', async () => {
        const root = mkdtempSync(join(tmpdir(), 'tonto-ranges-')), write = (name: string, text: string) => writeFileSync(join(root, name), text);
        write('tonto.json', '{}');
        write('people.tonto', 'ontology people axioms rules\nkind Person { age: number }\nrelation Person [*] -- knows -- [*] (known) Person');
        // The importing ontology has a type called like the end, and like the "let".
        write('shop.tonto', 'ontology shop\nimport people from <people.tonto>\nkind known\nkind grown\nrole Customer specializes people.Person');
        write('rules.axioms', `axioms rules of people
individual Ana: Person { age = 40 }
let grown = { p: Person | p.age > 17 }
invariant a: all p: grown, q: p.known | q != p
invariant b: all p: Ana | p.age = 40
context Person { invariant c: all p: known | p.age > 3 }`);
        const state = (age: number) => `state S of shop {\n    individual Bo: Customer { age = 20 }\n    individual Cy: people.Person { age = ${age} known = Bo }\n    individual k: known\n}`;
        const check = async (text: string) => (await evaluateState({ ontology: readFileSync(join(root, 'shop.tonto'), 'utf8'), ontologyPath: join(root, 'shop.tonto'), state: text, queries: ['{ x: known | true }', 'all p: people.Person, q: p.known | q.age > 3'] }));
        const found = await check(state(5));
        expect(found.diagnostics).toEqual([]);
        expect(found.answers.map(a => a.result)).toEqual(['{k}', 'true']);
        expect((await check(state(5).replace('age = 20', 'age = 2'))).diagnostics.map(d => d.message)).toEqual(['c fails for Cy, where p = Bo and p.age = 2.']);
    });

    test('but a parameter still takes a type', async () => {
        const axioms = 'let few = { c: Case | #c.staff < 2 }\nlet dear(c: few) iff c.cost > 8';
        expect(await said({ axioms })).toEqual(['expected-classifier: Only a type says what an argument can be, and few stands for values. Test it in the body, as in "c in few".']);
        expect(await said({ axioms: 'let dear(p: Case.staff) iff some p' }))
            .toEqual(['expected-classifier: Only a type says what an argument can be, and Case.staff stands for values. Test it in the body, as in "p in Case.staff".']);
    });
});

describe('a colon before the type of something', () => {
    test('says the same as "instanceOf"', async () => {
        const [colon, word] = await Promise.all([state, state.replace(/(individual \w+) ?:/g, '$1 instanceOf')].map(state => run({ state, queries: ['Provider.instances', 'Person.instances', 'Urgent.instances', 'Ana.types'] })));
        expect(colon.diagnostics).toEqual([]);
        expect(colon.answers).toEqual(word.answers);
        expect(await said({ state: state.replace('}\n}', '}\n    subkind Rare (: VisitType) specializes Visit\n    individual w: Rare\n    expect: Rare in VisitType.instances and w in Visit.instances\n}') })).toEqual([]);
    });

    test('in an ontology too', async () => {
        const session = new TontoSession(), word = ontology.replace('(: VisitType)', '(instanceOf VisitType)');
        const found = async (text: string) => (await session.validateText(text)).map(d => [d.code, d.message]);
        expect(await found(ontology)).toEqual(await found(word));
        // What a type is an instance of has to be of a higher order.
        expect((await found(ontology.replace('(: VisitType)', '(: Case)'))).map(([code]) => code)).toEqual((await found(word.replace('Urgent (instanceOf VisitType)', 'Urgent (instanceOf Case)'))).map(([code]) => code));
        expect((await session.formatText(ontology.replace('(: VisitType)', '(:   VisitType)')))).toContain('subkind Urgent (: VisitType) specializes Visit');
    });
});
