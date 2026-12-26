import type { Range } from 'vscode-languageserver';
import { TontoTerminals } from '../generated/ast.js';
import type { Insight } from './insight.js';
import type { Bounds } from './intervals.js';
import type { Page } from './repairs.js';
import type { Slot } from './schema.js';

export interface Location {
    source: string;
    line: number;
    column: number;
    /** The names written here, unless it is a single one that begins here. */
    written?: Written;
}

/** `core.Company.worksFor` has the qualifier `core` and two parts, each of which names something. */
export interface Written { qualifier: Name[]; parts: Name[] }

/** A text to put in place of another one. Lines and characters count from zero, as in an editor. */
export interface Edit { source: string; range: Range; newText: string }

/** One way to remove what a finding reports. Its edits go in together, in whatever files they are. */
export interface Repair {
    title: string;
    /** Whether applying it unread decides nothing (lsp/edit-batch.ts). */
    batchSafe: boolean;
    edits: Edit[];
}

/** What finds a problem knows what would fit. The edits are worked out only for a finding that is reported. */
export type Remedy = (pages: ReadonlyMap<string, Page>) => Repair[];

export interface StateDiagnostic {
    source: string;
    line: number;
    column: number;
    code: string;
    message: string;
    repairs?: Repair[];
    remedy?: Remedy;
    /** What has the multiplicity that is violated. The place is that of an entity, which has others too. */
    slot?: Slot;
}

interface Failure {
    slot?: Slot;
    /** Another place of the same problem. */
    previous?: Location;
    consequent?: boolean;
    remedy?: Remedy;
}

export class StateError extends Error {
    /** It follows from an error reported elsewhere, such as the syntax error of a declaration. */
    consequent = false;

    constructor(readonly diagnostic: StateDiagnostic, readonly related: StateDiagnostic[] = []) { super(diagnostic.message); }
}

export function fail(at: Location, code: string, message: string, { previous, consequent = false, remedy, slot }: Failure = {}): never {
    const diagnostic = ({ source, line, column }: Location): StateDiagnostic => ({ source, line, column, code, message });
    const error = new StateError({ ...diagnostic(at), ...remedy ? { remedy } : {}, ...slot ? { slot } : {} }, previous ? [diagnostic(previous)] : []);
    error.consequent = consequent;
    throw error;
}

/** What an editor asks of a check beyond its first error. */
export interface Observer {
    /** Takes an error, after which the check goes on with the next statement. */
    tolerate?(error: StateError): void;
    /** Names whose declarations cannot be read, so not finding them is no further error. */
    readonly lost?: ReadonlySet<string>;
    /**
     * Each name with the places that declare it, none if it is built in, and
     * the place that declares the part before it. Generated expressions also
     * arrive here, with names that are not written at their place.
     */
    resolved?(at: Location, name: string, targets: Location[], owner?: Location): void;
    /** An axiom that a state quotes, where its text begins, and what declares it. */
    quoted?(quotation: { text: string; at: Location }, from: Location, declared: Location): void;
    /** Takes what is inferred of each expression. */
    readonly insight?: Insight;
}

/** Whether an action ended without an error. A check without an observer stops at the first one. */
export function attempt(observer: Observer | undefined, action: () => void): boolean {
    try {
        action();
        return true;
    } catch (error) {
        if (!(error instanceof StateError) || !observer?.tolerate) throw error;
        if (!error.consequent) observer.tolerate(error);
        return false;
    }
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
    /** The attributes that a value of a datatype gets from the arguments. Without them, its one argument is a text. */
    attributes?: Name[];
}

export type Name = Location & { text: string };
export interface Parameter { name: Name; type: string; typeAt: Location }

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
    /** The label of their document, if an imported ontology brings it along. */
    source?: string;
    document: Auxiliary[];
    block?: { owner: string; auxiliaries: Auxiliary[] };
}

/** Variables written before one domain share it, as in `a, b: staff`. */
export interface Domain {
    at: Location;
    names: Name[];
    type?: string;
    /** Where the type is written, unless the domain is a generated one. */
    typeAt?: Location;
    /** What the name of the type says if there is no such type, until the ontology tells which of the two it is. */
    path?: Expression;
    values?: Expression;
}

/**
 * What has a formula and perhaps a name: what every state has to satisfy, what
 * should follow from the axioms, and what they should leave open.
 */
export type Proposition = 'invariant' | 'conjecture' | 'independence';

/** What a message calls each of them, with its article. */
export const propositions: Readonly<Record<Proposition, string>> = { invariant: 'an invariant', conjecture: 'a conjecture', independence: 'an independence claim' };

export interface Definition {
    at: Location;
    kind: 'type' | 'attribute' | 'relation' | Proposition;
    owner?: string;
    name: string;
    unnamed?: boolean;
    /** The formula of a proposition on one line, as its author wrote it, and where it begins. */
    written?: { text: string; at: Location };
    /** What the names of the imported ontology that states it begin with. */
    prefix?: string;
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
    /** What the names of the imported ontology that states it begin with. */
    prefix?: string;
}

/** A constraint as its author wrote it. */
export const constraintText = ({ form, members }: Pick<Constraint, 'form' | 'members'>) => `${form} ${members.map(m => m.text).join(', ')}`;

/** A text in the quotation marks that it does not have itself. One that has both cannot be quoted. */
export const quoted = (text: string): string | undefined => ['"', "'"].filter(mark => !text.includes(mark)).map(mark => mark + text + mark)[0];

/**
 * What `expect violation of` lists: the name of an invariant or a conjecture,
 * or a quotation, which is the code of a rule or the text of an axiom without
 * a name. A name before a quotation is that of its class, and one with a
 * multiplicity that of the member that has it or of the opposite end.
 */
export interface Violation {
    at: Location;
    name?: string;
    quotation?: { text: string; at: Location };
    multiplicity?: { label: string; bounds?: Bounds; isOpposite: boolean };
}

/** What to say of a `+` or `*` that repeats a step where another operand follows. */
export const attached = (closure: string, step: string) => `"${closure}" is attached to "${step}" and repeats it. ` +
    'If it should join two operands, put a space on each side of it.';

/** A value as a fact writes it, and one of a datatype with its attributes or its text. */
export type Ground = string | Datum;
export interface Datum {
    /** Left out by a simulator, whose values are those of the declared datatype. */
    datatype?: Name;
    text?: string;
    attributes?: { name: Name; values: Ground[]; terms?: Location[]; sequence?: boolean }[];
}

/** Its terms are an entity and a type, the ends of a pair, or an entity, its member and the values. */
export type Fact = { at: Location; terms?: Location[] } & (
    | { kind: 'membership'; entity: string; type: string }
    | { kind: 'pair'; name: string; left: Ground; right: Ground }
    | { kind: 'slot'; entity: string; member: string; values: Ground[]; exact: boolean; sequence?: boolean }
);

export interface Input {
    ontology: string;
    /** The name of a state. */
    title?: Location;
    /** The header of a standalone axiom document, which may be left out. */
    header?: Location;
    /** What Tonto's own parser reads of a state: the headers of its types, at their places. */
    structure: string;
    individuals: Name[];
    classifiers: Name[];
    definitions: Definition[];
    constraints: Constraint[];
    helpers: Helpers[];
    /** The types whose contexts are opened. */
    contexts: Name[];
    facts: Fact[];
    /** The types that one `instanceOf` lists. */
    entries: Name[][];
    /** The supertypes of the types that a state introduces, which Tonto's own parser resolves. */
    supertypes: Name[];
    /** The formulas that a state expects to hold in it. */
    expectations: Definition[];
    /** What a state is meant to violate. */
    violations: Violation[];
    /** What is declared in statements that cannot be read. */
    lost: string[];
    /** For the axioms of an imported ontology, their label, that ontology, and the qualifiers that they can use. */
    imported?: { source: string; unit: string; namespaces: ReadonlySet<string> };
}

export const identifier = new RegExp('^' + TontoTerminals.ID.source + '$');

export interface Token extends Location {
    text: string;
    offset: number;
    /** A `+` or `*` that repeats the step before it. */
    closure?: boolean;
}

/** Whether the types of an individual, or of a type in parentheses, follow a token: `Ana: Person` and `RoadBike (: BikeStyle)`, or the same with `instanceOf`. */
export const givesTypes = (tokens: ReadonlyArray<{ text: string }>, i: number): boolean => tokens[i - 1]?.text !== '.' &&
    (tokens[i]?.text === 'instanceOf' || tokens[i]?.text === ':' && (tokens[i - 1]?.text === '(' || tokens[i - 2]?.text === 'individual' && tokens[i - 3]?.text !== '.'));

export const comparisons = ['=', '!=', '<', '<=', '>', '>=', 'in', 'subsets'];
export const operators = [...comparisons, '+', '-', '&', '*', '/'];
export const constraints = ['unique', 'disjoint', 'acyclic'];
export const connectives = ['and', 'or', 'implies', 'iff', 'not', 'else'];
export const quantifiers = ['all', 'some', 'no', 'one'];
/** The steps that lead from a type or an individual without a declaration. */
export const navigation = ['types', 'instances', 'supertypes', 'subtypes'];
export const isName = (word = '') => identifier.test(word) && ![...operators, ...connectives, ...quantifiers].includes(word);

export function emptyInput(): Input {
    return { ontology: '', structure: '', individuals: [], classifiers: [], definitions: [], constraints: [], helpers: [], contexts: [],
        facts: [], entries: [], supertypes: [], expectations: [], violations: [], lost: [] };
}
