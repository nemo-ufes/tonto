import type { LangiumSharedServices } from 'langium/lsp';
import { AlloyRunner, alloyJar } from '../alloy-runner.js';
import { evaluatedStateContents, type StateContents } from '../state-contents.js';
import { evaluateStandaloneState, theoryOf } from '../standalone-check.js';
import { alloyScope, type AlloyScopeSuggestion } from '../state/alloy-scope.js';
import { exploreWithAlloy } from '../state/alloy.js';
import type { AxiomDocument, Settling } from '../state/evaluate.js';
import type { ExplorationScope } from '../state/exploration.js';
import { FiniteZ3 } from '../state/finite-z3.js';
import { formatStandalone } from '../state/format.js';
import { Situation } from '../state/situation.js';
import { StateProjection } from '../state/state-projection.js';
import { statesOf } from '../state/states.js';
import type { Theory } from '../state/theory.js';
import type { Names } from '../state/tptp.js';
import { constructWitness } from '../witness.js';
import { Z3Exploration, type ExploredModel } from '../z3-exploration.js';
import { bundledZ3 } from '../z3-wasm.js';
import { axiomsWith } from './standalone-proof.js';

export type ExplorationEngine = 'alloy' | 'z3';

export interface ExplorationGoal {
    readonly source: string;
    readonly unsaved: readonly AxiomDocument[];
    readonly where: string;
}

export interface ExploreStatesRequest extends ExplorationScope, ExplorationGoal {
    readonly id: number;
    readonly vary: readonly string[];
    readonly engine?: ExplorationEngine;
    readonly jar?: string;
}

export type ExploreStatesResult =
    | { readonly status: 'state'; readonly state: string; readonly contents: StateContents; readonly ontologyUri: string; readonly number: number;
        readonly maximum: number; readonly notes: readonly string[]; readonly saveBeside?: string }
    | { readonly status: 'end'; readonly ontologyUri: string; readonly maximum: number; readonly candidates: number; readonly skipped: number; readonly notes: readonly string[] }
    | { readonly status: 'timeout' | 'closed' }
    | { readonly status: 'error'; readonly message: string };

const SECONDS = 15;
const SUGGESTION_MILLISECONDS = 350;
const timeout = () => new DOMException('The search ran out of time.', 'TimeoutError');

async function prepare(shared: LangiumSharedServices, { source, unsaved: edits, where }: ExplorationGoal) {
    const unsaved = new Map(edits.map(d => [d.source, d.text]));
    const unit = axiomsWith(shared, source, unsaved);
    if ('code' in unit) throw new Error(unit.message);
    const { theory, findings } = await theoryOf(shared, unit.root, unit.axioms, where ? [where] : [], unsaved);
    if (!theory) throw new Error(findings[0]?.message ?? 'Tonto could not read the ontology and its axioms.');
    return { unit, theory, unsaved };
}

async function suggest(shared: LangiumSharedServices, { unit, theory, unsaved }: Awaited<ReturnType<typeof prepare>>,
    where: string, canceled: () => boolean): Promise<AlloyScopeSuggestion> {
    const witness = where ? await constructWitness(shared, theory, {
        where, unsaved, axioms: unit.axioms, source: unit.root.uri.toString().replace(/[^/]*$/, 'Witness.state'),
        deadline: performance.now() + SUGGESTION_MILLISECONDS, canceled
    }) : undefined;
    return alloyScope(theory, witness?.status === 'constructed' ? witness.individuals : undefined);
}

interface Search {
    readonly maximum: number;
    readonly notes: readonly string[];
    readonly projection: readonly string[];
    readonly names: Names;
    next(signal: AbortSignal, deadline: number): Promise<ExploredModel | undefined>;
}

interface Session {
    readonly id: number;
    readonly stop: AbortController;
    busy?: boolean;
    next?: (signal: AbortSignal, deadline: number) => Promise<ExploreStatesResult>;
}

function startSearch(theory: Theory, request: ExploreStatesRequest, stop: AbortSignal, checkTime: () => void): Search {
    if (request.engine === 'z3') {
        const solver = bundledZ3();
        if (!solver) throw new Error('Bundled Z3 is unavailable. Check that the extension includes the Z3 assets and TONTO_Z3_WASM is enabled.');
        const problem = new FiniteZ3(theory, request, request.vary, checkTime), runner = new Z3Exploration(solver, problem);
        return { maximum: problem.maximum, notes: problem.notes, projection: problem.projection, names: problem.names, next: runner.next.bind(runner) };
    }
    if (request.bounds?.length) throw new Error('This Alloy explorer takes a total bound. To set individual type bounds, choose Bundled Z3.');
    const jar = alloyJar(request.jar);
    if (!jar) throw new Error('Install the Alloy distribution and set Tonto: Alloy Jar to its JAR path, or set ALLOY_JAR.');
    const alloy = exploreWithAlloy(theory, request), runner = new AlloyRunner(jar, alloy);
    stop.addEventListener('abort', () => runner.dispose(), { once: true });
    return { maximum: alloy.maximum, projection: alloy.projection, names: alloy.names, notes: [
        ...alloy.omitted.map(({ name, reason }) => `Alloy left out ${name}: ${reason}.`),
        ...alloy.approximated?.map(({ where }) => where.replace(/ Raise the number before .*$/, '')) ?? [],
        ...alloy.boundedValues ? ['Alloy searches finite pools of attribute values.'] : [],
        ...alloy.orderedAttributes ? ['Alloy explores the values of ordered attributes as sets.'] : []
    ], async next(signal) {
        const model = await runner.next(signal);
        return model && { model, exclude() {} };
    } };
}

/** VS Code has one active exploration. The solver runs outside the workspace lock. */
export class StateExploration {
    private session?: Session;

    constructor(private readonly shared: LangiumSharedServices) {}

    /** Preview the default without starting Alloy or replacing an active search. */
    async suggestAlloyScope(request: ExplorationGoal, canceled: () => boolean = () => false): Promise<AlloyScopeSuggestion | null> {
        return this.shared.workspace.WorkspaceLock.read(async () => {
            if (canceled()) return null;
            const prepared = await prepare(this.shared, request);
            if (canceled()) return null;
            const answer = await suggest(this.shared, prepared, request.where, canceled);
            return canceled() ? null : answer;
        });
    }

    async start(request: ExploreStatesRequest, canceled: AbortSignal): Promise<ExploreStatesResult> {
        this.close();
        const session: Session = { id: request.id, stop: new AbortController() };
        this.session = session;
        return this.run(session, canceled, async (signal, deadline) => {
            const { maximum, bounds = [], where } = request;
            const validBound = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647;
            if (maximum !== undefined && !validBound(maximum) || bounds.some(bound => !validBound(bound.maximum))) {
                throw new Error('Enter whole numbers from 0 to 2147483647 for scope bounds.');
            }
            const prepared = await this.shared.workspace.WorkspaceLock.read(async () => {
                signal.throwIfAborted();
                const input = await prepare(this.shared, request);
                const suggestion = request.engine !== 'z3' && maximum === undefined && !bounds.length
                    ? await suggest(this.shared, input, where, () => signal.aborted) : undefined;
                return { ...input, maximum: maximum ?? suggestion?.maximum };
            });
            signal.throwIfAborted();
            const { unit, theory, unsaved } = prepared, search = startSearch(theory, { ...request, maximum: prepared.maximum }, session.stop.signal, () => {
                signal.throwIfAborted();
                if (performance.now() >= deadline) throw timeout();
            });
            let number = 0, candidates = 0, skipped = 0;
            const seen = new Map<string, StateProjection[]>(), written = new Set<string>();
            const root = unit.root.uri.toString();
            session.next = async (signal, deadline) => {
                const checkTime = () => {
                    signal.throwIfAborted();
                    if (performance.now() >= deadline) throw timeout();
                };
                for (;;) {
                    checkTime();
                    const candidate = await search.next(signal, deadline);
                    if (!candidate) return { status: 'end', ontologyUri: root, maximum: search.maximum, candidates, skipped, notes: search.notes };
                    candidates++;
                    const { model, exclude } = candidate, projection = new StateProjection(model, search.projection, search.names.orders.values());
                    const earlier = seen.get(projection.key) ?? [];
                    if (earlier.some(example => example.agrees(projection, checkTime))) { exclude(true); continue; }
                    const situation = new Situation(theory, search.names, model), title = `Instance${number + 1}`;
                    const text = situation.write(`state Instance of ${theory.name}`, where ? `expect: ${where}` : '');
                    if (situation.obstacles.size) { skipped++; exclude(false); continue; }
                    const formatted = formatStandalone('state', text) ?? text;
                    if (written.has(formatted)) { exclude(false); continue; }
                    const state = formatted.replace(/^state Instance /, `state ${title} `);
                    const contents = await this.shared.workspace.WorkspaceLock.read(async () => {
                        checkTime();
                        const document = { source: root.replace(/[^/]*$/, `${title}.state`), text: state }, parsed = statesOf(document)[0], settling: Settling = {};
                        const answer = await evaluateStandaloneState(this.shared, parsed, unit.axioms, where ? [where] : [], unsaved,
                            { milliseconds: Math.max(1, deadline - performance.now()), canceled: () => signal.aborted }, settling);
                        if (answer.isIncomplete) throw timeout();
                        if (answer.findings.some(f => f.severity === 'error') || where && answer.answers[0]?.result !== 'true') return undefined;
                        return evaluatedStateContents(document, parsed, answer, settling.settled);
                    });
                    checkTime();
                    if (!contents) { skipped++; exclude(false); continue; }
                    earlier.push(projection);
                    seen.set(projection.key, earlier);
                    written.add(formatted);
                    exclude(true);
                    return { status: 'state', state, contents, ontologyUri: root, number: ++number, maximum: search.maximum, notes: search.notes, saveBeside: unit.isDraft ? undefined : root };
                }
            };
            return session.next(signal, deadline);
        });
    }

    async next(id: number, canceled: AbortSignal): Promise<ExploreStatesResult> {
        const session = this.session;
        return session?.id === id && session.next ? this.run(session, canceled, session.next) : { status: 'closed' };
    }

    private async run(session: Session, canceled: AbortSignal,
        ask: (signal: AbortSignal, deadline: number) => Promise<ExploreStatesResult>): Promise<ExploreStatesResult> {
        if (session.busy) return { status: 'error', message: 'The search is already finding the next instance.' };
        session.busy = true;
        const timer = AbortSignal.timeout(SECONDS * 1000);
        const signal = AbortSignal.any([canceled, session.stop.signal, timer]);
        try {
            const result = await ask(signal, performance.now() + SECONDS * 1000);
            if (result.status === 'end') this.close(session.id);
            return result;
        } catch (error) {
            const closed = canceled.aborted || session.stop.signal.aborted;
            this.close(session.id);
            if (closed) return { status: 'closed' };
            if (timer.aborted || error instanceof Error && error.name === 'TimeoutError') return { status: 'timeout' };
            return { status: 'error', message: error instanceof Error ? error.message : String(error) };
        } finally {
            session.busy = false;
        }
    }

    close(id?: number): void {
        if (!this.session || id !== undefined && this.session.id !== id) return;
        this.session.stop.abort();
        this.session = undefined;
    }
}
