import { writeFileSync } from 'node:fs';
import { EmptyFileSystem } from 'langium';
import { describe, expect, test } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { AXIOM_CASES, type AxiomExample } from '../src/cli/axiom-rules.js';
import { checkAxiomExample } from '../src/cli/rules.js';
import type { StateResult } from '../src/state/evaluate.js';
import type { Repair, StateDiagnostic } from '../src/state/syntax.js';
import { createTontoServices } from '../src/tonto-module.js';

const services = createTontoServices(EmptyFileSystem);
let n = 0;
const check = (example: AxiomExample) => checkAxiomExample(services, ++n, example);
const all = ({ diagnostics, warnings = [], information = [], hints = [] }: StateResult) => [...diagnostics, ...warnings, ...information, ...hints];

/** The example with the edits of a repair, wherever they are. */
function repaired(example: AxiomExample, { edits }: Repair, files: ReadonlyMap<string, string>, nameOf: (source: string) => string | undefined): AxiomExample {
    const result = { ...example, others: { ...example.others } };
    for (const source of new Set(edits.map(e => e.source))) {
        const name = nameOf(source)!, text = TextDocument.applyEdits(TextDocument.create('', '', 0, files.get(name)!), edits.filter(e => e.source === source));
        if (Object.hasOwn(result.others, name)) result.others[name] = text;
        else if (name.endsWith('.axioms')) result.axioms = text;
        else if (name.endsWith('.state')) result.state = text;
        else result.ontology = text;
    }
    return example.others ? result : { ...result, others: undefined };
}

/** Repairs that leave more to do, each with the reason why they are offered all the same. */
const partial: Record<string, string> = {
    'definition-target-ambiguous: Change to "Company.recommends"': 'Both relations have the name, and only the author knows which one the formula is about. This one fits the other.',
    'association-without-name: Name the end at Product "product"': 'With a name for the end, the state can say what is missing there.'
};

describe('the repairs of the rules about axioms and states', () => {
    test('each leaves its finding out and brings no error', async () => {
        await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
        const problems: string[] = [], log: string[] = [];
        for (const [code, , , example] of AXIOM_CASES) {
            const { files, result, nameOf } = await check(example), found = all(result).filter(d => d.code === code);
            log.push(`\n=== ${code}: ${found[0]?.message}`);
            for (const { repairs = [], ...finding } of found.slice(0, 1)) for (const repair of repairs) {
                const next = repaired(example, repair, files, nameOf), after = await check(next);
                const isSame = (d: StateDiagnostic) => d.code === finding.code && d.message === finding.message;
                const left = all(after.result).filter(isSame), errors = after.result.diagnostics.filter(d => !result.diagnostics.some(e => e.code === d.code && e.message === d.message));
                const others = all(after.result).filter(d => !isSame(d) && !all(result).some(e => e.code === d.code && e.message === d.message));
                log.push(`--- ${repair.title}${repair.batchSafe ? ' (safe)' : ''}`, ...[next.axioms !== example.axioms && next.axioms, next.state !== example.state && next.state,
                    next.ontology !== example.ontology && next.ontology].flatMap(t => t ? [t] : []), ...others.map(d => `>>> ${d.code}: ${d.message}`), ...left.length ? ['!!! left'] : []);
                if (left.length || errors.length) problems.push(`${code}: ${repair.title}: ${left.length ? 'left' : errors.map(e => `${e.code} ${e.message}`).join('; ')}`);
            }
        }
        if (process.env.REPAIRS) writeFileSync(process.env.REPAIRS, log.join('\n'));
        expect(problems.filter(p => !Object.keys(partial).some(title => p.startsWith(title + ': ')))).toEqual([]);
        expect(problems).toHaveLength(Object.keys(partial).length);
    }, 60_000);
});

const shop = `ontology shop
enum Size { small, medium, large }
kind Person { age: number  name: string  size: Size [0..1] }
kind Car
subkind SportsCar specializes Car
phase Adult specializes Person { license: string [0..1] }
relation Person (owners) [*] -- owns -- [*] (cars) Car
type CarModel { doors: number }
@instantiation relation Car [*] -- hasModel -- [0..1] (model) CarModel`;

describe('what people write by mistake', () => {
    /** Each line with the title of a repair, and what it makes of the line. */
    const inAxioms: [wrong: string, title: string, right: string][] = [
        // Words and signs of other languages.
        ['definition: Adult if self.age >= 18', 'Change to "iff"', 'definition: Adult iff self.age >= 18'],
        ['definition: Adult iff age >= 18 && some cars', 'Change to "and"', 'definition: Adult iff age >= 18 and some cars'],
        ['definition: Adult iff !(age < 18)', 'Change to "not"', 'definition: Adult iff not (age < 18)'],
        ['invariant a: ∀ p: Person | p.age ≥ 0', 'Change "∀" to "all" and "≥" to ">="', 'invariant a: all p: Person | p.age >= 0'],
        ['invariant a: exists p: Person | p.age > 60', 'Change to "some"', 'invariant a: some p: Person | p.age > 60'],
        // Something is missing, or is there for no reason.
        ['invariant ok some Person.instances', 'Insert ":"', 'invariant ok: some Person.instances'],
        ['invariant a: all p in Person.instances: p.age > 0', 'Change to "|"', 'invariant a: all p in Person.instances | p.age > 0'],
        ['invariant a: some Person.instances)', 'Remove ")"', 'invariant a: some Person.instances'],
        ['context Person { invariant a: some (cars & SportsCar.instances }', 'Insert ")"', 'context Person { invariant a: some (cars & SportsCar.instances) }'],
        ['individual Ana Person', 'Insert ":"', 'individual Ana: Person'],
        ['individual Ana instanceOf Person Person', 'Remove "Person"', 'individual Ana instanceOf Person'],
        ['individual Ana instanceOf instanceOf Person', 'Remove "instanceOf"', 'individual Ana instanceOf Person'],
        ['individual Ana instanceOf Person Adult', 'Insert ","', 'individual Ana instanceOf Person, Adult'],
        ['individual Ana: Person Person', 'Remove "Person"', 'individual Ana: Person'],
        ['individual Ana: Person Adult', 'Insert ","', 'individual Ana: Person, Adult'],
        ['individual Ana: instanceOf Person', 'Remove "instanceOf"', 'individual Ana: Person'],
        ['individual Ana: Persn', 'Change to "Person"', 'individual Ana: Person'],
        ['invariant a: some p: Person | all c: p.cars, SportsCar(c)', 'Change to "|"', 'invariant a: some p: Person | all c: p.cars | SportsCar(c)'],
        ['invariant a: all p: Person | p: Adult.instances', 'Change to "in"', 'invariant a: all p: Person | p in Adult.instances'],
        ['definition: Adult iff iff age >= 18', 'Remove "iff"', 'definition: Adult iff age >= 18'],
        // The language says it in another way.
        // One repair for what another language writes and for the word that a definition begins with.
        ['Adult iff age >= 18 && cars->notEmpty()', 'Write "definition: Adult iff age >= 18 and some cars"', 'definition: Adult iff age >= 18 and some cars'],
        ['Adult iff age >= 18', 'Insert "definition:"', 'definition: Adult iff age >= 18'],
        ['context Person { age = 3 }', 'Insert "definition:"', 'context Person { definition: age = 3 }'],
        ['definition: Person.age = 3', 'Write "context Person { definition: age = … }"', 'context Person {\n    definition: age = 3\n}'],
        ['definition: Adult(p) iff p.age >= 18', 'Write "Adult iff …"', 'definition: Adult iff self.age >= 18'],
        ['context Person { invariant a: 0 < age < 150 }', 'Write "… and age < …"', 'context Person { invariant a: 0 < age and age < 150 }'],
        // An equation about every instance, outside the context of the type.
        ['Person.age = #cars + 1', 'Write "context Person { definition: age = … }"', 'context Person {\n    definition: age = #cars + 1\n}'],
        ['Person.age = #(Person.cars & Car.instances) // so far', 'Write "context Person { definition: age = … }"', 'context Person {\n    definition: age = #(cars & Car.instances)\n} // so far'],
        ['Person.name = "Ana"', 'Write "context Person { definition: name = … }"', 'context Person {\n    definition: name = "Ana"\n}'],
        ['Person.size = Person.size', 'Write "context Person { definition: size = … }"', 'context Person {\n    definition: size = size\n}'],
        // A type or a path after ":" can be misspelled, and a type does not stand for its instances elsewhere.
        ['context Person { invariant a: all c: carz | SportsCar(c) }', 'Change to "cars"', 'context Person { invariant a: all c: cars | SportsCar(c) }'],
        ['invariant a: all p: Person | some c: p.carz | SportsCar(c)', 'Change to "cars"', 'invariant a: all p: Person | some c: p.cars | SportsCar(c)'],
        ['invariant a: all p, q in (Person) | p.age = q.age', 'Write "p, q: Person"', 'invariant a: all p, q: Person | p.age = q.age'],
        // Misspelled words and names.
        ['individual Herbie instanceof Car', 'Change to "instanceOf"', 'individual Herbie instanceOf Car'],
        ['invarient ok: some Person.instances', 'Change to "invariant"', 'invariant ok: some Person.instances'],
        ['invariant ok: some Preson.instances', 'Change to "Person"', 'invariant ok: some Person.instances'],
        ['invariant ok: all p: Person | some p.casr', 'Change to "cars"', 'invariant ok: all p: Person | some p.cars'],
        ['definition: Adult iff size = Size.lage', 'Change to "large"', 'definition: Adult iff size = Size.large'],
        ['definition: Adlut iff age >= 18', 'Change to "Adult"', 'definition: Adult iff age >= 18']
    ];
    const inState: typeof inAxioms = [
        ['individual Ana instanceOf Person { age: 3 name = "A" }', 'Change to "="', 'individual Ana instanceOf Person { age = 3 name = "A" }'],
        ['individual Herbie instanceof Car', 'Change to "instanceOf"', 'individual Herbie instanceOf Car'],
        // Several individuals, and one that is declared as a value.
        ['individual Ana, Bo Person', 'Insert ":"', 'individual Ana, Bo: Person'],
        ['individual Ana Bo: Person', 'Insert ","', 'individual Ana, Bo: Person'],
        ['individual Ana, Bo: Person { age: 3, name: "A" }', 'Write "age = 3, name = "A""', 'individual Ana, Bo: Person { age = 3, name = "A" }'],
        ['individual Ana, Bo: Person\n    Bo.license = "B"', 'Add "Adult(Bo)"', 'individual Ana, Bo: Person\n    Adult(Bo)\n    Bo.license = "B"'],
        ['individual Herbie: Car { owners = individual Ana: Persn { age = 40 } }', 'Change to "Person"', 'individual Herbie: Car { owners = individual Ana: Person { age = 40 } }'],
        ['individual Herbie: Car { owners = individual: Person { age = 40, name = "A", license = "B" } }', 'Change Person to Adult',
            'individual Herbie: Car { owners = individual: Adult { age = 40, name = "A", license = "B" } }'],
        ['subkind Van specialises Car', 'Change to "specializes"', 'subkind Van specializes Car'],
        ['subkind Van Car', 'Insert "specializes"', 'subkind Van specializes Car'],
        ['individual Ana instanceOf Person cars', 'Remove "cars"', 'individual Ana instanceOf Person'],
        ['invariant a: some Car.instances', 'Write "expect: …"', 'expect: some Car.instances'],
        ['individual Herbie instanceOf Crr', 'Change to "Car"', 'individual Herbie instanceOf Car'],
        // Only an adult has a license.
        ['individual Ana instanceOf Person { age = 40 name = "A" license = "B" }', 'Change Person to Adult', 'individual Ana instanceOf Adult { age = 40 name = "A" license = "B" }'],
        ['individual Ana instanceOf Person\n    Ana.license = "B"', 'Add "Adult(Ana)"', 'individual Ana instanceOf Person\n    Adult(Ana)\n    Ana.license = "B"'],
        // An instance of a type of types is a type.
        ['individual Fox instanceOf CarModel', 'Write "subkind Fox (: CarModel) specializes Car"', 'subkind Fox (: CarModel) specializes Car'],
        ['individual Fox instanceOf CarModel { doors = 3 }\n    individual Herbie instanceOf Fox', 'Write "subkind Fox (: CarModel) specializes Car"',
            'subkind Fox (: CarModel) specializes Car\n    Fox.doors = 3\n    individual Herbie instanceOf Fox'],
        // What instances a type has is said of each of them.
        ['individual Ana instanceOf Person\n    individual Bo instanceOf Person\n    Adult.instances = {Ana, Bo}', 'Write "Adult(Ana)", "Adult(Bo)"',
            'individual Ana instanceOf Person\n    individual Bo instanceOf Person\n    Adult(Ana)\n    Adult(Bo)'],
        ['individual Ana instanceOf Person\n    Ana in Adult.instances', 'Write "Adult(Ana)"', 'individual Ana instanceOf Person\n    Adult(Ana)'],
        ['individual Ana instanceOf Person\n    Ana.types = {Adult}', 'Write "Adult(Ana)"', 'individual Ana instanceOf Person\n    Adult(Ana)'],
        ['individual Ana instanceOf Adult\n    Adult.instances = {Ana}', 'Write "expect: Adult.instances = {Ana}"', 'individual Ana instanceOf Adult\n    expect: Adult.instances = {Ana}']
    ];

    test.each(['axioms', 'state'] as const)('can be corrected in one step: %s', async format => {
        await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
        const document = (line: string): AxiomExample => ({ ontology: shop, [format]: format === 'axioms' ? `axioms rules of shop\n${line}` : `state S of shop {\n    ${line}\n}` });
        for (const [wrong, title, right] of format === 'axioms' ? inAxioms : inState) {
            const example = document(wrong), { files, result, nameOf } = await check(example);
            const repairs = result.diagnostics.flatMap(d => d.repairs ?? []), repair = repairs.find(r => r.title === title);
            expect(repair, `${wrong}: ${repairs.map(r => r.title).join(', ') || 'no repair'}`).toBeDefined();
            expect(repaired(example, repair!, files, nameOf)[format]).toBe(document(right)[format]);
        }
    });

    test('a state gets the brace that it lacks', async () => {
        const wrong = { ontology: shop, state: 'state S of shop\n    individual Herbie instanceOf Car\n}' }, { files, result, nameOf } = await check(wrong);
        const [repair] = result.diagnostics.flatMap(d => d.repairs ?? []);
        expect(repair.title).toBe('Insert "{"');
        const next = repaired(wrong, repair, files, nameOf);
        expect(next.state).toBe('state S of shop {\n    individual Herbie instanceOf Car\n}');
        expect((await check(next)).result.diagnostics).toEqual([]);
    });

    test('an individual that has to be a type is told so once, and how to write it', async () => {
        const said = async (body: string, ontology = shop) => (await check({ ontology, state: `state S of shop {\n    ${body}\n}` })).result.diagnostics.map(d => [d.message, d.repairs?.length ?? 0]);
        expect(await said('individual Fox instanceOf CarModel\n    individual Herbie instanceOf Fox')).toEqual([[
            'The instances of CarModel are types, and Fox is declared as an individual. Write "subkind Fox (: CarModel) specializes Car", and what it has in a fact of its own, as in "Fox.doors = …".', 1]]);
        // Without a type that they specialize, or with every instance known already, there is nothing to offer.
        expect(await said('individual red instanceOf Hue', shop + '\ntype Hue')).toEqual([['The instances of Hue are types, and red is declared as an individual. Write "subkind red (: Hue) specializes …".', 0]]);
        const enumerated = shop.replace('[0..1] (model)', '[1] (model)') + '\nsubkind Fox specializes Car\nsubkind Golf specializes Car\ndisjoint complete genset models { general Car categorizer CarModel specifics Fox, Golf }';
        expect(await said('Fox.doors = 3\n    Golf.doors = 5\n    individual Polo instanceOf CarModel', enumerated)).toEqual([[expect.stringContaining('are types, and Polo is declared as an individual.'), 0]]);
        expect(await said('Car(SportsCar)')).toEqual([['Car classifies individuals, and SportsCar is a type.', 0]]);
        expect(await said('Person(Car)')).toEqual([[expect.stringContaining('let Car specialize Person where it is declared.'), 0]]);
    });

    test('the instances of a type cannot be given as a whole', async () => {
        const said = async (example: Partial<AxiomExample>) => (await check({ ontology: shop, ...example })).result.diagnostics.map(d => [d.message, d.repairs?.map(r => r.title) ?? []]);
        expect(await said({ state: 'state S of shop { individual Ana instanceOf Person Adult.instances = {Ana} }' })).toEqual([[
            'The instances of Adult follow from what is said of each of them. Write "Adult(Ana)" or "individual Ana: Adult". To test the whole set, write "expect: Adult.instances = …".', ['Write "Adult(Ana)"']]]);
        expect(await said({ state: 'state S of shop { Adult.instances = {} }' })).toEqual([[
            'The instances of Adult follow from what is said of each of them. To test the whole set, write "expect: Adult.instances = …".', []]]);
        // No car is an adult, and nobody has said who Bo is.
        for (const other of ['individual Bo instanceOf Car', '']) {
            expect(await said({ state: `state S of shop { ${other} Adult.instances = {Bo} }` })).toEqual([[expect.stringContaining('Write "Adult(Bo)"'), []]]);
        }
        expect(await said({ axioms: 'axioms rules of shop\nindividual Ana instanceOf Adult { age = 40 name = "A" }\nAdult.instances = {Ana}' })).toEqual([[
            'The instances of Adult follow from what is said of each of them. Write "Adult(Ana)". To test the whole set, write "invariant: Adult.instances = …".', ['Write "invariant: Adult.instances = {Ana}"']]]);
    });

    test('a line that gives something a type does not make those after it wrong', async () => {
        const found = async (body: string) => (await check({ ontology: shop, state: `state S of shop {\n${body}\n}` })).result.diagnostics.map(d => [d.line, d.repairs?.map(r => r.title)]);
        const first = 'individual Ana instanceOf Person { age = 40 name = "A" }\nAna instanceOf Adult\n';
        for (const next of ['individual Herbie instanceOf Car', 'individual Herbie instanceOf Car { owners = {Ana} }', 'Ana.cars = {}', 'expect: some Ana.age', 'subkind Van specializes Car']) {
            expect(await found(first + next), next).toEqual([[3, ['Insert "individual"']]]);
        }
        // What is wrong further down is still found.
        expect((await found(first + 'individual Herbie instanceOf Car\nHerbie.owners = = {Ana}')).map(([line]) => line)).toEqual([3, 5]);
    });

    test('a fact about a member that something lacks says who has it', async () => {
        const said = async (example: Partial<AxiomExample>) => (await check({ ontology: shop, ...example })).result.diagnostics.map(d => d.message);
        const inShop = (line: string) => said({ axioms: `axioms rules of shop\n${line}` });
        expect(await inShop('individual Ana instanceOf Person\nAna.license = "B"')).toEqual(['No member license on Ana. Instances of Adult have it. If Ana is one, say so, as in "Adult(Ana)".']);
        expect(await inShop('Person.name = "Ana"')).toEqual(['No member name on Person. Its instances have it. For what holds of each of them, write "context Person { definition: name = … }".']);
        // Only the type that declares something can define it.
        expect(await inShop('Adult.name = "Ana"')).toEqual(['No member name on Adult. Its instances have it. For what holds of each of them, write "context Adult { invariant: name = … }".']);
        expect(await said({ state: 'state S of shop { Person.name = "Ana" }' })).toEqual(['No member name on Person. Its instances have it, so name the one that this fact is about.']);
        // No car is a person.
        expect(await inShop('individual Herbie instanceOf Car\nHerbie.license = "B"')).toEqual(['No member license on Herbie.']);
        // What computes nothing is a fact, which an individual can have and a type cannot.
        expect(await inShop('individual Ana instanceOf Person\nAna.age = 3 + 4')).toEqual(['A fact gives values with "=" or "in", and computes nothing, so "+" has no place here.']);
        expect(await inShop('Person.age = 3 + 4')).toEqual(['A fact computes nothing. For an equation about every Person, write "context Person { definition: age = … }".']);
        expect(await inShop('age = 3 + 4')).toEqual(['This equation needs the context of a type. Write "context … { definition: age = … }".']);
    });

    describe('what is said to be unique, acyclic or disjoint in another form', () => {
        const model = `ontology shop
kind Person {
    name: string age: number [0..1]
    [0..*] -- knows -- [0..*] (friends) Person
    [0..*] -- hates -- [0..*] (enemies) Person
    [0..*] -- competes -- [0..*] (rivals) Person
}
kind Car`;
        const fixed = async (axioms: string) => {
            const example = { ontology: model, axioms: `axioms rules of shop\n${axioms}\nlet x = 1` };
            const { files, result, nameOf } = await check(example), [{ message, repairs = [] }] = result.diagnostics, [only, ...others] = repairs;
            expect(others).toEqual([]);
            const after = only && repaired(example, only, files, nameOf);
            // Whatever is offered leaves nothing to correct.
            if (after) expect((await check(after)).result.diagnostics).toEqual([]);
            return [message, after?.axioms?.split('\n').slice(1, -1).join('\n')];
        };
        const inContext = (item: string) => `context Person { ${item} }`;
        const outside = (form: string, written = `context … { invariant: ${form} … }`) => `"${form}" is about attributes or ends of one type, in the context of that type. Write "${written}".`;

        test.each([
            ['unique name', 'unique name'], ['unique name, age', 'unique name, age'], ['unique (name, age)', 'unique name, age'], ['unique name age', 'unique name, age'], ['name is unique', 'unique name'],
            ['acyclic friends', 'acyclic friends'], ['acyclic(friends)', 'acyclic friends'], ['friends is acyclic', 'acyclic friends'],
            ['disjoint friends, enemies', 'friends disjoint enemies'], ['disjoint friends, enemies, rivals', 'friends disjoint enemies and friends disjoint rivals and enemies disjoint rivals']
        ])('no word says what kind of axiom it is: %s', async (written, formula) => {
            expect(await fixed(inContext(written))).toEqual([`Say what kind of axiom this is. Write "invariant: ${formula}".`, inContext(`invariant: ${formula}`)]);
        });

        test.each([
            ['invariant: unique (name, age)', '"unique" takes no parentheses. Write "unique name, age".', 'invariant: unique name, age'],
            ['conjecture once: unique(name)', '"unique" takes no parentheses. Write "unique name".', 'conjecture once: unique name'],
            ['invariant: name is unique', 'Name the attribute or the end after "unique". Write "unique name".', 'invariant: unique name'],
            ...['name and age are unique', 'name, age are unique', 'unique name and age', 'unique name age'].map(written =>
                [`invariant: ${written}`, 'Name the attributes or ends after "unique", with a comma between them. Write "unique name, age".', 'invariant: unique name, age']),
            ['invariant: disjoint friends, enemies', '"disjoint" stands between two sets. Write "friends disjoint enemies".', 'invariant: friends disjoint enemies'],
            ['invariant: disjoint(friends, enemies)', '"disjoint" stands between two sets. Write "friends disjoint enemies".', 'invariant: friends disjoint enemies'],
            ['invariant: friends not disjoint enemies', 'Only "in" takes "not" before it. Write "some (a & b)" for two sets that share a value.', 'invariant: some (friends & enemies)'],
            ['invariant: friends overlaps enemies', 'Write "some (friends & enemies)" for "friends overlaps enemies".', 'invariant: some (friends & enemies)'],
            ['invariant: some friends intersects enemies', 'Write "some (friends & enemies)" for "some friends intersects enemies".', 'invariant: some (friends & enemies)'],
            ['invariant: not friends overlaps enemies', 'Write "friends disjoint enemies" for "not friends overlaps enemies".', 'invariant: friends disjoint enemies'],
            ['invariant: friends & rivals overlaps enemies implies some age', 'Write "some (friends & rivals & enemies)" for "friends & rivals overlaps enemies".', 'invariant: some (friends & rivals & enemies) implies some age'],
            ['invariant: friends contains self', 'Write "self in friends" for "friends contains self".', 'invariant: self in friends'],
            ['invariant: friends disjointFrom enemies', 'Write "friends disjoint enemies" for "friends disjointFrom enemies".', 'invariant: friends disjoint enemies']
        ])('%s', async (written, message, meant) => {
            expect(await fixed(inContext(written))).toEqual([message, inContext(meant)]);
        });

        test.each(['name', 'name, age', 'name, age, friends'])('outside of the context that its members name: %s', async members => {
            const paths = members.split(', ').map(m => `Person.${m}`).join(', '), written = inContext(`invariant: unique ${members}`);
            for (const text of [`unique ${paths}`, `unique (${paths})`, `invariant: unique ${paths}`, `invariant: unique (${paths})`, `invariant: ${paths} ${members === 'name' ? 'is' : 'are'} unique`]) {
                expect(await fixed(text), text).toEqual([outside('unique', written), written]);
            }
        });

        test('nothing is offered where only the author knows what was meant', async () => {
            expect(await fixed('unique Person.name, Car.name')).toEqual([outside('unique'), undefined]);
            expect(await fixed('invariant: unique name')).toEqual([outside('unique'), undefined]);
            for (const types of ['Person, Car', '(Person, Car)']) {
                expect(await fixed(`disjoint ${types}`)).toEqual(['Write "disjoint" between two sets, as in "invariant: Cat.instances disjoint Dog.instances". Which types are disjoint is declared in the ontology.', undefined]);
            }
            expect(await fixed('invariant: Person disjoint Car')).toEqual(['Person and Car name the types themselves here, and nothing is an instance of both, since Person and Car are of different kinds.', undefined]);
            // Nothing would be left to be disjoint from.
            expect(await fixed(inContext('disjoint friends, friends'))).toEqual(['"disjoint" stands between two sets, as in "invariant: staff disjoint patients".', undefined]);
            expect(await fixed(inContext('invariant: unique friends.name'))).toEqual(['"unique" names attributes or ends of its context, and this is a path. Compare two instances instead, as in "no other: … | other != self and some (… & other.…)".', undefined]);
            for (const [form, formula] of [['unique', 'unique name and some age'], ['acyclic', 'not acyclic friends'], ['unique', 'some age implies unique name']]) {
                // Alone, and before another statement, at which the parser stops.
                for (const next of ['', '\n    invariant: some age']) {
                    expect(await fixed(inContext(`invariant: ${formula}${next}`)), formula + next).toEqual([`"${form}" is about the attributes or ends of a context themselves, so it is all that a formula says. Write an invariant of its own for it.`, undefined]);
                }
            }
        });
    });

    test('what is neither true nor false says what it is, and how to ask about it', async () => {
        const ontology = 'ontology shop axioms rules\nkind Person { name: string age: number [0..1] flags: boolean [0..*] [0..*] -- knows -- [0..*] (friends) Person }\nsubkind Woman specializes Person\nkind Car\nphase Adult specializes Person';
        const fixed = async (formula: string, before = 'invariant: ') => {
            const example = { ontology, axioms: `axioms rules of shop\n${before}${formula}` }, { files, result, nameOf } = await check(example), [{ message, column, repairs = [] }] = result.diagnostics;
            const after = repairs.map(r => repaired(example, r, files, nameOf));
            for (const one of after) expect((await check(one)).result.diagnostics).toEqual([]);
            return [`${column - before.length} ${message}`, ...after.map(one => one.axioms!.split('\n')[1].slice(before.length))];
        };
        const needs = 'and a condition has to be true or false.', isType = (type: string) => `${type} is a type, ${needs} Write "${type}(x)" to ask whether x is an instance of it.`;
        expect(await fixed('all p: Person | Woman')).toEqual([`17 ${isType('Woman')}`, 'all p: Person | Woman(p)']);
        // The car is nearer, and can be no woman.
        expect(await fixed('all p: Person, c: Car | Woman')).toEqual([`25 ${isType('Woman')}`, 'all p: Person, c: Car | Woman(p)']);
        expect(await fixed('Woman')).toEqual([`1 ${isType('Woman')}`]);
        expect(await fixed('Woman or some friends }', 'context Person { invariant: ')).toEqual([`1 ${isType('Woman')}`, 'Woman(self) or some friends }']);
        expect(await fixed('Woman', 'definition: Adult iff ')).toEqual([`1 ${isType('Woman')}`, 'Woman(self)']);
        expect(await fixed('all p: Person | p.friends')).toEqual([`19 p.friends stands for individuals, ${needs} Write "some p.friends" to ask whether there is any.`, 'all p: Person | some p.friends']);
        expect(await fixed('all p: Person | not p.friends')).toEqual([`23 p.friends stands for individuals, ${needs} Write "some p.friends" to ask whether there is any.`, 'all p: Person | no p.friends']);
        expect(await fixed('all p: Person | p.age')).toEqual([`19 p.age is a number, ${needs} Compare it, as in "p.age > 0", or write "some p.age" to ask whether there is one.`, 'all p: Person | some p.age']);
        expect(await fixed('all p: Person | p.name')).toEqual([`19 p.name is a string, ${needs} Compare it, as in "p.name = …".`]);
        expect(await fixed('all p: Person | p.flags')).toEqual([`19 p.flags can have several values, ${needs} Write "true in p.flags" to ask whether it has this one.`]);
        expect(await fixed('all p: Person | p')).toEqual([`17 p is an individual, ${needs} Write what has to hold of it, as in "some p.…".`]);
        // What a "let" abbreviates is not written here.
        expect(await fixed('all p: Person | f(p)', 'let f(p: Person) = Woman  invariant: ')).toEqual([`17 ${isType('Woman')}`]);
    });

    test('a document keeps its line endings, and other statements their mistakes', async () => {
        const text = 'axioms rules of shop\r\ncontext Person {\r\n    invariant a: age > 0\r\n', example = { ontology: shop, axioms: text };
        const { files, result, nameOf } = await check(example), [{ repairs }] = result.diagnostics;
        expect(repaired(example, repairs![0], files, nameOf).axioms).toBe(text.trimEnd() + '\r\n}\r\n');
        const two = 'axioms rules of shop\ninvariant one: some Person.instances)\ninvariant two: some Car.instances)';
        const found = await check({ ontology: shop, axioms: two });
        expect(found.result.diagnostics.map(d => [d.line, d.repairs?.map(r => r.title)])).toEqual([[2, ['Remove ")"']], [3, ['Remove ")"']]]);
    });
});
