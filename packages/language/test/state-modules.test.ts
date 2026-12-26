import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { evaluateHistory, evaluateState } from './documents.js';
import { canonicalRealPath } from '../src/utils/paths.js';

function project(ontology: string, files: Record<string, string>) {
    const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-state-')));
    const ontologyPath = join(root, 'main.tonto');
    writeFileSync(ontologyPath, ontology);
    for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
    return { ontology, ontologyPath };
}

const registry = `ontology registry
kind Person { age: number }
relation Person [*] -- knows -- [*] (friends) Person`;
const company = project(`ontology company
import people from <registry.tonto>
kind Person
kind Team
relation people.Person [*] -- serves -- [*] (teams) Team
relation people.Person [*] -- knownBy -- [*] (knownTo) people.Person inverseOf people.Person.knows`,
{ 'registry.tonto': registry });
const state = `state S of company {
    individual Ana instanceOf people.Person { age = 20 }
    individual Bo instanceOf Person
    individual T instanceOf Team
    people.knows(Ana, Ana)
}`;

test('import aliases distinguish declarations, including in filters, helpers and local equations on imported receivers', async () => {
    const axioms = [
        { source: 'teams', text: 'context people.Person { definition: teams = Team.instances }' },
        { source: 'members', text: `let adult(p: people.Person) iff p.age >= 18
            context people.Person { invariant: adult(self) implies some teams }
            invariant: all p: people.Person | people.Person.knows(p, p)` }
    ];
    const queries = ['Person.instances', 'people.Person.instances', 'Ana.teams', 'Ana.friends[people.Person]', 'knownBy(Ana, Ana)', 'people.Person(Bo)'];
    for (const docs of [axioms, [...axioms].reverse()]) {
        const result = await evaluateState({ ...company, state, axioms: docs, queries });
        expect(result.diagnostics).toEqual([]);
        expect(result.answers.map(a => a.result)).toEqual(['{Bo}', '{Ana}', '{T}', '{Ana}', 'true', 'false']);
    }
});

test.each(['definition: people.Person iff true', 'context people.Person { definition: age = 10 }', 'context people.Person { definition: friends = self }',
    'definition: people.knows(p, q) iff p = q', 'definition: people.Person.knows(p, q) iff p = q', 'definition: knownBy(p, q) iff p = q',
    'context people.Person { definition: knownTo = self }'])('the importer cannot define %s', async axioms => {
    const result = await evaluateState({ ...company, state, axioms });
    expect(result.diagnostics).toMatchObject([{ source: 'axioms', code: 'definition-not-owned' }]);
});

test('a package import is private and an unrelated ontology in the directory is ignored', async () => {
    const input = project('ontology fleet bundles bikes from <bikes.tonto>', {
        'bikes.tonto': 'package bikes in fleet\nimport people from <registry.tonto>\nkind Bicycle',
        'registry.tonto': registry,
        'other.tonto': 'ontology other\ninvalid'
    });
    const state = 'state S of fleet {}';
    expect((await evaluateState({ ...input, state })).diagnostics).toEqual([]);
    expect((await evaluateState({ ...input, state, queries: ['people.Person.instances'] })).diagnostics[0]?.code)
        .toBe('navigation-end-unresolved');
});

test('state-local types can specialize bundled classifiers and instantiate classifiers from a different package', async () => {
    const input = project('ontology fleet bundles bikes from <bikes.tonto> styles from <styles.tonto>', {
        'bikes.tonto': 'package bikes in fleet\nuse styles\nkind Bicycle\n@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) Style',
        'styles.tonto': 'package styles in fleet\ntype Style { count: number }'
    });
    const state = 'state S of fleet { subkind RoadBike (instanceOf Style) specializes Bicycle individual R instanceOf RoadBike }';
    const result = await evaluateState({ ...input, state, axioms: 'context styles.Style { definition: count = #instances }',
        queries: ['R.style', 'RoadBike.count', 'bikes.Bicycle.instances'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{RoadBike}', '1', '{R}']);
});

test('a history uses the defining ontology in simulator IDs, even when the alias differs', async () => {
    const history = { states: [{ individuals: {
        Ana: { id: 'Ana', nature: 'endurant', status: 'mutable', classes: ['registry::Person'], values: { age: 20 } }
    }, types: {}, links: [] }] };
    const result = await evaluateHistory({ ...company, history, position: 0, queries: ['people.Person.instances', 'Person.instances'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{Ana}', '{}']);
});

test('a structural error in a bundled file identifies that file', async () => {
    const input = project('ontology fleet bundles bikes from <bikes.tonto>', {
        'bikes.tonto': 'package bikes in fleet\nsubkind RoadBike specializes Missing'
    });
    const result = await evaluateState({ ...input, state: 'state S of fleet {}' });
    expect(result.diagnostics).toMatchObject([{ source: join(input.ontologyPath, '../bikes.tonto'), line: 2 }]);
});

test('an imported material relation still follows its own mediations', async () => {
    const input = project('ontology payroll\nimport hr from <work.tonto>', {
        'work.tonto': `ontology work
kind Person
kind Organization
role Employee specializes Person
relator Employment {
    @mediation (employments) [1..*] -- [1] (const employee) Employee
    @mediation (employments) [*] -- [1] (const employer) Organization
}
@material relation Employee (employees) [*] -- worksFor -- [*] (employers) Organization derivedFrom Employment`
    });
    const state = `state S of payroll {
        individual Ana instanceOf hr.Employee
        individual Acme instanceOf hr.Organization
        individual E instanceOf hr.Employment { employee = Ana employer = Acme }
    }`;
    const axioms = 'context hr.Employee { invariant: some employers }';
    const queries = ['hr.worksFor(Ana, Acme)', 'Acme.employees', 'hr.Person.instances'];
    const result = await evaluateState({ ...input, state, axioms, queries });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['true', '{Ana}', '{Ana}']);
});

test('two spellings of one declaration in inline packages still have one definition', async () => {
    const ontology = 'ontology fleet package core kind Bicycle { count: number }';
    const axioms = ['context core.Bicycle { definition: count = 1 }', 'context Bicycle { definition: count = 2 }'].map((text, i) => ({ source: String(i), text }));
    const result = await evaluateState({ ontology, state: 'state S of fleet {}', axioms });
    expect(result.diagnostics).toMatchObject([{ source: '1', code: 'definition-duplicate' }, { source: '0', code: 'definition-duplicate' }]);
});

test('workspace mappings resolve an import by its location and variables cannot reuse its alias', async () => {
    const input = project('ontology company\nimport staff from <https://example.org/registry.tonto>\nkind Team', {
        'tonto.json': JSON.stringify({ locations: { 'https://example.org/registry.tonto': 'registry.tonto' } }),
        'registry.tonto': registry
    });
    const state = 'state S of company { individual Ana instanceOf staff.Person { age = 20 } }';
    const answers = await evaluateState({ ...input, state, queries: ['staff.Person.instances'] });
    expect(answers).toEqual({ diagnostics: [], answers: [{ query: 'staff.Person.instances', result: '{Ana}' }] });
    const bad = await evaluateState({ ...input, state, axioms: 'invariant: all staff: staff.Person | staff.age >= 0' });
    expect(bad.diagnostics[0]?.code).toBe('bound-variable-names-namespace');
});

test('a simulator-created classifier can specialize an imported base', async () => {
    const input = project('ontology fleet\nimport stock from <catalog.tonto>\nkind Shop', {
        'catalog.tonto': `ontology catalog
kind Bicycle
type Style
@instantiation relation Bicycle [*] -- hasStyle -- [1] (style) Style`
    });
    const id = 'fleet::RoadBike';
    const history = {
        signatures: [{ schema: { classes: [{ id, supertypes: ['catalog::Bicycle'] }] } }],
        states: [{ individuals: {}, links: [], types: {
            [id]: { id, classes: ['catalog::Style'], declared: false, stereotype: 'subkind', values: {} }
        } }]
    };
    const result = await evaluateHistory({ ...input, history, position: 0, queries: ['RoadBike.supertypes', 'stock.Style.instances'] });
    expect(result.diagnostics).toEqual([]);
    expect(result.answers.map(a => a.result)).toEqual(['{stock.Bicycle}', '{RoadBike}']);
});

test('an in-memory request needs an explicit path to load dependencies', async () => {
    const result = await evaluateState({ ontology: company.ontology, state });
    expect(result.diagnostics).toMatchObject([{ code: 'publication-location', message: expect.stringContaining('ontologyPath') }]);
});

test('a filter by an imported type is evidence like any other', async () => {
    const input = project(`ontology work
import people from <registry.tonto>
kind Desk
relation Desk [*] -- seats -- [0..1] (occupant) people.Person`, { 'registry.tonto': registry + '\nsubkind Adult specializes Person' });
    const run = (axioms: string) => evaluateState({ ...input, state: 'state S of work {}', axioms });
    expect((await run('context Desk { invariant: some occupant[people.Adult] implies occupant[people.Adult].age > 17 }')).diagnostics).toEqual([]);
    expect((await run('context Desk { invariant: some occupant[people.Adult] implies occupant.age > 17 }')).diagnostics).toEqual([]);
    expect((await run('context Desk { invariant: some occupant implies occupant[people.Adult].age > 17 }')).diagnostics[0]?.code).toBe('operand-may-be-absent');
});

test('a qualified name denotes the declaration where a member has the same name', async () => {
    const input = project('ontology shop bundles core from <core.tonto>', {
        'core.tonto': `package core in shop
enum status { open, closed }
kind address { size: number }
kind Person
kind Order { status: status }
relation Person [*] -- livesAt -- [*] (address) address`
    });
    const state = `state S of shop {
    individual Home instanceOf address { size = 3 }
    individual Office instanceOf address { size = 4 }
    individual Ana instanceOf Person { address = Home }
    individual O instanceOf Order { status = closed }
}`;
    const run = (axioms: string, queries: string[] = []) => evaluateState({ ...input, state, axioms, queries });
    const helper = await run(`context core.Person { let every = #core.address.instances let own = #address
        invariant: every = 2 and own = 1 and address subsets core.address.instances }`);
    expect(helper.diagnostics).toEqual([]);
    const bare = await run('context core.Order { invariant: status = core.status.closed }');
    expect(bare.diagnostics).toEqual([]);
    expect(bare.warnings?.map(w => w.code)).toEqual(['member-hides-declaration']);
    expect((await run('context core.Order { invariant: self.status = core.status.open }')).diagnostics[0]?.code).toBe('invariant-violated');
});
