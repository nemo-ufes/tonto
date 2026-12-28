import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EmptyFileSystem, TextDocument, URI } from 'langium';
import { describe, expect, test } from 'vitest';
import { createTontoServices } from '../src/index.js';
import { standaloneMeaning, standaloneReferences, standaloneRename, standaloneRenameRange } from '../src/lsp/standalone-names.js';
import { checkStandalone } from '../src/state/evaluate.js';
import { statesOf } from '../src/state/states.js';
import { VIOLATIONS } from '../src/state/expectations.js';
import { link } from '../src/state/link.js';
import type { NamedPlace } from '../src/state/names.js';
import { tokenize } from '../src/state/parse.js';
import { aggregates, connectives, identifier, operators, quantifiers } from '../src/state/syntax.js';
import { STEREOTYPES } from '../src/validation/stereotype-model.js';

const uri = (name: string) => URI.file(join(process.cwd(), name)).toString();

const root = URI.file(process.cwd()).toString();

/** Files by name, of which some documents of axioms are listed for an ontology. */
async function editor(files: Record<string, string>, selected: Record<string, string[]> = {}) {
    const { shared } = createTontoServices(EmptyFileSystem);
    const { workspace } = shared;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const structural = Object.entries(files).filter(([name]) => name.endsWith('.tonto')).map(([name, text]) => {
        const doc = workspace.LangiumDocumentFactory.fromString(text, URI.parse(uri(name)));
        workspace.LangiumDocuments.addDocument(doc);
        return doc;
    });
    await workspace.DocumentBuilder.build(structural, { validation: true });
    const documents = Object.entries(files).filter(([name]) => !name.endsWith('.tonto')).map(([name, text]) => ({ source: uri(name), text }));
    const all = { documents, selections: { roots: [root], problems: [], selected: Object.entries(selected).map(([ontology, sources]) =>
        ({ root, ontology, files: sources.map(uri), at: { source: uri(ontology + '.tonto'), line: 1, column: 1 } })) } };
    /** The place of a fragment, in which `§` marks the cursor. */
    const at = (name: string, fragment: string) => {
        const text = files[name], start = text.indexOf(fragment.replace('§', ''));
        if (start < 0) throw new Error(`${fragment} is not in ${name}.`);
        return { ...all, uri: uri(name), position: TextDocument.create('', '', 0, text).positionAt(start + Math.max(0, fragment.indexOf('§'))) };
    };
    const shownAt = (source: string, position: { line: number; character: number }) => `${basename(source)}:${position.line + 1}:${position.character + 1}`;
    return {
        async references(name: string, fragment: string, includeDeclaration = true) {
            const found = await standaloneReferences(shared, { ...at(name, fragment), includeDeclaration });
            return found.map(l => shownAt(l.uri, l.range.start)).sort();
        },
        async meaning(name: string, fragment: string) {
            return (await standaloneMeaning(shared, at(name, fragment))).map(s => `${s.detail} at ${basename(s.location!.uri)}:${s.location!.line + 1}:${s.location!.character + 1}`);
        },
        range: (name: string, fragment: string) => standaloneRenameRange(shared, at(name, fragment)),
        /** The changed files, or why there are none. */
        async rename(name: string, fragment: string, newName: string) {
            const { edit, problem, left } = await standaloneRename(shared, { ...at(name, fragment), newName });
            const changes = Object.entries(edit?.changes ?? {}).map(([source, edits]) => {
                const file = basename(source);
                return [file, TextDocument.applyEdits(TextDocument.create('', '', 0, files[file]), edits)];
            });
            return problem ?? { ...Object.fromEntries(changes) as Record<string, string>, ...left ? { left: left.join() } : {} };
        }
    };
}

const hiring = `ontology hiring
enum Rank { junior, senior }
/// Someone who can be hired.
kind Person { name: string rank: Rank }
role Employee specializes Person
kind Company
relation Person (staff) [*] -- worksFor -- [*] (employers) Company`;

const rules = `axioms rules of hiring
let seniors = { p in Person.instances | p.rank = senior }
definition: Employee iff some employers
context Person {
    let bosses(c: Company) = c.staff
    invariant ranked: all c in employers | Person(self) and self in bosses(c)
    invariant: Company.instances = {Acme} or self in seniors
}
individual Acme instanceOf Company
`;

const today = `state Today of hiring {
    individual Ana instanceOf Person {
        name = "Ana"
        rank = junior
        Acme in employers
    }
    Person.worksFor(Ana, Acme)
}
`;

const files = { 'hiring.tonto': hiring, 'rules.axioms': rules, 'Today.state': today };
const selected = { hiring: ['rules.axioms'] };

describe('the names in axioms and states', () => {
    const examples = fileURLToPath(new URL('../../../docs/examples/', import.meta.url));
    const words = new Set([...connectives, ...operators, ...quantifiers, ...aggregates, 'self', 'true', 'false', 'of', 'context', 'definition', 'invariant', 'conjecture', 'independence', 'expect', 'violation', 'let', 'individual',
        'instanceOf', 'specializes', 'date', 'time', 'datetime', 'unique', 'disjoint', 'acyclic']);
    // Each document says what ontology it belongs to, and a folder can have several.
    const subjects = readdirSync(examples).filter(d => !d.includes('.')).flatMap(directory => {
        const about = readdirSync(join(examples, directory)).filter(f => /\.(axioms|state)$/.test(f)).map(f => /^(?:axioms|state) \w+ of (\w+)/m.exec(readFileSync(join(examples, directory, f), 'utf8'))![1]);
        return [...new Set(about)].map(ontology => [directory, ontology]);
    });

    test.each(subjects)('each name in the example %s refers to a declaration of that name (%s)', async (directory, ontology) => {
        const read = (name: string) => readFileSync(join(examples, directory, name), 'utf8');
        const all = readdirSync(join(examples, directory)), names = all.filter(n => new RegExp(`^(axioms|state) \\w+ of ${ontology}\\b`, 'm').test(read(n)));
        const axioms = names.filter(n => n.endsWith('.axioms')).map(source => ({ source, text: read(source) }));
        const states = names.filter(n => n.endsWith('.state')).flatMap(source => statesOf({ source, text: read(source) }));
        const file = all.find(n => n.endsWith('.tonto') && new RegExp(`^ontology ${ontology}\\b`, 'm').test(read(n)))!;
        const model = await link(read(file), join(examples, directory, file));
        for (const state of [undefined, ...states]) {
            const found: NamedPlace[] = [], text = state?.text;
            expect(state?.problems ?? []).toEqual([]);
            // A state can be there to show what violates the axioms.
            expect((await checkStandalone(model, axioms, text, { names: found, bases: state?.bases })).diagnostics.filter(d => !VIOLATIONS.has(d.code))).toEqual([]);
            const known = new Map(found.map(n => [`${n.source} ${n.line}:${n.column}`, n]));
            const documents = new Map([...axioms.map(a => [a.source, a.text] as const), ...text ? [['state', text] as const] : [], ['ontology', read(file)]]);
            for (const [source, written] of documents) {
                if (source === 'ontology') continue;
                for (const token of tokenize(source, written).slice(4)) {
                    if (!identifier.test(token.text) || words.has(token.text) || source === 'state' && Object.hasOwn(STEREOTYPES, token.text)) continue;
                    const name = known.get(`${source} ${token.line}:${token.column}`);
                    expect(name?.text, `${token.text} at ${source}:${token.line}:${token.column}`).toBe(token.text);
                    for (const target of name!.targets) {
                        // A variant can refer to a declaration in an earlier state of the same file.
                        const original = target.source === 'state' && state ? read(state.source) : documents.get(target.source);
                        const declared = (original ?? readFileSync(target.source, 'utf8')).split('\n')[target.line - 1].slice(target.column - 1);
                        expect(declared.startsWith(token.text), `${declared} for ${token.text}`).toBe(true);
                    }
                }
            }
        }
    });

    test('the references to a declaration of the ontology are in every kind of document', async () => {
        const { references } = await editor(files, selected);
        const uses = ['Today.state:2:31', 'Today.state:7:5', 'rules.axioms:2:22', 'rules.axioms:4:9', 'rules.axioms:6:44'];
        expect(await references('rules.axioms', 'context §Person')).toEqual([...uses, 'hiring.tonto:4:6', 'hiring.tonto:5:27', 'hiring.tonto:7:10'].sort());
        expect(await references('rules.axioms', 'context §Person', false)).toEqual([...uses, 'hiring.tonto:5:27', 'hiring.tonto:7:10'].sort());
        // The editor already finds the references within the ontology.
        expect(await references('hiring.tonto', 'kind §Person')).toEqual(uses);
        expect(await references('hiring.tonto', '(§employers)')).toEqual(['Today.state:5:17', 'rules.axioms:3:31', 'rules.axioms:6:32']);
        expect(await references('hiring.tonto', '§worksFor')).toEqual(['Today.state:7:12']);
        expect(await references('hiring.tonto', '§senior')).toEqual(['rules.axioms:2:50']);
        expect(await references('hiring.tonto', 'ontology §hiring')).toEqual(['Today.state:1:16', 'rules.axioms:1:17']);
    });

    test('the references to an individual, a variable and a "let" follow their scopes', async () => {
        const { references } = await editor(files, selected);
        expect(await references('Today.state', 'Ana, §Acme')).toEqual(['Today.state:5:9', 'Today.state:7:26', 'rules.axioms:7:37', 'rules.axioms:9:12']);
        expect(await references('Today.state', '(§Ana')).toEqual(['Today.state:2:16', 'Today.state:7:21']);
        expect(await references('rules.axioms', 'bosses(§c)')).toEqual(['rules.axioms:6:27', 'rules.axioms:6:76']);
        expect(await references('rules.axioms', '(§c: Company)')).toEqual(['rules.axioms:5:16', 'rules.axioms:5:30']);
        expect(await references('rules.axioms', 'in §seniors')).toEqual(['rules.axioms:2:5', 'rules.axioms:7:54']);
        expect(await references('rules.axioms', 'some§ ')).toEqual([]);
    });

    test('a name means one thing, whatever else has it', async () => {
        const text = `axioms a of clash
context Loan {
    let name = book.name
    invariant: all loan in book.loans | loan.§
}`.replace('§', 'copies > 0');
        const { meaning } = await editor({
            'clash.tonto': 'ontology clash\nkind Book { name: string }\nkind Loan { copies: number }\nkind Copy { copies: number }\nrelation Loan (loans) [*] -- of -- [1] (book) Book',
            'a.axioms': text
        });
        expect(await meaning('a.axioms', 'loan.§copies')).toEqual(['Loan.copies: number at clash.tonto:3:13']);
        expect(await meaning('a.axioms', 'let §name')).toEqual(['let name at a.axioms:3:9']);
        expect(await meaning('a.axioms', 'book.§name')).toEqual(['Book.name: string at clash.tonto:2:13']);
        expect(await meaning('a.axioms', '§loan.copies')).toEqual(['variable loan at a.axioms:4:20']);
        expect(await meaning('a.axioms', 'of §clash')).toEqual(['ontology clash at clash.tonto:1:10']);
        // Without a meaning, whatever has the name is offered.
        const damaged = await editor({ 'clash.tonto': 'ontology clash\nkind Loan', 'a.axioms': 'axioms a of clash\ninvariant: some Loan.instances and' });
        expect(await damaged.meaning('a.axioms', '§Loan')).toEqual(['kind Loan at clash.tonto:2:6']);
    });
});

describe('the names in the values of a datatype', () => {
    const values = {
        'town.tonto': `ontology town
/// Where something is.
datatype Address { street: const string city: const string }
datatype ForeignAddress specializes Address
datatype CPF
kind Person { cpf: CPF home: Address }
relation Person (residents) [*] -- livesAt -- [*] (homes) Address`,
        'a.axioms': `axioms a of town
let capital = Address { street = "Main" city = "Rome" }
context Person { invariant: home.city != "Oslo" or home = capital }`,
        'S.state': `state S of town {
    individual Ana instanceOf Person { cpf = CPF "1" home = ForeignAddress { city = "Oslo" street = "x" } }
    livesAt(Ana, Address { street = "y" city = "Bari" })
}`
    };

    test('are references to the datatype and to its attributes', async () => {
        const { meaning, references } = await editor(values, { town: ['a.axioms'] });
        expect(await meaning('S.state', '= §ForeignAddress')).toEqual(['datatype ForeignAddress at town.tonto:4:10']);
        expect(await meaning('S.state', '{ §city')).toEqual(['Address.city: string at town.tonto:3:41']);
        expect(await references('S.state', '= §CPF')).toEqual(['S.state:2:46', 'town.tonto:5:10', 'town.tonto:6:20']);
        expect(await references('a.axioms', 'home.§city')).toEqual(['S.state:2:78', 'S.state:3:41', 'a.axioms:2:41', 'a.axioms:3:34', 'town.tonto:3:41']);
    });

    test('and are renamed with them', async () => {
        const { rename } = await editor(values, { town: ['a.axioms'] });
        const renamed = (from: RegExp, to: string) => Object.fromEntries(Object.entries(values).map(([name, text]) => [name, text.replace(from, to)]));
        expect(await rename('S.state', '{ §city', 'town')).toEqual(renamed(/\bcity\b/g, 'town'));
        expect(await rename('town.tonto', 'datatype §Address', 'Place')).toEqual(renamed(/\bAddress\b/g, 'Place'));
    });
});

describe('an attribute that a more specific type declares again', () => {
    const library = {
        'library.tonto': `ontology library
datatype Mark { text: const string [0..1] }
datatype Shelfmark specializes Mark { text: const string }
kind Book { mark: Mark [0..1] }
subkind Atlas specializes Book { mark: Shelfmark }
kind Shop { mark: Mark }`,
        'a.axioms': `axioms a of library
context Book { invariant: unique mark }
invariant stored: all a: Atlas | a.mark.text != ""`,
        'S.state': `state S of library {
    individual world: Atlas { mark = Shelfmark { text = "A" } }
}`
    };

    test('is one name in every document, and means the nearest declaration', async () => {
        const { meaning, references } = await editor(library, { library: ['a.axioms'] });
        expect(await meaning('a.axioms', 'a.§mark')).toEqual(['Atlas.mark: Shelfmark at library.tonto:5:34']);
        expect(await meaning('a.axioms', 'unique §mark')).toEqual(['Book.mark: Mark at library.tonto:4:13']);
        const all = ['S.state:2:31', 'a.axioms:2:34', 'a.axioms:3:36', 'library.tonto:4:13', 'library.tonto:5:34'];
        for (const [name, fragment] of [['a.axioms', 'a.§mark'], ['a.axioms', 'unique §mark'], ['S.state', '{ §mark']]) expect(await references(name, fragment)).toEqual(all);
        expect(await references('S.state', '{ §text')).toEqual(['S.state:2:50', 'a.axioms:3:41', 'library.tonto:2:17', 'library.tonto:3:39']);
    });

    test('is renamed wherever it is declared, and nothing else of that name is', async () => {
        const { rename } = await editor(library, { library: ['a.axioms'] });
        const expected = Object.fromEntries(Object.entries(library).map(([name, text]) => [name, text.replace(/\bmark\b(?!: Mark })/g, 'code')]));
        for (const [name, fragment] of [['a.axioms', 'a.§mark'], ['S.state', '{ §mark'], ['library.tonto', 'Book { §mark'], ['library.tonto', 'Atlas specializes Book { §mark']]) {
            expect(await rename(name, fragment, 'code')).toEqual(expected);
        }
    });
});

describe('renaming in axioms and states', () => {
    test('a declaration of the ontology, from either side', async () => {
        const { rename } = await editor(files, selected);
        const expected = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replaceAll('Person', 'Human')]));
        expect(await rename('rules.axioms', 'context §Person', 'Human')).toEqual(expected);
        expect(await rename('hiring.tonto', 'kind §Person', 'Human')).toEqual(expected);
        expect(await rename('Today.state', '.§worksFor', 'serves')).toEqual({
            'hiring.tonto': hiring.replace('worksFor', 'serves'), 'Today.state': today.replace('worksFor', 'serves') });
        expect(await rename('rules.axioms', '§employers |', 'companies')).toEqual(
            Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replaceAll('employers', 'companies')])));
        expect(await rename('Today.state', 'rank = §junior', 'novice')).toEqual({
            'hiring.tonto': hiring.replace('junior', 'novice'), 'Today.state': today.replace('junior', 'novice') });
        expect(await rename('hiring.tonto', 'ontology §hiring', 'staffing')).toEqual({
            ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replaceAll('hiring', 'staffing')])) });
    });

    test('an individual, a variable, a parameter and a "let"', async () => {
        const { rename } = await editor(files, selected);
        expect(await rename('rules.axioms', 'individual §Acme', 'Initech')).toEqual({
            'rules.axioms': rules.replaceAll('Acme', 'Initech'), 'Today.state': today.replaceAll('Acme', 'Initech') });
        expect(await rename('rules.axioms', 'all §c', 'firm')).toEqual({ 'rules.axioms': rules.replace('all c in', 'all firm in').replace('bosses(c)\n', 'bosses(firm)\n') });
        expect(await rename('rules.axioms', '= §c.staff', 'firm')).toEqual({ 'rules.axioms': rules.replace('(c: Company) = c.', '(firm: Company) = firm.') });
        expect(await rename('rules.axioms', 'let §seniors', 'elders')).toEqual({ 'rules.axioms': rules.replaceAll('seniors', 'elders') });
        expect(await rename('rules.axioms', 'invariant §ranked', 'sorted')).toEqual({ 'rules.axioms': rules.replace('ranked', 'sorted') });
    });

    test('is refused where the new name would change a meaning', async () => {
        const { rename } = await editor({ ...files, 'rules.axioms': rules.replace('}\nindividual', '    invariant: all x in employers | x in employers\n}\nindividual') }, selected);
        for (const [fragment, name, reason] of [
            ['all §x', 'employers', /With the name employers, .*employers.* in rules\.axioms:8 refers to something else/],
            ['individual §Acme', 'Ana', /With the name Ana, there is an error in Today\.state:2. Duplicate/],
            ['context §Person', 'Company', /causes an error in the ontology/],
            ['context §Person', 'some', /With the name some, /],
            ['§employers |', 'types', /causes|With the name types/],
            ['context §Person', '2nd', /"2nd" is no name/],
            ['context §Person', 'a b', /"a b" is no name/],
            ['p in Person.§instances', 'members', /"instances" is built in/],
            ['self in§ ', 'x', /Nothing that can be renamed/]
        ] as const) expect(String(await rename('rules.axioms', fragment, name)), `${fragment} as ${name}`).toMatch(reason);
    });

    test('an error does not hide a use of the old name', async () => {
        const damaged = rules.replace('definition: Employee iff some employers', 'Employee iff some employers and').replace('let seniors', 'invariant broken: some Person.instances +\nlet seniors');
        const { rename, range } = await editor({ ...files, 'rules.axioms': damaged }, selected);
        expect(await rename('rules.axioms', 'context §Person', 'Human')).toBe('An error leaves open what "Person" means in rules.axioms:2. Repair it first.');
        // From the ontology the rename goes on, and says what it left.
        expect(await rename('hiring.tonto', 'kind §Person', 'Human')).toMatchObject({ left: 'rules.axioms:2',
            'rules.axioms': damaged.replaceAll('Person', 'Human').replace('some Human.instances +', 'some Person.instances +') });
        // Errors elsewhere are no reason to refuse.
        expect(await rename('rules.axioms', 'all §c', 'firm')).toHaveProperty('rules.axioms');
        expect(await range('rules.axioms', 'broken: some §Person')).toHaveProperty('problem');
        expect(await range('rules.axioms', 'context §Person')).toEqual({ placeholder: 'Person', range: { start: { line: 4, character: 8 }, end: { line: 4, character: 14 } } });
    });

    test('qualified names keep what qualifies them', async () => {
        const files = {
            'fleet.tonto': 'ontology fleet bundles cars from <cars.tonto> people from <people.tonto>',
            'cars.tonto': 'package cars in fleet\nuse people\nkind Car\nrelation Car (cars) [*] -- ownedBy -- [1] (owner) Person',
            'people.tonto': 'package people in fleet\nkind Person { name: string }',
            'a.axioms': 'axioms a of fleet\ncontext cars.Car { invariant: some owner.name }\ninvariant: all p: people.Person | some c: Car | cars.ownedBy(c, p)\ninvariant: all c: Car, p: Person | Car.ownedBy(c, p)',
            'S.state': 'state S of fleet {\n    subkind Van specializes cars.Car\n    individual v instanceOf Van\n    individual Ana instanceOf people.Person\n    cars.ownedBy(v, Ana)\n}'
        };
        const { rename, references } = await editor(files);
        const all = (from: RegExp, to: string) => Object.fromEntries(Object.entries(files).filter(([, text]) => text.search(from) >= 0).map(([name, text]) => [name, text.replace(from, to)]));
        expect(await rename('a.axioms', 'context cars.§Car', 'Auto')).toEqual(all(/\bCar\b/g, 'Auto'));
        expect(await rename('S.state', 'cars.§ownedBy', 'belongsTo')).toEqual(all(/\bownedBy\b/g, 'belongsTo'));
        expect(await rename('a.axioms', 'context §cars', 'vehicles')).toEqual({ ...all(/\bcars\b(?!\)|\.tonto)/g, 'vehicles') });
        expect(await references('S.state', 'instanceOf §Van')).toEqual(['S.state:2:13', 'S.state:3:29']);
        expect(await rename('S.state', 'subkind §Van', 'Truck')).toEqual({ 'S.state': files['S.state'].replaceAll('Van', 'Truck') });
    });

    test('an end that goes by its type changes with that, in the case that it has there', async () => {
        const files = {
            'shop.tonto': 'ontology shop\nkind Client\nkind Product\nrelator Purchase {\n    @mediation [*] -- [1] (const) Client\n    @mediation [*] -- [1] (const) Product\n}',
            'S.state': 'state S of shop {\n    individual Ana: Client\n    individual P1: Purchase { client = Ana, product = individual Bread: Product }\n    expect: P1.client = Ana\n}'
        };
        const { rename, range, references, meaning } = await editor(files);
        const renamed = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replaceAll('Client', 'Customer').replaceAll('client', 'customer')]));
        expect(await rename('shop.tonto', 'kind §Client', 'Customer')).toEqual(renamed);
        expect(await rename('S.state', 'Ana: §Client', 'Customer')).toEqual(renamed);
        expect(await range('S.state', '{ §client')).toEqual({ problem: expect.stringMatching(/^"client" stands for an end without a name/) });
        expect(await rename('S.state', '{ §client', 'customer')).toMatch(/^"client" stands for an end without a name/);
        expect(await references('S.state', 'P1.§client')).toEqual(expect.arrayContaining(['S.state:3:31', 'S.state:4:16', 'shop.tonto:2:6']));
        expect(await meaning('S.state', 'P1.§client')).toEqual([expect.stringMatching(/Client at shop\.tonto:2:6$/)]);
        // The new name could then mean two things.
        expect(await rename('shop.tonto', 'kind §Client', 'Product')).toMatch(/Product/);
    });
});
