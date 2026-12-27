import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { checkAxioms, evaluateState, resolveAxioms } from '../src/state/evaluate.js';
import { translate } from '../src/translations.js';

const planets = `ontology astronomy
kind Galaxy { @componenthood [1] <>-- [2..*] (stars) Star }
kind Star
kind System { @componenthood [1] <>-- [1..*] (planets) Planet }
kind Planet { mass: number nickname: const string [0..1] }
relation Planet [0..*] -- orbits -- [1..*] (orbited) Star
subkind Terrestrial specializes Planet
subkind GasGiant specializes Planet
subkind HotJupiter specializes GasGiant
subkind IceGiant specializes Planet
disjoint genset planetTypes { general Planet specifics Terrestrial, GasGiant, IceGiant }`;
const found = async (axioms: string, ontology = planets) => {
    const { diagnostics, warnings = [] } = await checkAxioms({ ontology, axioms });
    expect(diagnostics).toEqual([]);
    return warnings.filter(w => w.code === 'type-always-empty').map(({ line, column, message }) => {
        expect(message).toMatch(/ Scope: standalone states\.$/);
        return `${line}:${column} ${message.replace(/ Scope: standalone states\.$/, '')}`;
    });
};

test('whoever asks a prover is told which types were reported', async () => {
    const excluded = async (axioms: string) => (await resolveAxioms({ ontology: planets, axioms })).theory!.excluded;
    expect(await excluded('invariant: no GasGiant.instances')).toEqual(['GasGiant', 'HotJupiter']);
    expect(await excluded('invariant: #GasGiant.instances < 1')).toEqual([]);
});

describe('a type that can have no instances', () => {
    test.each([
        ['a definition that takes what a disjoint set leaves', 'definition: IceGiant iff not GasGiant(self)',
            ['1:13 Terrestrial can have no instances. This definition of IceGiant excludes them, together with the disjoint set planetTypes.']],
        ['a definition that can never hold', 'definition: IceGiant iff GasGiant(self)',
            ['1:13 GasGiant and IceGiant can have no instances. This definition of IceGiant excludes them, together with the disjoint set planetTypes.']],
        ['its own definition', 'definition: GasGiant iff some nickname and no nickname', ['1:13 GasGiant can have no instances. Its definition excludes them.']],
        ['a condition on every instance of a type', 'invariant: all p: Planet | GasGiant(p) or IceGiant(p)',
            ['1:1 Terrestrial can have no instances. This invariant excludes them, together with the disjoint set planetTypes.']],
        ['a condition that there is none', 'invariant: no HotJupiter.instances', ['1:1 HotJupiter can have no instances. This invariant excludes them.']],
        ['two conditions', 'context Planet {\n    invariant a: GasGiant(self) implies one orbited\n    invariant b: GasGiant(self) implies #orbited > 1\n}',
            ['2:5 GasGiant can have no instances. This invariant excludes them, together with the invariant b in line 3.']],
        ['a multiplicity', 'context Planet { invariant: IceGiant(self) implies no orbited }',
            ['1:18 IceGiant can have no instances. This invariant excludes them, together with the multiplicity [1..*] of Planet.orbited.']],
        ['a number against a multiplicity, and what needs an instance', 'context Galaxy { invariant: #stars < 2 }',
            ['1:18 Galaxy can have no instances. This invariant excludes them, together with the multiplicity [2..*] of Galaxy.stars. '
                + 'Star then has none either, since each needs an instance of Galaxy. Planet then has none either, since each needs an instance of Star. '
                + 'System then has none either, since each needs an instance of Planet.']],
        ['two findings in one place', 'context Planet { invariant: not IceGiant(self) and (HotJupiter(self) implies no orbited) }',
            ['1:18 IceGiant can have no instances. This invariant excludes them. HotJupiter can have no instances. '
                + 'This invariant excludes them, together with the multiplicity [1..*] of Planet.orbited.']]
    ])('%s', async (_, axioms, expected) => expect(await found(axioms)).toEqual(expected));

    test.each([
        'definition: IceGiant iff not GasGiant(self) and not Terrestrial(self)',
        'context Planet { invariant: GasGiant(self) implies one orbited\n invariant: HotJupiter(self) implies #orbited > 0 }',
        'context Galaxy { invariant: #stars <= 2 }',
        // A conjecture is no premise.
        'conjecture: no IceGiant.instances',
        // What a second individual or a calculation would show stays unsaid.
        'context Planet { invariant: IceGiant(self) implies mass > 3 and mass < 2 }',
        // The invariant is about the planets of a system, and a planet needs none here.
        'context System { invariant: all p in planets | Terrestrial(p) }'
    ])('says nothing of %s', async axioms => expect(await found(axioms)).toEqual([]));

    test('leaves to the ontology what its declarations alone exclude', async () => {
        const ontology = 'ontology zoo\nkind Animal\nsubkind Cat specializes Animal\nsubkind Dog specializes Animal\ndisjoint complete genset species { general Animal specifics Cat, Dog }';
        expect(await found('context Animal { invariant: Cat(self) or Dog(self) }', ontology)).toEqual([]);
        expect(await found('context Animal { invariant: Cat(self) }', ontology)).toEqual(
            ['1:18 Dog can have no instances. This invariant excludes them, together with the disjoint set species.']);
    });
});

/** The same sequence each time. */
function random(seed: number): (below: number) => number {
    let state = seed;
    return below => (state = (state * 1103515245 + 12345) % 2147483648) % below;
}

describe('compared with every state of one individual', () => {
    const types = ['A', 'B', 'C', 'D'], ontology = `ontology letters\nkind Thing\n${types.map(t => `subkind ${t} specializes Thing`).join('\n')}\ndisjoint genset ab { general Thing specifics A, B }`;
    const formula = (pick: (below: number) => number, depth: number): string => {
        const operand = () => formula(pick, depth - 1);
        switch (depth ? pick(6) : 0) {
            case 1: return `(${operand()} and ${operand()})`;
            case 2: return `(${operand()} or ${operand()})`;
            case 3: return `(${operand()} implies ${operand()})`;
            case 4: return `(${operand()} iff ${operand()})`;
            case 5: return `not ${operand()}`;
            default: return `${types[pick(4)]}(self)`;
        }
    };
    const sets = Array.from({ length: 16 }, (_, i) => types.filter((_, bit) => i >> bit & 1));

    test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('no type is called empty that has an instance, and none is missed: %i', async seed => {
        const pick = random(seed * 7919), axioms = `context Thing {\n${[2, 3, 2].map(depth => `    invariant: ${formula(pick, depth)}`).join('\n')}\n}`;
        const instantiated = new Set<string>();
        for (const set of sets) {
            const { diagnostics } = await evaluateState({ ontology, axioms, state: `state One of letters { individual x instanceOf ${['Thing', ...set].join(', ')} }` });
            if (!diagnostics.length) for (const t of ['Thing', ...set]) instantiated.add(t);
        }
        const { warnings = [] } = await checkAxioms({ ontology, axioms }), said = warnings.filter(w => w.code === 'type-always-empty').map(w => w.message).join(' ');
        const reported = [...said.matchAll(/([\w, ]+?) can have no instances/g)].flatMap(([, names]) => names.split(/, | and /).map(n => n.trim()));
        // Without any instance of the general, that is all there is to say.
        expect(reported.sort(), axioms).toEqual(instantiated.has('Thing') ? types.filter(t => !instantiated.has(t)) : ['Thing']);
    });
});

test.skipIf(spawnSync('vampire', ['--version']).status !== 0)('a prover agrees', async () => {
    const proves = async (axioms: string, query: string) => {
        const { theory } = await resolveAxioms({ ontology: planets, axioms, queries: [query] });
        return /SZS status Theorem/.test(spawnSync('vampire', ['--mode', 'casc', '-t', '5'], { input: translate(theory!, 'tptp', 'astronomy.p', 'astronomy').text, encoding: 'utf8' }).stdout);
    };
    for (const [axioms, type] of [['definition: IceGiant iff not GasGiant(self)', 'Terrestrial'], ['context Galaxy { invariant: #stars < 2 }', 'System'],
        ['context Planet { invariant: IceGiant(self) implies no orbited }', 'IceGiant']]) {
        expect(await proves(axioms, `no ${type}.instances`), axioms).toBe(true);
    }
});
