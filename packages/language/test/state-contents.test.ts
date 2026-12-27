import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { URI } from 'langium';
import { describe, expect, test } from 'vitest';
import { AXIOM_PATTERNS, axiomPatternFiles } from '../src/cli/axiom-patterns.js';
import { TontoSession, type StateContents, type StateContentsRequest, type StatePlace } from '../src/index.js';
import { fleet, rentals, workspace } from './states.fixture.js';

const examples = join(dirname(fileURLToPath(import.meta.url)), '../../../docs/examples');
const example = async (path: string): Promise<StateContents> => {
    const file = join(examples, path), [state, ...others] = await new TontoSession({ workspace: dirname(file) }).stateContents({ file });
    expect(others).toEqual([]);
    return state;
};
const contents = (files: Record<string, string>, request: StateContentsRequest & { text?: string } = {}) => {
    const { session, at } = workspace(files);
    return session.stateContents({ file: at(Object.keys(files).find(name => name.endsWith('.state'))!), ...request });
};
/** The only state of a file, about an ontology without axioms. */
const only = async (ontology: string, state: string) => (await contents({ 'fleet.tonto': `ontology own\n${ontology}`, 'S.state': `state S of own {\n${state}\n}` }))[0];

/** What a place holds, which has to be what the caller looks up there. */
const textAt = ({ source, line, column }: StatePlace) => readFileSync(URI.parse(source).fsPath, 'utf8').split('\n')[line - 1].slice(column - 1);
const nameOf = (at: StatePlace) => /^\w+/.exec(textAt(at))?.[0];
const typesOf = (state: StateContents) => Object.fromEntries(state.individuals.map(({ id, types }) => [id, types.map(({ name, isStated }) => isStated ? name : `(${name})`).join(' ')]));
const linksOf = (state: StateContents) => state.links.map(({ name, source, target, isStated }) => `${name ?? '-'}(${source}, ${target})${isStated ? '' : ' computed'}`);
const codesOf = (state: StateContents) => state.findings.filter(d => d.severity === 'error').map(d => d.code);
const summary = (all: StateContents[]) => all.map(({ name, status }) => `${name} ${status}`);

describe('the examples', () => {
    test('of the bicycles have an individual of the axioms, a computed type and a type of the state', async () => {
        const state = await example('fleet/S1.state');
        expect(state).toMatchObject({ name: 'S1', ontology: 'fleet', status: 'satisfies', findings: [], isComplete: true });
        expect(typesOf(state)).toEqual({ Ana: 'Person (Borrower)', Bo: 'Person', bike17: 'MountainBike', bike41: 'RoadBike', L1: 'Loan' });
        expect(basename(state.individuals[0].at.source)).toBe('fleet.axioms');
        for (const { name, at, types } of state.individuals) {
            expect(nameOf(at)).toBe(name);
            for (const type of types) expect(nameOf(type.at)).toBe(type.name);
        }
        expect(state.types.map(({ name, isIntroduced, stereotype, natures, instanceOf, specializes, values }) => [name, isIntroduced, stereotype, natures, instanceOf.map(t => t.name), specializes.map(t => t.name),
            values.map(v => `${nameOf(v.declaration)} ${v.attribute} ${v.values} ${v.isStated}`)])).toEqual([
            ['RoadBike', true, 'subkind', ['functional-complexes'], ['BikeStyle'], ['Bicycle'], ['terrain terrain "roads" true', 'fleetSize fleetSize 1 false']],
            ['MountainBike', false, 'subkind', ['functional-complexes'], ['BikeStyle'], ['Bicycle'], ['terrain terrain "trails" true', 'fleetSize fleetSize 1 false']]
        ]);
        expect(linksOf(state)).toEqual(['-(L1, Ana)', '-(L1, bike17)', 'borrows(Ana, bike17) computed']);
        // Without a name, a relation is known by the place where it begins.
        expect(state.links.map(({ relation, at }) => [textAt(relation).split(' ')[0], at && nameOf(at)])).toEqual([['@mediation', 'borrower'], ['@mediation', 'bike'], ['borrows', undefined]]);
    });

    test('of the relay have nested individuals, and computed links beside stated ones', async () => {
        const state = await example('relay/Heat.state');
        expect(state.individuals.map(i => i.id)).toEqual(['Ana', 'Bo', 'Cy', 'r', 'l1', 'l2', 'l3', 'l4']);
        expect(linksOf(state)).toEqual(expect.arrayContaining(['-(r, l1)', 'ran(Ana, l4)', 'ranIn(Ana, r) computed']));
        expect(linksOf(state)).toHaveLength(11);
    });

    test('of the sale have individuals without a name', async () => {
        const state = await example('exchange/Sale.state'), unnamed = state.individuals.filter(i => i.name === undefined);
        expect(unnamed).toHaveLength(4);
        expect(new Set(state.individuals.map(i => i.id)).size).toBe(9);
        expect(unnamed[0].natures).toEqual(['extrinsic-modes']);
    });

    test('of the surgery have everything in a state that fails, with those concerned', async () => {
        const state = await example('surgery/Tuesday.state');
        expect(state).toMatchObject({ status: 'fails', isComplete: true, expected: [], findings: [{ code: 'unique-violated', severity: 'error', about: ['Ana', 'Bo'] }] });
        expect(state.individuals).toHaveLength(14);
        expect(typesOf(state).Bo).toBe('Person (CareProvider) (Patient)');
    });

    test('of the structures have a counterexample to a conjecture', async () => {
        const state = await example('structures/Parallel.state');
        expect(state).toMatchObject({ status: 'violates-as-expected', expected: [], refuted: [{ name: 'sameDegrees', isExpected: true, about: ['map'] }], isComplete: true });
        expect(state.documentation).toMatch(/^Two vertices, joined once/);
    });
});

test('each pattern for axioms has a state that satisfies them and one that does not', async () => {
    const found = await Promise.all(AXIOM_PATTERNS.map(async pattern => {
        const files = Object.fromEntries(axiomPatternFiles(pattern).map(({ file, text }) => [file, text])), { session, at } = workspace({ ...files, 'fleet.tonto': 'ontology unused\n' });
        const states = await Promise.all(Object.keys(files).filter(file => file.endsWith('.state')).map(file => session.stateContents({ file: at(file) })));
        for (const { individuals, types, links } of states.flat()) {
            const ids = [...individuals, ...types].map(one => one.id);
            expect(new Set(ids).size).toBe(ids.length);
            for (const { source, target, valueAt = [] } of links) expect([source, target].filter((id, i) => !ids.includes(id) && !valueAt.includes(i ? 'target' : 'source'))).toEqual([]);
        }
        return [pattern.name, ...states.flat().map(state => state.status)];
    }));
    expect(found).toEqual(AXIOM_PATTERNS.map(({ name }) => [name, 'satisfies', 'violates-as-expected']));
});

const loan = 'individual L: Loan { borrower = Ana, bike = B }';
const passing = `state Fine of fleet {\n    individual B: Bicycle\n    ${loan}\n    expect violation of idle\n}`;

describe('the status of a state', () => {
    test('tells a violation of an axiom from a refuted conjecture', async () => {
        const [state] = await contents({ 'rentals.axioms': `${rentals}invariant few: #Loan.instances < 1\n`, 'S.state': passing.replace('idle', 'few') });
        expect(state).toMatchObject({ status: 'violates-as-expected', findings: [], refuted: [], expected: [{ code: 'invariant-violated' }] });
        // One about pairs concerns each of the two.
        const [pairs] = await contents({ 'rentals.axioms': `${rentals}invariant alone: no p, q: Person | p != q\n`, 'S.state': 'state S of fleet {\n    individual Bo: Person\n    expect violation of alone\n}' });
        expect(pairs.expected[0].about).toEqual(['Ana', 'Bo']);
        const [other] = await contents({ 'S.state': passing });
        expect(other).toMatchObject({ status: 'violates-as-expected', expected: [], refuted: [{ name: 'idle', isExpected: true }] });
    });

    test('is not affected by a conjecture that is refuted unexpectedly', async () => {
        const [state] = await contents({ 'S.state': passing.replace('expect violation of idle', '') });
        expect(state).toMatchObject({ status: 'satisfies', findings: [{ code: 'conjecture-refuted', severity: 'warning' }], refuted: [{ name: 'idle' }] });
        expect(state.refuted[0].isExpected).toBeUndefined();
    });

    test('is found for each state of a file, whatever is wrong with the others', async () => {
        const text = [passing, 'state Two of fleet {\n    individual B: Bicycle\n    individual L: Loan { bike = B }\n}', 'state Broken of fleet {\n    individual Bo: Person {{\n    individual Cy: Person\n}',
            'state Unmet of fleet {\n    expect: some Loan.instances\n}', 'state Absent of fleet {\n    expect violation of idle\n}', 'state Unknown of fleet {\n    individual Bo: Persn\n}',
            'state Elsewhere of zoo {}', 'state Last of fleet {\n    individual Bo: Person\n}'].join('\n\n');
        const all = await contents({ 'all.state': text });
        expect(summary(all)).toEqual(['Fine violates-as-expected', 'Two fails', 'Broken unchecked', 'Unmet fails', 'Absent fails', 'Unknown unchecked', 'Elsewhere unchecked', 'Last satisfies']);
        expect(all.map(codesOf)).toEqual([[], ['multiplicity-violated'], ['syntax-error'], ['expectation-failed'], ['expected-violation-absent'], ['unresolved-reference'], ['unknown-ontology'], []]);
        expect(all[1].findings.find(d => d.severity === 'error')!.about).toEqual(['L']);
        expect(all.map(state => state.at.line)).toEqual([1, 7, 12, 17, 21, 25, 29, 31]);
        // Alone, each is the same.
        for (const state of all) expect(await contents({ 'all.state': text }, { state: state.name })).toHaveLength(1);
        expect(summary(await contents({ 'all.state': text }, { state: 'Last' }))).toEqual(['Last satisfies']);
        expect(await contents({ 'all.state': text }, { state: 'Nobody' })).toEqual([]);
    });

    test('needs the ontology, its axioms and the time to evaluate them', async () => {
        const of = async (files: Record<string, string>, request?: StateContentsRequest) => (await contents({ ...files, 'S.state': passing }, request))[0];
        const missing = await of({ 'fleet.tonto': fleet.replace('axioms rentals', 'axioms rentals, prices') });
        expect(missing).toMatchObject({ status: 'unchecked', findings: [{ code: 'publication-configuration', severity: 'error' }], isComplete: false });
        const axioms = await of({ 'rentals.axioms': `${rentals}invariant: some Lone.instances\n` });
        // Nothing follows from an invariant, so the rest is known.
        expect([axioms.status, axioms.isComplete, codesOf(axioms)]).toEqual(['unchecked', true, ['navigation-end-unresolved']]);
        const defined = await of({ 'rentals.axioms': rentals.replace('some loans', 'some lones') });
        expect([defined.status, defined.isComplete, codesOf(defined)]).toEqual(['unchecked', false, ['navigation-end-unresolved']]);
        expect(linksOf(defined)).toEqual(['-(L, Ana)', '-(L, B)']);
        expect(await of({ 'fleet.tonto': fleet.replace('kind Bicycle', 'kind Bicycle specializes Person') })).toMatchObject({ status: 'unchecked', findings: [{ code: 'invalid-ontology' }], individuals: [] });
        const late = await of({}, { budget: { steps: 0 } });
        expect([late.status, late.isComplete, codesOf(late)]).toEqual(['unchecked', false, []]);
        // Only what is said is known then, and not that Ana is a borrower.
        expect(typesOf(late)).toEqual({ Ana: 'Person', B: 'Bicycle', L: 'Loan' });
        expect(linksOf(late)).toEqual(['-(L, Ana)', '-(L, B)']);
        expect(await of({}, { budget: { canceled: () => true } })).toMatchObject({ status: 'unchecked', isComplete: false });
    });
});

describe('what a state describes', () => {
    test('includes what is wrong with it', async () => {
        const [both] = await contents({ 'S.state': `state S of fleet {\n    individual B: Bicycle, Person\n    ${loan}\n}` });
        expect(both).toMatchObject({ status: 'fails', findings: expect.arrayContaining([expect.objectContaining({ code: 'invalid-ultimate-sortal', about: ['B'] })]) });
        // Everything had been computed before the check that failed.
        expect([both.isComplete, typesOf(both).B]).toEqual([true, 'Bicycle Person']);
        expect(linksOf(both)).toEqual(expect.arrayContaining(['-(L, Ana)', '-(L, B)']));
        // What a fact claims of a defined type is no fact about it.
        const [claimed] = await contents({ 'S.state': 'state S of fleet {\n    Borrower(Ana)\n}' });
        expect(claimed).toMatchObject({ status: 'fails', isComplete: true, findings: [{ code: 'membership-contradicts-definition', about: ['Ana'] }] });
        expect(typesOf(claimed)).toEqual({ Ana: 'Person' });
    });

    test('has the individuals of the state that it starts from, by the same ids', async () => {
        const [first, second] = await contents({ 'S.state': `state First of fleet {
    individual Bo: Person
    individual: Loan { borrower = Ana, bike = individual: Bicycle }
    individual: Loan { borrower = Bo, bike = individual: Bicycle }
}
/// Bo has left.
state Second like First {
    without Bo
    individual: Loan { borrower = Ana, bike = individual: Bicycle }
}` });
        const ids = (state: StateContents) => state.individuals.map(i => i.id), kept = ids(first).filter(id => id !== 'Bo');
        expect(second).toMatchObject({ base: 'First', ontology: 'fleet', documentation: 'Bo has left.' });
        expect(first.base).toBeUndefined();
        expect(ids(first)).toHaveLength(6);
        expect(ids(second)).toEqual(expect.arrayContaining(kept));
        expect(ids(second)).toHaveLength(7);
        expect(second.individuals.find(i => i.id === kept[1])!.at).toEqual(first.individuals.find(i => i.id === kept[1])!.at);
    });

    test('has one entry for a link, from whichever end it is written', async () => {
        const facts = ['L.borrower = Ana', 'L in Ana.loans', 'Ana.loans = {L}', 'L.borrower = Ana\nL in Ana.loans'];
        const found = await Promise.all(facts.map(async fact => (await contents({ 'S.state': `state S of fleet {\n    individual B: Bicycle\n    individual L: Loan { bike = B }\n    ${fact}\n}` }))[0]));
        for (const state of found) {
            expect(linksOf(state)).toEqual(['-(L, Ana)', '-(L, B)', 'borrows(Ana, B) computed']);
            expect(state.links[0].at!.line).toBe(4);
        }
        // One that is defined is stated all the same if somebody states it.
        const [stated] = await contents({ 'S.state': `state S of fleet {\n    individual B: Bicycle\n    ${loan}\n    borrows(Ana, B)\n}` });
        expect(linksOf(stated)).toContain('borrows(Ana, B)');
    });

    test('has the direction of the declaration, also with an inverse', async () => {
        const state = await only('kind Person\nkind Company\nrelation Company [*] -- employs -- [*] Person\n@material relation Person [*] -- worksFor -- [*] Company inverseOf employs', 'individual Ana: Person\nindividual Acme: Company\nworksFor(Ana, Acme)');
        expect(codesOf(state)).toEqual([]);
        expect(state.links).toHaveLength(1);
        const [{ relation, source, target, name }] = state.links;
        expect(nameOf(relation)).toBe(name);
        expect([source, target]).toEqual(name === 'employs' ? ['Acme', 'Ana'] : ['Ana', 'Acme']);
    });

    test('has the links of a relation with neither a name nor named ends', async () => {
        const state = (await contents({ 'fleet.tonto': fleet.replace('(borrower) [0..1] -- borrows -- [*] (bikes)', '[0..1] -- [*]'), 'S.state': passing }))[0];
        expect(linksOf(state)).toContain('-(Ana, B) computed');
        expect(textAt(state.links.at(-1)!.relation)).toMatch(/^@material relation/);
    });

    test('tells values from individuals at the ends of a link, and keeps the order of values', async () => {
        const state = await only('enum Color { red, green }\ndatatype Email\nkind Person { nicknames: ordered string [*]\n born: date [0..1]\n address: Email [0..1] }\nrelation Person [*] -- likes -- [*] (liked) Color',
            'individual Ana: Person { nicknames = {"Z", "A"}, born = date "2001-02-03", address = Email "a@x.org", liked = {red} }');
        expect(state.findings).toEqual([]);
        expect(state.individuals[0].values.map(v => [v.attribute, v.values])).toEqual([['nicknames', ['"Z"', '"A"']], ['born', ['date "2001-02-03"']], ['address', ['Email "a@x.org"']]]);
        expect(state.links).toMatchObject([{ name: 'likes', source: 'Ana', target: 'Color.red', valueAt: ['target'], isStated: true }]);
    });

    test('has the values below a class only if something refers to them', async () => {
        const state = await only('abstractum Grade\nenum Letter specializes Grade { good, poor }\nkind Exam\nrelation Exam [*] -- graded -- [0..1] (grade) Grade', 'individual e: Exam { grade = good }');
        expect(codesOf(state)).toEqual([]);
        expect(typesOf(state)).toEqual({ e: 'Exam', 'Letter.good': 'Letter' });
        expect(state.links).toMatchObject([{ source: 'e', target: 'Letter.good' }]);
        expect(state.links[0].valueAt).toBeUndefined();
    });

    test('has the types that a link or a finding refers to', async () => {
        const state = await only('kind Dog\ntype Breed\nsubkind Beagle (instanceOf Breed) specializes Dog\nkind Club\nrelation Club -- promotes -- [*] (promoted) Breed', 'individual k: Club { promoted = Beagle }');
        expect(state.links).toMatchObject([{ source: 'k', target: 'Beagle' }]);
        expect(state.types.map(t => [t.id, t.isIntroduced])).toEqual([['Beagle', false]]);
    });

    test('tells what is inferred from what is said', async () => {
        const state = await only('kind Person\nsubkind Adult specializes Person\nsubkind Child specializes Person\ncategory Agent of functional-complexes\nkind Robot specializes Agent\nkind Ship specializes Agent\nrelation Agent -- meets -- [*] (met) Person',
            'individual Ana: Adult, Person\nindividual r: Robot { met = Ana }');
        expect(typesOf(state)).toEqual({ Ana: 'Adult', r: 'Robot' });
    });
});

test('what is not saved is read in place of the files', async () => {
    const { session, at, folder } = workspace({ 'S.state': passing }), file = at('S.state');
    const text = passing.replace('individual L:', 'individual Bo: Person\n    individual L:').replace('expect violation of idle', 'expect violation of nobody');
    const unsaved = new Map([[URI.file(at('rentals.axioms')).toString(), `${rentals}invariant nobody: no Bicycle.instances\n`]]);
    expect(summary(await session.stateContents({ file, text, unsaved }))).toEqual(['Fine violates-as-expected']);
    expect(summary(await session.stateContents({ file, text }))).toEqual(['Fine unchecked']);
    expect(summary(await session.stateContents({ file, unsaved }))).toEqual(['Fine fails']);
    expect(readFileSync(join(folder, 'S.state'), 'utf8')).toBe(passing);
});

test('the axioms of an imported ontology count, saved or not', async () => {
    const files = { 'fleet.tonto': 'ontology fleet\nimport trees from <trees.tonto>\nkind Park\n', 'trees.tonto': 'ontology trees axioms growth\nkind Tree { height: number }\n',
        'growth.axioms': 'axioms growth of trees\nindividual Oldest: Tree\nOldest.height = 90\ninvariant tallest: all t: Tree | t.height < 120\n', 'S.state': 'state S of fleet {\n    individual Oak: trees.Tree { height = 100 }\n}' };
    const { session, at, folder } = workspace(files), growth = URI.file(join(realpathSync(folder), 'growth.axioms')).toString();
    const [state] = await session.stateContents({ file: at('S.state') });
    expect([state.status, typesOf(state)]).toEqual(['satisfies', { 'trees.Oldest': 'trees.Tree', Oak: 'trees.Tree' }]);
    expect(state.individuals[0].at).toEqual({ source: growth, line: 2, column: 12 });
    const [lower] = await session.stateContents({ file: at('S.state'), unsaved: new Map([[growth, files['growth.axioms'].replace('120', '95')]]) });
    expect(lower).toMatchObject({ status: 'fails', findings: [{ source: growth, line: 4, about: ['Oak'] }] });
});
