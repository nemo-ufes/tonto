import type { FiniteModel } from './situation.js';

interface Vertex {
    readonly color: string;
    readonly edges: ReadonlyMap<string, string>;
}

/** The types and facts being explored, without Alloy's unused atoms and generated names. */
export class AlloyProjection {
    readonly key: string;
    private readonly vertices: ReadonlyMap<string, Vertex>;

    constructor({ elements, rows, constants, numbers }: FiniteModel, selected: readonly string[], orders: Iterable<string>) {
        const anchored = new Map([...constants].map(([name, atom]) => [atom, name]));
        for (const [atom, value] of numbers) anchored.set(atom, value);
        // The ordered placeholder values occupy fixed positions relative to the literals.
        for (const order of orders) for (const pair of rows.get(order) ?? []) for (const atom of pair) {
            if (!anchored.has(atom)) anchored.set(atom, atom);
        }
        const atoms = new Map<string, { labels: string[]; edges: Map<string, string[]>; incoming: string[] }>();
        const at = (atom: string) => {
            const found = atoms.get(atom) ?? { labels: [], edges: new Map<string, string[]>(), incoming: [] };
            atoms.set(atom, found);
            return found;
        };
        for (const symbol of selected) {
            for (const atom of elements.get(symbol) ?? []) at(atom).labels.push(symbol);
            for (const [from, to] of rows.get(symbol) ?? []) {
                const { edges } = at(from), labels = edges.get(to) ?? [];
                labels.push(symbol);
                edges.set(to, labels);
                at(to).incoming.push(symbol);
            }
        }
        this.vertices = new Map([...atoms].map(([atom, { labels, edges, incoming }]) => [atom, {
            color: JSON.stringify([anchored.get(atom), labels.sort(), incoming.sort(), [...edges.values()].flat().sort()]),
            edges: new Map([...edges].map(([to, names]) => [to, JSON.stringify(names.sort())]))
        }]));
        this.key = JSON.stringify([...this.vertices.values()].map(v => v.color).sort());
    }

    /** Whether the same facts can be written after consistently renaming their anonymous individuals. */
    agrees(other: AlloyProjection, checkTime: () => void): boolean {
        if (this.key !== other.key) return false;
        const choices = [...this.vertices].map(([name, vertex]) => ({
            name, vertex, candidates: [...other.vertices].filter(([, candidate]) => vertex.color === candidate.color)
        })).sort((a, b) => a.candidates.length - b.candidates.length || b.vertex.edges.size - a.vertex.edges.size);
        const matched = new Map<string, string>(), used = new Set<string>();
        const match = (index: number): boolean => {
            checkTime();
            if (index === choices.length) return true;
            const { name, vertex, candidates } = choices[index];
            for (const [to, candidate] of candidates) {
                if (used.has(to) || vertex.edges.get(name) !== candidate.edges.get(to)) continue;
                if ([...matched].some(([own, its]) => vertex.edges.get(own) !== candidate.edges.get(its) ||
                    this.vertices.get(own)!.edges.get(name) !== other.vertices.get(its)!.edges.get(to))) continue;
                matched.set(name, to);
                used.add(to);
                if (match(index + 1)) return true;
                used.delete(to);
                matched.delete(name);
            }
            return false;
        };
        return match(0);
    }
}
