import { tokenize } from './parse.js';
import type { Location, Name, Observer, Written } from './syntax.js';

export interface Place { source: string; line: number; column: number }

/** A name in a document, with the places that declare it. A built-in one has none. */
export interface NamedPlace extends Place {
    text: string;
    targets: Place[];
    /** Whether it is an axiom without a name, in quotation marks. The names in it are places of their own. */
    isQuotation?: boolean;
    /** Whether it is the name of a type for an end that has none, and so begins in lower case. */
    isByType?: boolean;
}

interface Quotation { text: string; at: Location; from: Location; declared: Location }

const place = ({ source, line, column }: Place): Place => ({ source, line, column });
const key = ({ source, line, column }: Place) => [line, column, source].join(' ');

/** A key such as `registry.Company` or `Powertrain.electric` ends with the name itself. */
const simple = (name: string) => name.slice(Math.max(name.lastIndexOf('.'), name.lastIndexOf(':')) + 1);

/** What each name in some documents refers to, as a static check finds out. */
export class Names {
    private readonly found = new Map<string, NamedPlace>();
    private readonly tokens = new Map<string, Name>();
    private readonly documents = new Map<string, Name[]>();
    private readonly quotations: Quotation[] = [];

    constructor(documents: Iterable<readonly [source: string, text: string]>, private readonly qualifiers: ReadonlyMap<string, Location>) {
        for (const [source, text] of documents) {
            const tokens = tokenize(source, text);
            this.documents.set(source, tokens);
            for (const token of tokens) this.tokens.set(key(token), token);
        }
    }

    readonly add: NonNullable<Observer['resolved']> = (at, name, targets, owner, isByType) => {
        // Imported axioms are read under the names of their own ontology.
        if (!this.documents.has(at.source)) return;
        const token = this.tokens.get(key(at));
        const { qualifier, parts }: Written = at.written ?? { qualifier: [], parts: token ? [token] : [] };
        const last = parts.at(-1);
        // A generated expression keeps the place of what it was generated from.
        if (last?.text !== simple(name)) return;
        this.record(last, targets, isByType);
        if (owner && parts.length > 1) this.record(parts[0], [owner]);
        const text = qualifier.map(q => q.text).join('.'), declared = this.qualifiers.get(text);
        if (declared) this.record({ ...qualifier[0], text }, [declared]);
    };

    readonly quote: NonNullable<Observer['quoted']> = ({ text, at }, from, declared) => void this.quotations.push({ text, at, from, declared });

    private record(name: Name, targets: Location[], isByType = false): void {
        const known = this.found.get(key(name))?.targets ?? [];
        // A `let` begins before its name.
        const further = targets.map(t => place(t.written?.parts.at(-1) ?? t)).filter(t => !known.some(k => key(k) === key(t)));
        this.found.set(key(name), { ...place(name), text: name.text, targets: [...known, ...further], ...isByType && { isByType } });
    }

    get all(): NamedPlace[] { return [...this.found.values(), ...this.quotations.flatMap(q => this.within(q))]; }

    /** A quotation has the words of its axiom, so each name in it means what it means there. */
    private within({ text, at, from, declared }: Quotation): NamedPlace[] {
        const written = this.documents.get(from.source) ?? [], first = written.findIndex(t => key(t) === key(from));
        const names = first < 0 ? [] : tokenize(at.source, text).flatMap(({ line, column }, i): NamedPlace[] => {
            const name = written[first + i] && this.found.get(key(written[first + i]));
            // The text begins after the quotation mark.
            return name ? [{ ...name, source: at.source, line: at.line + line - 1, column: line > 1 ? column : at.column + column }] : [];
        });
        return [{ ...place(at), text: this.tokens.get(key(at))?.text ?? text, targets: [place(declared)], isQuotation: true }, ...names];
    }
}
