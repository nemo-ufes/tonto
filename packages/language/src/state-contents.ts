import type { LangiumSharedServices } from 'langium/lsp';
import { URI } from 'langium';
import { documentationAbove } from './documentation/doc-comment.js';
import { publicationWorkspace } from './publication/workspace.js';
import { endOf, evaluateStandaloneState, type StandaloneAnswer, type StandaloneFinding } from './standalone-check.js';
import type { AxiomDocument, Refuted, Settled, Settling } from './state/evaluate.js';
import { VIOLATIONS } from './state/expectations.js';
import type { Unsaved } from './state/imports.js';
import { mostSpecific } from './state/insight.js';
import type { Slot } from './state/schema.js';
import { problemsFor, readSelections, rootOf, selectionFor } from './state/selection.js';
import { statesOf, type StateDocument } from './state/states.js';
import { isNameless, type Location } from './state/syntax.js';
import type { EvaluationBudget } from './state/work.js';
import { getDirectGeneralizations } from './utils/generalizations.js';
import { possibleNaturesOf } from './utils/nature-reasoning.js';

/** A place in a document, by its URI. Lines and columns count from one. */
export interface StatePlace { source: string; line: number; column: number }

/** A class with the place of its declaration. */
export interface StateTypeReference { name: string; at: StatePlace }

/**
 * - `satisfies`: nothing is wrong, and the state lists no violation.
 * - `violates-as-expected`: whatever it lists after `expect violation of` occurs, and nothing else is wrong. With an
 *   entry in `expected` it breaks an axiom, a multiplicity or a rule on purpose. If all that it lists are conjectures,
 *   which are in `refuted` with `isExpected`, the state is valid and a counterexample to them.
 * - `fails`: it was evaluated, and it violates something unexpectedly or does not give what it expects.
 * - `unchecked`: there is no verdict, since a document cannot be read or time was up.
 */
export type StateStatus = 'satisfies' | 'fails' | 'violates-as-expected' | 'unchecked';

export interface StateFinding extends StandaloneFinding {
    /** The ids of the individuals and types that it concerns, where the check knows them. */
    about?: readonly string[];
}

export interface StateValue {
    attribute: string;
    /** Where the attribute is declared, for the types at hand. A type can declare an inherited attribute again, and then it is there. */
    declaration: StatePlace;
    /** Each as an author writes it, in the order of the attribute if it has one. */
    values: string[];
    /** Whether a fact gives a value, even if a definition does so too. */
    isStated: boolean;
}

export interface StateIndividual {
    /** Unique within the state, and the same in a state that starts from this one. It is not meant to be read. */
    id: string;
    /** Absent if the author gave none. */
    name?: string;
    at: StatePlace;
    /** The most specific classes, and the most specific ones among those that are stated if definitions add others. */
    types: (StateTypeReference & { isStated: boolean })[];
    /** What its classes allow together. Empty if they restrict nothing. */
    natures: string[];
    values: StateValue[];
    /** A value for an attribute marked `@end` says that it no longer exists. The types are what it was, and it is an instance of none of them. */
    hasCeased?: true;
}

export interface StateType {
    id: string;
    name: string;
    at: StatePlace;
    /** Whether the state declares it. If not, it is a type of an ontology that something here refers to. */
    isIntroduced: boolean;
    stereotype: string;
    /** What its instances can be. Empty if nothing restricts that. */
    natures: string[];
    instanceOf: StateTypeReference[];
    specializes: StateTypeReference[];
    values: StateValue[];
}

export interface StateLink {
    /**
     * Where the relation is declared: at its name or, without one, where the declaration begins. Of two declarations of
     * which one is `inverseOf` the other, this is always the same one, and the direction is that of this one.
     */
    relation: StatePlace;
    /** The name of the relation itself, not that of an end. */
    name?: string;
    /** The id at the end that the declaration has first. */
    source: string;
    target: string;
    /** The ends that hold a value of a datatype or an enumeration, written as such, in place of the id of an individual or a type. */
    valueAt?: ('source' | 'target')[];
    /** Whether a fact gives this pair, even if a definition does so too. */
    isStated: boolean;
    /** The fact that states it. */
    at?: StatePlace;
}

/** One state of a file, evaluated. */
export interface StateContents {
    /** Absent if its header cannot be read. */
    name?: string;
    at: StatePlace;
    /** What its `///` lines say. */
    documentation?: string;
    ontology?: string;
    /** The state that it starts from. */
    base?: string;
    status: StateStatus;
    findings: StateFinding[];
    /** The violations of axioms, multiplicities and rules that the state expects and that occur. */
    expected: StateFinding[];
    /** The conjectures that are false in it. */
    refuted: Refuted[];
    individuals: StateIndividual[];
    /** The types that the state introduces, and each other one that has a value, is linked or is what a finding is about. */
    types: StateType[];
    /** Without instantiation, which is in the `types` of individuals and the `instanceOf` of types. */
    links: StateLink[];
    /** Whether everything that follows from the facts is here. If not, these are the facts alone, as far as they can be read. */
    isComplete: boolean;
}

export interface StateContentsRequest {
    /** Only the state of this name. */
    state?: string;
    /** What an editor holds of the documents of axioms, by their URIs, in place of what is on disk. */
    unsaved?: Unsaved;
    /** What each of the states may take. */
    budget?: EvaluationBudget;
}

/**
 * Evaluates the states of a file and says what is in each of them, in their order. Each is read on its own, so a
 * mistake in one leaves the others as they are. The axioms are those that the header of its ontology lists, with those
 * of its imports. The ontologies are read from the workspace, which nothing here changes. The caller holds its read
 * lock. A mistake in a document is a finding, and nothing is thrown for it.
 */
export async function stateContents(shared: LangiumSharedServices, document: AxiomDocument, { state: wanted, unsaved = new Map(), budget }: StateContentsRequest = {}): Promise<StateContents[]> {
    const workspace = publicationWorkspace(shared), selections = readSelections(workspace, unsaved), root = rootOf(selections.roots, document.source);
    const read = (source: string) => ({ source, text: unsaved.get(source) ?? workspace.fileSystem.readFileSync(URI.parse(source)) });
    const found: StateContents[] = [];
    for (const state of statesOf(document)) {
        if (wanted !== undefined && state.name !== wanted) continue;
        const axioms = selectionFor(selections, document.source, state.ontology)?.files.map(read) ?? [], settling: Settling = {};
        const answer = await evaluateStandaloneState(shared, state, axioms, [], unsaved, budget, settling);
        // With a listed file missing, a state that breaks its axioms would pass for valid.
        const missing = problemsFor(selections, root, state.ontology).map(({ source, line, column, code, message }): StateFinding => {
            const d = { source, line, column, code, message };
            return { ...d, severity: 'error', ...endOf(d, shared.workspace.LangiumDocuments.getDocument(URI.parse(source))?.textDocument.getText()) };
        });
        found.push(evaluatedStateContents(document, state, { ...answer, findings: [...missing, ...answer.findings] }, settling.settled, missing.length > 0));
    }
    return found;
}

/** What a state expects and does not give. Everything else that is no violation keeps a document from being read. */
const UNMET: ReadonlySet<string> = new Set(['expectation-failed', 'expected-violation-absent', 'expectation-not-tested']);

function statusOf({ findings, expected, refuted, isIncomplete }: StandaloneAnswer): StateStatus {
    const errors = findings.filter(d => d.severity === 'error');
    if (isIncomplete || errors.some(d => !VIOLATIONS.has(d.code) && !UNMET.has(d.code))) return 'unchecked';
    if (errors.length) return 'fails';
    return expected.length || refuted.some(one => one.isExpected) ? 'violates-as-expected' : 'satisfies';
}

/** Read the same population that was checked, including the consequences of the axioms used for that check. */
export function evaluatedStateContents({ text }: AxiomDocument, state: StateDocument, answer: StandaloneAnswer, settled: Settled | undefined, isPartial = false): StateContents {
    const { name, at: { source, line, column }, ontology, base } = state, documentation = documentationAbove(text, line);
    const description = settled && new Description(settled), known = <T extends { about?: readonly string[] }>({ about = [], ...one }: T) => {
        const ids = [...new Set(about)].filter(id => description?.has(id));
        return { ...one, ...ids.length && { about: ids } } as T;
    };
    const [findings, expected, refuted] = [answer.findings.map(known), answer.expected.map(known), answer.refuted.map(known)];
    const links = description?.links() ?? [], mentioned = new Set([...links.flatMap(link => [link.source, link.target]), ...[...findings, ...expected, ...refuted].flatMap(one => one.about ?? [])]);
    return {
        ...name !== undefined && { name }, at: { source, line, column }, ...documentation !== undefined && { documentation }, ...ontology !== undefined && { ontology }, ...base && { base: base.title.text },
        status: statusOf(answer), findings, expected, refuted, individuals: description?.individuals(mentioned) ?? [], types: description?.types(mentioned) ?? [], links,
        isComplete: !isPartial && !!description?.isConcluded
    };
}

const keyOf = (...parts: string[]) => JSON.stringify(parts);

/** Reads what an evaluation has made of a state. */
class Description {
    readonly isConcluded: boolean;
    /** The types that a fact or a declaration gives to something. */
    private readonly stated = new Map<string, Set<string>>();
    /** The values and pairs that facts give, by what has them. A link counts for its relation in the direction that is declared. */
    private readonly given = new Map<Slot, Map<string, { subject: string; value: string; at: Location }>>();

    constructor(private readonly settled: Settled) {
        this.isConcluded = settled.isConcluded();
        const { memberships, links } = settled.population.given;
        for (const { entity, type, automatic, inferred } of memberships) if (!automatic && !inferred) this.stated.set(entity, (this.stated.get(entity) ?? new Set()).add(type));
        for (const { slot, subject, values, at } of links) for (const value of values) {
            const { root, forward } = slot, own = slot.relation ? forward : root, pairs = this.given.get(own) ?? new Map<string, { subject: string; value: string; at: Location }>();
            const [from, to] = own === root ? [subject, value] : [value, subject], key = keyOf(from, to);
            if (!pairs.has(key)) pairs.set(key, { subject: from, value: to, at });
            this.given.set(own, pairs);
        }
    }

    has(id: string): boolean { return this.settled.population.types.has(id); }

    private place({ source, line, column }: Location): StatePlace {
        return { source: this.settled.nameOf(source), line, column };
    }

    private reference(name: string): StateTypeReference {
        return { name, at: this.place(this.settled.schema.placeOf(name)) };
    }

    /** All the types of something. Without an evaluation, nothing has confirmed what is said of a defined one. */
    private typesOf(entity: string): Set<string> {
        const { schema, population } = this.settled, types = new Set(population.former.get(entity) ?? population.types.get(entity));
        if (!this.isConcluded) for (const type of this.stated.get(entity) ?? []) for (const one of schema.lineageOf(type)) types.add(one);
        return types;
    }

    /** The pairs of a relation, or the values of an attribute with what has them. */
    private pairs(slot: Slot): [string, string][] {
        const pairs = [...slot.data].flatMap(([subject, values]) => [...values].map((value): [string, string] => [subject, value]));
        if (this.isConcluded) return pairs;
        const known = new Set(pairs.map(pair => keyOf(...pair)));
        return [...pairs, ...[...this.given.get(slot) ?? []].flatMap(([key, { subject, value }]) => known.has(key) ? [] : [[subject, value] as [string, string]])];
    }

    private values(entity: string, types: ReadonlySet<string>): StateValue[] {
        const { schema, population } = this.settled;
        return schema.slots.flatMap((slot): StateValue[] => {
            if (slot.relation || !slot.name || !types.has(slot.owner)) return [];
            const given = this.given.get(slot), found = this.isConcluded || slot.data.has(entity) ? [...slot.read(entity)] : this.pairs(slot).flatMap(([subject, value]) => subject === entity ? [value] : []);
            const values = [...population.sequences.get(slot)?.get(entity) ?? found];
            return values.length ? [{ attribute: slot.name, declaration: this.place(schema.vocabulary.location(schema.asDeclared(slot, types).declarations[0])), values,
                isStated: values.some(value => !!given?.has(keyOf(entity, value))) }] : [];
        });
    }

    links(): StateLink[] {
        const { schema } = this.settled;
        return schema.relations.flatMap((slot): StateLink[] => {
            const relation = slot.relation!;
            if (relation.stereotype === 'instantiation') return [];
            const place = this.place(schema.vocabulary.location(relation)), given = this.given.get(slot);
            const valueAt = ([['source', slot.inverse!], ['target', slot]] as const).flatMap(([end, { kind }]) => kind === 'entity' ? [] : [end]);
            return this.pairs(slot).map(([source, target]) => {
                const fact = given?.get(keyOf(source, target));
                return { relation: place, ...relation.name !== undefined && { name: relation.name }, source, target, ...valueAt.length && { valueAt }, isStated: !!fact, ...fact && { at: this.place(fact.at) } };
            });
        });
    }

    individuals(mentioned: ReadonlySet<string>): StateIndividual[] {
        const { schema, population } = this.settled;
        return [...population.types.keys()].filter(id => !schema.classes.has(id)).flatMap((id): StateIndividual[] => {
            const all = this.typesOf(id), stated = new Set([...this.stated.get(id) ?? []].filter(type => all.has(type))), own = schema.typeOf(id);
            const chosen = [...new Set([...mostSpecific(schema, stated), ...mostSpecific(schema, all)])];
            // The literals of an enumeration below a class are individuals in every state, whether or not it is about them.
            if (own !== undefined && !mentioned.has(id) && chosen.every(type => type === own) && !this.isValue(id)) return [];
            return [{ id, ...!isNameless(id) && { name: id }, at: this.place(schema.placeOf(id)), types: chosen.map(type => ({ ...this.reference(type), isStated: stated.has(type) })),
                natures: this.naturesOf(all), values: this.values(id, all), ...population.former.has(id) && { hasCeased: true as const } }];
        });
    }

    /** Whether something is the value of an attribute. */
    private isValue(id: string): boolean {
        return this.settled.schema.slots.some(slot => !slot.relation && slot.kind === 'entity' && [...slot.data.values()].some(values => values.has(id)));
    }

    types(mentioned: ReadonlySet<string>): StateType[] {
        const { schema, population } = this.settled;
        const found = [...schema.classes].flatMap(([id, declaration]): StateType[] => {
            const place = schema.placeOf(id), isIntroduced = place.source === 'state', all = this.typesOf(id), values = this.values(id, all);
            if (!isIntroduced && !values.length && !mentioned.has(id)) return [];
            return [{ id, name: id, at: this.place(place), isIntroduced, stereotype: declaration.stereotype, natures: this.naturesOf([id]),
                instanceOf: mostSpecific(schema, population.types.get(id) ?? new Set()).map(type => this.reference(type)),
                specializes: getDirectGeneralizations(declaration).map(general => this.reference(schema.vocabulary.key(general))), values }];
        });
        return [...found.filter(type => type.isIntroduced), ...found.filter(type => !type.isIntroduced)];
    }

    /** What the classes of something allow together. One that restricts nothing has no say. */
    private naturesOf(types: Iterable<string>): string[] {
        const { classes } = this.settled.schema, all = [...types].flatMap(type => possibleNaturesOf(classes.get(type)!) ?? []);
        return all.length ? [...all.reduce((a, b) => new Set([...a].filter(nature => b.has(nature))))] : [];
    }
}
