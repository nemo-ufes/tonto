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

function formula(pick: (below: number) => number, depth: number, calculates: boolean): Meant {
    const type = 'ABC'[pick(3)], size = pick(3), after = (world: World, x: Thing) => x.next === undefined ? undefined : world[x.next];
    const beyond = (world: World, x: Thing) => {
        const found = new Set<Thing>();
        for (let next = after(world, x); next && !found.has(next); next = after(world, next)) found.add(next);
        return found;
    };
    const atoms: (() => Meant)[] = [
        () => ({ text: `${type}(self)`, holds: (_, x) => x.types.has(type) }),
        () => ({ text: 'some next', holds: (_, x) => x.next !== undefined }),
        () => ({ text: `size > ${size}`, holds: (_, x) => x.size > size }),
        () => ({ text: `size = ${size}`, holds: (_, x) => x.size === size }),
        () => ({ text: `(some next and next.size <= size)`, holds: (w, x) => !!after(w, x) && after(w, x)!.size <= x.size }),
        () => ({ text: `next subsets ${type}.instances`, holds: (w, x) => !after(w, x) || after(w, x)!.types.has(type) }),
        () => ({ text: `#${type}.instances < 2`, holds: w => w.filter(x => x.types.has(type)).length < 2 }),
        () => ({ text: `(all y: ${type} | y.size >= size)`, holds: (w, x) => w.every(y => !y.types.has(type) || y.size >= x.size) }),
        () => ({ text: 'not (self in next+)', holds: (w, x) => !beyond(w, x).has(x) }),
        () => ({ text: '(all y in next+ | y.size > size)', holds: (w, x) => [...beyond(w, x)].every(y => y.size > x.size) }),
        () => ({ text: `next+ subsets ${type}.instances`, holds: (w, x) => [...beyond(w, x)].every(y => y.types.has(type)) }),
        ...calculates ? [
            () => ({ text: `size + size > ${size}`, holds: (_: World, x: Thing) => x.size * 2 > size }),
            () => ({ text: `(all y in next | y.size = size + 1)`, holds: (w: World, x: Thing) => !after(w, x) || after(w, x)!.size === x.size + 1 }),
            () => ({ text: `size * ${size} <= 3 - size`, holds: (_: World, x: Thing) => x.size * size <= 3 - x.size })
        ] : []
    ];
    if (!depth || pick(4) === 0) return atoms[pick(atoms.length)]();
    const [a, b] = [formula(pick, depth - 1, calculates), formula(pick, depth - 1, calculates)];
    return ([
        () => ({ text: `(${a.text} and ${b.text})`, holds: (w, x) => a.holds(w, x) && b.holds(w, x) }),
        () => ({ text: `(${a.text} or ${b.text})`, holds: (w, x) => a.holds(w, x) || b.holds(w, x) }),
        () => ({ text: `(${a.text} implies (${b.text}))`, holds: (w, x) => !a.holds(w, x) || b.holds(w, x) }),
        () => ({ text: `not (${a.text})`, holds: (w, x) => !a.holds(w, x) })
    ] as (() => Meant)[])[pick(4)]();
}

/** Whether one world of up to so many things makes a claim false, and whether one makes it true. */
interface Claimed { name: string; isFalse: (size: number) => boolean; isTrue: (size: number) => boolean }

/**
 * Two axioms and some conjectures about every thing. In every third example they can calculate.
 * An independence claim is about every thing, or that there is one like that. As the empty world always shows one
 * side of it, half of the examples exclude that world.
 */
export function example(seed: number): { axioms: string; claims: Claimed[]; open: Claimed } {
    const pick = random(seed), one = () => formula(pick, 2, seed % 3 === 2), given = [one(), one()], claims = [one(), one(), one()], left = one();
    const isInhabited = seed % 4 > 1, isAboutAll = seed % 2 === 0;
    const admits = (size: number, is: (world: World) => boolean) => Array.from({ length: size + 1 }, (_, count) => count).some(count =>
        (count || !isInhabited) && [...worlds(count)].some(w => w.every(x => given.every(f => f.holds(w, x))) && is(w)));
    const claimed = (name: string, holds: (world: World) => boolean): Claimed => ({ name, isFalse: size => admits(size, w => !holds(w)), isTrue: size => admits(size, holds) });
    const about = left.text.replace(/(?<![\w.])(self|size|next)\b/g, (_, word: string) => word === 'self' ? 'x' : `x.${word}`);
    return {
        axioms: ['axioms rules of letters', 'context Thing {', ...given.map(f => `    invariant: ${f.text}`), ...claims.map((f, i) => `    conjecture c${i}: ${f.text}`), ...isAboutAll ? [`    independence open: ${left.text}`] : [], '}',
            ...isAboutAll ? [] : [`independence open: some x: Thing | ${about}`], ...isInhabited ? ['invariant: some Thing.instances'] : []].join('\n'),
        claims: claims.map((claim, i) => claimed(`Thing.c${i}`, w => w.every(x => claim.holds(w, x)))),
        open: isAboutAll ? claimed('Thing.open', w => w.every(x => left.holds(w, x))) : claimed('open', w => w.some(x => left.holds(w, x)))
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
