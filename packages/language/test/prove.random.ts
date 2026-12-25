/** An individual of a small world: its types, its size, and the next one if it has one. */
interface Thing { types: Set<string>; size: number; next?: number }
type World = readonly Thing[];
/** A formula with its meaning, worked out here and not by the code under test. */
interface Meant { text: string; holds: (world: World, self: Thing) => boolean }

export const ontology = `ontology letters axioms rules
kind Thing { size: number }
subkind A specializes Thing
subkind B specializes Thing
subkind C specializes Thing
disjoint genset ab { general Thing specifics A, B }
relation Thing [*] -- precedes -- [0..1] (next) Thing`;

/** The same sequence each time. */
export function random(seed: number): (below: number) => number {
    let state = seed + 1;
    return below => {
        state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0;
        const mixed = Math.imul(state ^ state >>> 13, 0x297a2d39);
        return ((mixed ^ mixed >>> 16) >>> 0) % below;
    };
}

function formula(pick: (below: number) => number, depth: number): Meant {
    const type = 'ABC'[pick(3)], size = pick(3), after = (world: World, x: Thing) => x.next === undefined ? undefined : world[x.next];
    const atoms: (() => Meant)[] = [
        () => ({ text: `${type}(self)`, holds: (_, x) => x.types.has(type) }),
        () => ({ text: 'some next', holds: (_, x) => x.next !== undefined }),
        () => ({ text: `size > ${size}`, holds: (_, x) => x.size > size }),
        () => ({ text: `size = ${size}`, holds: (_, x) => x.size === size }),
        () => ({ text: `(some next and next.size <= size)`, holds: (w, x) => !!after(w, x) && after(w, x)!.size <= x.size }),
        () => ({ text: `next subsets ${type}.instances`, holds: (w, x) => !after(w, x) || after(w, x)!.types.has(type) }),
        () => ({ text: `#${type}.instances < 2`, holds: w => w.filter(x => x.types.has(type)).length < 2 }),
        () => ({ text: `(all y: ${type} | y.size >= size)`, holds: (w, x) => w.every(y => !y.types.has(type) || y.size >= x.size) })
    ];
    if (!depth || pick(4) === 0) return atoms[pick(atoms.length)]();
    const [a, b] = [formula(pick, depth - 1), formula(pick, depth - 1)];
    return ([
        () => ({ text: `(${a.text} and ${b.text})`, holds: (w, x) => a.holds(w, x) && b.holds(w, x) }),
        () => ({ text: `(${a.text} or ${b.text})`, holds: (w, x) => a.holds(w, x) || b.holds(w, x) }),
        () => ({ text: `(${a.text} implies (${b.text}))`, holds: (w, x) => !a.holds(w, x) || b.holds(w, x) }),
        () => ({ text: `not (${a.text})`, holds: (w, x) => !a.holds(w, x) })
    ] as (() => Meant)[])[pick(4)]();
}

/** Two axioms and some claims about every thing. */
export function example(seed: number): { axioms: string; claims: { name: string; isFalse: (size: number) => boolean }[] } {
    const pick = random(seed), given = [formula(pick, 2), formula(pick, 2)], claims = [0, 1, 2].map(() => formula(pick, 2));
    return {
        axioms: `axioms rules of letters\ncontext Thing {\n${given.map(f => `    invariant: ${f.text}`).join('\n')}\n${claims.map((f, i) => `    conjecture c${i}: ${f.text}`).join('\n')}\n}`,
        claims: claims.map((claim, i) => ({
            name: `Thing.c${i}`,
            isFalse: size => [...worlds(size)].some(w => w.every(x => given.every(f => f.holds(w, x))) && w.some(x => !claim.holds(w, x)))
        }))
    };
}

/** Every world with this many things and a size of zero to three for each. */
function* worlds(count: number): Generator<World> {
    const kinds = [[], ['A'], ['B'], ['C'], ['A', 'C'], ['B', 'C']], things: Thing[] = [];
    function* extend(): Generator<World> {
        if (things.length === count) { yield [...things]; return; }
        for (const types of kinds) for (const size of [0, 1, 2, 3]) for (let next = -1; next < count; next++) {
            things.push({ types: new Set(types), size, next: next < 0 ? undefined : next });
            yield* extend();
            things.pop();
        }
    }
    yield* extend();
}
