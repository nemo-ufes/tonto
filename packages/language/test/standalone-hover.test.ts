import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EmptyFileSystem, TextDocument, URI } from 'langium';
import type { MarkupContent } from 'vscode-languageserver';
import { describe, expect, test } from 'vitest';
import { createTontoServices } from '../src/index.js';
import { standaloneHover } from '../src/lsp/standalone-hover.js';
import { tokenize } from '../src/state/parse.js';

const directory = process.cwd(), root = URI.file(directory).toString();

/** What the editor shows at a place of some files, of which each ontology lists the documents of axioms given for it. */
async function editor(files: Record<string, string>, listed: Record<string, string[]>, folder = directory) {
    const uri = (name: string) => URI.file(join(folder, name)).toString();
    const { shared } = createTontoServices(EmptyFileSystem), { workspace } = shared;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const structural = Object.entries(files).filter(([name]) => name.endsWith('.tonto')).map(([name, text]) => {
        const doc = workspace.LangiumDocumentFactory.fromString(text, URI.parse(uri(name)));
        workspace.LangiumDocuments.addDocument(doc);
        return doc;
    });
    await workspace.DocumentBuilder.build(structural, { validation: true });
    const documents = Object.entries(files).filter(([name]) => !name.endsWith('.tonto')).map(([name, text]) => ({ source: uri(name), text }));
    const selections = { roots: [root], problems: [], selected: Object.entries(listed).map(([ontology, names]) =>
        ({ root, ontology, files: names.map(uri), at: { source: uri(ontology + '.tonto'), line: 1, column: 1 } })) };
    /** At a fragment in which `§` marks the cursor. */
    return async (name: string, fragment: string) => {
        const text = files[name], start = text.indexOf(fragment.replace('§', ''));
        if (start < 0) throw new Error(`${fragment} is not in ${name}.`);
        const position = TextDocument.create('', '', 0, text).positionAt(start + Math.max(0, fragment.indexOf('§')));
        const hover = await standaloneHover(shared, { documents, selections, uri: uri(name), position });
        return ((hover?.contents as MarkupContent | undefined)?.value ?? '').replaceAll(root, '');
    };
}

test('a state that takes too long to evaluate has no values, and says so', async () => {
    const people = Array.from({ length: 200 }, (_, i) => `    individual p${i} instanceOf Person`).join('\n');
    const files = (invariant: string) => ({ 'crowd.tonto': 'ontology crowd axioms rules\nkind Person', 'rules.axioms': `axioms rules of crowd\ninvariant same: ${invariant}`,
        'S.state': `state S of crowd {\n${people}\n    expect: some Person.instances\n}` });
    const slow = await (await editor(files('all p, q, r: Person | p = q or p != q or r = p'), { crowd: ['rules.axioms'] }))('S.state', 'some Person.§instances');
    expect(slow).toContain('This state takes too long to evaluate while you edit, so no value is shown.');
    expect(slow).not.toContain('In this state');
    const quick = await (await editor(files('all p: Person | p = p'), { crowd: ['rules.axioms'] }))('S.state', 'some Person.§instances');
    expect(quick).toContain('In this state: `{p0');
    expect(quick).not.toContain('takes too long');
});

const library = `/// Lending books.
ontology library axioms rules
enum Genre { fiction, science }
datatype Money { amount: const number currency: const string [0..1] }
datatype Pages specializes number
/// A person, in the everyday sense.
kind Person {
    name: string
    @begin birthDate: const date
    limit: number
    nicknames: string [2]
}
/// Someone with a loan.
role Borrower specializes Person
kind Book {
    /// The title on the cover.
    title: string
    genre: Genre [0..1]
    isbn: string [0..1]
    pages: Pages
    price: Money [0..1]
}
subkind Atlas specializes Book { maps: number }
type BookFormat
@instantiation relation Book [*] -- hasFormat -- [1] (format) BookFormat
relator Loan {
    startedOn: const date
    dueOn: date [0..1]
    @mediation (loans) [*] -- [1] (const borrower) Person
    @mediation (loans) [*] -- [1..5] (const books) Book
}
@material relation Person [*] -- hasBorrowed -- [*] (borrowed) Book derivedFrom Loan
kind Branch
@componenthood relation Branch (parent) [0..1] <>-- [*] (branches) Branch
relation Person (staff) [2..8] -- worksAt -- [0..1] (workplace) Branch
`;

const rules = `axioms rules of library
/// The loans that are late.
let late = { l in Loan.instances | some l.dueOn and l.dueOn < l.startedOn }
let titled(p: Person, g: Genre) = { b in p.loans.books | some b.genre and b.genre = g }.title
let isLong(l: Loan) iff #l.books > 3

definition: Borrower iff some loans

context Person {
    definition: limit = 10 - #loans
    /// Nobody borrows too much.
    invariant few: all l in loans, b in l.books | some b.isbn implies #loans <= limit
    invariant: loans[isLong] subsets late or no loans.books[Atlas].maps
    invariant: some x in loans.books | Atlas(x) and x.maps > 2
    invariant: Borrower(self) implies some self.loans
    invariant: let read = loans.books + borrowed | #read < 20
}
context Book {
    invariant: unique isbn
    invariant: all t in types | t in BookFormat.instances implies some t.instances
}
context Branch {
    invariant: acyclic parent
    invariant: self not in parent+
}
invariant: all f: BookFormat | some f.instances
invariant: all o in Person.instances + Book.instances | some o.types
individual Main instanceOf Branch
`;

const today = `state Today of library {
    subkind Comic (instanceOf BookFormat) specializes Book
    /// A regular.
    individual Ana instanceOf Person {
        name = "Ana"
        birthDate = date "2000-01-01"
        nicknames = {"A", "An"}
    }
    individual Emma instanceOf Book { title = "Emma" genre = fiction pages = 400 }
    individual L1 instanceOf Loan { startedOn = date "2026-01-01" borrower = Ana Emma in books }
    expect: Ana.loans.books = {Emma} and Borrower.instances = {Ana}
    expect: Ana.limit > 10
    expect violation of "coverage-violated", few
}
`;

const files = { 'library.tonto': library, 'rules.axioms': rules, 'Today.state': today }, listed = { library: ['rules.axioms'] };

describe('hover in axioms and states', () => {
    /** The first line of code, which says what is under the cursor. */
    const signature = (text: string) => /^```tonto\n(.*)\n```/.exec(text)?.[1];
    /** The bounds and the type of an expression at the token that is marked in it. */
    const typed = async (expression: string, owner = 'Person') =>
        signature(await (await editor({ 'library.tonto': library, 'rules.axioms': `context ${owner} {\n    invariant: ${expression.replace('§', '')}\n}` }, listed))('rules.axioms', expression));

    // The rows of relational-extension.md, 8.4.1.
    test.each([
        ['some §limit', 'self.limit: number [1]'],
        ['some §nicknames', 'self.nicknames: string [2]'],
        ['some workplace.§staff', 'self.workplace.staff: Person [0..8]'],
        ['all l: Loan | some l.§books', 'l.books: Book [1..5]'],
        ['all l: Loan | some l.borrower.§nicknames', 'l.borrower.nicknames: string [2]'],
        ['all l: Loan | some l.books.§title', 'l.books.title: string [1..5]'],
        ['#loans.§books > 1', 'self.loans.books: Book [0..*]'],
        ['§#loans.books > 1', '#self.loans.books: number [1]'],
        ['limit §+ 1 > 1', 'number [1]'],
        ['§{limit, 3} != {}', 'number [1..2]'],
        ['all l: Loan | some (l.books §+ l.borrower.borrowed)', 'Book [1..*]'],
        ['all l, m: Loan | some (l.books §+ m.books)', 'Book [1..10]'],
        ['all l: Loan | no (l.books §& l.borrower.borrowed)', 'Book [0..5]'],
        ['all l: Loan | no (l.books §- l.borrower.borrowed)', 'Book [0..5]'],
        ['some b: Branch | b in (workplace §else b)', 'Branch [1]'],
        ['some workplace.§parent+', 'self.workplace.parent+: Branch [0..*]'],
        ['some b: Branch | some b.§parent*', 'b.parent*: Branch [1..*]'],
        ['all l: Loan | no §{ b in l.books | some b.genre }', 'Book [0..5]'],
        ['all l: Loan | no l.books[§Atlas]', 'l.books[Atlas]: Atlas [0..5]'],
        ['some Book.§instances', 'Book.instances: Book [0..*]'],
        ['some workplace implies some workplace.§staff', 'self.workplace.staff: Person [2..8]']
    ])('%s is typed as %s', async (expression, expected) => expect(await typed(expression)).toBe(expected));

    test('a path says why it may have no value, and where the last step is declared', async () => {
        const hover = await editor(files, listed);
        const books = await hover('rules.axioms', '#l.§books');
        expect(signature(books)).toBe('l.books: Book [1..5]');
        expect(books).toContain('Loan.books: Book [1..5]\n@mediation Loan (loans) [*] -- [1..5] (const books) Book');
        const loans = await hover('rules.axioms', 'iff some §loans');
        expect(loans).toContain('May be empty, because Person.loans is [*].');
        expect(await hover('rules.axioms', 'some l.§dueOn')).toContain('May be absent, because Loan.dueOn is [0..1].');
        const title = await hover('rules.axioms', 'g }.§title');
        expect(title).toContain('string [0..*]');
        expect(title).toContain('The title on the cover.');
    });

    test('an attribute that is declared again shows what it narrows, and what the axioms say of it', async () => {
        const hover = await editor({ 'library.tonto': `ontology library axioms rules
kind Book { isbn: const string [0..1] }
subkind Atlas specializes Book {
    /// Every atlas has one.
    isbn: const string
}`, 'rules.axioms': 'axioms rules of library\ncontext Book { invariant: unique isbn }\ninvariant: all a: Atlas | a.isbn != "0"' }, { library: ['rules.axioms'] });
        const text = await hover('rules.axioms', 'a.§isbn');
        expect(signature(text)).toBe('a.isbn: string [1]');
        expect(text).toContain('Atlas.isbn: const string [1]\n```\n\n*narrows* `Book.isbn: const string [0..1]`\n\nEvery atlas has one.');
        expect(text).toContain('unique isbn');
        const general = await hover('rules.axioms', 'unique §isbn');
        expect(general).toContain('Book.isbn: const string [0..1]');
        expect(general).not.toContain('narrows');
    });

    test('a test ensures a value that the multiplicity does not', async () => {
        const due = await (await editor(files, listed))('rules.axioms', 'and l.§dueOn');
        expect(signature(due)).toBe('l.dueOn: date [1]');
        expect(due).toContain('Always has a value here, because a test or a type already ensures it.');
        expect(due).toContain('Loan.dueOn: date [0..1]');
    });

    test.each([
        ['{ §l in Loan', 'l: Loan', 'Bound by `l in Loan.instances`.'],
        ['titled(§p: Person', 'p: Person', 'Bound by `let titled(p: Person, g: Genre)`.'],
        ['b.genre = §g', 'g: Genre', 'Bound by `let titled(p: Person, g: Genre)`.'],
        ['loans, §b in', 'b: Book', 'Bound by `all l in loans, b in l.books`.'],
        ['and §x.maps', 'x: Atlas', 'There it is of type `Book`, and a test narrows that here.'],
        ['all §t in types', 't: type', 'Bound by `all t in types`.'],
        ['some §f.instances', 'f: BookFormat', 'Its instances are of type `Book`.'],
        ['some §o.types', 'o: Person | Book', 'Bound by `all o in Person.instances + Book.instances`.']
    ])('the variable at %s has the type of its values', async (place, expected, said) => {
        const text = await (await editor(files, listed))('rules.axioms', place);
        expect(signature(text)).toBe(expected);
        expect(text).toContain(said);
    });

    test('a sum says what it does, and its variable what it stands for', async () => {
        const files = { 'market.tonto': 'ontology market axioms rules\nkind Item { price: number addedOn: date }\nkind Order {\n    total: number\n    @componenthood [1] <>-- [*] (items) Item\n}',
            'rules.axioms': 'axioms rules of market\ncontext Order {\n    definition: total = sum i: items | i.price\n    invariant: some items implies (max j: items | j.addedOn) > date "2026-01-01"\n}' };
        const at = await editor(files, { market: ['rules.axioms'] });
        expect(await at('rules.axioms', '= s§um')).toContain('two equal numbers both count');
        expect(await at('rules.axioms', '(m§ax')).toContain('greatest');
        expect(await at('rules.axioms', 'sum §i')).toContain('i: Item');
        expect(await at('rules.axioms', '| §i.price')).toContain('i: Item');
        expect(await at('rules.axioms', 'j.added§On')).toContain('date');
    });

    test('a variable that is bound in another line says in which', async () => {
        const axioms = 'invariant: all p in Person.instances |\n    some p.loans', hover = await editor({ 'library.tonto': library, 'rules.axioms': axioms }, listed);
        expect(await hover('rules.axioms', 'some §p')).toContain('Bound by `all p in Person.instances` in line 1.');
    });

    test('the participants of a relation have the types of its ends', async () => {
        const axioms = 'definition: worksAt(p, b) iff p.limit > 3 and some b.parent', hover = await editor({ 'library.tonto': library, 'rules.axioms': axioms }, listed);
        expect(signature(await hover('rules.axioms', 'some §b'))).toBe('b: Branch');
        expect(await hover('rules.axioms', '(§p')).toContain('Bound by `worksAt(p, b)`.');
    });

    test('self is an instance of the context, or a candidate for a type that is being defined', async () => {
        const hover = await editor(files, listed);
        expect(await hover('rules.axioms', '§self not in')).toContain('self: Branch\n```\n\nStands for each instance of `Branch`.');
        expect(await hover('rules.axioms', 'some §self.loans')).toContain('Stands for each instance of `Person`. A test narrows its type here.');
        const defined = await editor({ 'library.tonto': library, 'rules.axioms': 'definition: Borrower iff some self.loans' }, listed);
        expect(await defined('rules.axioms', '§self')).toContain('Whatever could be an instance of `Borrower`.');
    });

    test('a let shows its parameters, its result and its text wherever it is used', async () => {
        const hover = await editor(files, listed);
        expect(signature(await hover('rules.axioms', '§titled('))).toBe('titled(p: Person, g: Genre): string [0..*]');
        expect(signature(await hover('rules.axioms', '§isLong('))).toBe('isLong(l: Loan): formula');
        const late = await hover('rules.axioms', 'subsets §late');
        expect(signature(late)).toBe('late: Loan [0..*]');
        expect(late).toContain('let late = { l in Loan.instances | some l.dueOn and l.dueOn < l.startedOn }\n```\n\nThe loans that are late.');
        const filter = await hover('rules.axioms', 'loans[§isLong');
        expect(signature(filter)).toBe('self.loans[isLong]: Loan [0..*]');
        expect(filter).toContain('let isLong(l: Loan) iff #l.books > 3');
        expect(await hover('rules.axioms', '#§read')).toContain('```tonto-axioms\nlet read = loans.books + borrowed\n```');
    });

    test('a type has its card, and what the axioms say of it', async () => {
        const person = await (await editor(files, listed))('rules.axioms', 'context §Person');
        for (const part of ['**kind** `Person`', '@begin birthDate: const date', '@mediation Loan (loans) [*] -- [1] (const borrower) Person', 'A person, in the everyday sense.',
            '*invariants*: [few](/rules.axioms#L12), [line 13](/rules.axioms#L13)']) expect(person).toContain(part);
    });

    test('a link to a past event says that it stays', async () => {
        const hover = await editor({ 'races.tonto': `ontology races axioms rules
kind Person
event Race
process Training
kind Trophy
@participation relation Person (const runners) [*] -- ranIn -- [*] (addOnly races) Race
@participation relation Person (trainees) [*] -- trainsIn -- [*] (trainings) Training
@historicalDependence relation Trophy [*] -- commemorates -- [*] (const commemorated) Person`,
        'rules.axioms': 'invariant: all p: Person, r: Race, t: Training | ranIn(p, r) and trainsIn(p, t) implies some p.races and some r.runners and some p.trainings\ninvariant: all t: Trophy | #t.commemorated < 3\ninvariant: all r: Race, formerRunner in r.runners | Person(formerRunner)' }, { races: ['rules.axioms'] });
        const lasting = 'Holds for good once the `Race` is over, whatever becomes of the `Person`.';
        for (const place of ['§ranIn', 'p.§races', 'r.§runners']) expect(await hover('rules.axioms', place), place).toContain(lasting);
        for (const place of ['§trainsIn', 'p.§trainings']) expect(await hover('rules.axioms', place), place).not.toContain('Holds for good');
        expect(await hover('rules.axioms', 't.§commemorated')).toContain('Holds for good from the origin of the `Trophy`.');
        expect(await hover('rules.axioms', 'Person(§formerRunner')).toContain('This binding can include individuals that have ceased to exist, through `Race.runners`.');
    });

    test('a definition and a constraint are shown with what they are about, but not at themselves', async () => {
        const hover = await editor(files, listed);
        expect(await hover('Today.state', '§Borrower.inst')).toContain('*defined in* [rules.axioms:7](/rules.axioms#L7)\n```tonto-axioms\ndefinition: Borrower iff some loans\n```');
        expect(await hover('rules.axioms', '§Borrower iff')).not.toContain('defined in');
        expect(await hover('rules.axioms', '<= §limit')).toContain('```tonto-axioms\ndefinition: limit = 10 - #loans\n```');
        expect(await hover('rules.axioms', 'b.§isbn')).toContain('*constrained in* [rules.axioms:19](/rules.axioms#L19)\n```tonto-axioms\ninvariant: unique isbn\n```');
        expect(await hover('rules.axioms', '§limit = ')).not.toContain('defined in');
    });

    test('a state shows the values and the types that it gives', async () => {
        const hover = await editor(files, listed), ana = await hover('Today.state', '§Ana instanceOf');
        expect(ana).toContain('individual Ana instanceOf Person {\n    name = "Ana"');
        expect(ana).toContain('A regular.');
        expect(ana).toContain('*types in this state*: `Borrower`');
        expect(ana).toContain('limit = {9}\nloans = {L1}\nborrowed = {Emma}');
        expect(ana).not.toContain('name = {');
        expect(await hover('Today.state', 'loans.§books')).toContain('In this state: `{Emma}`');
        expect(await hover('Today.state', 'books §=')).toContain('True in this state.');
        expect(await hover('Today.state', 'limit §>')).toContain('False in this state.');
        expect(await hover('Today.state', 'instanceOf §Person')).toContain('*instances in this state*: `Ana`');
        expect(await hover('rules.axioms', 'context §Person')).not.toContain('in this state');
    });

    test('an expected violation shows the invariant or the rule that it names', async () => {
        const hover = await editor(files, listed), few = await hover('Today.state', '§few');
        expect(few).toContain('invariant few: all l in loans');
        expect(few).toContain('Nobody borrows too much.');
        expect(few).toContain('*in* [rules.axioms:12](/rules.axioms#L12)');
        expect(await hover('Today.state', '§"coverage-violated"')).toContain('**rule** `coverage-violated`');
    });

    test('a type has the invariants of its supertypes too, also one that the state declares', async () => {
        const hover = await editor({ ...files, 'rules.axioms': rules + 'context Book { invariant thick: pages > 1 }\n' }, listed);
        expect(await hover('rules.axioms', '§Borrower iff')).toContain('*invariants inherited from* `Person`: [few](/rules.axioms#L12)');
        expect(await hover('Today.state', '§Comic')).toMatch(/\*invariants inherited from\* `Book`: .*\[thick\]/);
    });

    test('literals, datatypes, individuals and headers', async () => {
        const hover = await editor(files, listed);
        expect(await hover('Today.state', '= §fiction')).toContain('Genre.fiction\n```\n\n*literals of* `Genre`: `fiction`, `science`');
        expect(await hover('Today.state', '§pages')).toContain('Book.pages: Pages [1]');
        expect(await hover('Today.state', '§books }')).toContain('Loan.books: Book [1..5]');
        expect(await hover('rules.axioms', '§Main')).toContain('individual Main instanceOf Branch');
        const header = await hover('rules.axioms', 'of §library');
        expect(header).toContain('**ontology** `library`');
        expect(header).toContain('*axioms*: `rules.axioms`');
    });

    test.each([
        ['=', 'x: Book | x.genre §= x.genre', 'the same values'], ['<', 'limit §< 3', 'Both have to be present'], ['in', 'self §in Person.instances', 'exactly one on the left'],
        ['not in', 'self §not in Person.instances', 'not among those on the right'], ['in', 'all b §in borrowed | some b.title', 'in turn'], [':', 'all b §: borrowed | some b.title', 'in turn'], ['some', '§some loans', 'at least one value'],
        ['some', '§some x: Book | x.pages > 3', 'at least one choice'], ['no', '§no x in loans | some x.dueOn', 'for no choice'], ['all', '§all x: Book | x.pages > 3', 'nothing to choose'],
        ['=', 'let x §= limit | x > 3', 'what the name stands for'], ['*', 'limit §* 2 > 3', 'product'], ['*', 'some workplace.parent§*', 'includes the start'],
        ['{', 'loans != §{}', 'No value at all'], ['iff', 'some loans §iff some borrowed', 'or neither does'], ['types', 'some §types', 'supertypes included']
    ])('%s in %s is explained', async (_, formula, expected) => {
        const axioms = `context Person {\n    invariant: ${formula.startsWith('x: ') ? 'all ' : ''}${formula}\n}`;
        const hover = await editor({ 'library.tonto': library, 'rules.axioms': axioms.replace('§', '') }, listed);
        expect(await hover('rules.axioms', formula)).toContain(expected);
    });

    test('a word that begins a statement says what the statement is', async () => {
        const hover = await editor(files, listed);
        for (const [name, place, expected] of [
            ['rules.axioms', '§axioms rules', 'lists this file'], ['rules.axioms', '§context Person', '`self`'], ['rules.axioms', '§invariant few', 'in every state'], ['rules.axioms', '§let late', 'adds nothing'],
            ['rules.axioms', 'Borrower §iff', 'exactly if'], ['rules.axioms', 'limit §=', 'for every instance of the context'], ['rules.axioms', '§unique', 'No two instances'], ['rules.axioms', '§acyclic', 'never leads back'],
            ['rules.axioms', '§individual', 'every state'], ['Today.state', '§state', 'One situation'], ['Today.state', '§individual', 'of this state'], ['Today.state', '§instanceOf', 'instantiates'],
            ['Today.state', '§subkind', 'this state alone'], ['Today.state', '§specializes', 'supertypes'], ['Today.state', '§expect:', 'evaluates the state'], ['Today.state', '§violation', 'meant to break'],
            ['Today.state', 'name §=', 'all the values'], ['Today.state', 'Emma §in books', 'There can be others']
        ]) expect(await hover(name, place), place).toContain(expected);
    });

    test('an error elsewhere takes nothing away, and one in the statement leaves the declarations', async () => {
        const axioms = 'invariant: all p in Person.instances | p.nothing = 3 and p.limit > 3\ncontext Person {\n    invariant: some loans.books\n    invariant: some\n}';
        const hover = await editor({ 'library.tonto': library, 'rules.axioms': axioms }, listed);
        expect(signature(await hover('rules.axioms', 'loans.§books'))).toBe('self.loans.books: Book [0..*]');
        expect(signature(await hover('rules.axioms', '| §p.nothing'))).toBe('p: Person');
        const broken = await editor({ 'library.tonto': library.replace('kind Branch', 'kind'), 'rules.axioms': axioms }, listed);
        expect(await broken('rules.axioms', 'all p in §Person')).toContain('**kind** `Person`');
        expect(await hover('rules.axioms', 'p.§nothing')).toBe('');
    });

    const examples = fileURLToPath(new URL('../../../docs/examples/', import.meta.url));
    test.each(['exchange', 'fleet', 'relay', 'surgery'])('nothing internal shows in the example %s', async example => {
        const folder = join(examples, example), names = readdirSync(folder).filter(n => /\.(tonto|axioms|state)$/.test(n));
        const texts = Object.fromEntries(names.map(n => [n, readFileSync(join(folder, n), 'utf8')]));
        const ontologies = Object.values(texts).flatMap(t => [...t.matchAll(/^ontology (\w+) axioms (.*)$/gm)].map(([, name, axioms]) => [name, axioms.split(', ').map(a => a + '.axioms')]));
        const hover = await editor(texts, Object.fromEntries(ontologies), folder);
        for (const name of names.filter(n => !n.endsWith('.tonto'))) for (const word of new Set(tokenize('', texts[name]).map(t => t.text))) {
            if (word) expect(await hover(name, word), word).not.toMatch(/undefined|NaN|\[object| end \d|@\d+-\d+|::/);
        }
    });
});

test('an individual with a date of death is said to be there no longer', async () => {
    const at = await editor({
        'races.tonto': 'ontology races axioms rules\nkind Person { @end deathDate: const date [0..1] }\nevent Race\n@participation relation Person (const runners) [1..*] -- ranIn -- [*] (addOnly races) Race',
        'rules.axioms': 'axioms rules of races\nconjecture alive: all r: Race, p in r.runners | Person(p)',
        'S.state': 'state S of races {\n    individual Rosa: Person { deathDate = date "2001-01-01" }\n    individual Ana: Person\n    individual Marathon: Race { runners = {Rosa, Ana} }\n    expect: some Person.instances\n}'
    }, { races: ['rules.axioms'] });
    expect(await at('S.state', 'runners = {§Rosa')).toContain('*no longer exists in this state*, and was an instance of `Person`');
    expect(await at('S.state', 'Rosa, §Ana')).toContain('*types in this state*: `Person`');
    expect(await at('S.state', 'some Person.§instances')).toContain('In this state: `{Ana}`');
});
