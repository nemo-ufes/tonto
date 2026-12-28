import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import type { GufoOptions, GufoResult } from '../src/gufo.js';

const folder = mkdtempSync(join(tmpdir(), 'tonto-axioms-gufo-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A workspace with the axioms of each ontology listed in its header. */
function workspace(files: Record<string, string>, axioms: Record<string, string[]>): string {
    const root = mkdtempSync(join(folder, 'ws-'));
    for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), text.replace(/^ontology (\w+)/m, (header, key) =>
            header + ' axioms ' + axioms[key].map(file => file.slice(0, -7)).join(', ')));
    }
    return root;
}

const flat = (text: string) => text.replace(/\s+/g, ' ');
/** What an ontology says of one of its terms. */
const about = (result: GufoResult, term: string) => flat(result.files[0].content.split('\n\n').find(block => block.startsWith(`${term} a `))!);

async function exported(ontology: string, axioms: string, options: GufoOptions = {}): Promise<GufoResult & { core: string }> {
    const root = workspace({ 'work.tonto': `/// @namespace https://example.org/work#\nontology work\n${ontology}`, 'work.axioms': `axioms rules of work\n${axioms}` }, { work: ['work.axioms'] });
    const result = await new TontoSession({ workspace: [root] }).gufoFiles([join(root, 'work.tonto')], options);
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    return { ...result, core: flat(result.files[0].content) };
}

const employment = `kind Person
kind Organization
role Worker specializes Person
historicalRole Graduate specializes Person derivedFrom Person.graduatedIn
event Graduation { withHonors: const boolean }
@participation relation Person (const graduate) [1] -- graduatedIn -- [*] (addOnly graduations) Graduation
relator Employment {
    fullTime: boolean
    @mediation (employments) [*] -- [1] (const employee) Person
    @mediation (employments) [*] -- [1] (const employer) Organization
}
relation Employment [*] -- supervisedBy -- [0..1] (supervisor) Person
kind House
relation Person [*] -- livesIn -- [*] (homes) House
relation House [*] -- insuredBy -- [*] (insurers) Organization
relator Contract {
    @mediation (contracts) [*] -- [1] (const contractor) Person
    @mediation (contracts) [*] -- [1] (const client) Organization
}
relation Person [*] -- worksFor -- [*] (employers) Organization`;

describe('a definition goes into the ontology if the facts gathered over time show it', () => {
    test('existence along one path, or along one of several', async () => {
        const { core, diagnostics } = await exported(employment, 'definition: Worker iff some employments or some contracts');
        expect(core).toContain('owl:equivalentClass [ a owl:Class ; owl:intersectionOf ( work:Person [ a owl:Class ; owl:unionOf ('
            + ' [ a owl:Restriction ; owl:onProperty [ owl:inverseOf work:Employment.mediatesPerson ] ; owl:someValuesFrom work:Employment ]'
            + ' [ a owl:Restriction ; owl:onProperty [ owl:inverseOf work:Contract.mediatesPerson ] ; owl:someValuesFrom work:Contract ] ) ] ) ] .');
        expect(diagnostics.map(d => d.code)).not.toContain('gufo-axiom-only-in-shapes');
    });

    const isEquivalent = async (definition: string) => (await exported(employment, definition)).core.includes('rdfs:subClassOf work:Person ; owl:equivalentClass [ a owl:Class ; owl:intersectionOf ( work:Person [ a owl:Restriction ; owl:onProperty [ owl:inverseOf');
    test.each([
        // Whoever has an employment has one with an employer, which stays the same.
        ['some employments.employer', true],
        ['some e in employments | some e.employer', true],
        // While an employment has a supervisor it has its employee.
        ['some employments.supervisor', true],
        // The person can have moved before the house was insured.
        ['some homes.insurers', false],
        // Full time at one instant and employed at another.
        ['some e in employments | e.fullTime', false],
        ['some employments and some contracts', false],
        ['no contracts', false],
        ['#employments > 1', false]
    ])('Worker iff %s', async (condition, expected) => {
        expect(await isEquivalent(`definition: Worker iff ${condition}`)).toBe(expected);
    });

    test('a relation that is one path implies its pairs, and one that says more does not', async () => {
        const path = await exported(employment, 'definition: worksFor(p, o) iff some e: Employment | e.employee = p and e.employer = o');
        expect(path.core).toContain('owl:propertyChainAxiom ( [ owl:inverseOf work:Employment.mediatesPerson ] work:Employment.mediatesOrganization )');
        const filtered = await exported(employment, 'definition: worksFor(p, o) iff some e: Employment | e.employee = p and e.employer = o and e.fullTime');
        expect(filtered.core).not.toContain('propertyChainAxiom');
        expect(filtered.diagnostics.find(d => d.code === 'gufo-axiom-only-in-shapes')!.message)
            .toBe('The ontology does not state the definition of Person.employers, since OWL has no axiom that says so and is true of facts gathered over time. The shapes of the snapshot layer check a state for that.');
    });

    test('another relation as the definition is a subproperty', async () => {
        const result = await exported(`${employment}\nrelation Organization [*] -- pays -- [*] Person`, 'definition: pays(o, p) iff worksFor(p, o)');
        expect(about(result, 'work:Person.worksFor')).toContain('rdfs:subPropertyOf [ owl:inverseOf work:Organization.pays ]');
    });

    test('a parthood can be defined, and no chain makes the gUFO property above it complex', async () => {
        const cars = `kind Car
kind Engine
kind Cylinder
relation Car [*] -- fittedWith -- [*] (const fitted) Engine
@componenthood relation Car [*] <>-- hasEngine -- [*] (const engines) Engine
@componenthood relation Engine [*] <>-- hasCylinder -- [*] (const cylinders) Cylinder
@componenthood relation Car [*] <>-- hasCylinders -- [*] (const allCylinders) Cylinder`;
        const result = await exported(cars, 'definition: hasEngine(c, e) iff e in c.fitted\ncontext Car { definition: allCylinders = engines.cylinders }');
        expect(about(result, 'work:Car.fittedWith')).toContain('rdfs:subPropertyOf work:Car.hasEngine');
        expect(about(result, 'work:Car.hasEngine')).toContain('rdfs:subPropertyOf [ owl:inverseOf gufo:isComponentOf ]');
        expect(result.core).not.toContain('propertyChainAxiom');
        expect(result.diagnostics.filter(d => d.code === 'gufo-derivation-chain-withheld')).toHaveLength(1);
    });

    test('a predicate decides over what the declaration derives the relation or the role from', async () => {
        const model = `${employment.replace('relation Person [*] -- worksFor -- [*] (employers) Organization', '')}
@material relation Person [*] -- worksFor -- [*] (employers) Organization derivedFrom Employment`;
        const ground = await exported(model, '');
        expect(ground.core).toContain('propertyChainAxiom');
        expect(about(ground, 'work:Graduate')).toContain('owl:equivalentClass');
        const defined = await exported(model,
            'definition: worksFor(p, o) iff some e: Employment | e.employee = p and e.employer = o and e.fullTime\ndefinition: Graduate iff some g in graduations | g.withHonors');
        expect(defined.core).not.toContain('propertyChainAxiom');
        // Graduating stays necessary.
        expect(about(defined, 'work:Graduate')).toContain('rdfs:subClassOf work:Person, [ a owl:Restriction ; owl:onProperty work:Person.graduatedIn');
        expect(about(defined, 'work:Graduate')).not.toContain('owl:equivalentClass');
    });
});

test('an axiom that lists every style makes them a partition', async () => {
    const styles = 'kind Bicycle\ntype Style\nsubkind Road specializes Bicycle\nsubkind Mountain specializes Bicycle\n'
        + 'disjoint complete genset byStyle { general Bicycle categorizer Style specifics Road, Mountain }';
    expect((await exported(styles, '')).core).toContain('gufo:categorizes work:Bicycle');
    const closed = await exported(styles, 'invariant closed: Style.instances = {Road, Mountain}');
    expect(closed.core).toContain('gufo:partitions work:Bicycle');
    expect(closed.core).toContain('owl:oneOf ( work:Mountain work:Road )');
    expect(closed.core).not.toContain('gufo:categorizes');
    expect(closed.diagnostics.map(d => d.code)).not.toContain('gufo-axiom-only-in-shapes');
    expect((await exported(styles, 'invariant listed: all s in {Road, Mountain} | s in Style.instances')).core).toContain('gufo:categorizes work:Bicycle');
});

test('an explicit list can close a higher type without a generalization set or association', async () => {
    const road = 'kind Bicycle\ntype Style\nsubkind Road (: Style) specializes Bicycle';
    const styles = road + '\nsubkind Mountain (: Style) specializes Bicycle';
    for (const alignment of ['plain-owl', 'gufo'] as const) {
        const empty = await exported('type Style', 'invariant: Style.instances = {}', { alignment });
        expect(about(empty, 'work:Style')).toContain('owl:equivalentClass owl:Nothing');
        const closed = await exported(road, 'invariant: {Road} = Style.instances', { alignment });
        expect(about(closed, 'work:Style')).toContain('owl:equivalentClass [ a owl:Class ; owl:oneOf ( work:Road ) ]');
        expect(closed.diagnostics.some(d => d.code.endsWith('axiom-only-in-shapes'))).toBe(false);
        const open = await exported(styles, 'conjecture: Style.instances = {Road, Mountain}', { alignment });
        expect(open.core).not.toContain('owl:oneOf');
        expect(open.core).not.toContain('owl:AllDifferent');
        const distinct = await exported(styles, 'invariant: Road != Mountain', { alignment });
        expect(distinct.core).toContain('owl:differentFrom work:Mountain');
        expect(distinct.diagnostics.some(d => d.code.endsWith('axiom-only-in-shapes'))).toBe(false);
    }
});

test('a literal and a value have the types that the axioms give them beside their own', async () => {
    const { core } = await exported('abstractum Grade { remark: const string [0..1] }\nsubkind PassingGrade specializes Grade\nenum LetterGrade specializes Grade { A, F }\ndatatype PointGrade specializes Grade { points: const number }',
        'PassingGrade(LetterGrade.A)\nPassingGrade(PointGrade { points = 10 })\nLetterGrade.F.remark = "failed"\nindividual Incomplete: Grade');
    // The ontology declares the literal, and the axioms add to what it says.
    expect(core).toMatch(/work:LetterGrade\.A a owl:NamedIndividual, (work:LetterGrade, work:PassingGrade|work:PassingGrade, work:LetterGrade) ;/);
    expect(core).toContain('[ a work:PointGrade ; work:PointGrade.points 10 ] a work:PassingGrade .');
    expect(core).toContain('work:Grade.remark "failed"');
    expect(core).toContain('work:Incomplete a owl:NamedIndividual, work:Grade ;');
});

test('individuals and permanent facts are facts of the ontology', async () => {
    const { core } = await exported(`enum Color { red, green }
datatype Money { amount: const number currency: const string }
kind Shop { opened: const date color: Color fee: Money }
type Model { wheels: number }
kind Car
subkind Sedan (instanceOf Model) specializes Car
relation Shop [*] -- sells -- [*] (stock) Car`, `individual Corner instanceOf Shop {
    opened = date "2020-01-31"
    color = green
    fee = Money { amount = 12.5 currency = "EUR" }
}
individual beetle instanceOf Sedan
Corner.stock = beetle
Sedan.wheels = 4`);
    expect(core).toContain('work:Corner a owl:NamedIndividual, work:Shop ; rdfs:label "Corner" ; rdfs:isDefinedBy <https://example.org/work> ;');
    for (const part of ['work:Shop.opened "2020-01-31"^^xsd:date', 'work:Shop.color work:Color.green', 'work:Shop.sells work:beetle',
        'work:Shop.fee [ a work:Money ; work:Money.amount 12.5 ; work:Money.currency "EUR" ]', 'work:Model.wheels 4']) expect(core).toContain(part);
});

test('a time without a zone is no time stamp, which gUFO asks for', async () => {
    const model = 'event Launch { @begin start: const datetime }', withZone = 'individual first instanceOf Launch { start = datetime "2026-01-05T10:00:00Z" }';
    expect((await exported(model, withZone)).core).toContain('work:Launch.start "2026-01-05T10:00:00Z"^^xsd:dateTimeStamp');
    const { core, diagnostics } = await exported(model, withZone.replace('Z"', '"'));
    expect(core).not.toContain('work:Launch.start "');
    expect(diagnostics.filter(d => d.code === 'gufo-axiom-withheld').map(d => [d.line, d.message])).toEqual([[2,
        'The ontology leaves out first.start, since gUFO takes only a time with its zone. Write it as in datetime "2026-01-05T10:00:00Z".']]);
});

test('axioms with errors, or a listed file that is missing, stop the export', async () => {
    const root = workspace({ 'work.tonto': 'ontology work\nkind Person', 'work.axioms': 'axioms rules of work\ndefinition: Adult iff true' }, { work: ['work.axioms'] });
    const broken = await new TontoSession({ workspace: [root] }).gufoFiles([join(root, 'work.tonto')]);
    expect(broken.files).toEqual([]);
    expect(broken.diagnostics.map(d => [d.code, d.line])).toEqual([['gufo-model-has-errors', 2], ['definition-target-unresolved', 2]]);
    expect(broken.diagnostics[0].message).toBe('The axioms have errors; no ontology was written.');
    const missing = workspace({ 'work.tonto': 'ontology work\nkind Person' }, { work: ['gone.axioms'] });
    const result = await new TontoSession({ workspace: [missing] }).gufoFiles([join(missing, 'work.tonto')]);
    expect(result.files).toEqual([]);
    expect(result.diagnostics[0].code).toBe('gufo-model-has-errors');
});

test('an importing ontology leaves the axioms of what it imports to that one', async () => {
    const root = workspace({
        'people.tonto': 'ontology people\nkind Person { age: number }\nphase Adult specializes Person',
        'people.axioms': 'axioms ages of people\ndefinition: Adult iff age >= 18\nindividual Eve instanceOf Person',
        'shop.tonto': 'ontology shop\nimport people from <people.tonto>\nkind Sale { [*] -- [1] (buyer) people.Person }',
        'shop.axioms': 'axioms sales of shop\ncontext Sale { invariant ofAge: people.Adult(buyer) }'
    }, { people: ['people.axioms'], shop: ['shop.axioms'] });
    const result = await new TontoSession({ workspace: [root] }).gufoFiles([join(root, 'shop.tonto')], { snapshot: true });
    expect(result.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    const text = result.files.map(file => file.content).join('\n');
    expect(text).toContain('The invariant ofAge does not hold.');
    expect(text).toContain('people:Person.age');
    expect(text).not.toContain('Eve');
    expect(text).not.toContain('CONSTRUCT');
});

test('the plain OWL export says the same without gUFO', async () => {
    const root = workspace({ 'work.tonto': `ontology work\n${employment}`, 'work.axioms': 'axioms rules of work\ndefinition: Worker iff some employments\nindividual Ana instanceOf Person' }, { work: ['work.axioms'] });
    const { files, diagnostics } = await new TontoSession({ workspace: [root] }).owlFiles([join(root, 'work.tonto')], { snapshot: true });
    expect(diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    expect(flat(files[0].content)).toContain('owl:equivalentClass');
    expect(files[0].content).toContain('work:Ana a owl:NamedIndividual');
    // The pattern that keeps the vocabulary of gUFO out of an answer is not a use of it.
    expect(files.map(file => file.content.replace(/"""[\s\S]*?"""/g, '')).join('\n')).not.toContain('gufo#');
});

test('a type of datatypes classifies values, which no state lists', async () => {
    const { files, diagnostics } = await exported(`datatype Money { amount: const number }
enum Color { red, green }
type MoneyKind
type ColorKind
kind Item { price: Money paint: Color }
@instantiation relation Money [*] -- hasKind -- [1] MoneyKind
@instantiation relation Color [*] -- [*] ColorKind`, 'context Item { invariant cheap: price.amount < 10 }', { snapshot: true });
    expect(diagnostics.filter(d => d.severity === 'warning')).toEqual([]);
    expect(files[2].content).toContain('sh:path work:Money.hasKind');
    // No query looks for the types of a value among those of an individual.
    expect(files[2].content).not.toContain('|work:Money.hasKind');
});
