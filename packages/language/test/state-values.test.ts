import { describe, expect, test } from 'vitest';
import { checkAxioms, evaluateHistory, evaluateState, type AxiomRequest, type SimulationHistory, type StateRequest } from '../src/index.js';

const ontology = `ontology shop
enum Color { red, green, blue }
datatype CPF
datatype Address { street: const string [0..1] city: const string lines: ordered const string [*] }
datatype ForeignAddress specializes Address { country: const string }
datatype Money { amount: const number currency: const string }
datatype Bill { sum: const Money due: const date paid: const boolean [0..1] colors: const Color [*] }
kind Person {
    cpf: const CPF [0..1]
    home: Address [0..1]
    others: Address [*]
    mail: string [0..1]
    bill: Bill [0..1]
}
relation Person (fans) [0..*] -- likes -- [0..*] (favorites) Color
relation Person (residents) [0..*] -- livesAt -- [0..*] (addresses) Address
relation Person [0..*] -- counts -- [0..*] (numbers) number
relation Color [0..*] -- near -- [0..*] (neighbors) Color
`;

const state = `state S of shop {
    individual Ana instanceOf Person {
        cpf = CPF "529"
        home = Address { city = "Vitória" street = "Sete" lines = {"b", "a", "b"} }
        favorites = {red, green}
        7 in numbers
    }
    individual Bo instanceOf Person {
        ForeignAddress { city = "Rome" country = "IT" } in others
        Address { city = "Rome" } in addresses
        bill = Bill { sum = Money { amount = 3 currency = "BRL" } due = date "2026-01-01" colors = {red, blue} }
    }
    livesAt(Bo, ForeignAddress { country = "IT" city = "Rome" })
    likes(Bo, red)
    near(red, green)
    near(Color.green, blue)
}`;

const run = (request: Partial<StateRequest>) => evaluateState({ ontology, state, ...request });
const ask = async (...queries: string[]) => {
    const { diagnostics, answers } = await run({ queries });
    expect(diagnostics).toEqual([]);
    return answers.map(a => a.result);
};
const people = (...body: string[]) => `state S of shop { individual Ana instanceOf Person ${body.join(' ')} }`;
const said = ({ diagnostics }: { diagnostics: { code: string; message: string }[] }) => diagnostics.map(d => `${d.code}: ${d.message}`);
const stated = async (...body: string[]) => said(await run({ state: people(...body) }));
const required = async (formula: string, request: Partial<AxiomRequest> = {}) =>
    said(await checkAxioms({ ontology, axioms: `context Person { invariant: ${formula} }`, ...request }));

describe('the values of a datatype (relational-extension §5.4)', () => {
    test('a datatype with attributes gives each of them, and another one a text', async () => {
        expect(await ask('Ana.cpf', 'Ana.home', 'Ana.home.city', 'Ana.home.lines', 'Bo.others', 'Bo.bill', 'Bo.bill.sum.amount + 1', 'Bo.bill.paid')).toEqual([
            'CPF "529"', 'Address { street = "Sete" city = "Vitória" lines = {"b", "a", "b"} }', '"Vitória"', '{"b", "a"}',
            '{ForeignAddress { city = "Rome" country = "IT" }}',
            'Bill { sum = Money { amount = 3 currency = "BRL" } due = date "2026-01-01" colors = {Color.blue, Color.red} }', '4', '{}']);
    });

    test('two values with the same attributes are the same value', async () => {
        const home = (lines: string) => `some Ana.home and Ana.home = Address { lines = {${lines}} city = "Vitória" street = "Sete" }`;
        expect(await ask('some Ana.cpf and Ana.cpf = CPF "529"', 'some Ana.cpf and Ana.cpf = CPF "530"', home('"b", "a", "b"'),
            // The order of an ordered attribute is a part of the value, and that of any other is not.
            home('"a", "b", "b"'), 'some Bo.bill and Bo.bill.colors = {blue, red}',
            'some Bo.bill and Bo.bill.sum = Money { currency = "BRL" amount = 1 + 2 }')).toEqual(['true', 'false', 'true', 'false', 'true', 'true']);
    });

    test('a value written with a specialization is one of the general datatype too', async () => {
        expect(await ask('Bo.addresses[ForeignAddress].country', '{ a in Bo.addresses | ForeignAddress(a) and a.country = "IT" }', 'Bo.addresses.city', '#Bo.addresses'))
            .toEqual(['{"IT"}', '{ForeignAddress { city = "Rome" country = "IT" }}', '{"Rome"}', '2']);
        expect(await stated('{ home = CPF "1" }')).toEqual(['expression-type-mismatch: Expected Address for Ana.home, and CPF does not specialize it.']);
    });

    test('an equation builds a value, unless what a mandatory attribute needs is missing', async () => {
        const axioms = `context Person {
    definition: addresses = others + {Address { city = "Oslo" }}
    definition: bill = Bill { sum = Money { amount = #others + 1 currency = "BRL" } due = date "2026-01-01" paid = some others colors = favorites }
}`;
        const { diagnostics, answers } = await run({ axioms, state: people('{ others = Address { city = "Rome" } likes(self, red) }').replace('likes(self, red)', 'red in favorites'),
            queries: ['Ana.addresses.city', 'Ana.bill'] });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['{"Rome", "Oslo"}',
            'Bill { sum = Money { amount = 2 currency = "BRL" } due = date "2026-01-01" paid = true colors = Color.red }']);
        expect(await required('some mail and Address { city = mail } in others')).toEqual([]);
        expect(await required('Address { city = mail } in others')).toEqual([expect.stringMatching(/^operand-may-be-absent: Address\.city may be absent, because Person\.mail is \[0\.\.1\]\./)]);
    });

    test.each([
        ['{ home = Address { street = "Sete" } }', 'multiplicity-violated: Address.city requires [1], found {}.'],
        ['{ home = Address { city = {"Rome", "Oslo"} } }', 'multiplicity-violated: Address.city requires [1], found {"Rome", "Oslo"}.'],
        ['{ home = Address { city = 3 } }', 'expression-type-mismatch: Expected string for Address.city, found 3.'],
        ['{ home = Address { town = "Rome" } }', 'navigation-end-unresolved: No member town on Address.'],
        ['{ home = Address { city = "Rome" city = "Oslo" } }', 'syntax-error: city already has a value here. Several values go in braces, as in "city = {…, …}".'],
        ['{ home = Address { city = "Rome", street = "Sete" } }', 'syntax-error: Nothing separates two facts or two attributes, so leave out the comma. Several values of one go in braces, as in "… = {…, …}".'],
        ['{ home = Address "Rome" }', 'expression-type-mismatch: Address declares attributes. Give the value of each, as in Address { street = … }.'],
        ['{ cpf = CPF { } }', 'expression-type-mismatch: CPF declares no attributes. Write its values as a text, as in CPF "…".'],
        ['{ home = Adress { city = "Rome" } }', 'unresolved-reference: Unknown datatype Adress.'],
        ['{ home = Person { mail = "a" } }', 'unresolved-reference: Person is a kind. Only a value of a datatype is written with the name of its type.'],
        ['{ favorites = Color "red" }', 'expression-type-mismatch: The values of Color are literals. Write one of them, as in Color.red.']
    ])('a state cannot say %s', async (body, message) => {
        expect(await stated(body)).toEqual([message]);
    });

    test.each([
        ['some home and home = CPF "1"', 'expression-type-mismatch: "=" relates values that can never be the same, since Address and CPF have no value in common.'],
        ['Address { city = others.city } in others', 'operand-may-be-multivalued: Address.city is [1], so give it a single value.'],
        ['Address { city = "x" lines = others.lines } in others', 'ordered-attribute-definition: Address.lines is ordered, and this expression gives a set. List its values in braces.'],
        ['Money { amount = 1 } = Money { amount = 1 currency = "x" }', 'multiplicity-violated: Money.currency requires [1], found {}.'],
        ['Address(self)', 'expression-type-mismatch: Address expects a value of a datatype.'],
        ['others[Person] = others', 'expression-type-mismatch: Person selects entities.'],
        ['some others.types', 'expression-type-mismatch: types requires an entity.'],
        ['some Person.instance', 'navigation-end-unresolved: Person is a type, and neither it nor its instances have instance. A path goes on from a type with "types", "instances", "supertypes" or "subtypes".'],
        ['self { city = "x" } in others', 'syntax-error: Only the name of a datatype takes a text or attributes, as in "Address { city = … }".'],
        ['some a: Address | true', 'binding-over-datatype: Address is a datatype, whose values cannot be listed. Name the values, as in "x: ages".']
    ])('an axiom cannot say %s', async (formula, message) => {
        expect(await required(formula)).toEqual([message]);
    });

    test('a text belongs to the name before it, unless it is a value of its own', async () => {
        const { diagnostics, answers } = await run({ state: `state S of shop {
    individual Ana instanceOf Person { cpf = CPF "1" "a" in mail }
    individual Bo instanceOf Person { CPF "2" in cpf mail = "b" }
}`, queries: ['Ana.cpf', 'Ana.mail', 'Bo.cpf', 'Bo.mail'] });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['CPF "1"', '"a"', 'CPF "2"', '"b"']);
    });

    test('a "let" and a quantifier take values', async () => {
        const axioms = `let foreign(a: Address) iff ForeignAddress(a)
let city(a: Address) = a.city
context Person {
    invariant: all a in others[foreign] | city(a) != "Paris"
    invariant: unique cpf
}`;
        expect((await run({ axioms })).diagnostics).toEqual([]);
        const paris = await run({ axioms, state: state.replace('"Rome" country', '"Paris" country') });
        expect(paris.diagnostics).toMatchObject([{ code: 'invariant-violated' }]);
        const twice = await run({ axioms, state: people('{ cpf = CPF "1" } individual Bo instanceOf Person { cpf = CPF "1" }') });
        expect(twice.diagnostics).toMatchObject([{ code: 'invariant-violated', message: expect.stringContaining('unique cpf') }]);
    });

    test('a datatype that mixes attributes with a built-in datatype has no notation', async () => {
        const mixed = 'ontology post\ndatatype Code specializes string { country: const string }\nkind Parcel { code: Code [0..1] }';
        const parcel = (code: string) => evaluateState({ ontology: mixed, state: `state S of post { individual p instanceOf Parcel ${code} }` });
        // Only a use is an error. The rest of the ontology can be evaluated.
        expect(said(await parcel(''))).toEqual([]);
        expect(said(await parcel('{ code = Code { country = "BR" } }'))).toEqual(['unsupported-datatype: Code has attributes and also specializes string, ' +
            'so its values cannot be written. Give it an attribute for that part instead.']);
    });
});

describe('an end that takes its values from another one', () => {
    const model = (types: string, general: string, specific: string) => `ontology lamps\n${types}\nkind Thing { [*] -- [*] (all) ${general} }\nsubkind Lamp specializes Thing { [*] -- [*] (own subsets Thing.all) ${specific} }`;
    const check = async (ontology: string) => said(await evaluateState({ ontology, state: 'state S of lamps { individual l: Lamp }' }));

    // A prover has a sort for each form, and a state would have a set that nothing can be compared with.
    test('needs values that are written alike', async () => {
        for (const [types, general, reason] of [
            ['datatype Quantity\ndatatype Weight specializes Quantity, number', 'Quantity', 'a value of Quantity is written as Quantity "…" and a value of Weight is a number'],
            ['abstractum Quantity\ndatatype Weight specializes Quantity, number', 'Quantity', 'an instance of Quantity is an individual and a value of Weight is a number']
        ]) {
            expect(await check(model(types, general, 'Weight'))).toEqual([`unsupported-datatype: Every link of Lamp.own is one of Thing.all, but ${reason}. Give both ends the same type, or types whose values are written alike.`]);
        }
    });

    test('and has them where the types are below a class, as a relation has that specializes another', async () => {
        expect(await check(model('abstractum Shade\nenum Color specializes Shade { red }', 'Shade', 'Color'))).toEqual([]);
        expect(await check(model('abstractum Shade\ndatatype Tint specializes Shade', 'Shade', 'Tint'))).toEqual([]);
        expect(await check('ontology lamps\nabstractum Shade\nenum Color specializes Shade { red }\nkind Thing\nsubkind Lamp specializes Thing\n' +
            'relation Thing [*] -- hasShade -- [*] Shade\nrelation Lamp [*] -- hasColor -- [*] Color specializes hasShade')).toEqual([]);
    });

    test('and has them where the types only narrow a built-in datatype or one with attributes', async () => {
        for (const [types, general, specific] of [['datatype Email specializes string', 'string', 'Email'], ['datatype Address { zip: const string }\ndatatype Abroad specializes Address { country: const string }', 'Address', 'Abroad'], ['enum Color { red }', 'Color', 'Color']]) {
            expect(await check(model(types, general, specific))).toEqual([]);
        }
    });
});

describe('relations to values', () => {
    test('are read in both directions', async () => {
        expect(await ask('Ana.favorites', 'Color.red.fans', '{ c: Color | no c.fans }', 'likes(Ana, red)', 'likes(Ana, Color.blue)', 'Bo.addresses.residents',
            'Address { city = "Rome" }.residents', 'Ana.numbers', 'counts(Ana, 7)', 'Color.red.neighbors+', 'near(blue, red)'))
            .toEqual(['{Color.red, Color.green}', '{Bo, Ana}', '{Color.blue}', 'true', 'false', '{Bo}', '{Bo}', '{7}', 'true', '{Color.green, Color.blue}', 'false']);
    });

    test('take a definition where the values can be listed', async () => {
        const defined = await run({ axioms: 'definition: likes(p, c) iff c = red and some p.others or some p.bill and c in p.bill.colors',
            state: people('{ others = Address { city = "Rome" } }'), queries: ['Ana.favorites', 'Color.red.fans'] });
        expect(defined).toMatchObject({ diagnostics: [], answers: [{ result: '{Color.red}' }, { result: '{Ana}' }] });
        const axioms = 'definition: livesAt(p, a) iff a in p.others';
        expect(said(await checkAxioms({ ontology, axioms }))).toEqual(['relation-definition-over-datatype: livesAt has the datatype Address at one end, ' +
            'so a predicate could relate an entity to infinitely many values. Name that end and give it an equation, as in "context Person { definition: addresses = … }".']);
    });

    test('say nothing about other entities, as an attribute does', async () => {
        const phase = ontology + 'phase RedFan specializes Person\nrelation Person [*] -- knows -- [*] (friends) Person\n';
        const warned = async (axioms: string) => (await checkAxioms({ ontology: phase, axioms })).warnings?.map(d => d.code) ?? [];
        for (const condition of ['red in favorites', 'likes(self, red)', 'some a in addresses | a.city = "Rome"', 'red in favorites\ndefinition: likes(p, c) iff c = red and some p.home']) {
            expect(await warned(`definition: RedFan iff ${condition}`), condition).toEqual([]);
        }
        for (const condition of ['some favorites.fans', 'red in favorites\ndefinition: likes(p, c) iff c = red and some p.friends']) {
            expect(await warned(`definition: RedFan iff ${condition}`), condition).toEqual(['phase-definition-not-intrinsic']);
        }
    });

    test('count at both ends', async () => {
        const bounded = ontology.replace('(fans) [0..*]', '(fans) [1..*]').replace('(residents) [0..*]', '(residents) [2..*]');
        const { diagnostics } = await run({ ontology: bounded, state: people('{ favorites = red addresses = Address { city = "Rome" } }') });
        // Every literal exists, and of the values of a datatype those in use count.
        expect(diagnostics.map(d => d.message)).toEqual(['Color.green.fans requires [1..*], found {}.', 'Color.blue.fans requires [1..*], found {}.',
            'Address { city = "Rome" }.residents requires [2..*], found {Ana}.']);
        expect(diagnostics.every(d => d.code === 'multiplicity-violated' && d.source === 'ontology')).toBe(true);
    });

    test.each([
        ['likes(Ana, pink)', 'expression-type-mismatch: Expected a literal of Color for the second argument of likes, found pink. It has red, green, blue.'],
        ['livesAt(Ana, Ana)', 'expression-type-mismatch: Expected Address for the second argument of livesAt. Its values are written with the name of the datatype, as in Address { street = … }.'],
        ['livesAt("x", Ana)', 'expression-type-mismatch: Expected Person for the first argument of livesAt, found "x".'],
        ['individual pink instanceOf Color', 'expected-classifier: Color is an enumeration. Only a class fits here.'],
        ['Ana.favorites = red Ana.favorites = blue', 'exact-set-mismatch: Ana.favorites has unexpected {Color.blue}.']
    ])('a state cannot say %s', async (body, message) => {
        expect(await stated(body)).toEqual([message]);
    });

    test.each([
        ['likes(self, home)', 'expression-type-mismatch: likes expects a literal of Color as its second argument.'],
        ['livesAt(self, CPF "1")', 'expression-type-mismatch: livesAt never holds for this argument, since CPF and Address have no value in common.'],
        ['favorites = {red} and red.fans = {self}', 'navigation-end-unresolved: Unknown entity red. For the literal, write Color.red.'],
        ['Color(self)', 'predicate-unresolved: Color is an enumeration. Only a class fits here.']
    ])('an axiom cannot say %s', async (formula, message) => {
        expect(await required(formula)).toEqual([message]);
    });

    test('a context needs entities', async () => {
        expect(said(await checkAxioms({ ontology, axioms: 'context Color { invariant: some self }' }))).toEqual(['expected-classifier: Color is an enumeration. Only a class fits here.']);
    });
});

describe('values in a history', () => {
    const at = (...frames: { values?: object; links?: object[] }[]) => evaluateHistory({ ontology, position: frames.length - 1,
        history: { states: frames.map(({ values = {}, links = [] }) => ({ types: {}, links,
            individuals: { Ana: { id: 'Ana', nature: 'endurant', status: 'mutable', classes: ['shop::Person'], values } } })) } as SimulationHistory,
        queries: ['Ana.cpf', 'Ana.home', 'Ana.others.city', 'Ana.favorites', 'Ana.addresses', 'Ana.numbers'] });
    const link = (type: string, name: string, target: unknown) => ({ relation: `rel:shop::Person->${type}::${name}`, source: 'Ana', target, status: 'present' });

    test('a simulator writes a value as an object with its attributes, or as its text', async () => {
        const { diagnostics, answers } = await at({ values: { cpf: '1', home: { city: 'Rome' } } }, {
            values: { cpf: '1', home: { lines: ['b', 'a', 'b'], city: 'Oslo' }, others: [{ city: 'Rome' }, { city: 'Bari', street: 'Sete' }] },
            links: [link('shop::Color', 'likes', 'red'), link('shop::Address', 'livesAt', { city: 'Rome' }), link('tonto::number', 'counts', 7)] });
        expect(diagnostics).toEqual([]);
        expect(answers.map(a => a.result)).toEqual(['CPF "1"', 'Address { city = "Oslo" lines = {"b", "a", "b"} }', '{"Rome", "Bari"}', '{Color.red}', '{Address { city = "Rome" }}', '{7}']);
    });

    test('and a const attribute keeps its value', async () => {
        expect(said(await at({ values: { cpf: '1' } }, { values: { cpf: '2' } }))).toEqual(['const-changed: At position 1: Ana.cpf is const. It changed from [CPF "1"] to [CPF "2"].']);
    });

    test('what is no value is reported', async () => {
        expect(said(await at({ values: { cpf: 3 } }))).toEqual(['expression-type-mismatch: At position 0: Expected CPF for Ana.cpf. A simulator gives its text as a string.']);
        expect(said(await at({ values: { home: {} } }))).toEqual(['multiplicity-violated: At position 0: Address.city requires [1], found {}.']);
        expect(said(await at({ values: { cpf: null } }))).toEqual(['unsupported-value: Expected a string, a number, a boolean or an object with the attributes of a value.']);
        expect(said(await at({ links: [link('shop::Color', 'likes', 'pink')] })))
            .toEqual(['expression-type-mismatch: Expected a literal of Color for a link of rel:shop::Person->shop::Color::likes, found pink. It has red, green, blue.']);
    });
});
