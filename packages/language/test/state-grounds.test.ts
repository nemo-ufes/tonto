import { describe, expect, test } from 'vitest';
import type { StateRequest } from '../src/index.js';
import { evaluateState } from './documents.js';

const run = async (request: StateRequest) => {
    const { diagnostics, answers } = await evaluateState(request);
    return { diagnostics, answers: answers.map(a => a.result) };
};

describe('a predicate beside the ground of a material relation (relational-extension §2.7)', () => {
    const ontology = `ontology work
kind Person
kind Organization
role Employee specializes Person
relation Person [*] -- admires -- [*] (admired) Organization
relator Employment {
    @mediation (employments) [1..*] -- [1] (const employee) Employee
    @mediation (employments) [*] -- [1] (const employer) Organization
}
@material relation Employee (employees) [*] -- worksFor -- [*] (employers) Organization derivedFrom Employment
`;
    const state = `state S of work {
    individual Ana instanceOf Employee { admired = {Acme, Beta} }
    individual Bo instanceOf Employee { admired = Beta }
    individual Acme instanceOf Organization
    individual Beta instanceOf Organization
    individual e1 instanceOf Employment { employee = Ana employer = Acme }
    individual e2 instanceOf Employment { employee = Bo employer = Beta }
}`;
    const queries = ['Ana.employers', 'Bo.employers', 'Beta.employees'];

    test('each pair needs a witness', async () => {
        const admired = 'definition: worksFor(e, o) iff o in e.admired';
        const { diagnostics } = await run({ ontology, state, axioms: admired });
        expect(diagnostics).toMatchObject([{ source: 'axioms', line: 1, code: 'definition-exceeds-ground',
            message: 'worksFor(Ana, Beta) has no Employment that relates the two.' }]);
        const employed = state.replace('individual e2', 'individual e3 instanceOf Employment { employee = Ana employer = Beta } individual e2');
        expect(await run({ ontology, state: employed, axioms: admired, queries }))
            .toEqual({ diagnostics: [], answers: ['{Acme, Beta}', '{Beta}', '{Ana, Bo}'] });
    });

    test('the predicate may leave out pairs that the ground would supply', async () => {
        const axioms = 'definition: worksFor(e, o) iff o in e.employments.employer and o in e.admired and #e.admired > 1';
        expect(await run({ ontology, state, axioms, queries })).toEqual({ diagnostics: [], answers: ['{Acme}', '{}', '{}'] });
    });

    test('an equation for either end, in either direction', async () => {
        for (const axioms of ['context Employee { definition: employers = admired }', 'context Organization { definition: employees = Employee.instances }']) {
            const { diagnostics } = await run({ ontology, state, axioms });
            expect(new Set(diagnostics.map(d => d.code))).toEqual(new Set(['definition-exceeds-ground']));
        }
        expect(await run({ ontology, state, axioms: 'context Organization { definition: employees = employments.employee }', queries }))
            .toEqual({ diagnostics: [], answers: ['{Acme}', '{Beta}', '{Bo}'] });
    });

    test('one definition is still the limit', async () => {
        const axioms = 'definition: worksFor(e, o) iff o in e.employments.employer\ncontext Employee { definition: employers = employments.employer }';
        expect((await run({ ontology, state, axioms })).diagnostics[0].code).toBe('definition-duplicate');
    });

    // Without a predicate nothing assigns the spouses to a source and a target.
    test('one mediation can supply both participants', async () => {
        const marriage = `ontology families
kind Person
relator Marriage { @mediation (marriages) [*] -- [2] (const spouses) Person }
@material relation Person [*] -- marriedTo -- [*] (partners) Person derivedFrom Marriage`;
        const couple = `state S of families {
    individual Ana instanceOf Person individual Bo instanceOf Person individual Cy instanceOf Person
    individual m instanceOf Marriage { spouses = {Ana, Bo} }
}`;
        const axioms = 'definition: marriedTo(a, b) iff some m: Marriage | a in m.spouses and b in m.spouses and a != b';
        expect(await run({ ontology: marriage, state: couple, axioms, queries: ['Ana.partners', 'Bo.partners', 'Cy.partners'] }))
            .toEqual({ diagnostics: [], answers: ['{Bo}', '{Ana}', '{}'] });
        const { diagnostics } = await run({ ontology: marriage, state: couple, axioms: 'definition: marriedTo(a, b) iff a != b' });
        expect(diagnostics.map(d => d.message)).toContain('marriedTo(Ana, Cy) has no Marriage that relates the two.');
        expect(diagnostics.map(d => d.message)).not.toContain('marriedTo(Ana, Bo) has no Marriage that relates the two.');
    });

    test('the predicate can reverse the roles that file order would select', async () => {
        const supervision = `ontology staff
kind Person
relator Supervision {
    @mediation (given) [*] -- involvesSupervisor -- [1] (const supervisor) Person
    @mediation (received) [*] -- involvesSupervisee -- [1] (const supervisee) Person
}
@material relation Person [*] -- reportsTo -- [*] (bosses) Person derivedFrom Supervision`;
        const pair = `state S of staff {
    individual Ana instanceOf Person individual Bo instanceOf Person
    individual s instanceOf Supervision { supervisor = Ana supervisee = Bo }
}`;
        const axioms = 'definition: reportsTo(a, b) iff some s: Supervision | s.supervisee = a and s.supervisor = b';
        expect(await run({ ontology: supervision, state: pair, queries: ['Bo.bosses', 'Ana.bosses'] }))
            .toEqual({ diagnostics: [], answers: ['{}', '{Bo}'] });
        expect(await run({ ontology: supervision, state: pair, axioms, queries: ['Bo.bosses', 'Ana.bosses'] }))
            .toEqual({ diagnostics: [], answers: ['{Ana}', '{}'] });
        // Ana supervises, but nobody supervises her.
        const { diagnostics } = await run({ ontology: supervision, state: pair, axioms: 'definition: reportsTo(a, b) iff a = b and some a.given' });
        expect(diagnostics.map(d => d.message)).toEqual(['reportsTo(Ana, Ana) has no Supervision that relates the two.']);
    });
});

describe('a predicate beside the ground of a historical role (relational-extension §2.7.3)', () => {
    const ontology = `ontology study
kind Person { awards: const number }
event Graduation { honors: boolean }
@participation relation Person (const graduate) [1] -- graduatedIn -- [*] (addOnly graduations) Graduation
historicalRole Alumnus specializes Person derivedFrom Person.graduatedIn
`;
    const state = `state S of study {
    individual Ana instanceOf Person { awards = 1 }
    individual Bo instanceOf Person { awards = 0 }
    individual Cy instanceOf Person { awards = 2 }
    individual g1 instanceOf Graduation { honors = true graduate = Ana }
    individual g2 instanceOf Graduation { honors = false graduate = Bo }
}`;
    const queries = ['Alumnus.instances'];

    test('the predicate can select among those with a founding event', async () => {
        expect(await run({ ontology, state, queries })).toEqual({ diagnostics: [], answers: ['{Ana, Bo}'] });
        for (const axioms of ['definition: Alumnus iff some g in graduations | g.honors', 'definition: Alumnus iff some graduations and awards > 0']) {
            expect(await run({ ontology, state, axioms, queries }), axioms).toEqual({ diagnostics: [], answers: ['{Ana}'] });
        }
    });

    test('it cannot admit anyone else', async () => {
        const { diagnostics } = await run({ ontology, state, axioms: 'definition: Alumnus iff awards > 0' });
        expect(diagnostics).toMatchObject([{ source: 'axioms', line: 1, code: 'definition-exceeds-ground', message: 'Alumnus(Cy) has no founding Graduation.' }]);
    });

    test('two predicates are too many', async () => {
        const axioms = 'definition: Alumnus iff some graduations\ndefinition: Alumnus iff awards > 0';
        expect((await run({ ontology, state, axioms })).diagnostics[0].code).toBe('definition-duplicate');
    });
});

test('instantiation takes no definition (relational-extension §8.7)', async () => {
    const ontology = `ontology styles
type Style
kind Bike
subkind Racer (instanceOf Style) specializes Bike
@instantiation relation Bike [*] -- hasStyle -- [*] (styles) Style`;
    for (const axioms of ['definition: hasStyle(b, s) iff b in s.instances', 'context Bike { definition: styles = Style.instances }']) {
        expect((await run({ ontology, state: 'state Empty of styles {}', axioms })).diagnostics[0].code).toBe('relation-definition-not-allowed');
    }
});

test('a participant that the predicate never uses (relational-extension §2.5.2)', async () => {
    const ontology = `ontology work
kind Person
kind Organization
relation Person [*] -- worksFor -- [*] (employers) Organization
relation Person [*] -- advises -- [*] (advised) Organization`;
    const state = 'state S of work { individual Ana instanceOf Person individual Acme instanceOf Organization { } Ana.advised = Acme }';
    const warned = async (axioms: string) => (await evaluateState({ ontology, state, axioms })).warnings?.map(w => [w.code, w.message.split(',')[0]]);
    expect(await warned('definition: worksFor(e, o) iff some e.advised')).toEqual([['relation-participant-unused', 'The definition of worksFor never uses o']]);
    expect(await warned('definition: worksFor(e, o) iff o in e.advised')).toBeUndefined();
    expect(await warned('definition: worksFor(e, o) iff let known = e.advised | some x in known | x = o')).toBeUndefined();
    expect(await warned('context Person { definition: employers = Organization.instances }')).toBeUndefined();
});
