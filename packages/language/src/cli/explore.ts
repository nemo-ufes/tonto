import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { TontoSession, workspaceRootOf } from '../api.js';
import type { ExploreStatesResult } from '../lsp/explore-states.js';
import { parseExplorationScope } from '../state/exploration.js';

export async function exploreCommand(args: string[]): Promise<number> {
    const options = {
        engine: { type: 'string', default: 'z3' }, where: { type: 'string', default: '' }, scope: { type: 'string', default: '' },
        vary: { type: 'string', multiple: true }, limit: { type: 'string', default: '5' },
        time: { type: 'string', default: '15' }, workspace: { type: 'string' }, json: { type: 'boolean' }
    } as const;
    const usage = (message: string) => {
        process.stderr.write(`tonto explore: ${message}\nUsage: tonto explore <ontology.tonto | file.axioms> [--engine=z3|alloy|tonto] [--where=<formula>] [--scope=<bounds>] [--vary=<member> ...] [--limit=<count>] [--time=<seconds>] [--workspace=<dir>] [--json]\n`);
        return 2;
    };
    let parsed;
    try { parsed = parseArgs({ args, options, allowPositionals: true }); }
    catch (error) { return usage(error instanceof Error ? error.message : String(error)); }
    const { values, positionals: [source, ...extra] } = parsed;
    if (!source || extra.length || !/\.(?:tonto|axioms)$/.test(source) || !statSync(source, { throwIfNoEntry: false })?.isFile()) {
        return usage('Give the path of one saved .tonto or .axioms file.');
    }
    const { engine } = values;
    if (engine !== 'z3' && engine !== 'alloy' && engine !== 'tonto') return usage('Choose z3, alloy, or tonto as the engine.');
    const where = values.where.trim(), vary = (values.vary ?? []).flatMap(terms => terms.split(',').map(term => term.trim()).filter(Boolean));
    const limit = Number(values.limit), milliseconds = Number(values.time) * 1000;
    if (!/^\d+$/.test(values.limit) || !Number.isSafeInteger(limit) || limit < 1) return usage('Give --limit as a positive whole number.');
    if (!/^\d+$/.test(values.time) || milliseconds < 1000 || milliseconds > 2_147_483_647) {
        return usage('Give --time as a whole number of seconds from 1 to 2147483.');
    }
    if (values.workspace !== undefined && (!values.workspace || !statSync(values.workspace, { throwIfNoEntry: false })?.isDirectory())) {
        return usage('Give an existing directory as --workspace.');
    }
    if (engine === 'tonto' && (where || values.scope.trim() || vary.length)) {
        return usage('Choose z3 or alloy to give a formula, scope, or projection.');
    }
    let scope;
    try { scope = parseExplorationScope(values.scope, engine === 'z3'); }
    catch (error) { return usage(error instanceof Error ? error.message : String(error)); }

    const file = resolve(source), session = new TontoSession({ workspace: values.workspace ?? workspaceRootOf(file) });
    const timer = AbortSignal.timeout(milliseconds), stop = new AbortController(), signal = AbortSignal.any([timer, stop.signal]);
    const interrupt = () => stop.abort(130), terminate = () => stop.abort(143);
    process.once('SIGINT', interrupt).once('SIGTERM', terminate);
    type State = Extract<ExploreStatesResult, { status: 'state' }>;
    const states: Pick<State, 'number' | 'state' | 'target' | 'contents'>[] = [];
    let metadata: Pick<State, 'maximum' | 'coverage' | 'notes' | 'ontologyUri'> | undefined;
    try {
        let answer = await session.exploreStates(file, { engine, where, vary, ...scope, milliseconds }, signal);
        for (;;) {
            const { result, search } = answer;
            if ('notes' in result) {
                const { maximum, coverage, notes, ontologyUri } = result;
                metadata = { maximum, coverage, notes, ontologyUri };
            }
            if (result.status === 'state') {
                const { number, state, target, contents } = result;
                // A tour can yield the same witness name for declarations in different packages.
                const name = `Instance${number}`;
                states.push({ number, target, state: state.replace(/^state \S+ /, `state ${name} `), contents: { ...contents, name } });
            }
            if (search === undefined || states.length >= limit) break;
            answer = await session.exploreStates(file, { search }, signal);
        }
        const { result } = answer;
        const status = result.status === 'state' ? 'limit-reached' : result.status === 'end' ? 'exhausted'
            : result.status === 'closed' ? stop.signal.aborted ? 'canceled' : timer.aborted ? 'timeout' : 'closed'
                : result.status;
        const messages = {
            'limit-reached': `Reached the limit of ${limit} verified states.`,
            exhausted: metadata?.maximum === undefined ? 'The Tonto tour is complete.' : `The search is exhausted within scope ${metadata.maximum}.`,
            timeout: 'The search timed out.',
            stale: 'The ontology, axioms, or workspace settings changed during the search.',
            canceled: 'The search was canceled.',
            closed: 'The search was closed.',
            paused: 'The Tonto tour paused.',
            error: result.status === 'error' ? result.message : 'The search failed.'
        };
        const message = messages[status];
        const counts = result.status === 'end' ? { candidates: result.candidates, skipped: result.skipped } : undefined;
        if (values.json) process.stdout.write(JSON.stringify({ engine, status, message, ...scope, ...metadata, ...counts, states }, undefined, 2) + '\n');
        else {
            if (states.length) process.stdout.write(states.map(one => one.state.trimEnd()).join('\n\n') + '\n');
            const coverage = metadata?.coverage;
            const progress = coverage ? `Tried ${coverage.attempted} of ${coverage.total} declarations. Skipped ${coverage.skipped}.`
                : counts?.skipped ? `Tonto could not represent or validate ${counts.skipped} candidates.` : undefined;
            process.stderr.write([message, progress, ...metadata?.notes ?? []].filter(Boolean).join('\n') + '\n');
        }
        return status === 'limit-reached' || status === 'exhausted' ? 0 : status === 'canceled' ? stop.signal.reason : 1;
    } finally {
        session.closeExploration();
        process.off('SIGINT', interrupt).off('SIGTERM', terminate);
    }
}
