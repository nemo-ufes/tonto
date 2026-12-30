import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { TontoSession } from '../src/api.js';
import { sortedBy, withAtLeast, type Division } from '../src/state/sorted.js';
import { canonicalRealPath } from '../src/utils/paths.js';

const isInstalled = spawnSync(process.env.VAMPIRE ?? 'vampire', ['--version']).status === 0;

/** Persons and firms are agents, and an agent owns cars. */
const declared = `% What there is.
tff(thing_decl, type, thing: $tType).
tff(number_decl, type, number: $tType).
tff(agent_decl, type, agent: thing > $o). % Agent
tff(person_decl, type, person: thing > $o).
tff(firm_decl, type, firm: thing > $o).
tff(car_decl, type, car: thing > $o).
tff(owns_decl, type, owns: (thing * thing) > $o).
tff(price_decl, type, price: (thing * number) > $o).
tff(anna_decl, type, anna: thing).
tff(two_decl, type, two: number).
tff(number_of_owned_decl, type, number_of_owned: thing > number).
`, everyone = [0, 1], division: Division = {
    sort: 'thing', kinds: ['person', 'firm', 'car'], types: new Map([['agent', everyone], ['person', [0]], ['firm', [1]], ['car', [2]]]),
    fields: new Map([['owns', [everyone, [2]]], ['price', [[2], undefined]]]), closures: new Map(), constants: new Map([['anna', 0]]),
    counts: new Map([['number_of_owned_is_2', 'number_of_owned']]), needless: new Set(['person_sortal'])
};

/** What the statements of a problem become, without the declarations. */
const said = (text: string, given: Partial<Division> = {}) => sortedBy(declared + text, { ...division, ...given })!.text.split('\n').filter(line => line && !line.includes(', type, '));

describe('a problem with a sort for each kind', () => {
    test('speaks of the things of each kind in turn, and of none that cannot be', () => {
        expect(said('tff(person_specializes, axiom, ! [X: thing]: (person(X) => agent(X))).\n')).toEqual(['tff(person_specializes, axiom, ! [X: thing_person]: (person_0(X) => agent_0(X))).']);
        expect(said('tff(owned, axiom, ! [Y: thing]: (car(Y) => ? [X: thing]: owns(X, Y))).\n')).toEqual(['tff(owned, axiom, ! [Y: thing_car]: (car_2(Y) => (? [X: thing_person]: owns_0_2(X, Y) | ? [X: thing_firm]: owns_1_2(X, Y)))).']);
        // Two of different kinds are never the same.
        expect(said('tff(one_owner, axiom, ! [X: thing, Y: thing, Z: thing]: ((owns(X, Z) & owns(Y, Z)) => X = Y)).\n')).toEqual([
            'tff(one_owner, axiom, (! [X: thing_person, Y: thing_person, Z: thing_car]: ((owns_0_2(X, Z) & owns_0_2(Y, Z)) => X = Y) & ! [X: thing_person, Y: thing_firm, Z: thing_car]: ~ (owns_0_2(X, Z) & owns_1_2(Y, Z)) & '
            + '! [X: thing_firm, Y: thing_person, Z: thing_car]: ~ (owns_1_2(X, Z) & owns_0_2(Y, Z)) & ! [X: thing_firm, Y: thing_firm, Z: thing_car]: ((owns_1_2(X, Z) & owns_1_2(Y, Z)) => X = Y))).'
        ]);
        // What tells the kinds apart is not needed any more, and neither is what is true then.
        expect(said('tff(person_sortal, axiom, ! [X: thing]: (person(X) => ~ firm(X))).\ntff(apart, axiom, ! [X: thing]: ~ (person(X) & car(X))).\n')).toEqual([]);
        expect(said('tff(known, axiom, person(anna)).\ntff(wrong, axiom, car(anna)).\ntff(other, axiom, ! [X: thing]: (car(X) => X != anna)).\n')).toEqual(['tff(known, axiom, person_0(anna)).', 'tff(wrong, axiom, $false).']);
    });

    test('can ask for a number of things of each sort, by names that nothing else has', () => {
        const added = (text: string, sizes: [string, number][]) => withAtLeast(text, new Map(sizes)).slice(text.length).split('\n').filter(Boolean);
        expect(added('tff(goal, conjecture, $false).\n', [['person', 3], ['car', 1], ['firm', 0]])).toEqual([
            'tff(at_least_person_1_decl, type, at_least_person_1: person).', 'tff(at_least_person_2_decl, type, at_least_person_2: person).', 'tff(at_least_person_3_decl, type, at_least_person_3: person).',
            'tff(at_least_person, axiom, (at_least_person_1 != at_least_person_2 & at_least_person_1 != at_least_person_3 & at_least_person_2 != at_least_person_3)).',
            'tff(at_least_car_1_decl, type, at_least_car_1: car).'
        ]);
        expect(added('tff(at_least_decl, type, at_least: $o).\n', [['car', 1]])).toEqual(['tff(at_least___car_1_decl, type, at_least___car_1: car).']);
        expect(sortedBy(declared, division)!.sorts).toEqual(['thing_person', 'thing_firm', 'thing_car']);
    });

    test('keeps its question, also one that is settled', () => {
        expect(said('tff(few, definition, (few <=> ! [X: thing]: ~ (person(X) & firm(X)))).\ntff(goal, conjecture, few).\n')).toEqual(['tff(few, definition, few).', 'tff(goal, conjecture, few).']);
        expect(said('tff(goal, conjecture, ! [X: thing]: ~ (person(X) & firm(X))).\n')).toEqual(['tff(goal, conjecture, $true).']);
    });

    test('says what is counted for those kinds only that the rest asks about', () => {
        const count = 'tff(number_of_owned_is_2, axiom, ! [X: thing]: (? [Y: thing, Z: thing]: (owns(X, Y) & owns(X, Z) & Y != Z) => number_of_owned(X) = two)).\n';
        expect(said(count)).toEqual([]);
        expect(said(`${count}tff(two_cars, axiom, ! [X: thing]: (firm(X) => number_of_owned(X) = two)).\n`)).toEqual([
            'tff(two_cars, axiom, ! [X: thing_firm]: (firm_1(X) => number_of_owned_1(X) = two)).',
            'tff(number_of_owned_is_2_, axiom, ! [X: thing_firm]: (? [Y: thing_car, Z: thing_car]: (owns_1_2(X, Y) & owns_1_2(X, Z) & Y != Z) => number_of_owned_1(X) = two)).'
        ]);
    });

    test('takes from the axioms which kinds a relation and its paths connect', () => {
        const paths = `tff(part_decl, type, part: (thing * thing) > $o).
tff(part_plus_decl, type, part_plus: (thing * thing) > $o).
tff(nearer_decl, type, nearer: (thing * thing * thing) > $o).
tff(part_ends, axiom, ! [X: thing, Y: thing]: (part(X, Y) => (person(X) & firm(Y)))).
tff(asked, axiom, ! [X: thing, Y: thing, Z: thing]: (part_plus(X, Y) => ~ nearer(Y, X, Z))).
`, every = [0, 1, 2], { text } = sortedBy(declared + paths, { ...division, fields: new Map([['part', [every, every]]]), closures: new Map([['part_plus', { nearer: 'nearer', steps: [{ field: 'part', isTurned: false }] }]]) })!;
        expect(text).toContain('tff(asked, axiom, ! [X: thing_person, Y: thing_firm, Z: thing_person]: (part_plus_0_1(X, Y) => ~ nearer_1_0_0(Y, X, Z))).');
        const turned = sortedBy(declared + paths, { ...division, fields: new Map([['part', [every, every]]]), closures: new Map([['part_plus', { steps: [false, true].map(isTurned => ({ field: 'part', isTurned })) }]]) })!;
        expect([...new Set(turned.text.match(/part_plus_\d_\d/g))].sort()).toEqual(['part_plus_0_0', 'part_plus_0_1', 'part_plus_1_0', 'part_plus_1_1']);
    });

    test('has names of its own, and gives a model back in those of the problem', () => {
        const { text, read } = sortedBy(`${declared}tff(thing_person_decl, type, thing_person: thing > $o).\ntff(known, axiom, (person(anna) & ? [X: thing]: owns(anna, X))).\n`, division)!;
        expect(text).toContain('tff(thing_person__decl, type, thing_person_: $tType).');
        expect(read(`% SZS output start FiniteModel for problem
tff(declare_thing_person_1,type,fmb_thing_person__1:thing_person_).
tff(declare_thing_car1,type,fmb_thing_car_1:thing_car).
tff(declare_number1,type,fmb_number_1:number).
tff(anna_definition,axiom,anna = fmb_thing_person__1).
tff(predicate_owns_0_2,axiom,
           owns_0_2(fmb_thing_person__1,fmb_thing_car_1)

).
% SZS output end FiniteModel for problem`)).toBe(`% SZS output start FiniteModel for problem
tff(declare_thing_person_1,type,fmb_thing_1:thing).
tff(declare_thing_car1,type,fmb_thing_2:thing).
tff(declare_number1,type,fmb_number_1:number).
tff(anna_definition,axiom,anna = fmb_thing_1).
tff(predicate_owns_0_2,axiom,
           owns(fmb_thing_1,fmb_thing_2)

).
% SZS output end FiniteModel for problem`);
    });

    test('is not written if a few general statements speak of too many combinations', () => {
        const kinds = Array.from({ length: 60 }, (_, i) => `kind${i}`), every = kinds.map((_, i) => i);
        const text = `tff(thing_decl, type, thing: $tType).\ntff(likes_decl, type, likes: (thing * thing) > $o).\ntff(two, axiom, ! [X: thing, A: thing, B: thing, C: thing]: ((likes(X, A) & likes(X, B) & likes(X, C)) => (A = B | A = C | B = C))).\n`;
        expect(sortedBy(text, { ...division, kinds, types: new Map(), constants: new Map(), fields: new Map([['likes', [every, every]]]) })).toBeUndefined();
    });
});

describe.runIf(isInstalled)('a search with a sort for each kind', () => {
    /** The verdict for each conjecture, or the doubt, and the state that refutes it. */
    async function verdicts(ontology: string, axioms: string): Promise<{ all: Record<string, string>; states: Record<string, string>; undecided: string[] }> {
        const root = canonicalRealPath(mkdtempSync(join(tmpdir(), 'tonto-sorted-')));
        writeFileSync(join(root, 'model.tonto'), ontology);
        writeFileSync(join(root, 'rules.axioms'), axioms);
        const { ontologies: [{ claims, undecided, consistency }], diagnostics } = await new TontoSession({ workspace: root }).prove([root], { seconds: 10 });
        expect([diagnostics, consistency]).toEqual([[], 'consistent']);
        return { all: Object.fromEntries(claims.map(({ name, verdict, doubt }) => [name, doubt ?? verdict])), states: Object.fromEntries(claims.map(({ name, state }) => [name, state ?? ''])), undecided: undecided.map(({ name }) => name) };
    }

    test('knows the kinds of a type that specializes several, or that nothing specializes', async () => {
        const { all, states, undecided } = await verdicts(`ontology property axioms rules
category Agent of functional-complexes
category Good of functional-complexes
category Insurable specializes Good
category Listed specializes Agent, Good
kind Person specializes Agent
kind Company specializes Listed
kind House specializes Insurable
subkind InsuredCompany specializes Company, Insurable
relation Agent [1..*] -- owns -- [*] (goods) Good`, `axioms rules of property
context Agent { invariant others: self not in goods }
conjecture built: all g: Good | House(g)
conjecture insured: all i: Insurable, a: Agent | i in a.goods implies House(i)
conjecture natural: all l: Listed | Company(l)
conjecture direct: all a: Agent, b: Agent | b in a.goods implies no b.goods
conjecture unheld: no p: Person | Good(p)`);
        // Only another ontology could declare something else that is listed, or a type below both persons and goods.
        expect(all).toEqual({ built: 'refuted', insured: 'refuted', natural: 'kinds', direct: 'refuted', unheld: 'kinds' });
        expect(states.insured).toMatch(/: InsuredCompany/);
        expect(undecided).toEqual([]);
    });

    test('takes it from a definition who is an instance, and counts and follows paths across kinds', async () => {
        const { all, states } = await verdicts(`ontology hiring axioms rules
category Agent of functional-complexes
mixin Hirer of functional-complexes
kind Person specializes Agent
kind Company specializes Agent
kind Car
relation Agent [*] -- pays -- [*] (paid) Agent`, `axioms rules of hiring
definition: Hirer iff some a: Agent | a = self and #a.paid > 1
individual Rex: Company
conjecture human: all h: Hirer | Person(h)
conjecture direct: all a: Agent | a not in a.paid+
conjecture rexPaysNobody: no Rex.paid
conjecture driver: no c: Car | Hirer(c)`);
        expect(all).toEqual({ human: 'refuted', direct: 'refuted', rexPaysNobody: 'refuted', driver: 'kinds' });
        expect(states.human).toContain('expect violation of human');
    });

    test('has nothing in it of a nature that the ontology declares no kind of', async () => {
        const { all } = await verdicts(`ontology happenings axioms rules
category Occurrence of events, functional-complexes
category Repeated specializes Occurrence
kind Festival specializes Occurrence`, `axioms rules of happenings
conjecture festivals: all o: Occurrence | Festival(o)
conjecture unrepeated: no Repeated.instances`);
        expect(all).toEqual({ festivals: 'kinds', unrepeated: 'refuted' });
    });
});
