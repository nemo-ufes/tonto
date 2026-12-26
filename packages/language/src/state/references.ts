import { tokenize } from './parse.js';
import { slips } from './repairs.js';
import type { Schema } from './schema.js';
import { quoted, type Definition, type Location } from './syntax.js';
import { ownerOf } from '../publication/workspace.js';

/** An invariant, a conjecture or an attribute that is declared `unique`, as a state can refer to it. An independence claim is told apart by a list of its own. */
export interface Statement {
    readonly at: Location;
    /** What a state is told that violates it or refutes it. */
    readonly code: 'invariant-violated' | 'conjecture-refuted' | 'unique-violated';
    readonly isConjecture: boolean;
    readonly name?: string;
    /** What it says, as its author wrote it, and where that begins. */
    readonly text: string;
    readonly from: Location;
    /** Its class. For one without a name that belongs to none, the imported ontology that states it. */
    readonly place?: string;
    /** What the names of an imported ontology begin with. */
    readonly prefix?: string;
}

/** Two texts say the same if only their layout, their comments or the kind of their quotation marks differ. */
const keyOf = (text: string) => tokenize('', text).map(t => /^'[^"]*'$/.test(t.text) ? `"${t.text.slice(1, -1)}"` : t.text).join('\n');

const isSame = (a: Location, b: Location) => a.source === b.source && a.line === b.line && a.column === b.column;

const full = ({ place, name }: Statement) => place ? `${place}.${name}` : name!;
/** The class can be left out, and the qualifier of an imported ontology cannot. */
const short = ({ place = '', name }: Statement) => /^(.*(\.|::))?/.exec(place)![0] + name;
/** What only an imported ontology imports has no name here. */
const isForeign = (name = '') => name.includes('::');

/** Those of the ontology itself come before those of an import, and what no class is given for is first looked for outside of any. */
const distance = ({ prefix, place }: Statement) => prefix ? isForeign(prefix) ? 3 : 2 : place ? 1 : 0;

/** How a state refers to what the axioms say: by its name or, if it has none, by its text (docs/instances-extension.md, section 5.1). */
export class References {
    readonly all: readonly Statement[];
    private readonly keys = new Map<Statement, string>();

    constructor(conditions: readonly Definition[], declared: readonly Statement[] = []) {
        this.all = [
            ...conditions.flatMap(({ at, kind, owner, name, unnamed, written, prefix }): Statement[] => written ? [{ at, code: kind === 'conjecture' ? 'conjecture-refuted' : 'invariant-violated',
                isConjecture: kind === 'conjecture', name: unnamed ? undefined : name,
                text: written.text, from: written.at, place: owner ?? (unnamed ? prefix?.replace(/(\.|::)$/, '') : undefined), prefix }] : []),
            ...declared
        ];
    }

    static of(schema: Schema): References {
        return new References([...schema.invariants, ...schema.conjectures], References.declared(schema));
    }

    /** What the ontology says of its attributes with `unique` reads as the invariant that says the same. */
    static declared({ uniques, vocabulary }: Pick<Schema, 'uniques' | 'vocabulary'>): Statement[] {
        return uniques.map(({ name, owner, declarations: [declaration] }): Statement => {
            const at = vocabulary.location(declaration);
            return { at, code: 'unique-violated', isConjecture: false, text: `unique ${name}`, from: at, place: owner, prefix: vocabulary.prefixOf(ownerOf(declaration)!) || undefined };
        });
    }

    at(place: Location): Statement | undefined { return this.all.find(s => isSame(s.at, place)); }

    private says(statement: Statement, key: string): boolean {
        if (!this.keys.has(statement)) this.keys.set(statement, keyOf(statement.text));
        return this.keys.get(statement) === key;
    }

    /** Every name that a state can write, with the class and without it. */
    get names(): string[] { return this.all.filter(s => s.name && !isForeign(full(s))).flatMap(s => [short(s), full(s)]); }

    /** What has a name, which can be that of several. */
    called(name: string): Statement[] {
        const named = this.all.filter(s => s.name && !isForeign(full(s))), found = named.filter(s => full(s) === name);
        return found.length ? found : named.filter(s => short(s) === name);
    }

    /** What has no name and says this, by the class that it belongs to. More than one class leaves open which is meant. */
    reading(text: string, place?: string): Statement[][] {
        const key = keyOf(text), found = this.all.filter(s => !s.name && (place === undefined || s.place === place) && this.says(s, key));
        const nearest = place === undefined ? Math.min(...found.map(distance)) : undefined, groups = new Map<string, Statement[]>();
        for (const s of found) if (nearest === undefined || distance(s) === nearest) groups.set(s.place ?? '', [...groups.get(s.place ?? '') ?? [], s]);
        return [...groups.values()];
    }

    /** What says this and has a name to refer to it by. */
    named(text: string, place?: string): Statement[] {
        const key = keyOf(text);
        return this.all.filter(s => s.name && !isForeign(full(s)) && (place === undefined || s.place === place) && this.says(s, key));
    }

    /** What a state writes for a statement, with its class if it has to. There is nothing for some of those that an import imports. */
    to(statement: Statement, isFull = false): string | undefined {
        const isEnough = (found: Statement[]) => found.length > 0 && found.includes(statement);
        if (statement.name) {
            const name = short(statement);
            return isForeign(full(statement)) ? undefined : isFull || this.called(name).length > 1 || !isEnough(this.called(name)) ? full(statement) : name;
        }
        const { text, place } = statement, quotation = quoted(text), found = this.reading(text);
        if (!quotation) return undefined;
        if (found.length === 1 && isEnough(found[0]) && !(isFull && place)) return quotation;
        return place && !isForeign(place) ? `${place}.${quotation}` : undefined;
    }

    /** What a text that nothing has could stand for, the most similar first. */
    similar(text: string, place?: string): string[] {
        const plain = (t: string) => keyOf(t).replaceAll('\n', ' ').trim(), written = plain(text), limit = Math.max(2, Math.floor(written.length / 5));
        const found = this.all.filter(s => !s.name).map(s => ({ s, off: slips(plain(s.text), written) + (place === undefined || s.place === place ? 0 : 1) }));
        return [...new Set(found.filter(({ off }) => off <= limit).sort((a, b) => a.off - b.off).flatMap(({ s }) => this.to(s) ?? []))].slice(0, 3);
    }
}
