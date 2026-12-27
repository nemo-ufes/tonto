import { PROOF_SCOPE, PROOF_SEMANTICS } from './proof-scope.js';
import { createHash } from 'node:crypto';
import type { LangiumSharedServices } from 'langium/lsp';
import { URI } from 'langium';
import { ontologyNamed } from './lsp/standalone.js';
import { publicationWorkspace } from './publication/workspace.js';
import type { Source } from './settled-claim.js';
import { evaluateStandaloneState, type StandaloneAnswer } from './standalone-check.js';
import { importedAxioms } from './state/imports.js';
import { linkedVocabulary } from './state/link.js';
import type { Claim, Possibility } from './state/questions.js';
import { rootOf } from './state/selection.js';
import { readable, statesOf, type StateDocument } from './state/states.js';
import type { Location } from './state/syntax.js';
import { collectStandaloneFiles } from './utils/collect.js';
import { pathOf } from './utils/paths.js';

/** Where somebody saved a state. */
export interface SavedState {
    file: string;
    /** Its name and the line on which it begins, even when it is alone in its file. */
    state?: string;
    line?: number;
}

/** A state that somebody saved, as an answer names it. */
export interface SavedAs extends SavedState {
    /** Whether it says nothing of what to expect, so that only its author can tell if it is what was meant. */
    isUntested?: true;
    /** Whether it says that it is meant to refute the conjecture. */
    isExpected?: true;
}

/** A saved state that shows what was asked about. */
export interface Witness {
    readonly saved: SavedAs;
    readonly text: string;
    /** Whether it shows its side of an independence claim only because it has nothing that the claim is about. */
    readonly isVacuous?: boolean;
}

/** What one state shows. */
interface Shown {
    /** One that says which axiom it breaks is meant to, and of any other its author should know. */
    readonly satisfies: 'all' | 'as expected' | 'not all';
    /** The place of the only axiom that it breaks, if it is meant to break that one. */
    readonly breaks?: string;
    readonly isUntested: boolean;
    /** The conjectures that are false in it, by their places, and whether it expects that. */
    readonly refuted: ReadonlyMap<string, boolean>;
    /** What the formula of each independence claim is in it, by the place of the claim. */
    readonly open: ReadonlyMap<string, boolean>;
    /** What each formula that was asked about is in it. */
    readonly answers: ReadonlyMap<string, string>;
}

const placeOf = ({ source, name, at }: StateDocument): SavedState => ({ file: pathOf(source), state: name, line: at.line });

const keyOf = ({ source, line, column }: Location) => `${source} ${line} ${column}`;

/**
 * What the saved states of an ontology show, of which only those count that satisfy its axioms as they are
 * now. A prover would have to find such a state, so whatever one of them shows need not be asked.
 * That none shows something is no answer, since the next one could.
 */
export class Evidence {
    readonly scope = PROOF_SCOPE;
    /** Those that satisfy the axioms. The shortest first, since that is the easiest to read. */
    private readonly states: readonly (StateDocument & Shown)[];
    /** Those that satisfy all of them but one, by the place of that one. */
    private readonly broken: ReadonlyMap<string, SavedState>;
    /** Those that satisfy the axioms, and those that should and do not. */
    readonly used: readonly SavedState[];
    readonly unused: readonly SavedState[];

    constructor(all: readonly (StateDocument & Shown)[], private readonly fileOf: (source: string) => string) {
        const files = (which: Shown['satisfies']) => all.filter(one => one.satisfies === which).map(placeOf), length = (one: StateDocument) => readable(one).trim().length;
        const sorted = [...all].sort((a, b) => length(a) - length(b));
        this.states = sorted.filter(one => one.satisfies === 'all');
        this.broken = new Map(sorted.reverse().flatMap(one => one.breaks === undefined ? [] : [[one.breaks, placeOf(one)]]));
        [this.used, this.unused] = [files('all'), files('not all')];
    }

    /** Whether some state satisfies the axioms, which then do not contradict each other. */
    get isConsistent(): boolean { return this.states.length > 0; }

    /** A state that breaks an invariant and nothing else. If the invariant followed from the rest, there could be none. */
    breaking({ at }: Pick<Claim, 'at'>): SavedState | undefined { return this.broken.get(this.placeOf(at)); }

    private placeOf(at: Location): string { return keyOf({ ...at, source: this.fileOf(at.source) }); }

    /** Whether some state has an instance of a type, or a value of a relation or an attribute. */
    has({ formula }: Possibility): boolean { return this.states.some(({ answers }) => answers.get(formula) === 'true'); }

    /** A state in which a conjecture is false, or one for a side of an independence claim. */
    of({ at, name, isQuery, possible, example }: Claim): Witness | undefined {
        // An example of an axiom should be as small as possible, and differ from another one in one thing only.
        if (possible || example && !example.side) return undefined;
        const side = example?.side, place = this.placeOf(at);
        const shows = ({ open, answers, refuted }: Shown) => side ? open.get(place) === side.isTrue && (!isQuery || answers.get(name) === 'true') : isQuery ? answers.get(name) === 'false' : refuted.has(place);
        const isVacuous = ({ answers }: Shown) => !!side?.premises.some(premise => answers.get(premise) === 'false');
        // The one that is meant as a counterexample says best what its author had in mind.
        const isExpected = ({ refuted }: Shown) => !side && !isQuery && !!refuted.get(place);
        const all = this.states.filter(shows), found = all.find(isExpected) ?? all.find(one => !isVacuous(one)) ?? all.at(0);
        return found && { saved: { ...placeOf(found), ...found.isUntested && { isUntested: true }, ...isExpected(found) && { isExpected: true } }, text: readable(found), ...isVacuous(found) && { isVacuous: true } };
    }
}

/** What an evaluation of a state says that did not change since. An editor asks after each edit, and one state can take a second. */
const known = new WeakMap<LangiumSharedServices, Map<string, Shown>>(), MANY = 500;

export interface Reading {
    /** Takes the lock of the workspace. It is free between two states. */
    exclusive<T>(work: () => Promise<T>): Promise<T>;
    /** How long each state may take, in milliseconds. One that takes longer shows nothing. */
    milliseconds?: number;
    signal?: AbortSignal;
}

/** The states that are of this ontology. The caller holds the lock of the workspace. */
export function savedStatesOf(shared: LangiumSharedServices, { root, theory }: Pick<Source, 'root' | 'theory'>): StateDocument[] {
    const workspace = publicationWorkspace(shared), folder = rootOf(workspace.workspaceRoots.map(path => URI.file(path).toString()), root.uri.toString());
    if (folder === undefined) return [];
    return collectStandaloneFiles([pathOf(folder)]).filter(path => path.endsWith('.state')).map(path => URI.file(path)).map(uri => ({ source: uri.toString(), text: workspace.fileSystem.readFileSync(uri) }))
        .flatMap(statesOf).filter(({ source, ontology, isStandalone }) => isStandalone && ontology === theory.name && ontologyNamed(workspace, theory.name, source).unit?.root === root);
}

/** Evaluate the saved states of an ontology with its axioms, and see what each of them shows of some claims. */
export async function evidenceFor(shared: LangiumSharedServices, source: Source, states: readonly StateDocument[], claims: readonly Claim[], possibilities: readonly Possibility[],
    { exclusive, milliseconds, signal }: Reading): Promise<Evidence> {
    const found: (StateDocument & Shown)[] = [], cache = known.get(shared) ?? new Map<string, Shown>();
    known.set(shared, cache);
    const formulas = possibilities.map(one => one.formula), others = [...new Set(claims.flatMap(({ name, isQuery, independence: open }) => isQuery ? [name] : open ? [...open.whenTrue, ...open.whenFalse].map(one => one.formula) : []))];
    for (const state of states) {
        if (!state.isStandalone) continue;
        signal?.throwIfAborted();
        const shown = await exclusive(async () => {
            const key = createHash('sha256').update(JSON.stringify([PROOF_SCOPE, PROOF_SEMANTICS, textsOf(shared, source), state, formulas, others])).digest('base64url');
            const shown = cache.get(key) ?? await shownBy(shared, source, state, formulas, others, { milliseconds, canceled: () => !!signal?.aborted });
            cache.delete(key);
            if (shown) cache.set(key, shown);
            if (cache.size > MANY) cache.delete(cache.keys().next().value!);
            return shown;
        });
        if (shown) found.push({ ...state, ...shown });
    }
    return new Evidence(found, one => source.theory.documents.get(one)?.file ?? one);
}

/** Whatever an evaluation reads beside the state. */
function textsOf(shared: LangiumSharedServices, { root, axioms, unsaved }: Source): string[][] {
    const workspace = publicationWorkspace(shared), models = workspace.selected([root]).documents.map(d => [d.uri.toString(), d.textDocument.getText()]);
    return [...models, ...[...axioms, ...importedAxioms(linkedVocabulary(workspace, root), unsaved).flatMap(one => one.documents)].map(({ source, text }) => [source, text])];
}

/** What a state shows, or nothing if its evaluation took too long. */
async function shownBy(shared: LangiumSharedServices, { axioms, unsaved }: Source, state: StateDocument, formulas: readonly string[], others: readonly string[],
    budget: Parameters<typeof evaluateStandaloneState>[5]): Promise<Shown | undefined> {
    const evaluate = (queries: readonly string[]) => evaluateStandaloneState(shared, state, [...axioms], queries, unsaved, budget), answers = new Map<string, string>();
    const errors = ({ findings }: StandaloneAnswer) => findings.filter(d => d.severity === 'error'), keep = (queries: readonly string[], found: StandaloneAnswer) => {
        for (const [i, { result }] of found.answers.entries()) answers.set(queries[i], result);
        return found;
    };
    let found = keep([...formulas, ...others], await evaluate([...formulas, ...others]));
    // What somebody asks can make no sense in one state, as a division by zero. That says nothing of the state.
    if (errors(found).some(d => d.source.startsWith('query '))) {
        found = keep(formulas, await evaluate(formulas));
        for (const one of others) keep([one], await evaluate([one]));
    }
    if (found.isIncomplete) return undefined;
    const { expected, independences, refuted, tested } = found, places = new Set(expected.map(keyOf)), isMeant = !errors(found).length && expected.length > 0;
    // What it says of a conjecture is no such expectation, since that is no axiom.
    return {
        satisfies: errors(found).length ? 'not all' : isMeant ? 'as expected' : 'all',
        // Whatever else is wrong, as a multiplicity, is no axiom that could follow from the others.
        ...isMeant && places.size === 1 && expected.every(d => d.code === 'invariant-violated') && { breaks: [...places][0] }, isUntested: !tested, answers,
        refuted: new Map(refuted.map(one => [keyOf(one), !!one.isExpected])), open: new Map(independences.map(one => [keyOf(one), one.holds]))
    };
}
