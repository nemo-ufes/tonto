import { describe, expect, test } from 'vitest';
import { Line, Turns } from '../src/turns.js';

const soon = () => new Promise<void>(resolve => setImmediate(resolve));

/** Questions that end when the test says so, with the order in which they began. */
function questions() {
    const begun: string[] = [], ends = new Map<string, () => void>();
    return {
        begun,
        ask: (line: Line, name: string) => line.take(async () => { begun.push(name); await new Promise<void>(resolve => ends.set(name, resolve)); return name; }),
        end: async (name: string) => { ends.get(name)!(); await soon(); }
    };
}

describe('the turns to ask a prover', () => {
    test('go to whoever has the fewest questions under way', async () => {
        const turns = new Turns(2), { begun, ask, end } = questions(), [many, one, other] = [1, 2, 3].map(() => new Line(turns));
        const all = [...['a1', 'a2', 'a3', 'a4'].map(name => ask(many, name)), ask(one, 'b1'), ask(other, 'c1')];
        await soon();
        expect(begun).toEqual(['a1', 'a2']);
        await end('a1');
        await end('a2');
        // Those that came later with a single question do not wait for all that came before.
        expect(begun).toEqual(['a1', 'a2', 'b1', 'c1']);
        await end('b1');
        await end('c1');
        expect(begun).toEqual(['a1', 'a2', 'b1', 'c1', 'a3', 'a4']);
        await end('a3');
        await end('a4');
        expect(await Promise.all(all)).toEqual(['a1', 'a2', 'a3', 'a4', 'b1', 'c1']);
    });

    test('are over with an error too', async () => {
        const line = new Line(new Turns(1));
        await expect(line.take(async () => { throw new Error('wrong'); })).rejects.toThrow('wrong');
        expect(await line.take(async () => 'next')).toBe('next');
    });

    test('say when others have all of them, and keep the time in which they do out of the count', async () => {
        const turns = new Turns(1), { ask, end } = questions(), told: boolean[] = [], first = new Line(turns), second = new Line(turns, undefined, isWaiting => told.push(isWaiting));
        const all = [ask(first, 'a'), ask(second, 'b'), ask(second, 'c')], before = second.now();
        expect(told).toEqual([true]);
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(second.now()).toBe(before);
        await end('a');
        expect(told).toEqual([true, false]);
        expect(second.now() - before).toBeLessThan(25);
        // One of its own questions waits for the other, and that is no wait for others.
        await end('b');
        await end('c');
        expect(told).toEqual([true, false]);
        await Promise.all(all);
    });

    test('go to both lines of an asker, who has no more of them for that and waits only for others', async () => {
        const turns = new Turns(2), { begun, ask, end } = questions(), told: boolean[] = [], first = new Line(turns, undefined, isWaiting => told.push(isWaiting)), beside = first.beside(), other = new Line(turns);
        const all = [...['a1', 'a2', 'a3'].map(name => ask(first, name)), ask(beside, 'b1'), ask(beside, 'b2'), ask(other, 'c1')], before = beside.now();
        await new Promise(resolve => setTimeout(resolve, 30));
        // Its own questions have every turn, so nobody is told that it waits, but this line has lost no time.
        expect(beside.now()).toBe(before);
        await end('a1');
        await end('a2');
        expect([begun, told]).toEqual([['a1', 'a2', 'c1', 'b1'], []]);
        await end('b1');
        expect(begun.slice(4)).toEqual(['a3']);
        await end('a3');
        await end('b2');
        await end('c1');
        await Promise.all(all);
        const more = [ask(other, 'c2'), ask(other, 'c3'), ask(beside, 'b3')];
        await soon();
        expect(told).toEqual([true]);
        await end('c2');
        expect(told).toEqual([true, false]);
        await end('c3');
        await end('b3');
        await Promise.all(more);
    });

    test('are not needed by those that were stopped, who leave the others in peace', async () => {
        const turns = new Turns(1), { begun, ask, end } = questions(), stop = new AbortController(), told: boolean[] = [];
        const [first, stopped, third] = [new Line(turns), new Line(turns, stop.signal, isWaiting => told.push(isWaiting)), new Line(turns)];
        const all = [ask(first, 'a'), stopped.take(async () => stop.signal.aborted), ask(third, 'c')];
        await soon();
        stop.abort();
        // Whoever asks finds out at once, although there is no turn.
        expect(await all[1]).toBe(true);
        expect(await stopped.take(async () => 'later')).toBe('later');
        expect([told, begun]).toEqual([[true, false], ['a']]);
        await end('a');
        expect(begun).toEqual(['a', 'c']);
        await end('c');
        await Promise.all(all);
    });
});
