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
    /** The individuals and types that are involved in a violation, as the evaluator knows them. */
    about?: readonly string[];
    /** What an individual requires that no fact can say, with what to name so that one can. */
    unsaid?: string;
}

interface Failure {
    slot?: Slot;
    about?: readonly string[];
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

export function fail(at: Location, code: string, message: string, { previous, consequent = false, remedy, slot, about }: Failure = {}): never {
    const diagnostic = ({ source, line, column }: Location): StateDiagnostic => ({ source, line, column, code, message });
    const error = new StateError({ ...diagnostic(at), ...remedy ? { remedy } : {}, ...slot ? { slot } : {}, ...about ? { about } : {} }, previous ? [diagnostic(previous)] : []);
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
     * arrive here, with names that are not written at their place. An end
     * that goes by its type has the declaration of that.
     */
    resolved?(at: Location, name: string, targets: Location[], owner?: Location, isByType?: boolean): void;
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
    /** What a quantifier, a comprehension or a sum ranges over. */
    domains?: Domain[];
    parameters?: Parameter[];
    /**
     * The attributes that a value of a datatype gets from the arguments. Without them, its one argument is a text.
     * For `unique` and `acyclic`, the members that they name.
     */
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
    /** A variant can have it only for the sake of another fact, which says so in a message. */
    | { kind: 'membership'; entity: string; type: string; endpoint?: string }
    /** The same of a value, as in `PassingGrade(PointGrade { points = 9 })`. Only the ontology says which value that is. */
    | { kind: 'claim'; value: Datum; type: string }
    | { kind: 'pair'; name: string; left: Ground; right: Ground }
    | { kind: 'slot'; entity: string; member: string; values: Ground[]; exact: boolean; sequence?: boolean }
);

/** What a state leaves out of the one that it starts from: an individual or a type, or what a fact says there. */
export type Removal = { at: Location; kind: 'entity'; entity: string } | Fact;


export interface Input {
    ontology: string;
    /** The name of a state. */
    title?: Location;
    /** The state that this one starts from. */
    base?: Name;
    removals: Removal[];
    /** The individuals and types that it has left out, which nothing in it can name. */
    withdrawn?: ReadonlyMap<string, Location>;
    /** The header of a standalone axiom document, which may be left out. */
    header?: Location;
    /** What Tonto's own parser reads of a state: the headers of its types, at their places. */
    structure: string;
    individuals: Name[];
    /** Those of the individuals that have ceased to exist, as their declaration says. */
    departed: Name[];
    classifiers: Name[];
    definitions: Definition[];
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

type Texts = ReadonlyArray<{ text: string }>;

/** Before one of these a colon belongs to what they introduce, so a word such as `individual` between them is its name. */
const named = ['.', '@', 'all', 'some', 'no', 'one', 'sum', 'min', 'max', 'let', 'invariant', 'conjecture', 'independence'];

/** Whether the individual that a word declares is said to have ceased to exist: `former individual Rosa: Person`. */
export const isFormerAt = (tokens: Texts, i: number): boolean => tokens[i]?.text === 'individual' && tokens[i - 1]?.text === 'former' && tokens[i - 2]?.text !== '.';

/** Whether a word is written where a fact has a value: after its sign, within the braces of a set or as an argument. */
export function isPlaced(tokens: Texts, i: number): boolean {
    let open = i - (isFormerAt(tokens, i) ? 2 : 1);
    if (tokens[open]?.text === '=' || tokens[open]?.text === '(') return true;
    if (tokens[open]?.text !== '{' && tokens[open]?.text !== ',') return false;
    for (let depth = 0; open >= 0; open--) {
        const { text } = tokens[open];
        if (['}', ')', ']'].includes(text)) depth++;
        else if (['{', '(', '['].includes(text) && depth-- === 0) break;
    }
    return tokens[open]?.text === '(' || tokens[open]?.text === '{' && tokens[open - 1]?.text === '=';
}

/** What an individual is declared with at the word `individual`: its names, by their indices, and where the word for its types is. */
export function introduced(tokens: Texts, i: number): { names: number[]; types?: number } | undefined {
    if (tokens[i]?.text !== 'individual' || named.includes(tokens[i - 1]?.text)) return undefined;
    const names: number[] = [], word = (j: number) => tokens[j]?.text ?? '';
    let next = i + 1;
    for (; isName(word(next)) && word(next) !== 'iff'; next += 2) {
        names.push(next);
        if (word(next + 1) !== ',' || !isName(word(next + 2))) { next++; break; }
    }
    const types = word(next) === ':' || names.length && word(next) === 'instanceOf' ? next : undefined;
    // An ontology can have something that is called "individual", which is a value then.
    return types === undefined && (!names.length || isPlaced(tokens, i)) ? undefined : { names, types };
}

/** Where the word is that declares the name at a token as that of an individual. */
export function declares(tokens: Texts, i: number): number | undefined {
    let from = i;
    while (from > 1 && tokens[from - 1].text === ',' && isName(tokens[from - 2].text)) from -= 2;
    return introduced(tokens, from - 1)?.names.includes(i) ? from - 1 : undefined;
}

/** Whether the types of an individual, or of a type in parentheses, follow a token: `Ana: Person` and `RoadBike (: BikeStyle)`, or the same with `instanceOf`. */
export function givesTypes(tokens: Texts, i: number): boolean {
    if (tokens[i - 1]?.text === '.') return false;
    if (tokens[i]?.text === 'instanceOf') return true;
    if (tokens[i]?.text !== ':') return false;
    return tokens[i - 1]?.text === '(' || declaredBy(tokens, i) !== undefined;
}

/** The word `individual` of the declaration whose types follow a token. */
function declaredBy(tokens: Texts, sign: number): number | undefined {
    let from = sign - 1;
    while (from > 0 && tokens[from].text !== 'individual' && isName(tokens[from].text) && tokens[from - 1].text === ',') from -= 2;
    return [from, from - 1].find(at => introduced(tokens, at)?.types === sign);
}

/** Whether only one type can follow a token, since a comma after it begins the next value or fact. */
export function givesOneType(tokens: Texts, sign: number): boolean {
    const keyword = declaredBy(tokens, sign);
    return keyword !== undefined && isPlaced(tokens, keyword);
}

/**
 * What messages and answers call an individual without a name, which is also what the evaluator knows it by. No name
 * has a space in it, and a value begins with that of its datatype.
 */
export const nameless = (type: string, line: number, document: string | undefined, nth: number): string =>
    `the ${nth > 1 ? `${ordinals[nth - 2] ?? `${nth}th`} ` : ''}${type} on line ${line}${document ? ` of ${document}` : ''}`;
const ordinals = ['second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'];
export const isNameless = (entity: string): boolean => /^the \S.* on line \d/.test(entity);

/** An attribute or an end of something: `Ana.age`, or `borrower of the Loan on line 5`. */
export const memberOf = (entity: string, member: string): string => isNameless(entity) ? `${member} of ${entity}` : `${entity}.${member}`;

/** A sentence can begin with what an individual without a name is called. */
export const sentence = (message: string): string => message.replace(/(^|\. )the (?=\S+ (\S+ )?on line \d)/g, '$1The ');

export const comparisons = ['=', '!=', '<', '<=', '>', '>=', 'in', 'subsets', 'disjoint'];
export const operators = [...comparisons, '+', '-', '&', '*', '/'];
/** What a formula can say of the members of a context themselves (member-properties.ts). */
export const memberProperties = ['unique', 'acyclic'];
export const connectives = ['and', 'or', 'implies', 'iff', 'not', 'else'];
export const quantifiers = ['all', 'some', 'no', 'one'];
/** What makes one value of those that an expression has for each combination of some variables. */
export const aggregates = ['sum', 'min', 'max'];
/** The steps that lead from a type or an individual without a declaration. */
export const navigation = ['types', 'instances', 'supertypes', 'subtypes'];
export const isName = (word = '') => identifier.test(word) && ![...operators, ...connectives, ...quantifiers].includes(word);

export function emptyInput(): Input {
    return { ontology: '', structure: '', individuals: [], departed: [], classifiers: [], definitions: [], helpers: [], contexts: [],
        facts: [], removals: [], entries: [], supertypes: [], expectations: [], violations: [], lost: [] };
}
