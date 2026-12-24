import { TontoTerminals } from '../generated/ast.js';

export interface Location { source: string; line: number; column: number }
export interface StateDiagnostic extends Location { code: string; message: string }

export class StateError extends Error {
    constructor(readonly diagnostic: StateDiagnostic, readonly related: StateDiagnostic[] = []) { super(diagnostic.message); }
}

export function fail(at: Location, code: string, message: string, previous?: Location): never {
    const diagnostic = ({ source, line, column }: Location) => ({ source, line, column, code, message });
    throw new StateError(diagnostic(at), previous ? [diagnostic(previous)] : []);
}

export interface Expression {
    at: Location;
    op: string;
    name?: string;
    closure?: '+' | '*';
    args: Expression[];
    /** The namespace that qualified the name. */
    namespace?: string;
    /** What a quantifier or a comprehension ranges over. */
    domains?: Domain[];
    parameters?: Parameter[];
}

export type Name = Location & { text: string };
export interface Parameter { name: Name; type: string }

/** A `let`, which names a value or a formula within its scope. */
export interface Auxiliary {
    at: Location;
    name: string;
    parameters?: Parameter[];
    formula: boolean;
    body: Expression;
}

/** The reusable auxiliaries that an axiom can see, in whatever order they are written. */
export interface Helpers {
    document: Auxiliary[];
    block?: { owner: string; auxiliaries: Auxiliary[] };
}

/** Variables written before one domain share it, as in `a, b in staff`. */
export interface Domain {
    at: Location;
    names: Name[];
    type?: string;
    values?: Expression;
}

export interface Definition {
    at: Location;
    kind: 'type' | 'attribute' | 'invariant' | 'relation';
    owner?: string;
    name: string;
    unnamed?: boolean;
    parameter?: string;
    second?: string;
    participants?: Name[];
    /** The value that an equation gives to an end of the owner. */
    end?: Expression;
    body: Expression;
    helpers?: Helpers;
}

/** `unique a, b`, `disjoint a, b` or `acyclic e` in a context. */
export interface Constraint {
    at: Location;
    owner: string;
    form: string;
    members: Name[];
}

export type Fact = { at: Location } & (
    | { kind: 'membership'; entity: string; type: string }
    | { kind: 'pair'; name: string; left: string; right: string }
    | { kind: 'slot'; entity: string; member: string; values: string[]; exact: boolean; sequence?: boolean }
);

export interface Input {
    ontology: string;
    /** The header of a standalone axiom document, which may be left out. */
    header?: Location;
    /** What Tonto's own parser reads of a state: the headers of its types, at their places. */
    structure: string;
    individuals: Name[];
    classifiers: Name[];
    definitions: Definition[];
    constraints: Constraint[];
    helpers: Helpers[];
    facts: Fact[];
    /** The types that one `instanceOf` lists. */
    entries: Name[][];
}

export const identifier = new RegExp('^' + TontoTerminals.ID.source + '$');

export function emptyInput(): Input {
    return { ontology: '', structure: '', individuals: [], classifiers: [], definitions: [], constraints: [], helpers: [], facts: [], entries: [] };
}
