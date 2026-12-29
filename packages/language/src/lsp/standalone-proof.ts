import { checkProofRequest, UnsupportedProofScope } from '../proof-scope.js';
import { URI, type LangiumDocument } from 'langium';
import type { LangiumSharedServices } from 'langium/lsp';
import { viewOf, type ExampleView } from '../example-report.js';
import { explained, WITHOUT_Z3 } from '../proof-report.js';
import type { ProofMemory } from '../proof-memory.js';
import { premisesOf, proofsOf, type Place, type Premises, type ProvedOntology } from '../proofs.js';
import { findCvc5, optionalVampire, selectZ3, nameOf, ProveError, type ProveOptions } from '../prove.js';
import { publicationWorkspace } from '../publication/workspace.js';
import type { AxiomDocument } from '../state/evaluate.js';
import { consistencyOf } from '../state/questions.js';
import { problemsFor, readSelections, rootOf, selectionFor } from '../state/selection.js';
import { StateError, type StateDiagnostic } from '../state/syntax.js';
import { pathOf } from '../utils/paths.js';
import { target } from './standalone.js';

export interface StandaloneProofRequest {
    scope?: string;
    /** A document of axioms, whose own conjectures and independence claims are asked about, or a file of an ontology. */
    source: string;
    /** What an editor has not saved of any document of axioms. */
    unsaved: AxiomDocument[];
    /** Only the claim that begins there. */
    at?: { line: number; column: number };
    /** Whether examples are wanted of the axiom that begins there, and no proof. */
    examples?: boolean;
    /** Whether to say only what is known from before, which takes no prover. */
    isRecall?: boolean;
    seconds: number;
    /** What an editor calls this run, to be told when it waits or has answers. */
    run?: number;
}

/** What an editor is told of a run while it goes on. */
export interface ProofWaits { run: number; isWaiting: boolean }

/** What a prover found, with each claim in words, or what keeps it from being asked. */
export interface StandaloneProof {
    found?: ProvedOntology;
    /** For each claim, what its verdict rests on. */
    reasons?: string[];
    /** What to show of the axiom that examples are wanted of. */
    view?: ExampleView;
    /** Who found it, with its version. */
    prover?: string;
    /** The same as long as the axioms and the declarations say the same, whatever the claims are. */
    basis?: string;
    /** The files that the answer rests on: those of the ontology and of its axioms, and what they import. */
    reads?: string[];
    problem?: { message: string; at?: Place; isProverMissing?: boolean };
}

/**
 * Asks a prover about the texts as an editor holds them, except for what it is remembered to have said.
 * The lock of the workspace is free while the prover runs.
 */
export async function standaloneProof(shared: LangiumSharedServices, request: StandaloneProofRequest, memory: ProofMemory, signal?: AbortSignal,
    how: Pick<ProveOptions, 'turns' | 'waits' | 'answered'> = {}): Promise<StandaloneProof> {
    const exclusive = <T>(work: () => Promise<T>) => shared.workspace.WorkspaceLock.read(work), problem = (d: StateDiagnostic): StandaloneProof =>
        ({ problem: { message: d.message, at: { file: pathOf(d.source), line: d.line, column: d.column } } });
    try {
        checkProofRequest(request);
        const { source, unsaved, at, examples, isRecall, seconds } = request;
        const program = optionalVampire(), solver = selectZ3(), cvc5 = findCvc5(), read = await exclusive(() => premisesFor(shared, source, new Map(unsaved.map(d => [d.source, d.text])), examples));
        if ('code' in read) return problem(read);
        // What a saved state shows is known without a prover.
        const isNothingKnown = isRecall && memory.isEmpty && !read.hasStates;
        const basis = memory.read(consistencyOf(read.theory)).key;
        const reads = [...new Set([source, ...[...read.theory.documents.values()].map(d => d.file), ...publicationWorkspace(shared).selected([read.root]).documents.map(d => d.uri.toString())]
            .filter(uri => uri.startsWith('file:')).map(pathOf))];
        if (isNothingKnown) return { basis, reads };
        const own = pathOf(source), isAxioms = source.endsWith('.axioms');
        const isHere = (_: unknown, { file, line, column }: Place) => !isAxioms || file === own && (!at || at.line === line && at.column === column), display = (file: string) => pathOf(file).split(/[\\/]/).at(-1)!;
        const [prover, found] = await Promise.all([isRecall ? memory.prover : nameOf(program, solver, cvc5), proofsOf(read, examples ? { isAsked: () => false, examples: isHere } : { isAsked: isHere, isEverything: !at, ...!at && { invariants: (place: Place) => isHere(undefined, place) } }, { ...how, program, solver, cvc5, seconds, memory, isRecall, signal, exclusive })]);
        if (!isRecall) memory.prover = prover;
        const [example] = found.examples ?? [];
        return { found, prover: prover ?? 'Tonto saved states and cached proofs', basis, reads, ...example && { view: viewOf(example, found.conflicts, { display, seconds }) }, reasons: found.claims.map(claim => explained(claim, found.conflicts, display, seconds) + (found.isWithoutZ3 && [claim.doubt, claim.sides?.true.doubt, claim.sides?.false.doubt].includes('calculation') ? `\n${WITHOUT_Z3}` : '')) };
    } catch (error) {
        if (error instanceof UnsupportedProofScope) return { problem: { message: error.message } };
        if (error instanceof StateError) return problem(error.diagnostic);
        if (error instanceof ProveError) return { problem: { message: error.message, isProverMissing: error.isMissing } };
        throw error;
    }
}

/** The ontology that a file belongs to, with the axioms that are read together, or what is wrong with their list. */
export function axiomsWith(shared: LangiumSharedServices, source: string, unsaved: ReadonlyMap<string, string>): { root: LangiumDocument; name: string; axioms: AxiomDocument[]; isDraft: boolean } | StateDiagnostic {
    const workspace = publicationWorkspace(shared), selections = readSelections(workspace, unsaved);
    const read = (uri: string): AxiomDocument => ({ source: uri, text: unsaved.get(uri) ?? workspace.fileSystem.readFileSync(URI.parse(uri)) });
    const unitOf = () => {
        if (source.endsWith('.axioms')) return target(workspace, { document: read(source), ontology: selectionFor(selections, source)?.ontology });
        const document = shared.workspace.LangiumDocuments.getDocument(URI.parse(source)), [unit] = document ? workspace.selected([document]).units : [];
        if (!unit?.root) throw new ProveError('No ontology has this file. Begin it with "ontology …", or list its package in an ontology file.');
        return unit;
    };
    const { root, name } = unitOf(), header = root!.uri.toString(), listed = selections.selected.find(s => s.at.source === header)?.files ?? [];
    // Without one of the listed files, a conjecture could fail for no other reason.
    const [missing] = problemsFor(selections, rootOf(selections.roots, header), name);
    if (missing) return missing;
    const isDraft = source.endsWith('.axioms') && !listed.includes(source);
    return { root: root!, name, axioms: (isDraft ? [source] : listed).map(read), isDraft };
}

async function premisesFor(shared: LangiumSharedServices, source: string, unsaved: ReadonlyMap<string, string>, isExemplified?: boolean): Promise<Premises | StateDiagnostic> {
    const found = axiomsWith(shared, source, unsaved);
    if ('code' in found) return found;
    const { premises, findings } = await premisesOf(shared, found.root, found.name, found.axioms, [], { unsaved, isExemplified });
    return premises ?? findings.find(d => d.severity === 'error')!;
}
