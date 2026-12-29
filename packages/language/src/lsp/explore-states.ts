import type { LangiumSharedServices } from 'langium/lsp';
import { AlloyRunner, alloyJar } from '../alloy-runner.js';
import { evaluateStandaloneState, theoryOf } from '../standalone-check.js';
import { AlloyProjection } from '../state/alloy-projection.js';
import { exploreWithAlloy } from '../state/alloy.js';
import type { AxiomDocument } from '../state/evaluate.js';
import { formatStandalone } from '../state/format.js';
import { Situation } from '../state/situation.js';
import { axiomsWith } from './standalone-proof.js';

export interface ExploreStatesRequest {
    readonly id: number;
    readonly source: string;
    readonly unsaved: AxiomDocument[];
    readonly where: string;
    readonly vary: readonly string[];
    readonly maximum?: number;
    readonly jar?: string;
}

export type ExploreStatesResult =
    | { readonly status: 'state'; readonly state: string; readonly number: number; readonly maximum: number; readonly notes: readonly string[]; readonly saveBeside?: string }
    | { readonly status: 'end'; readonly maximum: number; readonly skipped: number; readonly notes: readonly string[] }
    | { readonly status: 'timeout' | 'closed' }
    | { readonly status: 'error'; readonly message: string };

const SECONDS = 15;
const timeout = () => new DOMException('The Alloy search ran out of time.', 'TimeoutError');

/** VS Code has one active exploration. The solver runs outside the workspace lock. */
export class StateExploration {
    private session?: { id: number; stop: AbortController; next?: (signal: AbortSignal, deadline: number) => Promise<ExploreStatesResult> };

    constructor(private readonly shared: LangiumSharedServices) {}

    async start(request: ExploreStatesRequest, canceled: AbortSignal): Promise<ExploreStatesResult> {
        this.close();
        const session: NonNullable<StateExploration['session']> = { id: request.id, stop: new AbortController() };
        this.session = session;
        return this.run(session, canceled, async (signal, deadline) => {
            const { source, maximum, vary, where } = request;
            if (maximum !== undefined && (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 2_147_483_647)) {
                throw new Error('Enter a positive whole number for the maximum number of individuals.');
            }
            const jar = alloyJar(request.jar);
            if (!jar) throw new Error('Install the Alloy distribution and set Tonto: Alloy Jar to its JAR path, or set ALLOY_JAR.');
            const unsaved = new Map(request.unsaved.map(d => [d.source, d.text]));
            const prepared = await this.shared.workspace.WorkspaceLock.read(async () => {
                signal.throwIfAborted();
                const unit = axiomsWith(this.shared, source, unsaved);
                if ('code' in unit) throw new Error(unit.message);
                const { theory, findings } = await theoryOf(this.shared, unit.root, unit.axioms, where ? [where] : [], unsaved);
                if (!theory) throw new Error(findings[0]?.message ?? 'Tonto could not read the ontology and its axioms.');
                return { unit, theory };
            });
            signal.throwIfAborted();
            const { unit, theory } = prepared, alloy = exploreWithAlloy(theory, { maximum, vary });
            const notes = [
                ...alloy.omitted.map(({ name, reason }) => `Alloy left out ${name}: ${reason}.`),
                ...alloy.approximated?.map(({ where }) => where.replace(/ Raise the number before .*$/, '')) ?? [],
                ...alloy.boundedValues ? ['Alloy searches finite pools of attribute values.'] : [],
                ...alloy.orderedAttributes ? ['Alloy explores the values of ordered attributes as sets.'] : []
            ];
            const runner = new AlloyRunner(jar, alloy);
            session.stop.signal.addEventListener('abort', () => runner.dispose(), { once: true });
            let number = 0, skipped = 0;
            const seen = new Map<string, AlloyProjection[]>(), written = new Set<string>();
            const root = unit.root.uri.toString();
            session.next = async (signal, deadline) => {
                const checkTime = () => {
                    signal.throwIfAborted();
                    if (performance.now() >= deadline) throw timeout();
                };
                for (;;) {
                    checkTime();
                    const model = await runner.next(signal);
                    if (!model) return { status: 'end', maximum: alloy.maximum, skipped, notes };
                    const projection = new AlloyProjection(model, alloy.projection, alloy.names.orders.values());
                    const earlier = seen.get(projection.key) ?? [];
                    if (earlier.some(example => example.agrees(projection, checkTime))) continue;
                    const situation = new Situation(theory, alloy.names, model), title = `Instance${number + 1}`;
                    const text = situation.write(`state Instance of ${theory.name}`, where ? `expect: ${where}` : '');
                    if (situation.obstacles.size) { skipped++; continue; }
                    const formatted = formatStandalone('state', text) ?? text;
                    if (written.has(formatted)) {
                        earlier.push(projection);
                        seen.set(projection.key, earlier);
                        continue;
                    }
                    const state = formatted.replace(/^state Instance /, `state ${title} `);
                    const answer = await this.shared.workspace.WorkspaceLock.read(() => {
                        checkTime();
                        return evaluateStandaloneState(this.shared, { source: root.replace(/[^/]*$/, `${title}.state`), text: state },
                            unit.axioms, where ? [where] : [], unsaved,
                            { milliseconds: Math.max(1, deadline - performance.now()), canceled: () => signal.aborted });
                    });
                    checkTime();
                    if (answer.isIncomplete) throw timeout();
                    if (answer.findings.some(f => f.severity === 'error') || where && answer.answers[0]?.result !== 'true') { skipped++; continue; }
                    earlier.push(projection);
                    seen.set(projection.key, earlier);
                    written.add(formatted);
                    return { status: 'state', state, number: ++number, maximum: alloy.maximum, notes, saveBeside: unit.isDraft ? undefined : root };
                }
            };
            return session.next(signal, deadline);
        });
    }

    async next(id: number, canceled: AbortSignal): Promise<ExploreStatesResult> {
        const session = this.session;
        return session?.id === id && session.next ? this.run(session, canceled, session.next) : { status: 'closed' };
    }

    private async run(session: NonNullable<StateExploration['session']>, canceled: AbortSignal,
        ask: (signal: AbortSignal, deadline: number) => Promise<ExploreStatesResult>): Promise<ExploreStatesResult> {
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
        }
    }

    close(id?: number): void {
        if (!this.session || id !== undefined && this.session.id !== id) return;
        this.session.stop.abort();
        this.session = undefined;
    }
}
