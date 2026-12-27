import { spawnSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import { checkAxioms, evaluateState, resolveAxioms } from '../src/state/evaluate.js';
import type { Repair } from '../src/state/syntax.js';
import { translate } from '../src/translations.js';

const planets = `ontology astronomy
kind Galaxy { @componenthood [1] <>-- [2..*] (stars) Star name: string age: number }
kind Star
kind System {
    @componenthood [1] <>-- [1..*] (planets) Planet
    @componenthood [0..1] <>-- [1..3] (giants subsets planets) GasGiant
}
kind Planet { mass: const number @componenthood [0..1] <>-- [*] (inner) Planet }
relation Planet [0..*] -- orbits -- [1..*] (orbited) Star
relation Planet [0..1] -- isNear -- [0..1] (neighbor) Planet
subkind Terrestrial specializes Planet
subkind GasGiant specializes Planet
subkind HotJupiter specializes GasGiant
disjoint complete genset planetTypes { general Planet specifics Terrestrial, GasGiant }`;
const hintsOf = async (axioms: string, ontology = planets) => {
    const { diagnostics, warnings = [], hints = [] } = await checkAxioms({ ontology, axioms });
    expect(diagnostics, axioms).toEqual([]);
    expect(warnings.filter(w => w.code !== 'type-always-empty'), axioms).toEqual([]);
    return hints;
};
const found = async (axioms: string, ontology?: string) => (await hintsOf(axioms, ontology)).filter(h => h.code === 'invariant-redundant').map(({ line, column, message }) =>
    `${line}:${column} ${message.replace(/ This holds for standalone states\. (Write it as a conjecture, which constrains nothing, or remove it|Correct it, or remove it)\.$/, '')}`);

describe('an invariant that says nothing new', () => {
    test.each([
        ['a multiplicity', 'context Galaxy { invariant enough: #stars >= 1 }', ['1:18 This follows from the multiplicity [2..*] of Galaxy.stars.']],
        ['the same of all instances', 'invariant: all g: Galaxy | #g.stars > 1', ['1:1 This follows from the multiplicity [2..*] of Galaxy.stars.']],
        ['the multiplicity of what is included', 'context System { invariant: #giants <= 5 }', ['1:18 This follows from the multiplicity [1..3] of System.giants.']],
        ['a complete set', 'context Planet { invariant: GasGiant(self) or Terrestrial(self) }', ['1:18 This follows from the complete set planetTypes.']],
        ['a disjoint set', 'context HotJupiter { invariant: not Terrestrial(self) }', ['1:22 This follows from the disjoint set planetTypes.']],
        ['a specialization', 'context HotJupiter { invariant: Planet(self) }', ['1:22 This follows from what the ontology declares of its types.']],
        ['a rule of the language', 'context Planet { invariant: acyclic inner }', ['1:18 This follows from the rule that nothing is a part of itself.']],
        ['a definition', 'definition: HotJupiter iff mass > 3\ncontext GasGiant { invariant: mass > 3 implies HotJupiter(self) }', ['2:20 This follows from the definition of HotJupiter in line 1.']],
        ['two axioms', 'context Planet {\n    invariant a: GasGiant(self) implies one inner\n    invariant b: one inner implies mass > 3\n    invariant c: HotJupiter(self) implies mass > 3\n}',
            ['4:5 This follows from the invariant a in line 2 and the invariant b in line 3.']],
        ['a stronger one that comes later', 'context Galaxy {\n    invariant some3: #stars >= 3\n    invariant some4: #stars >= 4\n}', ['2:5 This follows from the invariant some4 in line 3.']],
        ['an earlier one that says the same', 'context Galaxy { invariant a: #stars < 9 }\ninvariant b: all g: Galaxy | #g.stars <= 8', ['2:1 This follows from the invariant a in line 1.']],
        // What it follows from stays if both go.
        ['one that follows from another that goes', 'context Galaxy {\n    invariant a: #stars >= 3\n    invariant b: #stars >= 3\n    invariant c: #stars >= 5\n}',
            ['2:5 This follows from the invariant c in line 4.', '3:5 This follows from the invariant c in line 4.']],
        ['nothing at all', 'invariant: all p: Planet | p = p', ['1:1 This is true whatever a state says.']],
        ['a condition that nothing satisfies', 'context Planet { invariant: Terrestrial(self) and GasGiant(self) implies mass > 3 }',
            ['1:18 This says nothing, since nothing can satisfy its condition. The disjoint set planetTypes excludes it.']],
        ['a number of instances', 'invariant a: #Star.instances > 4\ninvariant b: some Star.instances', ['2:1 This follows from the invariant a in line 1.']]
    ])('follows from %s', async (_, axioms, expected) => expect(await found(axioms)).toEqual(expected));

    test.each([
        'context Galaxy { invariant: #stars >= 3 }',
        'context System { invariant: #planets > 1 }',
        'context Planet { invariant: acyclic neighbor }',
        'context Planet { invariant: GasGiant(self) implies some inner }',
        // A conjecture says what should follow, and constrains nothing from which something could.
        'context Galaxy { conjecture: #stars >= 1 }',
        'context Galaxy { conjecture: #stars >= 3\n invariant: #stars >= 3 }',
        // What a calculation or a second individual would show stays unsaid.
        'context Planet { invariant: mass > 5\n invariant: mass > 3 }',
        'invariant: all p, q: Planet | p != q implies p.mass != q.mass\ninvariant: all q, p: Planet | p != q implies p.mass != q.mass'
    ])('says nothing of %s', async axioms => expect(await found(axioms)).toEqual([]));

    test('what is wrong with a type without instances is not that something follows for it', async () => {
        const axioms = 'context Galaxy {\n    invariant few: #stars < 2\n    invariant old: age > 10 and age > 20\n    invariant many: #stars < 9\n}';
        const { warnings, hints } = await checkAxioms({ ontology: planets, axioms });
        expect(warnings?.map(w => w.code)).toEqual(['type-always-empty']);
        expect(hints?.filter(h => h.code === 'invariant-redundant') ?? []).toEqual([]);
    });

    test('nor is anything said where the axioms contradict each other', async () => {
        const { hints = [] } = await checkAxioms({ ontology: planets, axioms: 'invariant a: some Star.instances\ninvariant b: no Star.instances\ninvariant c: some Planet.instances' });
        expect(hints.filter(h => h.code === 'invariant-redundant')).toEqual([]);
    });

    test('says it once where a test in it is always true', async () => {
        const codes = async (axioms: string) => (await hintsOf(axioms)).map(h => h.code);
        expect(await codes('context Galaxy { invariant: some stars }')).toEqual(['invariant-redundant']);
        expect(await codes('context Galaxy { invariant: one name }')).toEqual(['invariant-redundant']);
        expect(await codes('invariant: all g: Galaxy | some g.stars')).toEqual(['invariant-redundant']);
        // The rest of this one is needed.
        expect(await codes('context Galaxy { invariant: some stars and age > 3 }')).toEqual(['presence-test-redundant']);
    });

    test('keeps the list that closes a categorization', async () => {
        const ontology = 'ontology zoo\nkind Animal\ntype Species\n@instantiation relation Animal [*] -- [1] Species\nsubkind Cat specializes Animal\nsubkind Dog specializes Animal\ndisjoint complete genset species { general Animal categorizer Species specifics Cat, Dog }';
        const closing = 'Species.instances = {Cat, Dog}';
        expect(await found(`invariant: ${closing}\ninvariant: ${closing}`, ontology)).toEqual([]);
        expect(await found(`invariant: ${closing}\ninvariant: #Animal.instances < 3\ninvariant: #Animal.instances < 5`, ontology)).toEqual(['3:1 This follows from the invariant "#Animal.instances < 3" in line 2.']);
    });

    test('offers a conjecture and the removal, and applies neither by itself', async () => {
        const axioms = 'context Galaxy {\n    // Also for a small one.\n    invariant enough: #stars >= 1\n    invariant: age > 3\n    invariant: unique name\n}';
        const [{ repairs }] = (await hintsOf(axioms)).filter(h => h.code === 'invariant-redundant');
        const applied = ({ edits: [{ range: { start, end }, newText }, ...others] }: Repair) => {
            expect(others).toEqual([]);
            const lines = axioms.split('\n'), at = ({ line, character }: typeof start) => lines.slice(0, line).join('\n').length + (line ? 1 : 0) + character;
            return axioms.slice(0, at(start)) + newText + axioms.slice(at(end));
        };
        expect(repairs!.map(r => [r.title, r.batchSafe, applied(r)])).toEqual([
            ['Turn into a conjecture, which is tested and constrains nothing', false, axioms.replace('invariant enough', 'conjecture enough')],
            ['Remove the invariant', false, axioms.replace('    invariant enough: #stars >= 1\n', '')]
        ]);
    });

    test('whoever asks a prover is told which ones were reported', async () => {
        const { theory } = await resolveAxioms({ ontology: planets, axioms: 'context Galaxy {\n    invariant: #stars >= 1\n    invariant: age > 3\n    invariant: age > 2\n}' });
        expect(theory!.redundant!.map(({ line, column }) => [line, column])).toEqual([[2, 5]]);
    });
});

/** The same sequence each time. */
function random(seed: number): (below: number) => number {
    let state = seed;
    return below => (state = (state * 1103515245 + 12345) % 2147483648) % below;
}

describe('compared with every state of one individual', () => {
    const types = ['A', 'B', 'C', 'D'], ontology = `ontology letters\nkind Thing { n: number [0..3] }\n${types.map(t => `subkind ${t} specializes Thing`).join('\n')}\ndisjoint genset ab { general Thing specifics A, B }`;
    const formula = (pick: (below: number) => number, depth: number): string => {
        const operand = () => formula(pick, depth - 1);
        switch (depth ? pick(6) : 0) {
            case 1: return `(${operand()} and ${operand()})`;
            case 2: return `(${operand()} or ${operand()})`;
            case 3: return `(${operand()} implies ${operand()})`;
            case 4: return `(${operand()} iff ${operand()})`;
            case 5: return `not ${operand()}`;
            default: return pick(3) ? `${types[pick(4)]}(self)` : `#n ${['<', '>=', '=', '!='][pick(4)]} ${1 + pick(3)}`;
        }
    };
    const states = [[]].concat(Array.from({ length: 16 }, (_, i) => types.filter((_, bit) => i >> bit & 1)) as never).flatMap((set: string[], i) => i ? [0, 1, 2, 3].map(count =>
        `individual x instanceOf ${['Thing', ...set].join(', ')} { n = {${[1, 2, 3].slice(0, count).join(', ')}} }`) : ['']);

    test.each([1, 2, 3, 4, 5, 6, 7, 8])('an invariant is reported if and only if no such state breaks it alone: %i', async seed => {
        const pick = random(seed * 104729), written = [1, 2, 1, 2].map((depth, i) => [`i${i}`, formula(pick, depth)]), axioms = `context Thing {\n${written.map(([name, f]) => `    invariant ${name}: ${f}`).join('\n')}\n}`;
        const { warnings = [], hints = [] } = await checkAxioms({ ontology, axioms });
        const reported = hints.filter(h => h.code === 'invariant-redundant').map(h => written[h.line - 2][0]);
        const broken = await Promise.all(states.map(async state => {
            const { diagnostics } = await evaluateState({ ontology, axioms, state: `state One of letters { ${state} }` });
            return diagnostics.some(d => d.source !== 'axioms' && !d.source.startsWith('axioms')) ? undefined : new Set(diagnostics.map(d => written[d.line - 2][0]));
        }));
        // Those that go are found from the last on, each compared with what still stays.
        const gone = new Set<string>();
        for (const [name] of [...written].reverse()) if (!broken.some(all => all?.has(name) && [...all].every(other => other === name || gone.has(other)))) gone.add(name);
        const isImpossible = warnings.some(w => w.message.startsWith('Thing ') || w.message.includes(' Thing '));
        expect(reported.sort(), axioms).toEqual(isImpossible ? [] : [...gone].sort());
    });
});

test.skipIf(spawnSync('vampire', ['--version']).status !== 0)('a prover agrees', async () => {
    for (const [axioms, query] of [['', 'all g: Galaxy | #g.stars >= 1'], ['', 'all p: Planet | GasGiant(p) or Terrestrial(p)'], ['invariant: #Star.instances > 4', 'some Star.instances'],
        ['context Planet { invariant: GasGiant(self) implies one inner\n invariant: one inner implies mass > 3 }', 'all j: HotJupiter | j.mass > 3']]) {
        const { theory } = await resolveAxioms({ ontology: planets, axioms: axioms || 'invariant: all p: Planet | p = p', queries: [query] });
        const { stdout } = spawnSync('vampire', ['--mode', 'casc', '-t', '5'], { input: translate(theory!, 'tptp', 'astronomy.p', 'astronomy').text, encoding: 'utf8' });
        expect(/SZS status Theorem/.test(stdout), query).toBe(true);
    }
});
