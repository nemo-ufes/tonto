import { describe, expect, test } from 'vitest';
import { evaluateState } from '../src/index.js';

const model = `ontology work

enum Powertrain { combustion, hybrid, electric }

kind Person {
    ageInYears: number
    bornOn: const date
    nicknames: addOnly string [*]
    veteran: boolean = some employments
}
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
        expect(await said(`${type} iff true${relator}`)).toEqual(['diagnostics ultimate-sortal-with-definition']);
    });

    test('rigid types read nothing that can change', async () => {
        expect(await said('subkind Elder specializes Person iff bornOn < date "1950-01-01"')).toEqual([]);
        expect(await said('subkind Athlete specializes Person iff stamina.level > 5')).toEqual(['diagnostics rigid-definition-reads-mutable']);
        expect(await said('subkind Clean specializes Organization iff powertrain = electric or powertrain = hybrid')).toEqual([]);
        expect(await said('subkind Honored specializes Graduation iff honors')).toEqual([]);
        expect(await said('category Agent of functional-complexes iff Person(self) or Organization(self)')).toEqual([]);
        for (const condition of ['some employments', 'ageInYears > 18', 'Employee(self)', 'some graduations', 'self in Employee.instances',
            'some p: Person | p = self', 'let old = ageInYears > 60 | old', 'Employee in self.types']) {
            expect(await said(`subkind Special specializes Person iff ${condition}`), condition).toEqual(['diagnostics rigid-definition-reads-mutable']);
        }
        expect(await message('subkind Special specializes Person iff ageInYears > 18 and some employments')).toBe(
            'Special is a subkind, so its instances never leave it. Its definition reads Person.ageInYears, Person.employments, which can change.');
    });

    test('built-in navigation from the type itself is a read of others', async () => {
        const models = `\ntype Style\n@instantiation relation Organization [*] -- in -- [*] (styles) Style\n`;
        expect(await said(models + 'role Used specializes Style iff some instances')).toEqual([]);
        for (const condition of ['some instances', 'some self.instances', 'some subtypes']) {
            expect(await said(models + `subkind Used specializes Style iff ${condition}`), condition).toEqual(['diagnostics rigid-definition-reads-mutable']);
        }
        expect(await said(models + 'subkind Special specializes Style iff some supertypes')).toEqual([]);
    });

    test('a historical role can rest on a rigid type of event', async () => {
        const honors = 'subkind HonorsGraduation specializes Graduation iff honors\n';
        for (const condition of ['some g in graduations | HonorsGraduation(g)', 'some graduations[HonorsGraduation]', 'some g: HonorsGraduation | g.graduate = self']) {
            expect(await said(`${honors}historicalRole HonorsGraduate specializes Person iff ${condition}`), condition).toEqual([]);
        }
    });

    test('a phase stays within the entity and a role leaves it', async () => {
        expect(await said('phase Teen specializes Person iff ageInYears < 18')).toEqual([]);
        expect(await said('phase Fit specializes Person iff stamina.level > 5')).toEqual([]);
        expect(await said('phase Worker specializes Person iff some employments')).toEqual(['warnings phase-definition-not-intrinsic']);
        // The attribute is defined by what others do.
        expect(await said('phase Former specializes Person iff veteran')).toEqual(['warnings phase-definition-not-intrinsic']);
        expect(await said('role Staff specializes Employee iff some employments')).toEqual([]);
        expect(await said('role Senior specializes Person iff ageInYears >= 65')).toEqual(['warnings role-definition-intrinsic']);
        // Whoever qualifies is already in a role.
        expect(await said('role Senior specializes Employee iff ageInYears >= 65')).toEqual([]);
        expect(await said('roleMixin Listed of functional-complexes iff self = self'))
            .toEqual(['warnings anti-rigid-definition-immutable', 'warnings role-definition-intrinsic']);
    });

    test('an anti-rigid type has to be able to lose instances', async () => {
        expect(await said('role ElectricMaker specializes Organization iff powertrain = electric'))
            .toEqual(['warnings anti-rigid-definition-immutable', 'warnings role-definition-intrinsic']);
        expect(await said('phase ElectricMaker specializes Organization iff powertrain = electric')).toEqual(['warnings anti-rigid-definition-immutable']);
    });

    test('nobody leaves a historical role', async () => {
        const role = (condition: string) => said(`historicalRole Alumnus specializes Person iff ${condition}`);
        for (const condition of ['some graduations', 'some g in graduations | g.honors', 'some graduations and bornOn < date "2000-01-01"',
            'some graduations.graduate', 'some g: Graduation | self = g.graduate', '"Ana" in nicknames', 'bornOn < date "2000-01-01" implies some graduations']) {
            expect(await role(condition), condition).toEqual([]);
        }
        for (const condition of ['no graduations', 'one graduations', '#graduations = 1', 'all g in graduations | g.honors', 'some graduations and ageInYears > 20',
            'some graduations and some employments', 'some (graduations - { g in graduations | #nicknames > 1 })', 'some graduations implies veteran']) {
            expect(await role(condition), condition).toEqual(['diagnostics historical-definition-can-lapse']);
        }
        expect(await said('historicalRole Alumnus specializes Employee iff some graduations')).toEqual(['diagnostics historical-definition-can-lapse']);
        expect(await message('historicalRole Alumnus specializes Person iff one graduations')).toBe(
            'Alumnus is a historicalRole, which nobody leaves once in it, but its condition can become false again: "one" lapses with the second value.');
    });

    test('the condition of a mixin does not show which instances could leave it', async () => {
        expect(await said('mixin Insurable of functional-complexes specializes Thing iff Person(self)\ncategory Thing of functional-complexes'))
            .toEqual(['information modal-analysis-unavailable']);
    });

    test('a category without a supertype takes candidates of its natures', async () => {
        const result = await evaluateState({ ontology: model + 'category Agent of functional-complexes iff Person(self) or Organization(self)',
            state: `state S of work { individual Ana instanceOf Person { ageInYears = 3 bornOn = date "2020-01-01" stamina = s }
                individual s instanceOf Stamina { level = 3 } individual Acme instanceOf Organization { powertrain = electric } }`,
            queries: ['Agent.instances', 'Agent(Ana)'] });
        expect(result).toEqual({ diagnostics: [], answers: [{ query: 'Agent.instances', result: '{Ana, Acme}' }, { query: 'Agent(Ana)', result: 'true' }] });
        const any = await evaluateState({ ontology: 'ontology all\nkind Person\ncategory Agent iff Person(self)', state: 'state S of all { individual Ana instanceOf Person }', queries: ['Agent.instances'] });
        expect(any.diagnostics).toEqual([]);
        expect(any.answers[0].result).toBe('{Ana}');
    });
});

describe('which relations take a definition (relational-extension §8.7)', () => {
    test.each(['characterization', 'externalDependence', 'creation', 'historicalDependence'])('@%s takes none', async stereotype => {
        const [relation, name] = { characterization: ['Stamina (all) [*] -- r -- [1] (const bearer) Person', 'r'],
            externalDependence: ['Loyalty (all) [*] -- r -- [1..*] (const bearer) Person', 'r'],
            creation: ['Person (const) [1] -- r -- [1] (const birth) Graduation', 'r'],
            historicalDependence: ['Person (addOnly) [*] -- r -- [*] (const before) Person', 'r'] }[stereotype]!;
        const mode = 'extrinsicMode Loyalty { @characterization [*] -- of -- [1] (const holder) Person }\n';
        expect(await said(`${mode}@${stereotype} relation ${relation}\n${name}(x, y) iff x != y`)).toContain('diagnostics relation-definition-not-allowed');
    });

    test('a defined end keeps the flags that its steps have', async () => {
        const colleagues = (flag: string, steps: string) => said(`relation Employment [*] -- of -- [*] (${flag} found) Organization\nof(e, o) iff ${steps}`);
        expect(await colleagues('const', 'o in e.employer')).toEqual(['warnings definition-multiplicity-weaker']);
        expect(await colleagues('const', 'o in e.employer.employments.employer')).toEqual(['hints definition-flag-not-implied']);
        const graduates = 'relation Person [*] -- metAt -- [*] (addOnly met) Person\n';
        expect(await said(graduates + 'metAt(a, b) iff some g in a.graduations | b = g.graduate')).toEqual([]);
        expect(await said(graduates + 'metAt(a, b) iff some e in a.employments | b = e.employee')).toEqual(['hints definition-flag-not-implied']);
    });
});

describe('multiplicities that follow from a definition (relational-extension §8.4.1)', () => {
    const relation = (target: string, definition: string, source = '[*]') =>
        said(`relation Person (staff) ${source} -- worksAt -- ${target} (places) Organization\nworksAt(p, o) iff ${definition}`);

    test('links are followed from either end', async () => {
        expect(await relation('[*]', 'some e: Employment | e.employee = p and e.employer = o')).toEqual([]);
        expect(await relation('[*]', 'o in p.employments.employer')).toEqual([]);
        // Not everyone is an employee, so nothing gives a person an employer.
        expect(await relation('[1..*]', 'some e in p.employments | o = e.employer')).toEqual(['hints definition-multiplicity-narrower']);
        const roles = model.replace('(employments) [*] -- [1] (const employee) Person', '(employments) [1..*] -- [1] (const employee) Employee')
            .replace(' = some employments', '') + 'relation Employee (staff) [*] -- worksAt -- [*] (places) Organization\nworksAt(p, o) iff some e: Employment | p = e.employee and o in e.employer';
        expect(await said('', roles)).toEqual(['warnings definition-multiplicity-weaker']);
    });

    test('a written interval that no count satisfies is an error', async () => {
        const team = (size: string, body: string) => said(`kind Team {\n [*] -- ledBy -- [2] (const leads) Person\n [*] -- helpedBy -- [1..3] (helpers) Person\n [*] -- has -- ${size} (members) Person\n members = ${body}\n}`);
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
        const order = (attribute: string) => said(`kind Order {\n total: number\n units: number\n tax: number [0..1]\n emails: string [*]\n verified: string [*]\n [1] -- lists -- [1..*] (items) Organization\n [1] -- may -- [*] (extras) Organization\n ${attribute}\n}`);
        expect(await order('average: number = total / units')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await order('average: number = total / 2')).toEqual([]);
        expect(await order('average: number = total / #items')).toEqual([]);
        expect(await order('average: number = total / #extras')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await order('mainEmail: string = { e in emails | e in verified }')).toEqual(['hints definition-multiplicity-narrower']);
        expect(await order('sum: number [0..1] = total + (tax else 0)')).toEqual(['warnings definition-multiplicity-weaker']);
        expect(await order('sum: number [0..1] = tax')).toEqual([]);
        expect(await order('sum: number = tax')).toEqual(['diagnostics mandatory-value-may-be-absent']);
        expect(await order('taxed: boolean = some tax')).toEqual([]);
    });
});

describe('constraints that a multiplicity already states', () => {
    const surgery = (constraint: string) => said(`kind Patient
relator SurgicalCase {
    code: number
    @mediation [*] -- on -- [1] (const patient) Patient
    @mediation [*] -- by -- [1..*] (const staff) Person
    [*] -- led -- [0..1] (lead) Person
    ${constraint}
}`);

    test('unique over a single end with one value', async () => {
        expect(await surgery('unique patient')).toEqual(['hints unique-restates-multiplicity']);
        expect(await surgery('unique lead')).toEqual(['hints unique-restates-multiplicity']);
        for (const other of ['unique code', 'unique staff', 'unique patient, staff']) expect(await surgery(other), other).toEqual([]);
    });

    test('one over a member of the same classifier', async () => {
        for (const own of ['invariant: one staff', 'invariant x: one self.staff', 'invariant: one code']) {
            expect(await surgery(own), own).toEqual(['hints one-restates-multiplicity']);
        }
        for (const other of ['invariant: one staff.nicknames', 'invariant: one staff and one patient', 'invariant: one staff[Employee]']) {
            expect(await surgery(other), other).toEqual([]);
        }
        expect(await said('kind Clinic specializes Site\ncategory Site of functional-complexes { [1] -- in -- [*] (rooms) Person }\ncontext Clinic { invariant: one rooms }')).toEqual([]);
    });
});

describe('grounds (relational-extension §2.7)', () => {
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
        expect(await ask('@material relation Person (fans) [*] -- isLoyalTo -- [*] (brands) Brand derivedFrom Loyalty\nisLoyalTo(p, b) iff p != Bo or some b.received'))
            .toEqual(['Unknown entity Bo.']);
        expect(await ask('@material relation Person (fans) [*] -- isLoyalTo -- [*] (brands) Brand derivedFrom Loyalty\nisLoyalTo(p, b) iff some b.received and p = p'))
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
        const defined = await run('', 'confidesIn(a, b) iff some t: Trust | t.truster = a and t.trustee = b');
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
        for (const definition of ['tallerThan(a, b) iff a.height.centimeters > b.height.centimeters',
            'tallerThan(a, b) iff some h: Height, k: Height | h.bearer = a and k.bearer = b and h.centimeters > k.centimeters']) {
            const { diagnostics, answers } = await run(definition);
            expect(diagnostics).toEqual([]);
            expect(answers.map(a => a.result)).toEqual(['{Bo, Cy}', '{}']);
        }
        for (const [definition, label] of [['tallerThan(a, b) iff a.age > b.age', 'Person.age'], ['tallerThan(a, b) iff a.height.centimeters > b.height.centimeters and older(a, b)', 'older'],
            ['tallerThan(a, b) iff a.height.bearer.age > b.age', 'Person.age']]) {
            const { diagnostics } = await run('relation Person [*] -- older -- [*] Person\n' + definition);
            expect(diagnostics[0], definition).toMatchObject({ code: 'comparative-reads-beyond-ground', message: `tallerThan compares by Height, but its definition reads ${label}.` });
        }
    });
});
