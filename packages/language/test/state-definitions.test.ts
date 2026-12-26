import { describe, expect, test } from 'vitest';
import { RELATION_STEREOTYPES } from '../src/validation/relation-stereotypes.js';
import { checkAxioms } from '../src/state/evaluate.js';
import { evaluateState } from './documents.js';

const model = `ontology work

enum Powertrain { combustion, hybrid, electric }

kind Person {
    ageInYears: number
    bornOn: const date
    nicknames: addOnly string [*]
    veteran: boolean
}
context Person { definition: veteran = some employments }
quality Stamina { level: const number @characterization (stamina) [1] -- [1] (const athlete) Person }
kind Organization { powertrain: const Powertrain }
role Employee specializes Person
phase Adult specializes Person
relator Employment {
    @mediation (employments) [*] -- [1] (const employee) Person
    @mediation (employments) [*] -- [1] (const employer) Organization
}
event Graduation { honors: const boolean }
@participation relation Person (const graduate) [1] -- graduatedIn -- [*] (addOnly graduations) Graduation
`;

type Severity = 'diagnostics' | 'warnings' | 'information' | 'hints';

async function said(axioms: string, ontology = model): Promise<string[]> {
    const result = await evaluateState({ ontology: ontology + axioms, state: 'state Empty of work {}' });
    return (['diagnostics', 'warnings', 'information', 'hints'] as Severity[]).flatMap(k => (result[k] ?? []).map(d => `${k} ${d.code}`));
}

const message = async (axioms: string) => {
    const { diagnostics, warnings = [] } = await evaluateState({ ontology: model + axioms, state: 'state Empty of work {}' });
    return [...diagnostics, ...warnings][0].message;
};

describe('which types take a definition (relational-extension §8.7)', () => {
    test.each(['kind Animal', 'relator Contract', 'event Concert', 'type Style'])('%s gives identity and takes none', async type => {
        const relator = type.includes('relator') ? '\n{ @mediation [*] -- a -- [2] (const parties) Person }' : '';
        expect(await said(`${type}${relator}\ndefinition: ${type.split(' ')[1]} iff true`)).toContain('diagnostics ultimate-sortal-with-definition');
    });

    test('rigid types read nothing that can change', async () => {
        expect(await said('subkind Elder specializes Person\ndefinition: Elder iff bornOn < date "1950-01-01"')).toEqual([]);
        expect(await said('subkind Athlete specializes Person\ndefinition: Athlete iff stamina.level > 5')).toEqual(['diagnostics rigid-definition-reads-mutable']);
        expect(await said('subkind Clean specializes Organization\ndefinition: Clean iff powertrain = electric or powertrain = hybrid')).toEqual([]);
        expect(await said('subkind Honored specializes Graduation\ndefinition: Honored iff honors')).toEqual([]);
        expect(await said('category Agent of functional-complexes\ndefinition: Agent iff Person(self) or Organization(self)')).toEqual([]);
        for (const condition of ['some employments', 'ageInYears > 18', 'Employee(self)', 'some graduations', 'self in Employee.instances',
            'some p: Person | p = self', 'let old iff ageInYears > 60 | old']) {
            expect(await said(`subkind Special specializes Person\ndefinition: Special iff ${condition}`), condition).toEqual(['diagnostics rigid-definition-reads-mutable']);
        }
        // The types of an instance include the one being defined.
        expect(await said('subkind Special specializes Person\ndefinition: Special iff Employee in self.types')).toEqual(
            ['diagnostics definition-cycle', 'diagnostics rigid-definition-reads-mutable']);
        expect(await message('subkind Special specializes Person\ndefinition: Special iff ageInYears > 18 and some employments')).toBe(
            'Special is a subkind, so its instances never leave it. Its definition reads Person.ageInYears, Person.employments, which can change.');
    });

    test('what relates two abstract individuals never changes, unless something else grounds it (TIME-15)', async () => {
        const graphs = `ontology work
abstractum Vertex {
    (before) [*] -- leadsTo -- [*] (after) Vertex
    (beside) [*] -- touches -- [*] (neighbors) Vertex
}
abstractum Edge { [*] -- connects -- [1..2] (ends) Vertex }
kind Club { (choosers) [*] -- chooses -- [*] (chosen) Vertex }
event Talk { (talks) [*] -- mentions -- [*] (mentioned) Vertex }
subkind Special specializes Vertex
`;
        const byEdge = 'definition: touches(v, w) iff some e: Edge | e.ends = v + w', byClub = 'definition: touches(v, w) iff some c: Club | c.chosen = v + w';
        for (const condition of ['some after', 'some before', 'self in after+', 'some neighbors', '#neighbors.after > 2']) {
            expect(await said(`${byEdge}\ndefinition: Special iff ${condition}`, graphs), condition).toEqual([]);
        }
        const mutable = ['diagnostics rigid-definition-reads-mutable'];
        expect(await said(`${byClub}\ndefinition: Special iff some neighbors`, graphs)).toEqual(mutable);
        // A club changes its mind, and there can always be another talk.
        for (const condition of ['some choosers', 'some talks']) expect(await said(`${byEdge}\ndefinition: Special iff ${condition}`, graphs), condition).toEqual(mutable);
    });

    test('built-in navigation from the type itself is a read of others', async () => {
        const models = `\ntype Style\n@instantiation relation Organization [*] -- in -- [*] (styles) Style\n`;
        expect(await said(models + 'role Used specializes Style\ndefinition: Used iff some instances')).toEqual([]);
        for (const condition of ['some instances', 'some self.instances', 'some subtypes']) {
            expect(await said(models + `subkind Used specializes Style\ndefinition: Used iff ${condition}`), condition).toEqual(['diagnostics rigid-definition-reads-mutable']);
        }
        expect(await said(models + 'subkind Special specializes Style\ndefinition: Special iff some supertypes')).toEqual([]);
    });

    test('a historical role can rest on a rigid type of event', async () => {
        const honors = 'subkind HonorsGraduation specializes Graduation\ndefinition: HonorsGraduation iff honors\n';
        for (const condition of ['some g in graduations | HonorsGraduation(g)', 'some graduations[HonorsGraduation]', 'some g: HonorsGraduation | g.graduate = self']) {
            expect(await said(`${honors}historicalRole HonorsGraduate specializes Person\ndefinition: HonorsGraduate iff ${condition}`), condition).toEqual([]);
        }
    });

    test('a phase stays within the entity and a role leaves it', async () => {
        expect(await said('phase Teen specializes Person\ndefinition: Teen iff ageInYears < 18')).toEqual([]);
        expect(await said('phase Fit specializes Person\ndefinition: Fit iff stamina.level > 5')).toEqual([]);
        expect(await said('phase Worker specializes Person\ndefinition: Worker iff some employments')).toEqual(['warnings phase-definition-not-intrinsic']);
        // The attribute is defined by what others do.
        expect(await said('phase Former specializes Person\ndefinition: Former iff veteran')).toEqual(['warnings phase-definition-not-intrinsic']);
        expect(await said('role Staff specializes Employee\ndefinition: Staff iff some employments')).toEqual([]);
        expect(await said('role Senior specializes Person\ndefinition: Senior iff ageInYears >= 65')).toEqual(['warnings role-definition-intrinsic']);
        // Whoever qualifies is already in a role.
        expect(await said('role Senior specializes Employee\ndefinition: Senior iff ageInYears >= 65')).toEqual([]);
        expect(await said('roleMixin Listed of functional-complexes\ndefinition: Listed iff self = self'))
            .toEqual(['warnings anti-rigid-definition-immutable', 'warnings role-definition-intrinsic']);
    });

    test('parts and what constitutes something belong to it, and a whole does not belong to its parts', async () => {
        const sky = `ontology sky
kind Star { mass: number }
kind Moon { diameter: number }
kind Planet { @componenthood [0..1] <>-- [*] (moons) Moon }
kind System {
    @componenthood [0..1] <>-- hasStar -- [1..*] (stars) Star
    [0..1] <>-- [*] (planets) Planet
    @componenthood [0..1] <>-- [0..1] (mainStar subsets stars) Star
}
kind Cloud
kind Nebula
@constitution relation Nebula (nebula) [0..1] -- isConstitutedOf -- [1..*] (clouds) Cloud
relation Nebula [0..1] -- hasCore -- [0..1] (core subsets Nebula.clouds) Cloud
kind Astronomer
relation System [*] -- wasSeenBy -- [*] (observers) Astronomer
relation Star [*] -- wasNamedBy -- [*] (namers) Astronomer
relation Star [0..1] --<> [0..1] (cluster) Cluster
collective Cluster
phase Dwarf specializes Star
phase One specializes `;
        const warned = async (type: string, condition: string, stereotype = 'phase') =>
            ((await checkAxioms({ ontology: sky.replace(/phase One specializes $/, `${stereotype} One specializes ${type}`), axioms: `definition: Dwarf iff mass < 1\ndefinition: One iff ${condition}` })).warnings ?? []).map(w => `${w.code}: ${w.message}`);
        for (const [type, condition] of [['System', 'one stars'], ['System', '#stars > 1 and some mainStar'], ['System', 'some m in planets.moons | m.diameter > 100'], ['System', 'all s in stars | Dwarf(s)'],
            ['System', 'some s in stars | hasStar(self, s) and s.mass > 2'], ['Nebula', '#clouds > 1'], ['Nebula', 'some core'], ['Nebula', 'some c in clouds | isConstitutedOf(self, c)']]) {
            expect(await warned(type, condition), condition).toEqual([]);
        }
        for (const [type, condition, reads] of [['Star', 'some cluster', 'Star.cluster'], ['Cloud', 'some nebula', 'Cloud.nebula'], ['System', 'some observers', 'System.observers'], ['System', 'some stars.namers', 'Star.namers']]) {
            expect(await warned(type, condition), condition).toEqual([expect.stringMatching(`^phase-definition-not-intrinsic: One is a phase, but its definition reads .*${reads}, which depends on other entities`)]);
        }
        expect(await warned('System', '#planets > 5', 'role')).toEqual(['role-definition-intrinsic: One is a role, but its definition reads only what is intrinsic to the entity. A phase is defined that way.']);
        expect(await warned('Star', 'some cluster', 'role')).toEqual([]);
    });

    test('an anti-rigid type has to be able to lose instances', async () => {
        expect(await said('role ElectricMaker specializes Organization\ndefinition: ElectricMaker iff powertrain = electric'))
            .toEqual(['warnings anti-rigid-definition-immutable', 'warnings role-definition-intrinsic']);
        expect(await said('phase ElectricMaker specializes Organization\ndefinition: ElectricMaker iff powertrain = electric')).toEqual(['warnings anti-rigid-definition-immutable']);
    });

    test('nobody leaves a historical role', async () => {
        const role = (condition: string) => said(`historicalRole Alumnus specializes Person\ndefinition: Alumnus iff ${condition}`);
        for (const condition of ['some graduations', 'not (not (some graduations))', 'some g in graduations | g.honors', 'some graduations and bornOn < date "2000-01-01"',
            'some graduations.graduate', 'some g: Graduation | self = g.graduate', '"Ana" in nicknames', 'bornOn < date "2000-01-01" implies some graduations']) {
            expect(await role(condition), condition).toEqual([]);
        }
        for (const condition of ['no graduations', 'one graduations', '#graduations = 1', 'all g in graduations | g.honors', 'some graduations and ageInYears > 20',
            'some graduations and some employments', 'some (graduations - { g in graduations | #nicknames > 1 })', 'some graduations implies veteran']) {
            expect(await role(condition), condition).toEqual(['diagnostics historical-definition-can-lapse']);
        }
        expect(await said('historicalRole Alumnus specializes Employee\ndefinition: Alumnus iff some graduations')).toEqual(['diagnostics historical-definition-can-lapse']);
        expect(await message('historicalRole Alumnus specializes Person\ndefinition: Alumnus iff one graduations')).toBe(
            'Alumnus is a historicalRole, which nobody leaves once in it, but its condition can become false again: "one" lapses with the second value.');
    });

    test('the condition of a mixin does not show which instances could leave it', async () => {
        expect(await said('mixin Insurable of functional-complexes specializes Thing\ndefinition: Insurable iff Person(self)\ncategory Thing of functional-complexes'))
            .toEqual(['information modal-analysis-unavailable']);
    });

    test('a category without a supertype takes candidates of its natures', async () => {
        const result = await evaluateState({ ontology: model + 'category Agent of functional-complexes\ndefinition: Agent iff Person(self) or Organization(self)',
            state: `state S of work { individual Ana instanceOf Person { ageInYears = 3 bornOn = date "2020-01-01" stamina = s }
                individual s instanceOf Stamina { level = 3 } individual Acme instanceOf Organization { powertrain = electric } }`,
            queries: ['Agent.instances', 'Agent(Ana)'] });
        expect(result).toEqual({ diagnostics: [], answers: [{ query: 'Agent.instances', result: '{Ana, Acme}' }, { query: 'Agent(Ana)', result: 'true' }] });
        const any = await evaluateState({ ontology: 'ontology all\nkind Person\ncategory Agent\ndefinition: Agent iff Person(self)', state: 'state S of all { individual Ana instanceOf Person }', queries: ['Agent.instances'] });
        expect(any.diagnostics).toEqual([]);
        expect(any.answers[0].result).toBe('{Ana}');
    });
});

describe('which relations take a definition (relational-extension §8.7)', () => {
    // Each is defined by another of its kind, which has the same bounds and flags.
    const relations: Record<string, [string, string?]> = {
        material: ['Person [*] -- N -- [*] Car'], characterization: ['Skill [*] -- N -- [1] (const bearerN) Person'], mediation: ['Ownership [*] -- N -- [2..*] (const partiesN) Person', 'Person'],
        externalDependence: ['Loyalty [*] -- N -- [1..*] (const towardN) Car'], componenthood: ['Car [*] <>-- N -- [2..*] Engine', 'Engine'], membership: ['Team [*] <>-- N -- [2..*] Person', 'Person'],
        subCollection: ['Team [*] <>-- N -- [1] Squad'], subQuantity: ['Wine [1] <>-- N -- [1] (const ofN) Water'], constitution: ['Car [*] -- N -- [1..*] Steel'],
        historicalDependence: ['Person (addOnly) [*] -- N -- [*] (const beforeN) Car'], participation: ['Person (const) [1..*] -- N -- [*] (addOnly inN) Meeting'], creation: ['Car (const) [1] -- N -- [1] (const byN) Meeting'],
        change: ['Person (const) [1..*] -- N -- [*] (addOnly byN) Meeting'], termination: ['Engine (const) [1] -- N -- [0..1] (const byN) Meeting'], manifestation: ['Skill (const) [1..*] -- N -- [*] (addOnly inN) Meeting'],
        structural: ['Meeting (const) [0..1] <>-- N -- [2..*] (const partsN) Talk', 'Talk'], temporal: ['Meeting (const) [0..1] <>-- N -- [*] (const partsN) Talk'], participational: ['Meeting (const) [0..1] <>-- N -- [*] (const partsN) Talk'],
        triggering: ['Crisis [1] -- N -- [*] Meeting'], bringingAbout: ['Meeting [1] -- N -- [*] Crisis'], presence: ['Crisis [*] -- N -- [1..*] Person']
    };
    const things = `ontology things kind Person kind Car kind Engine collective Team collective Squad quantity Wine quantity Water quantity Steel intrinsicMode Skill extrinsicMode Loyalty relator Ownership
event Meeting event Talk situation Crisis\n`;

    test('all but an instantiation and a comparison are tried here', () => {
        expect(new Set([...Object.keys(relations), 'instantiation', 'comparative'])).toEqual(new Set(RELATION_STEREOTYPES));
    });

    test.each(Object.entries(relations))('@%s does', async (stereotype, [relation, more]) => {
        const [, source, target] = /^(\w+) .* (\w+)$/.exec(relation)!, declared = (name: string) => `@${stereotype} relation ${relation.replaceAll('N', name)}\n`;
        const state = `state S of things { individual a instanceOf ${source} individual b instanceOf ${target} given(a, b) ${more ? `individual c instanceOf ${more} given(a, c)` : ''} }`;
        const { diagnostics, answers } = await evaluateState({ ontology: things + declared('given') + declared('defined'), state, axioms: 'definition: defined(x, y) iff given(x, y)', queries: ['defined(a, b)'] });
        expect(answers).toEqual([{ query: 'defined(a, b)', result: 'true' }]);
        expect(diagnostics).toEqual([]);
    });

    test('a defined end keeps the flags that its steps have', async () => {
        const colleagues = (flag: string, steps: string) => said(`relation Employment [*] -- of -- [*] (${flag} found) Organization\ndefinition: of(e, o) iff ${steps}`);
        expect(await colleagues('const', 'o in e.employer')).toEqual(['warnings definition-multiplicity-weaker']);
        expect(await colleagues('const', 'o in e.employer.employments.employer')).toEqual(['hints definition-flag-not-implied']);
        const graduates = 'relation Person [*] -- metAt -- [*] (addOnly met) Person\n';
        expect(await said(graduates + 'definition: metAt(a, b) iff some g in a.graduations | b = g.graduate')).toEqual([]);
        expect(await said(graduates + 'definition: metAt(a, b) iff some e in a.employments | b = e.employee')).toEqual(['hints definition-flag-not-implied']);
    });
});

describe('multiplicities that follow from a definition (relational-extension §8.4.1)', () => {
    const boss = (superiors: string) => `ontology work
kind Person {
    @material (reports) [*] -- bossOf -- [0..1] (boss) Person
    @material (inferiors) [*] -- answersTo -- ${superiors} (superiors) Person
}
`;

    test('repeating a step from nothing yields nothing', async () => {
        expect(await said('context Person { definition: superiors = boss.boss* }', boss('[*]'))).toEqual([]);
        expect(await said('context Person { definition: superiors = boss* }', boss('[*]'))).toEqual(Array(2).fill('warnings material-cardinality-weaker'));
    });

    test('a set that depends on the partner says nothing about how many there are', async () => {
        for (const set of ['(p.boss else s)', '{s.boss, s.boss.boss} - p.reports', '{s}']) {
            expect(await said(`definition: answersTo(p, s) iff s in ${set}`, boss('[*]')), set).not.toContain('warnings material-cardinality-weaker');
            expect(await said(`definition: answersTo(p, s) iff s in ${set}`, boss('[4]')), set).not.toContain('diagnostics material-cardinality-mismatch');
        }
    });

    test('a participant named self reads its members like any receiver', async () => {
        const [bare, written] = await Promise.all(['reports', 'self.reports'].map(set => said(`definition: answersTo(self, s) iff s in ${set}`, boss('[2..*]'))));
        expect(bare).toEqual(written);
        expect(bare).not.toContain('diagnostics material-cardinality-mismatch');
        // At the other end it stands for the person at that end.
        expect(await said('definition: answersTo(s, self) iff s in boss', boss('[*]'))).toEqual(await said('definition: answersTo(s, self) iff s in self.boss', boss('[*]')));
        expect(await said('definition: answersTo(self, s) iff some s.boss', boss('[*]'))).toContain('warnings relation-participant-unused');
    });

    const relation = (target: string, definition: string, source = '[*]') =>
        said(`relation Person (staff) ${source} -- worksAt -- ${target} (places) Organization\ndefinition: worksAt(p, o) iff ${definition}`);

    test('links are followed from either end', async () => {
        expect(await relation('[*]', 'some e: Employment | e.employee = p and e.employer = o')).toEqual([]);
        expect(await relation('[*]', 'o in p.employments.employer')).toEqual([]);
        // Not everyone is an employee, so nothing gives a person an employer.
        expect(await relation('[1..*]', 'some e in p.employments | o = e.employer')).toEqual(['hints definition-multiplicity-narrower']);
        const roles = model.replace('(employments) [*] -- [1] (const employee) Person', '(employments) [1..*] -- [1] (const employee) Employee')
            .replace('context Person { definition: veteran = some employments }\n', '') + 'relation Employee (staff) [*] -- worksAt -- [*] (places) Organization\ndefinition: worksAt(p, o) iff some e: Employment | p = e.employee and o in e.employer';
        expect(await said('', roles)).toEqual(['warnings definition-multiplicity-weaker']);
    });

    test('a written interval that no count satisfies is an error', async () => {
        const team = (size: string, body: string) => said(`kind Team {\n [*] -- ledBy -- [2] (const leads) Person\n [*] -- helpedBy -- [1..3] (helpers) Person\n [*] -- has -- ${size} (members) Person\n}\ncontext Team { definition: members = ${body} }`);
        expect(await team('[2]', 'leads')).toEqual([]);
        expect(await team('[2..5]', 'leads + helpers')).toEqual([]);
        expect(await team('[6..*]', 'leads + helpers')).toEqual(['diagnostics definition-multiplicity-mismatch']);
        expect(await team('[1..9]', 'leads + helpers')).toEqual(['warnings definition-multiplicity-weaker']);
        expect(await team('[3]', 'leads + helpers')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await team('[0..2]', 'leads & helpers')).toEqual([]);
        expect(await team('[2]', 'leads - helpers')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await team('[1..3]', '{ p in helpers | p.ageInYears > 3 }')).toEqual(['hints definition-multiplicity-narrower']);
        // Nothing is known about how many people there are.
        expect(await team('[1..3]', '{ p: Person | p.ageInYears > 3 }')).toEqual([]);
    });

    test('attributes', async () => {
        const order = (attribute: string, value: string) => said(`kind Order {\n total: number\n units: number\n tax: number [0..1]\n emails: string [*]\n verified: string [*]\n [1] -- lists -- [1..*] (items) Organization\n [1] -- may -- [*] (extras) Organization\n ${attribute}\n}\ncontext Order { definition: ${attribute.split(':')[0]} = ${value} }`);
        expect(await order('average: number', 'total / units')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await order('average: number', 'total / 2')).toEqual([]);
        expect(await order('average: number', 'total / #items')).toEqual([]);
        expect(await order('average: number', 'total / #extras')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await order('mainEmail: string', '{ e in emails | e in verified }')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await order('sum: number [0..1]', 'total + (tax else 0)')).toEqual(['warnings definition-multiplicity-weaker']);
        expect(await order('sum: number [0..1]', 'tax')).toEqual([]);
        expect(await order('sum: number', 'tax')).toEqual(['diagnostics mandatory-value-may-be-absent']);
        expect(await order('taxed: boolean', 'some tax')).toEqual([]);
    });
});

describe('what a condition reads', () => {
    const levels = `ontology work
kind Vehicle { charge: number }
subkind Truck specializes Vehicle { capacity: number }
subkind Van specializes Vehicle { capacity: number seats: const number }
subkind Boxy specializes Vehicle
type VehicleModel
subkind TruckModel specializes VehicleModel
role Favorite specializes VehicleModel\ndefinition: Favorite iff some fans
kind Fan { @material (fans) [*] -- likes -- [*] (liked) VehicleModel }
event Race
@participation relation Vehicle (const entrants) [1..*] -- entered -- [*] (addOnly races) Race
type RaceFormat
@instantiation relation Vehicle [*] -- hasModel -- [*] VehicleModel
@instantiation relation Truck [*] -- hasTruckModel -- [*] TruckModel
@instantiation relation Race [*] -- hasFormat -- [*] RaceFormat
`;

    test('a test says which of two members of one name is meant', async () => {
        const mutable = ['diagnostics rigid-definition-reads-mutable'];
        for (const condition of ['Truck(self) and self.capacity > 3', 'self.capacity > 3 and Truck(self)', 'self in Truck.instances and self.capacity > 3',
            'not (Truck(self) implies self.capacity > 3)', 'some v in {self} | Truck(v) and v.capacity > 3', 'some { v in {self} | Truck(v) }.capacity']) {
            expect(await said(`definition: Boxy iff ${condition}`, levels), condition).toEqual(mutable);
        }
        expect(await said('definition: Boxy iff Van(self) and self.seats > 3', levels)).toEqual([]);
        expect(await said('subkind Loader specializes Fan\ndefinition: Loader iff some (VehicleModel.instances & TruckModel.instances).instances.capacity', levels)).toEqual(mutable);
    });

    test('instances of a union are as lasting as those of its least lasting part', async () => {
        const past = (type: string) => said(`historicalRole Past specializes Fan\ndefinition: Past iff some ${type}`, levels);
        const lapses = ['diagnostics historical-definition-can-lapse'];
        // A completed race stays one, and a vehicle can be scrapped.
        expect(await past('RaceFormat.instances.instances')).toEqual([]);
        for (const union of ['VehicleModel.instances', '(RaceFormat.instances + VehicleModel.instances)', '(VehicleModel.instances + RaceFormat.instances)']) {
            expect(await past(`${union}.instances`), union).toEqual(lapses);
        }
        // A model can stop being a favorite, though it stays a model.
        expect(await past('VehicleModel.instances')).toEqual([]);
        expect(await past('Favorite.instances')).toEqual(lapses);
    });

    // The checks of a definition run before anybody has resolved its names.
    test.each([
        ['some e: Employmnt | e.employee = self', 'unresolved-reference'], ['some { e: Employmnt | true }', 'unresolved-reference'],
        ['some n: number | n > 3', 'binding-over-datatype'], ['some foo()', 'expression-type-mismatch'], ['#foo() > 1', 'expression-type-mismatch']
    ])('a mistake in "%s" is reported where it is', async (condition, code) => {
        for (const head of ['definition: Employee iff', 'subkind Elder specializes Person\ndefinition: Elder iff', 'historicalRole Past specializes Person\ndefinition: Past iff']) {
            expect((await said(`${head} ${condition}`))[0]).toBe('diagnostics ' + code);
        }
    });

    const samples = ['definition: Employee iff some e: Employment | e.employee = self and #employments > 1',
        'definition: Adult iff all g in graduations[Graduation] | g.honors implies some (employments.employer & Organization.instances)',
        '@material relation Person [*] -- worksFor -- [*] (employers) Organization\ndefinition: worksFor(p, o) iff some { e in p.employments | e.employer = o }',
        'phase Minor specializes Person disjoint complete genset Ages { general Person specifics Minor, Adult }\ndefinition: Minor iff ageInYears < 18\ndefinition: Adult iff not (ageInYears < 18)'];
    test.each(samples)('no slip in "%s" stops the checker', async sample => {
        expect((await evaluateState({ ontology: model + sample, state: 'state Empty of work {}' })).diagnostics).toEqual([]);
        const parts = sample.split(/(\w+)/), results: Promise<unknown>[] = [];
        for (const [i, part] of parts.entries()) {
            if (!/\w/.test(part)) continue;
            for (const slip of ['', 'nobody', 'nobody()', 'number', 'types', '3']) {
                results.push(evaluateState({ ontology: model + parts.toSpliced(i, 1, slip).join(''), state: 'state Empty of work {}' }));
            }
        }
        await Promise.all(results);
    }, 30_000);
});

describe('constraints that a multiplicity already states', () => {
    const surgery = (constraint: string) => said(`kind Patient
relator SurgicalCase {
    code: number
    @mediation [*] -- on -- [1] (const patient) Patient
    @mediation [*] -- by -- [1..*] (const staff) Person
    [*] -- led -- [0..1] (lead) Person
}
context SurgicalCase { ${constraint} }`);

    test('unique over a single end with one value', async () => {
        expect(await surgery('invariant: unique patient')).toEqual(['hints unique-restates-multiplicity']);
        expect(await surgery('invariant: unique lead')).toEqual(['hints unique-restates-multiplicity']);
        // The other end can have the maximum already, and then nothing has to change there.
        const advice = async (end: string) => (await evaluateState({ ontology: `${model}kind Patient { ${end} -- has -- [0..1] (file) Record }\nkind Record\ncontext Patient { invariant: unique file }`,
            state: 'state Empty of work {}' })).hints!.map(h => h.message);
        expect(await advice('[*]')).toEqual([expect.stringContaining('Write that as a maximum of one at the Patient end.')]);
        expect(await advice('[0..1]')).toEqual([expect.stringContaining('already does. Remove this invariant.')]);
        for (const other of ['invariant: unique patient, staff', 'conjecture: unique patient', 'invariant once: unique code']) expect(await surgery(other), other).toEqual([]);
        expect(await surgery('invariant: unique staff')).toEqual(['hints unique-restates-multiplicity']);
        expect(await surgery('invariant: unique code')).toEqual(['hints unique-belongs-to-declaration']);
    });

    test('one over a member of the same classifier', async () => {
        for (const own of ['invariant: one staff', 'invariant x: one self.staff']) {
            expect(await surgery(own), own).toEqual(['hints one-restates-multiplicity']);
        }
        const { hints = [] } = await evaluateState({ ontology: model + 'kind Lamp { code: number notes: number [*] }\ncontext Lamp { invariant: one code invariant: one notes }', state: 'state Empty of work {}' });
        expect(hints.map(h => h.message)).toEqual(['Give Lamp.notes the multiplicity [1] instead of this invariant.']);
        for (const other of ['invariant: one staff.nicknames', 'invariant: one staff and one patient', 'invariant: one staff[Employee]']) {
            expect(await surgery(other), other).toEqual([]);
        }
        expect(await said('kind Clinic specializes Site\ncategory Site of functional-complexes { [1] -- in -- [*] (rooms) Person }\ncontext Clinic { invariant: one rooms }')).toEqual([]);
    });
});

describe('grounds (relational-extension §2.7)', () => {
    test('a comparison can be derived from several aspects', async () => {
        const build = 'quality Build { mass: number @characterization (build) [1] -- [1] (const bearer) Person }\n';
        expect(await said(`${build}@comparative relation Person [*] -- outlasts -- [*] Person derivedFrom Build, Stamina
definition: outlasts(a, b) iff a.build.mass < b.build.mass and a.stamina.level > b.stamina.level`)).toEqual([]);
    });

    const loyalty = `ontology market
kind Person
kind Brand
extrinsicMode Loyalty {
    @characterization (loyalties) [*] -- [1] (const holder) Person
    @externalDependence (received) [*] -- [1] (const brand) Brand
}
`;
    const state = `state S of market {
    individual Ana instanceOf Person individual Bo instanceOf Person individual Acme instanceOf Brand
    individual m instanceOf Loyalty { holder = Ana brand = Acme }
}`;
    const ask = async (relation: string, ...queries: string[]) => {
        const { diagnostics, answers, warnings, hints } = await evaluateState({ ontology: loyalty + relation, state, queries });
        return [...diagnostics.map(d => d.message), ...answers.map(a => a.result), ...(warnings ?? []).map(w => w.code), ...(hints ?? []).map(w => w.code)];
    };

    test('an extrinsic mode relates its bearer to what it depends on, in either direction', async () => {
        expect(await ask('@material relation Person (fans) [*] -- isLoyalTo -- [*] (brands) Brand derivedFrom Loyalty', 'Ana.brands', 'Bo.brands', 'Acme.fans'))
            .toEqual(['{Acme}', '{}', '{Ana}']);
        expect(await ask('@material relation Brand (brands) [*] -- retains -- [*] (fans) Person derivedFrom Loyalty', 'retains(Acme, Ana)', 'Ana.brands')).toEqual(['true', '{Acme}']);
        expect(await ask('@material relation Person (fans) [*] -- isLoyalTo -- [*] (brands) Brand derivedFrom Loyalty\ndefinition: isLoyalTo(p, b) iff p != Bo or some b.received'))
            .toEqual(['Unknown entity Bo.']);
        expect(await ask('@material relation Person (fans) [*] -- isLoyalTo -- [*] (brands) Brand derivedFrom Loyalty\ndefinition: isLoyalTo(p, b) iff some b.received and p = p'))
            .toEqual(['isLoyalTo(Bo, Acme) has no Loyalty that relates the two.']);
    });

    test('several ways are left to the author', async () => {
        const rivalry = `ontology market
kind Person
extrinsicMode Trust {
    @characterization (trusts) [*] -- inheresIn -- [1] (const truster) Person
    @externalDependence (trusted) [*] -- dependsOn -- [1] (const trustee) Person
}
@material relation Person [*] -- confidesIn -- [*] (confidants) Person derivedFrom Trust
`;
        const people = `state S of market { individual Ana instanceOf Person individual Bo instanceOf Person individual Cy instanceOf Person
            individual t instanceOf Trust { truster = Ana trustee = Bo } FACT }`;
        const run = (fact: string, axioms?: string) => evaluateState({ ontology: rivalry, state: people.replace('FACT', fact), axioms, queries: ['Ana.confidants', 'Bo.confidants'] });
        const open = await run('confidesIn(Ana, Bo)');
        expect(open.diagnostics).toEqual([]);
        expect(open.answers.map(a => a.result)).toEqual(['{Bo}', '{}']);
        expect(open.warnings).toMatchObject([{ code: 'material-cardinality-ambiguous', line: 7,
            message: expect.stringContaining('in 2 ways: inheresIn and dependsOn, or dependsOn and inheresIn') }]);
        expect((await run('confidesIn(Ana, Cy)')).diagnostics).toMatchObject([{ code: 'definition-exceeds-ground', message: 'confidesIn(Ana, Cy) has no Trust that relates the two.' }]);
        const defined = await run('', 'definition: confidesIn(a, b) iff some t: Trust | t.truster = a and t.trustee = b');
        expect(defined.warnings).toBeUndefined();
        expect(defined.answers.map(a => a.result)).toEqual(['{Bo}', '{}']);
    });

    const heights = (definition: string) => `ontology people
kind Person { age: number }
quality Height {
    centimeters: number
    @characterization (height) [1] -- [1] (const bearer) Person
}
@comparative relation Person (taller) [*] -- tallerThan -- [*] (shorter) Person derivedFrom Height
${definition}`;
    const pair = (facts = '') => `state S of people {
    individual Ana instanceOf Person { age = 30 height = h1 } individual Bo instanceOf Person { age = 40 height = h2 } individual Cy instanceOf Person { age = 40 height = h3 }
    individual h1 instanceOf Height { centimeters = 180 } individual h2 instanceOf Height { centimeters = 170 } individual h3 instanceOf Height { centimeters = 170 }
    ${facts} }`;

    test('a comparison reads only the aspects it is derived from', async () => {
        const run = (definition: string) => evaluateState({ ontology: heights(definition), state: pair(), queries: ['Ana.shorter', 'Bo.shorter'] });
        for (const definition of ['definition: tallerThan(a, b) iff a.height.centimeters > b.height.centimeters',
            'definition: tallerThan(a, b) iff some h: Height, k: Height | h.bearer = a and k.bearer = b and h.centimeters > k.centimeters']) {
            const { diagnostics, answers } = await run(definition);
            expect(diagnostics).toEqual([]);
            expect(answers.map(a => a.result)).toEqual(['{Bo, Cy}', '{}']);
        }
        for (const definition of ['definition: tallerThan(a, b) iff some h in Height.instances, k in Height.instances | h.bearer = a and k.bearer = b and h.centimeters > k.centimeters',
            'definition: tallerThan(a, b) iff Height in a.height.types and a.height.centimeters > b.height.centimeters']) {
            const { diagnostics, answers } = await run(definition);
            expect(diagnostics, definition).toEqual([]);
            expect(answers.map(a => a.result), definition).toEqual(['{Bo, Cy}', '{}']);
        }
        for (const [definition, label] of [['definition: tallerThan(a, b) iff a.types = b.types', 'types'], ['definition: tallerThan(a, b) iff a in Person.instances and b.height.centimeters > 3', 'Person'],
            ['definition: tallerThan(a, b) iff some Person.instances and a.height.centimeters > b.height.centimeters', 'instances'], ['definition: tallerThan(a, b) iff a.age > b.age', 'Person.age'], ['definition: tallerThan(a, b) iff a.height.centimeters > b.height.centimeters and older(a, b)', 'older'],
            ['definition: tallerThan(a, b) iff a.height.bearer.age > b.age', 'Person.age']]) {
            const { diagnostics } = await run('relation Person [*] -- older -- [*] Person\n' + definition);
            expect(diagnostics[0], definition).toMatchObject({ code: 'comparative-reads-beyond-ground', message: `tallerThan compares by Height, but its definition reads ${label}.` });
        }
    });
});
