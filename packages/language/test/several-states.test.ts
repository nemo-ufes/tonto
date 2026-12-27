import { basename } from 'node:path';
import { describe, expect, test } from 'vitest';
import { evaluateState } from '../src/state/evaluate.js';
import { formatStandalone } from '../src/state/format.js';
import { selected, statesOf, StateSelectionError } from '../src/state/states.js';
import { editor, fleet, rentals, workspace } from './states.fixture.js';

const first = `state First of fleet {
    individual Bo, Cy: Person
    individual bike17: MountainBike
    individual L1: Loan { borrower = Ana, bike = bike17 }
    expect: Borrower.instances = {Ana}
}`;
const second = `state Second of fleet {
    individual Bo: Person
    individual bike17: MountainBike
    individual L1: Loan { borrower = Bo, bike = bike17 }
    expect: Borrower.instances = {Bo}
}`;
const both = `${first}\n\n${second}\n`, zoo = 'ontology zoo\nkind Animal\n';

const problems = (text: string) => statesOf({ source: '', text }).flatMap(state => state.problems.map(d => `${d.line}:${d.column} ${d.code} ${d.repairs?.map(r => r.title).join(' | ') ?? ''}`.trim()));

describe('the states of a file', () => {
    test('are told apart, each at its own place', () => {
        const states = statesOf({ source: 'two.state', text: both });
        expect(states.map(({ name, ontology, at, others, isOneOfSeveral }) => [name, ontology, at.line, others, isOneOfSeveral])).toEqual([['First', 'fleet', 1, ['Second'], true], ['Second', 'fleet', 8, ['First'], true]]);
        for (const { text } of states) {
            expect(text.trim() === first || text.trim() === second).toBe(true);
            expect(both.slice(text.search(/\S/)).startsWith(text.trim())).toBe(true);
        }
        // A state that is alone is the whole file, with what is written around it.
        expect(statesOf({ source: '', text: `// alone\n${first}\n` })).toMatchObject([{ text: `// alone\n${first}\n`, isOneOfSeveral: false, problems: [] }]);
        expect(statesOf({ source: '', text: '' })).toMatchObject([{ text: '', problems: [] }]);
    });

    test('begin where a header is, although the state before lacks its brace', () => {
        const names = (text: string) => statesOf({ source: '', text }).map(state => state.name);
        expect(names(`${first.slice(0, -1)}\n${second}`)).toEqual(['First', 'Second']);
        expect(names(`${first}\nstate`)).toEqual(['First', undefined]);
        expect(names(`${first}\nstat Second of fleet {\n}`)).toEqual(['First', 'Second']);
        // The word is also a name that an ontology can use.
        expect(names('state S of clinic {\n    individual state: Patient { state = "ill" }\n    individual like: Patient\n    individual of: Patient { state = "well" }\n}')).toEqual(['S']);
    });

    test('have names of their own, whatever ontology they are about', () => {
        expect(problems(`state A of fleet {}\nstate A of zoo {}\nstate B of zoo {}`)).toEqual(['1:7 duplicate-state-name', '2:7 duplicate-state-name Change to "A2"']);
        expect(problems(both)).toEqual([]);
    });

    test('refer to each other in either order, and never in a circle', () => {
        expect(problems('state B like A {}\nstate A of fleet {}')).toEqual([]);
        expect(statesOf({ source: '', text: 'state C like B {}\nstate B like A {}\nstate A of fleet {}' }).map(({ ontology, bases }) => [ontology, bases?.map(text => text.trim())]))
            .toEqual([['fleet', ['state A of fleet {}', 'state B like A {}']], ['fleet', ['state A of fleet {}']], ['fleet', []]]);
        expect(problems('state B like Frist {}\nstate First of fleet {}')).toEqual(['1:14 state-reference-unresolved Change to "First"']);
        expect(problems('state B like fleet {}')).toEqual(['1:14 state-reference-unresolved Change to "of"']);
        const cycle = statesOf({ source: '', text: 'state A like B {}\nstate B like A {}\nstate C like A {}\nstate D like D {}' });
        expect(cycle.map(({ bases, problems }) => [bases, problems.map(d => d.message)])).toEqual([
            [undefined, ['These states start from each other: A → B → A. One of them has to name its ontology after "of".']],
            [undefined, ['These states start from each other: B → A → B. One of them has to name its ontology after "of".']],
            [undefined, ['These states start from each other: A → B → A. One of them has to name its ontology after "of".']], [undefined, ['D starts from itself. Name another state, or its ontology after "of".']]]);
    });

    test('are chosen by name, and one that is alone needs none', () => {
        expect(selected({ source: '', text: first }).name).toBe('First');
        expect(selected({ source: '', text: both }, 'Second').name).toBe('Second');
        expect(() => selected({ source: '', text: both })).toThrow(new StateSelectionError('This file has 2 states: First and Second.'));
        expect(() => selected({ source: '', text: both }, 'Third')).toThrow('No state of this file is named Third. It has First and Second.');
    });
});

describe('a file with several states', () => {
    test('is checked state by state, and an error in one leaves the others alone', async () => {
        const broken = both.replace('individual Bo: Person', 'individual Bo: Persn'), { session, at } = workspace({ 'two.state': broken, 'zoo.tonto': zoo, 'mixed.state': `${first}\nstate Tigers of zoo {\n    individual Tom: Animal\n    expect: no Animal.instances\n}\n` });
        const diagnostics = await session.validateFiles([at('two.state'), at('mixed.state')]);
        expect(diagnostics.filter(d => d.severity === 'error').map(d => `${basename(d.file)}:${d.line}:${d.column} ${d.code}`)).toEqual(['mixed.state:9:5 expectation-failed', 'two.state:9:20 unresolved-reference']);
        const refuting = diagnostics.filter(d => d.code === 'conjecture-refuted').map(d => `${basename(d.file)}:${d.line}`);
        expect(refuting).toContain('two.state:1');
        expect((await session.evaluateState({ file: at('two.state'), state: 'First', queries: ['Borrower.instances'] }))).toMatchObject({ state: 'First', answers: [{ result: '{Ana}' }] });
    });

    test('names the states that refute a conjecture', async () => {
        const { session, at } = workspace({ 'two.state': both }), diagnostics = await session.validateFiles([at('rentals.axioms'), at('two.state')]);
        expect(diagnostics.find(d => basename(d.file) === 'rentals.axioms' && d.code === 'conjecture-refuted')?.message).toContain('idle is false in First (two.state) and Second (two.state), which satisfy the axioms');
    });

    test('a state leading into a cycle cannot be reported as valid when selected alone', async () => {
        const state = 'state A like B {}\nstate B like A {}\nstate C like A {}';
        const { session, at } = workspace({ 'cycle.state': state });
        const { diagnostics } = await evaluateState({ ontology: fleet, state, stateName: 'C' });
        expect(diagnostics).toMatchObject([{ code: 'state-reference-cycle', line: 1 }]);
        const all = await session.validateFiles([at('cycle.state')]);
        expect(all.map(d => [d.code, d.line])).toEqual([['state-reference-cycle', 1], ['state-reference-cycle', 2]]);
    });

    test('is evaluated one state at a time', async () => {
        const { session, at } = workspace({ 'two.state': both });
        expect(await session.evaluateState({ file: at('two.state'), state: 'Second', queries: ['L1.borrower'] })).toMatchObject({ state: 'Second', answers: [{ result: '{Bo}' }], tested: 1 });
        await expect(session.evaluateState({ file: at('two.state') })).rejects.toThrow('This file has 2 states: First and Second.');
        expect(await evaluateState({ ontology: fleet, axioms: rentals, state: both, stateName: 'First' })).toMatchObject({ diagnostics: [], tested: 1 });
        // One that is alone is not named, since its file says which one it is.
        expect(await session.evaluateState({ source: first })).not.toHaveProperty('state');
    });

    test('is exported as one program for each state', async () => {
        const { session, at } = workspace({ 'two.state': both }), { files, diagnostics } = await session.translate('datalog', { files: [at('two.state')] });
        expect(diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(files.map(f => f.file)).toEqual(['two.First.dl', 'two.Second.dl']);
        expect((await session.translate('datalog', { files: [at('two.state')] }, { state: 'Second' })).files.map(f => f.file)).toEqual(['two.Second.dl']);
    });

    test('is laid out with an empty line between two states', () => {
        const text = `// the first\n${first} // and its end\n/* about\n   Bo */\n${second}\n\n\nstate Third of fleet { }`;
        const formatted = formatStandalone('state', text)!;
        expect(formatted).toBe(`// the first\n${first} // and its end\n\n/* about\n   Bo */\n${second}\n\nstate Third of fleet {}\n`);
        expect(formatStandalone('state', formatted)).toBe(formatted);
        expect(formatStandalone('state', both.replaceAll('\n', '\r\n'))).toBe(both.replaceAll('\n', '\r\n'));
        expect(formatStandalone('state', `${both}state X of fleet { individual }`)).toBeUndefined();
    });
});

describe('in an editor, a name in one state', () => {
    test('means what this state declares', async () => {
        const { hover, meaning, references, rename } = await editor(both);
        expect(await meaning('borrower = §Bo')).toEqual(['individual Bo two.state:9']);
        expect(await references('borrower = §Bo')).toEqual(['two.state:11', 'two.state:12', 'two.state:9']);
        expect(await references('borrower = §Ana')).toEqual(['rentals.axioms:2', 'two.state:4', 'two.state:5']);
        expect(await hover('§Borrower.instances = {Bo}')).toContain('*instances in this state*: `Bo`');
        expect(await hover('§Borrower.instances = {Ana}')).toContain('*instances in this state*: `Ana`');
        expect(await rename('borrower = §Bo', 'Bob')).toBe(`${first}\n\n${second.replaceAll('Bo:', 'Bob:').replaceAll('= Bo,', '= Bob,').replace('{Bo}', '{Bob}')}\n`);
        expect(await rename('borrower = §Ana', 'Anna')).toBe(both.replaceAll('Ana', 'Anna'));
        // Cy is only in the other state.
        expect(await rename('borrower = §Bo', 'Cy')).toBe(`${first}\n\n${second.replaceAll('Bo:', 'Cy:').replaceAll('= Bo,', '= Cy,').replace('{Bo}', '{Cy}')}\n`);
        expect(await rename('individual §Bo, Cy', 'Cy')).toContain('there is an error');
    });

    test('is that of a state only where a header has it', async () => {
        const { meaning, rename } = await editor(both);
        expect(await meaning('state §Second of')).toEqual(['state Second two.state:8']);
        expect(await rename('state §Second of', 'Later')).toBe(both.replace('Second', 'Later'));
        expect(await rename('state §Second of', 'First')).toContain('Two states of this file are named First');
    });

    test('is proposed if it is declared there', async () => {
        const { session } = workspace({}), proposed = async (text: string) => {
            const lines = text.slice(0, text.indexOf('§')).split('\n');
            return (await session.completionsAt(text.replace('§', ''), lines.length - 1, lines.at(-1)!.length, 'two.state')).map(p => p.label);
        };
        const inFirst = await proposed(both.replace('borrower = Ana', 'borrower = §Ana')), inSecond = await proposed(both.replace('borrower = Bo', 'borrower = §Bo'));
        expect(inFirst).toEqual(expect.arrayContaining(['Ana', 'Bo', 'Cy']));
        expect(inSecond).toEqual(expect.arrayContaining(['Ana', 'Bo']));
        expect(inSecond).not.toContain('Cy');
        // After a state, only another one can begin.
        expect(await proposed(`${first}\n§`)).toEqual(['state']);
        expect(await proposed(`${first}\n§\n${second}`)).toEqual(['state']);
        expect(await proposed(`${first}\nstate Next of §`)).toEqual(['fleet']);
    });
});
