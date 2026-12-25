import { tokenize } from './parse.js';
import type { Location, Name, Observer, Written } from './syntax.js';

export interface Place { source: string; line: number; column: number }

/** A name in a document, with the places that declare it. A built-in one has none. */
export interface NamedPlace extends Place { text: string; targets: Place[] }

const place = ({ source, line, column }: Place): Place => ({ source, line, column });
const key = ({ source, line, column }: Place) => [line, column, source].join(' ');

/** A key such as `registry.Company` or `Powertrain.electric` ends with the name itself. */
const simple = (name: string) => name.slice(Math.max(name.lastIndexOf('.'), name.lastIndexOf(':')) + 1);

/** What each name in some documents refers to, as a static check finds out. */
export class Names {
    private readonly found = new Map<string, NamedPlace>();
    private readonly tokens = new Map<string, Name>();
    private readonly sources = new Set<string>();

    constructor(documents: Iterable<readonly [source: string, text: string]>, private readonly qualifiers: ReadonlyMap<string, Location>) {
        for (const [source, text] of documents) {
            this.sources.add(source);
            for (const token of tokenize(source, text)) this.tokens.set(key(token), token);
        }
    }

    readonly add: NonNullable<Observer['resolved']> = (at, name, targets, owner) => {
        // Imported axioms are read under the names of their own ontology.
        if (!this.sources.has(at.source)) return;
        const token = this.tokens.get(key(at));
        const { qualifier, parts }: Written = at.written ?? { qualifier: [], parts: token ? [token] : [] };
        const last = parts.at(-1);
        // A generated expression keeps the place of what it was generated from.
        if (last?.text !== simple(name)) return;
        this.record(last, targets);
        if (owner && parts.length > 1) this.record(parts[0], [owner]);
        const text = qualifier.map(q => q.text).join('.'), declared = this.qualifiers.get(text);
        if (declared) this.record({ ...qualifier[0], text }, [declared]);
    };

    private record(name: Name, targets: Location[]): void {
        const known = this.found.get(key(name))?.targets ?? [];
        // A `let` begins before its name.
        const further = targets.map(t => place(t.written?.parts.at(-1) ?? t)).filter(t => !known.some(k => key(k) === key(t)));
        this.found.set(key(name), { ...place(name), text: name.text, targets: [...known, ...further] });
    }

    get all(): NamedPlace[] { return [...this.found.values()]; }
}
