import * as path from 'node:path';
import { PROOF_SCOPE, axiomsIn, claimsIn, contradictory, explainedConflict, explainedInvariant, had, impossibleIn, mistakeIn, renderExamples, renderProofs, savedIn, sidesOf, someOf, tally, verdictOf } from 'tonto-language';
import type { ReasoningCapabilities, AxiomConflict, ExampleView, OpenClaim, ProofStep, ProofWaits, ProvedClaim, ProvedOntology, RedundantInvariant, Repair, SpareInvariantsRequest, StandaloneProof, StandaloneProofRequest, Stated } from 'tonto-language';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import type { ExampleDocuments } from './examples.js';
import { count, displayPath } from './ontology-export.js';
import { allFiles, editOf } from './standalone.js';

/** What is known of the axioms of one document, or of those of an ontology, as the texts are now. */
interface Known { ontology: ProvedOntology; prover: string; statements: Map<string, Finding>; text?: string }

/** What is known of one statement, or was before the axioms changed. */
interface Finding { claim?: ProvedClaim; invariant?: RedundantInvariant; earlier?: OpenClaim['earlier']; reason?: string }

/** A statement in a document. It is recognized by what it says, since an edit elsewhere moves it. */
interface Written { at: vscode.Position; said: string; nth: number }

/** One question to the prover, which is of one statement if it has one, or for examples of that. */
interface Run { id: number; uri: vscode.Uri; about?: Written; examples?: boolean; basis?: string; stop: vscode.CancellationTokenSource; isWaiting?: boolean; pause?: NodeJS.Timeout }

const SECONDS = 10, LONGER = 60;
/** How many milliseconds without an edit it takes to look at what is still known. */
const PAUSE = 300;
/** How many milliseconds a question waits for others before that is worth saying. */
const MOMENT = 200;
/** How many conflicts get a button of their own. The rest is in the whole answer. */
const SHOWN = 3;
const EMPTY = 'type-always-empty', REFUTED = 'conjecture-refuted';
const languages = ['tonto', 'tonto-axioms'];
const keyOf = ({ said, nth }: Pick<Written, 'said' | 'nth'>) => `${nth} ${said}`;
const positionOf = ({ line = 1, column = 1 }: { line?: number; column?: number }) => new vscode.Position(line - 1, column - 1);
/** The language server names a file by its path, and what was retrieved from the web by its location. */
const uriOf = (file: string) => /^https?:/.test(file) ? vscode.Uri.parse(`tonto-cache:/source.tonto?${encodeURIComponent(file)}`) : vscode.Uri.file(file);
/** The statements that an editor can show. It has no document for axioms from the web. */
const written = (uses: readonly ProofStep[]) => uses.flatMap(use => use.file === undefined || /^https?:.*\.axioms$/.test(use.file) ? []
    : [{ ...use, location: new vscode.Location(uriOf(use.file), positionOf(use)) }]);
const baseName = (file: string) => path.basename(file);
const DISPUTED = 'Vampire says that the axioms contradict each other, and a state satisfies them';
/** Whether nothing can be concluded from the axioms, because they contradict each other or are said to. */
const isOutOfReach = ({ consistency }: ProvedOntology) => consistency === 'contradictory' || consistency === 'disputed';
/** Whether there is a proof, and a saved state that shows the opposite. */
const isDisputed = (claim: ProvedClaim) => [claim, ...sidesOf(claim).map(side => side.found)].some(one => one.doubt === 'disagreement');

/** Two contexts can each have the same nameless claim, so equal statements are counted. */
function writtenIn(all: readonly Stated[]): Written[] {
    const seen = new Map<string, number>();
    return all.map(({ said, ...at }) => {
        const nth = seen.get(said) ?? 0;
        seen.set(said, nth + 1);
        return { at: positionOf(at), said, nth };
    });
}
const statementsIn = (text: string) => ({ claims: writtenIn(claimsIn(text)), axioms: writtenIn(axiomsIn(text)) });
/** Whether a claim says that the axioms leave something open, and not that something follows from them. */
const isIndependence = ({ said }: Written) => said.startsWith('independence ');
/** Whether a statement is a rule that a state can break. What a definition gives is computed. */
const isRule = ({ said }: Written) => /^(invariant( \S+)? :|(unique|disjoint|acyclic) (?!(iff|\(|=|\.) ))/.test(said);
const statementAt = (text: string, at: vscode.Position): Written | undefined => Object.values(statementsIn(text)).flat().find(one => one.at.isEqual(at));

/** What is known of a statement. Lines that follow it can be the beginning of another one, which is still being written. */
function findingOf(known: Known | undefined, { said, nth }: Written): Finding {
    for (let text = said; ; text = text.slice(0, text.lastIndexOf('\n'))) {
        const found = known?.statements.get(keyOf({ said: text, nth }));
        if (found || !text.includes('\n')) return found ?? {};
    }
}

/**
 * Conjectures and independence claims with what the prover says about each of them, written above it.
 * The language server remembers what the prover said. After an edit it tells which
 * of that is still true, without asking the prover again. What a saved state shows needs no prover, so it is told at once.
 */
export function registerProving(context: vscode.ExtensionContext, client: LanguageClient, documents: ExampleDocuments): void {
    const output = vscode.window.createOutputChannel('tonto Proofs'), problems = vscode.languages.createDiagnosticCollection('tonto-proofs');
    const changed = new vscode.EventEmitter<void>(), answers = new Map<string, Known>(), runs = new Set<Run>();
    /** For each document that was looked at, the files that the answer rests on, until one of them changes. */
    const looked = new Map<string, ReadonlySet<string>>();
    let doubts = 0;
    const watcher = vscode.workspace.createFileSystemWatcher('**/{*.tonto,*.axioms,*.state,tonto.json}');
    /** Those who wait for a look that an edit put off. */
    const postponed: (() => void)[] = [];
    /** The documents of which nothing is known, so that an edit cannot change that. */
    const unknown = new Set<string>();
    let latestRun = 0, pause: NodeJS.Timeout | undefined, recalling: vscode.CancellationTokenSource | undefined, latest: Promise<void> | undefined;

    // Several claims often finish together. Read their proofs in one pass, using
    // the current texts so that a late notification cannot restore an old verdict.
    const pendingAnswers = new Set<Run>();
    let refreshAnswers: NodeJS.Timeout | undefined;
    function answered({ run: id }: { run: number }): void {
        const run = [...runs].find(one => one.id === id);
        if (!run || run.stop.token.isCancellationRequested) return;
        pendingAnswers.add(run);
        if (refreshAnswers) return;
        refreshAnswers = setTimeout(() => {
            refreshAnswers = undefined;
            let refresh = false;
            for (const one of pendingAnswers) {
                if (!runs.has(one) || one.stop.token.isCancellationRequested) continue;
                doubt(one.uri);
                refresh = true;
            }
            pendingAnswers.clear();
            // An edit already scheduled a look at the new text.
            if (refresh && !pause) void recallAll();
        }, 60);
    }

    /** The documents of axioms that are open. */
    const openAxioms = () => vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.uri.scheme === 'file').map(d => d.uri.toString());
    const textOf = (uri: vscode.Uri) => vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString())?.getText();

    /** Whatever rests on a file has to be looked at again. A file that is new or gone can change what any of them reads. */
    function doubt(file?: vscode.Uri): void {
        doubts++;
        for (const [uri, files] of looked) if (!file || files.has(file.fsPath)) looked.delete(uri);
    }

    /** Look again at what is known, once the author pauses. */
    function later(): void {
        if (!answers.size && !runs.size && openAxioms().every(uri => unknown.has(uri))) return;
        // What is being looked up is about the text before this edit.
        recalling?.cancel();
        clearTimeout(pause);
        pause = setTimeout(() => {
            pause = undefined;
            // Without an answer, what was shown stays as it is.
            void recallAll();
        }, PAUSE);
    }

    /** What is known of the axioms that are open, and of whatever else was asked about. The latest look is about the latest texts, so it answers for those before it. */
    function recallAll(): Promise<void> {
        recalling?.cancel();
        const stop = recalling = new vscode.CancellationTokenSource(), look: Promise<void> = lookAll(stop.token).then(() => {
            if (latest !== look) return latest;
            recalling = undefined;
            // An edit called this one off, and the next one begins once the author pauses. Until then nothing new could be shown.
            if (stop.token.isCancellationRequested && pause) return new Promise<void>(resolve => { postponed.push(resolve); });
            report();
            changed.fire();
            for (const resolve of postponed.splice(0)) resolve();
            return undefined;
        }).finally(() => { stop.dispose(); });
        return latest = look;
    }

    async function lookAll(token: vscode.CancellationToken): Promise<void> {
        for (const uri of new Set([...openAxioms(), ...answers.keys(), ...[...runs].map(run => run.uri.toString())])) {
            if (token.isCancellationRequested) return;
            if (looked.has(uri)) continue;
            try {
                await recall(vscode.Uri.parse(uri), token);
            } catch {
                // The file of an open document can be gone. That says nothing about the others, and whoever asks about this one is told.
                if (!token.isCancellationRequested) answers.delete(uri);
            }
        }
    }

    /**
     * What is known of one document as it is now. While it cannot be read, as in the middle of a word, what
     * was known before stays above each statement that is still there. Returns what tells one set of axioms from another.
     */
    async function recall(uri: vscode.Uri, token?: vscode.CancellationToken): Promise<string | undefined> {
        const before = doubts, text = textOf(uri), { found, reasons = [], prover = 'Tonto', basis, reads, problem } = await client.sendRequest<StandaloneProof>('tonto/standaloneProof', { ...requestOf(uri, LONGER), isRecall: true }, token);
        if (problem || token?.isCancellationRequested) return undefined;
        // A look for a run goes on during an edit, and is then about the text before it.
        if (reads && before === doubts) looked.set(uri.toString(), new Set(reads.map(file => uriOf(file).fsPath)));
        // A proof from axioms that are no longer there would answer nobody. What was found on the way is remembered.
        for (const run of runs) if (run.basis && run.basis !== basis && run.uri.toString() === uri.toString()) run.stop.cancel();
        if (found?.scope !== PROOF_SCOPE) { answers.delete(uri.toString()); unknown.add(uri.toString()); return basis; }
        unknown.delete(uri.toString());
        const { claims, axioms } = statementsIn(text ?? ''), statements = new Map<string, Finding>(), own = uri.fsPath;
        const add = (place: { file: string; line: number; column: number }, all: Written[], finding: Finding) => {
            const one = uriOf(place.file).fsPath === own ? all.find(({ at }) => at.isEqual(positionOf(place))) : undefined;
            if (one) statements.set(keyOf(one), finding);
        };
        found.claims.forEach((claim, i) => add(claim, claims, { claim, reason: reasons[i] }));
        for (const one of found.open?.claims ?? []) add(one, claims, { earlier: one.earlier });
        for (const invariant of found.redundant ?? []) add(invariant, axioms, { invariant, reason: explainedInvariant(invariant, baseName) });
        answers.set(uri.toString(), { ontology: found, prover, statements, text });
        return basis;
    }

    const requestOf = (uri: vscode.Uri, seconds: number): StandaloneProofRequest => ({
        source: uri.toString(), seconds, scope: PROOF_SCOPE,
        unsaved: vscode.workspace.textDocuments.filter(d => d.languageId === 'tonto-axioms' && d.isDirty && d.uri.scheme === 'file').map(d => ({ source: d.uri.toString(), text: d.getText() }))
    });

    const prove = (uri: vscode.Uri, about?: Written, seconds = SECONDS, stopped?: vscode.CancellationToken) => running({ uri, about }, 'Nothing was proved', run => ask(run, seconds), stopped);
    const exemplify = (uri: vscode.Uri, about: Written, seconds = SECONDS) => running({ uri, about, examples: true }, 'No example was found', run => showExamples(run, seconds));

    /** Several can run at the same time. The language server shares the processors among them. */
    async function running<T>(question: Pick<Run, 'uri' | 'about' | 'examples'>, failure: string, work: (run: Run) => Promise<T | undefined>, stopped?: vscode.CancellationToken): Promise<T | undefined> {
        const run: Run = { ...question, id: ++latestRun, stop: new vscode.CancellationTokenSource() }, { token } = run.stop, listener = stopped?.onCancellationRequested(() => run.stop.cancel());
        runs.add(run);
        changed.fire();
        try {
            const found = await work(run);
            return token.isCancellationRequested ? undefined : found;
        } catch (error) {
            if (!token.isCancellationRequested) void vscode.window.showErrorMessage(`${failure}: ${error instanceof Error ? error.message : String(error)}`);
            return undefined;
        } finally {
            // Also if it was stopped: some of the questions can have been answered. An edit meanwhile is taken into account.
            pendingAnswers.delete(run);
            unknown.clear();
            doubt(run.uri);
            await recallAll();
            runs.delete(run);
            clearTimeout(run.pause);
            listener?.dispose();
            run.stop.dispose();
            changed.fire();
        }
    }

    /** What the prover says, unless something is wrong, which is then shown. */
    async function answer(run: Run, seconds: number): Promise<{ ontology: ProvedOntology; view?: ExampleView; prover: string } | undefined> {
        const { uri, about, examples, stop: { token } } = run;
        run.basis = await recall(uri, token);
        // It can have moved since the click.
        const text = textOf(uri), at = about && Object.values(statementsIn(text ?? '')).flat().find(one => keyOf(one) === keyOf(about))?.at;
        if (token.isCancellationRequested || about && !at) return undefined;
        const request: StandaloneProofRequest = { ...requestOf(uri, seconds), examples, run: run.id, ...at && { at: { line: at.line + 1, column: at.character + 1 } } };
        const { found, view, prover = 'Tonto', problem } = await client.sendRequest<StandaloneProof>('tonto/standaloneProof', request, token);
        if (token.isCancellationRequested) return undefined;
        if (problem) { void explain(problem); return undefined; }
        if (found?.missingProvers?.length || found?.failedProvers?.length) {
            const check = 'Check Reasoning Capabilities', missing = found.missingProvers?.length ? [`${found.missingProvers.join(', ')} unavailable.`] : [];
            void vscode.window.showWarningMessage([...missing, ...(found.failedProvers ?? []).map(one => one.why), 'Reasoning continues with saved states, cached proofs and available provers.'].join(' '), check).then(choice => {
                if (choice === check) void vscode.commands.executeCommand('tonto.checkReasoningCapabilities');
            });
        }
        if (found?.scope !== PROOF_SCOPE) { void explain({ message: 'The answer has no supported proof scope.' }); return undefined; }
        return { ontology: found, view, prover };
    }

    /** The whole answer, with who gave it. */
    function tell(prover: string, answer: string): void {
        output.clear();
        output.appendLine(`Answered by ${prover}.\n\n${answer}`);
    }

    /** What an axiom allows and forbids, beside it. */
    async function showExamples(run: Run, seconds: number): Promise<void> {
        const answered = await answer(run, seconds);
        if (!answered) return;
        const { ontology, view, prover } = answered, [axiom] = ontology.examples ?? [];
        tell(prover, renderExamples({ ontologies: [ontology] }, displayPath, seconds));
        if (!axiom || !view) {
            void vscode.window.showWarningMessage(ontology.consistency === 'contradictory' ? 'The axioms contradict each other, so no state satisfies them.' : ontology.consistency === 'disputed' ? `${DISPUTED}.` : 'There is no axiom here that a state could show.');
            return;
        }
        // The answer can come much later, when the prover has long been free, so nobody waits for a choice.
        const conflict = axiom.conflict === undefined ? undefined : ontology.conflicts[axiom.conflict];
        if (conflict && axiom.missing) {
            const axioms = conflict.uses.filter(use => use.isAxiom).length, which = 'Show Which', places = written(conflict.uses).map(use => use.location);
            const because = axioms ? `${axioms > 1 ? `${axioms} axioms exclude them together` : 'one axiom excludes them'}` : 'the ontology excludes them';
            void vscode.window.showWarningMessage(`There can be ${had([axiom.missing], 'no')}, so there is nothing to show of ${axiom.name}: ${because}.`, ...places.length ? [which] : []).then(choice =>
                choice && vscode.commands.executeCommand('editor.action.peekLocations', run.uri, positionOf(axiom), places, 'peek'));
            return;
        }
        await documents.show(axiom.name, view, run.uri);
        if (seconds >= LONGER || ![axiom.satisfied, axiom.broken].some(shown => shown?.verdict === 'undecided')) return;
        const more = `Try for ${LONGER} Seconds`;
        void vscode.window.showInformationMessage(`${axiom.name}: not every state was found in ${seconds} seconds.`, more).then(choice => choice && exemplify(run.uri, run.about!, LONGER));
    }

    async function ask(run: Run, seconds: number): Promise<ProvedOntology | undefined> {
        const answered = await answer(run, seconds);
        if (!answered) return undefined;
        tell(answered.prover, renderProofs({ ontologies: [answered.ontology] }, displayPath, seconds));
        return answered.ontology;
    }

    /** A claim whose condition nothing satisfies says so itself. Nothing else is wrong because of it. */
    function remember(conflicts: Map<string, AxiomConflict>, conflict: AxiomConflict): void {
        if (conflict.conjecture !== undefined) return;
        const axioms = conflict.uses.filter(use => use.isAxiom), key = JSON.stringify(axioms.length ? axioms : [conflict.uses, conflict.impossible]), known = conflicts.get(key);
        conflicts.set(key, known ? { ...known, isReported: known.isReported && conflict.isReported, impossible: [...known.impossible, ...conflict.impossible.filter(({ name }) => !impossibleIn([known]).some(one => one.name === name))] } : conflict);
    }

    /**
     * Every axiom that has a part in a conflict gets a warning that names the others,
     * since any of them can be the wrong one. If declarations alone exclude something, the warning is at what they exclude.
     * So does a conjecture that a state refutes, and an independence claim whose formula the axioms settle.
     * An invariant that says nothing new is no mistake, so it gets a hint, which offers what to do.
     */
    function report(): void {
        const rows = new Map<string, vscode.Diagnostic[]>(), ontologies = [...answers.values()].map(known => known.ontology), redundant = new Map(ontologies.flatMap(o => o.redundant ?? []).map(one => [`${one.file} ${one.line} ${one.column}`, one]));
        /** By their axioms, since an ontology and a document of its axioms have the same. */
        const conflicts = new Map<string, AxiomConflict>();
        // If some state satisfies the axioms after all, none of them is to blame.
        for (const conflict of ontologies.flatMap(ontology => ontology.consistency === 'disputed' ? [] : ontology.conflicts)) remember(conflicts, conflict);
        const add = ({ uri, range: { start } }: vscode.Location, uses: readonly { label: string; location: vscode.Location }[], message: string, isWhole: boolean, severity = vscode.DiagnosticSeverity.Warning) => {
            const document = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
            const range = document && (isWhole ? new vscode.Range(start, document.lineAt(start).range.end) : document.getWordRangeAtPosition(start));
            const d = new vscode.Diagnostic(range ?? new vscode.Range(start, start.translate(0, 1)), `${message} Scope: standalone states.`, severity);
            d.source = 'tonto';
            d.relatedInformation = uses.map(({ label, location }) => new vscode.DiagnosticRelatedInformation(location, label));
            rows.set(uri.toString(), [...rows.get(uri.toString()) ?? [], d]);
            return d;
        };
        for (const conflict of conflicts.values()) {
            const { uses, impossible: [excluded] } = conflict, all = written(uses), axioms = all.filter(use => use.isAxiom), [first, ...others] = impossibleIn([conflict]);
            const along = others.length ? ` Then there can be ${had(others, 'no')} either.` : '';
            // The check while typing finds the simplest of them by itself.
            if (conflict.isReported) continue;
            for (const axiom of axioms) {
                const rest = uses.filter(({ label, file, line }) => label !== axiom.label || file !== axiom.file || line !== axiom.line).map(({ label }) => label), by = rest.length ? ` together with ${someOf(rest, 'and')}` : '';
                const d = add(axiom.location, all.filter(use => use !== axiom), first ? `No state can have ${had([first])} because of this${by}.${along}` : `No state satisfies this${by}.`, true);
                if (first?.kind === 'type') d.code = EMPTY;
            }
            if (axioms.length || !excluded) continue;
            const d = add(new vscode.Location(uriOf(excluded.file), positionOf(excluded)), all, `No state can have ${had([excluded])}.${along}`, false);
            if (excluded.kind === 'type') d.code = EMPTY;
        }
        for (const invariant of redundant.values()) if (!invariant.isReported) {
            add(new vscode.Location(uriOf(invariant.file), positionOf(invariant)), written(invariant.uses), explainedInvariant(invariant, baseName).replace(/^Follows/, 'This follows'), true, vscode.DiagnosticSeverity.Hint);
        }
        const claims = new Map(ontologies.flatMap(ontology => ontology.claims.map(claim => [`${claim.file} ${claim.line} ${claim.column}`, { claim, message: mistakeIn(claim, ontology.conflicts, baseName, SECONDS) }] as const)));
        for (const { claim, message } of claims.values()) if (message) {
            const { file, saved } = claim, uses = saved ? [{ label: 'It is false in this state.', location: new vscode.Location(uriOf(saved.file), positionOf(saved)) }] : written(claim.uses);
            const d = add(new vscode.Location(uriOf(file), positionOf(claim)), uses, message, true);
            if (claim.kind === 'conjecture') d.code = REFUTED;
        }
        problems.clear();
        for (const [uri, found] of rows) problems.set(vscode.Uri.parse(uri), found);
    }

    async function explain({ message, at, isProverMissing }: NonNullable<StandaloneProof['problem']>): Promise<void> {
        if (isProverMissing) {
            const get = 'Get Vampire';
            if (await vscode.window.showErrorMessage(message, get) === get) await vscode.env.openExternal(vscode.Uri.parse('https://vprover.github.io'));
            return;
        }
        const show = 'Show', choice = await vscode.window.showErrorMessage(`Nothing can be proved before this is repaired. ${message}`, ...at ? [show] : []);
        if (choice && at) await vscode.window.showTextDocument(uriOf(at.file), { selection: new vscode.Range(positionOf(at), positionOf(at)) });
    }

    /** What a verdict rests on: the axioms of a proof, a state, or why there is neither. With `index`, the statements of that conflict, and with `side`, the state in which the formula of an independence claim is that. */
    async function show(uri: vscode.Uri, at?: vscode.Position, index?: number, side?: boolean): Promise<void> {
        const known = answers.get(uri.toString()), about = at && statementAt(textOf(uri) ?? '', at);
        if (!known) return;
        const { ontology, prover } = known, { claim, invariant, reason = '' } = about ? findingOf(known, about) : {}, conflict = index ?? claim?.conflict ?? (isOutOfReach(ontology) ? 0 : undefined);
        // What was clicked can be about an answer that has changed since, with fewer conflicts.
        const uses = (conflict === undefined ? invariant ?? claim : ontology.conflicts[conflict])?.uses ?? [], places = written(uses).map(use => use.location);
        const shown = side === undefined ? claim?.verdict === 'refuted' ? claim : undefined : claim && sidesOf(claim).find(one => one.isTrue === side)?.found;
        // In a file with several states, the one that is meant can be far from the beginning.
        if (shown?.saved) return void await vscode.window.showTextDocument(uriOf(shown.saved.file), { viewColumn: vscode.ViewColumn.Beside, preview: false,
            ...shown.saved.line && { selection: new vscode.Range(positionOf(shown.saved), positionOf(shown.saved)) } });
        if (shown?.state !== undefined) return openState(shown.state, uri);
        if (claim?.verdict === 'undecided') {
            const more = `Try for ${LONGER} Seconds`;
            if (await vscode.window.showInformationMessage(`In standalone states, ${claim.name} is undecided. ${reason}`, ...isDisputed(claim) || (claim.seconds ?? 0) >= LONGER ? [] : [more]) === more) await prove(uri, about, LONGER);
        } else if (places.length) await vscode.commands.executeCommand('editor.action.peekLocations', uri, at ?? new vscode.Position(0, 0), places, 'peek');
        else if (invariant) void vscode.window.showInformationMessage(`${invariant.name} (standalone states): ${reason}`);
        else if (claim) void vscode.window.showInformationMessage([`${claim.name} is ${verdictOf(claim)} for standalone states.`, reason].filter(Boolean).join(' '));
        else {
            tell(prover, renderProofs({ ontologies: [ontology] }, displayPath, SECONDS));
            output.show(true);
        }
    }

    function summary({ consistency, claims, conflicts, redundant = [] }: ProvedOntology): string {
        if (consistency === 'contradictory') return 'The axioms contradict each other';
        if (consistency === 'disputed') return DISPUTED;
        const none = impossibleIn(conflicts), consistent = none.length ? `The axioms are consistent only without ${had(none)}` : 'The axioms are consistent';
        return [consistency === 'consistent' ? consistent : 'It is undecided whether the axioms are consistent', ...tally(claims), ...redundant.length ? [count(redundant.length, 'redundant invariant')] : []].join(', ');
    }

    /** What stands above the header once everything was asked about. */
    function whole(ontology: ProvedOntology): { title: string; tooltip: string } {
        if (ontology.consistency === 'contradictory') return { title: `$(error) ${summary(ontology)}: show which`, tooltip: 'Show the axioms that no state satisfies together' };
        if (ontology.consistency === 'disputed') return { title: `$(error) ${DISPUTED}`, tooltip: contradictory(ontology, baseName) };
        return { title: `$(${ontology.conflicts.some(c => c.impossible.length) ? 'warning' : 'check'}) ${summary(ontology)}`, tooltip: 'Show the whole answer' };
    }

    const impossibility = ({ missing }: ProvedClaim) => missing ? `there can be ${had([missing], 'no')}` : 'nothing can satisfy its condition';

    function verdict({ consistency }: ProvedOntology, claim: ProvedClaim): string {
        const why = claim.conflict === undefined ? '' : ', show why';
        if (claim.verdict === 'independent') {
            const vacuous = sidesOf(claim).find(({ found }) => found.isAlwaysVacuous);
            return vacuous ? `$(warning) Independent, but ${vacuous.isTrue} only where nothing satisfies its condition` : '$(check) Independent';
        }
        if (claim.kind === 'independence' && claim.verdict === 'refuted') return `$(error) Not independent: always ${claim.forced}, ${claim.isIdle ? `since ${impossibility(claim)}${why}` : 'show why'}`;
        if (claim.verdict === 'refuted' && claim.saved) return `$(error) Refuted by ${savedIn(claim.saved, baseName)}: show it`;
        if (claim.verdict === 'refuted') return `$(error) Refuted${claim.state === undefined ? '' : ': show counterexample'}`;
        if (isDisputed(claim)) return '$(error) A proof and a saved state disagree: show why';
        if (claim.verdict === 'undecided') return '$(question) Undecided: show why';
        if (claim.isIdle) return `$(warning) Says nothing: ${impossibility(claim)}${why}`;
        return consistency === 'consistent' ? '$(check) Proved' : '$(check) Proved, if the axioms are consistent';
    }

    /** What takes the place of a verdict above an invariant that says nothing new. */
    function redundancy({ uses, isIdle }: RedundantInvariant): string {
        if (isIdle) return `Says nothing: nothing can satisfy its condition${uses.length ? ', show why' : ''}`;
        return uses.length ? `Follows from ${uses.some(use => use.isAxiom) ? 'other axioms' : 'the ontology'}: show why` : 'Always true';
    }

    /** Until the last edit was looked at, the places are those of the text before it. */
    async function upToDate(): Promise<void> {
        if (pause) {
            clearTimeout(pause);
            pause = undefined;
            await recallAll();
        } else if (recalling) await latest;
    }

    /** The conjecture in place of an independence claim that is wrong. What is known can be about a text before this one, if this one has an error. */
    function insteadOf(uri: vscode.Uri, { instead }: ProvedClaim): vscode.WorkspaceEdit | undefined {
        if (!instead || answers.get(uri.toString())?.text !== textOf(uri)) return undefined;
        return editOf({ title: instead.title, batchSafe: false, edits: instead.edits.map(edit => ({ ...edit, source: uri.toString() })) });
    }

    async function settle(uri: vscode.Uri, at: vscode.Position): Promise<void> {
        const about = await aboutAt(uri, at);
        await upToDate();
        const { claim } = findingOf(answers.get(uri.toString()), about), edit = claim && insteadOf(uri, claim);
        if (edit) await vscode.workspace.applyEdit(edit);
        else void vscode.window.showWarningMessage('The axioms have changed, and this can no longer be written. Repair their errors, or ask again.');
    }

    /** What can be done with the independence claims in a range that are wrong. */
    function settled({ uri }: vscode.TextDocument, range: vscode.Range): vscode.CodeAction[] {
        return (answers.get(uri.toString())?.ontology.claims ?? []).filter(claim => claim.instead && uriOf(claim.file).toString() === uri.toString() && range.start.line <= claim.line - 1 && claim.line - 1 <= range.end.line).flatMap(claim => {
            const action = new vscode.CodeAction(claim.instead!.title, vscode.CodeActionKind.QuickFix);
            action.edit = insteadOf(uri, claim);
            action.diagnostics = (problems.get(uri) ?? []).filter(d => d.severity === vscode.DiagnosticSeverity.Warning && d.range.start.isEqual(positionOf(claim)));
            return action.edit ? [action] : [];
        });
    }

    async function repairs(document: vscode.TextDocument, range: vscode.Range): Promise<vscode.CodeAction[]> {
        await upToDate();
        return [...settled(document, range), ...await spare(document, range)];
    }

    /** What can be done with the invariants in a range that say nothing new. It changes with every edit, as they do. */
    async function spare(document: vscode.TextDocument, range: vscode.Range): Promise<vscode.CodeAction[]> {
        const isHere = (one: RedundantInvariant) => uriOf(one.file).toString() === document.uri.toString() && !!document.lineAt(positionOf(one)).range.intersection(range);
        const all = answers.get(document.uri.toString())?.ontology.redundant ?? [], here = all.filter(isHere);
        if (!here.length) return [];
        const going = all.filter(one => !one.stays), { documents } = await allFiles(client), placeOf = ({ file, line, column }: RedundantInvariant) => ({ source: uriOf(file).toString(), line, column });
        // Those that the check while typing finds get their repairs with it.
        const asked = [...here.filter(one => !one.isReported).map(one => [one]), ...going.length > 1 && here.some(one => !one.stays) && going.some(one => !one.isReported) ? [going] : []];
        const offered = await Promise.all(asked.map(some => client.sendRequest<Repair[]>('tonto/spareInvariants', { places: some.map(placeOf), documents } satisfies SpareInvariantsRequest)));
        return offered.flat().map(repair => {
            const action = new vscode.CodeAction(repair.title, vscode.CodeActionKind.QuickFix);
            action.edit = editOf(repair);
            action.diagnostics = (problems.get(document.uri) ?? []).filter(d => d.severity === vscode.DiagnosticSeverity.Hint && d.range.intersection(range));
            return action;
        });
    }

    function lensesOf(document: vscode.TextDocument): vscode.CodeLens[] {
        const { uri } = document, text = document.getText(), { claims, axioms } = statementsIn(text), known = answers.get(uri.toString()), ontology = known?.ontology;
        const first = /\S/.exec(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, comment => comment.replace(/\S/g, ' '))), top = document.positionAt(first?.index ?? 0);
        const lens = (at: vscode.Position, title: string, tooltip?: string, command = '', ...given: unknown[]) => new vscode.CodeLens(new vscode.Range(at, at), { title, tooltip: `Scope: standalone states.${tooltip ? ` ${tooltip}` : ''}`, command, arguments: given });
        const runsOf = (about: Written | undefined, isExample: boolean) => [...runs].filter(run => run.uri.toString() === uri.toString() && !!run.examples === isExample && (run.about && keyOf(run.about)) === (about && keyOf(about))), all = runsOf(undefined, false);
        const working = (at: vscode.Position, those: readonly Run[], title: string) => those.every(run => run.isWaiting) ? lens(at, '$(clock) Waiting for reasoning…', 'Other questions have all the processors that reasoning may use. This one begins when one of them is done.') : lens(at, `$(loading~spin) ${title}`);
        const own = (at: vscode.Position, those: readonly Run[], title: string) => [working(at, those, title), lens(at, 'Stop', undefined, 'tonto.stopProving', ...those.map(run => run.id))];
        const isContradictory = !!ontology && isOutOfReach(ontology), PROVING = 'Checking conjectures…';

        const header = (): vscode.CodeLens[] => {
            if (all.length) {
                const done = claims.filter(one => findingOf(known, one).claim).length;
                const title = !done ? PROVING : done < claims.length ? `Answered ${done} of ${claims.length} claims…`
                    : 'Checking what can exist and which invariants follow…';
                return own(top, all, title);
            }
            const { claims: unasked, isRest } = ontology?.open ?? { claims: [], isRest: !ontology }, isOpen = !isContradictory && (isRest || unasked.length > 0), isAsked = !!ontology && (ontology.claims.length > 0 || !!ontology.redundant?.length || ontology.conflicts.length > 0 || !isRest);
            const what = 'whether the axioms contradict each other, which types can have no instance, which relations and attributes can have no value, whether each conjecture holds, whether each independence claim does, and which invariants follow from the others';
            const why = (isContradictory ? [] : ontology?.conflicts ?? []).flatMap((conflict, i) => conflict.impossible.length ? [lens(top, `$(search) Why there can be ${had([conflict.impossible[0]!], 'no')}`, explainedConflict(conflict, baseName), 'tonto.showProof', uri, undefined, i)] : []).slice(0, SHOWN);
            if (!isOpen) { const { title, tooltip } = whole(ontology!); return [lens(top, title, tooltip, 'tonto.showProof', uri), ...why]; }
            return [isAsked ? lens(top, '$(play) Prove the rest', `This is still known: ${summary(ontology).replace(/^The/, 'the')}. Only the remaining questions are asked.`, 'tonto.proveConjectures', uri)
                : lens(top, `$(play) ${claims.length ? 'Prove all' : 'Check consistency'}`, `Ask the available provers ${what}`, 'tonto.proveConjectures', uri), ...why];
        };
        const said = (one: Written): vscode.CodeLens[] => {
            const isOpen = isIndependence(one), { at } = one, { claim, earlier, reason } = findingOf(known, one), those = runsOf(one, false);
            if (those.length) return own(at, those, PROVING);
            // What stops all of them stands above the header.
            if (all.length && !claim) return [working(at, all, PROVING)];
            // Where the axioms settle the formula, the state that is left shows nothing that they do not say.
            const shown = claim && claim.forced === undefined ? sidesOf(claim).filter(({ found }) => found.state !== undefined) : [];
            if (claim) return [lens(at, verdict(ontology!, claim), reason, 'tonto.showProof', uri, at),
                ...claim.instead ? [lens(at, `$(lightbulb) ${claim.instead.title}`, `If the axioms are right, write ${claim.instead.isMoved ? 'outside of the context' : 'instead'}: ${claim.instead.text}`, 'tonto.settleClaim', uri, at)] : [], ...shown.map(({ isTrue }) => lens(at, `Show where it is ${isTrue}`, `Open a state that satisfies the axioms and in which this is ${isTrue}`, 'tonto.showProof', uri, at, undefined, isTrue))];
            if (isContradictory) return [lens(at, `$(error) Not asked: ${summary(ontology).replace(/^The/, 'the')}`, whole(ontology).tooltip, 'tonto.showProof', uri, at)];
            if (earlier) {
                const gone = earlier === 'independent' ? 'one of the two states that showed this no longer does' : earlier === 'proved' || isOpen ? 'the proof used something that is no longer there' : 'the state that refuted this no longer does';
                return [lens(at, `$(history) Was ${verdictOf({ kind: isOpen ? 'independence' : 'conjecture', verdict: earlier })}: ask again`, `The axioms or the ontology have changed since, and ${gone}.`, 'tonto.proveConjecture', uri, at)];
            }
            return [isOpen ? lens(at, '$(play) Check independence', 'Ask the available provers for a state in which this is true and for one in which it is false', 'tonto.proveConjecture', uri, at)
                : lens(at, '$(play) Prove', 'Ask the available provers whether this holds in every state that satisfies the axioms', 'tonto.proveConjecture', uri, at)];
        };
        const axiom = (one: Written): vscode.CodeLens[] => {
            const { at } = one, { invariant, reason } = findingOf(known, one), those = runsOf(one, true);
            return [...invariant ? [lens(at, `$(info) ${redundancy(invariant)}`, reason, 'tonto.showProof', uri, at)] : [], ...those.length ? own(at, those, `Looking for ${isRule(one) ? 'what it allows and forbids' : 'an example'} with the available provers…`)
                : [lens(at, `$(beaker) ${isRule(one) ? 'Show what it allows and forbids' : 'Show an example'}`, `Have the available provers find ${isRule(one) ? 'a state that the axioms allow, and the smallest change that this one forbids' : 'a state with an example of what this defines'}`, 'tonto.showExamples', uri, at)]];
        };
        return [...header(), ...claims.flatMap(said), ...axioms.flatMap(axiom)];
    }

    /** All claims of a document of axioms, or of the ontology that a file belongs to. */
    async function proveAll(resource?: vscode.Uri): Promise<void> {
        const document = resource ? await vscode.workspace.openTextDocument(resource) : vscode.window.activeTextEditor?.document;
        if (!document || document.uri.scheme !== 'file' || !languages.includes(document.languageId)) {
            void vscode.window.showErrorMessage('Open an ontology or a document of axioms to prove its conjectures.');
            return;
        }
        const ontology = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, cancellable: true, title: `Checking ${path.basename(document.uri.fsPath)}…` }, (_, token) => prove(document.uri, undefined, SECONDS, token));
        if (!ontology) return;
        const isWrong = isOutOfReach(ontology) || ontology.conflicts.length || ontology.claims.some(c => c.verdict === 'refuted');
        const details = 'Show Details', message = `${ontology.ontology} (standalone states): ${summary(ontology).replace(/^The/, 'the')}.`;
        if (await (isWrong ? vscode.window.showWarningMessage(message, details) : vscode.window.showInformationMessage(message, details)) === details) output.show(true);
    }

    const stop = (...ids: number[]) => { for (const run of runs) if (!ids.length || ids.includes(run.id)) run.stop.cancel(); };
    const aboutAt = async (uri: vscode.Uri, at: vscode.Position): Promise<Written> => {
        const one = statementAt((await vscode.workspace.openTextDocument(uri)).getText(), at);
        if (!one) throw new Error('No statement begins there.');
        return one;
    };
    async function checkReasoning(): Promise<void> {
        const capabilities = await client.sendRequest<ReasoningCapabilities>('tonto/reasoningCapabilities');
        output.clear();
        output.appendLine('Reasoning capabilities\n');
        for (const engine of capabilities.engines) {
            output.appendLine(`${engine.name} — ${engine.problem ?? engine.version ?? 'Available'}`);
            if (engine.path) output.appendLine(`Executable ${engine.path}`);
            output.appendLine(engine.tasks);
            output.appendLine(`${engine.bundled ? "Distribution" : "Installation"} ${engine.installation}\n`);
        }
        output.appendLine('Always available\n' + capabilities.builtIn.join('\n'));
        output.appendLine('\nSet VAMPIRE, Z3 or CVC5 to an executable path, then restart the extension host.');
        output.show(true);
    }
    context.subscriptions.push(vscode.commands.registerCommand('tonto.checkReasoningCapabilities', checkReasoning), output, problems, changed, watcher, { dispose: () => { clearTimeout(refreshAnswers); stop(); } },
        client.onNotification('tonto/proofAnswered', answered),
        client.onNotification('tonto/proofWaits', ({ run: id, isWaiting }: ProofWaits) => {
            const run = [...runs].find(one => one.id === id);
            if (!run) return;
            clearTimeout(run.pause);
            // Most waits are over before anybody could read of them.
            run.pause = setTimeout(() => { run.isWaiting = isWaiting; changed.fire(); }, isWaiting ? MOMENT : 0);
        }),
        vscode.languages.registerCodeLensProvider({ scheme: 'file', language: 'tonto-axioms' }, { onDidChangeCodeLenses: changed.event, provideCodeLenses: lensesOf }),
        vscode.languages.registerCodeActionsProvider({ scheme: 'file', language: 'tonto-axioms' }, { provideCodeActions: repairs }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
        vscode.commands.registerCommand('tonto.proveConjectures', proveAll),
        vscode.commands.registerCommand('tonto.proveConjecture', async (uri: vscode.Uri, at: vscode.Position) => { await prove(uri, await aboutAt(uri, at)); }),
        vscode.commands.registerCommand('tonto.showExamples', async (uri: vscode.Uri, at: vscode.Position) => { await exemplify(uri, await aboutAt(uri, at)); }),
        vscode.commands.registerCommand('tonto.showProof', show),
        vscode.commands.registerCommand('tonto.settleClaim', settle),
        vscode.commands.registerCommand('tonto.stopProving', stop),
        // Saving changes no text.
        vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
            if (!contentChanges.length || document.uri.scheme !== 'file' || !languages.includes(document.languageId)) return;
            // The answer to a question that no longer stands there is of no use.
            const there = new Set(Object.values(statementsIn(document.getText())).flat().map(keyOf));
            for (const run of runs) if (run.about && run.uri.toString() === document.uri.toString() && !there.has(keyOf(run.about))) run.stop.cancel();
            doubt(document.uri);
            later();
        }),
        // What was found before the window was loaded, or the document closed, is still known.
        vscode.workspace.onDidOpenTextDocument(({ languageId, uri }) => {
            if (languageId !== 'tonto-axioms') return;
            // A look at a closed document found no statements that a verdict could stand above.
            looked.delete(uri.toString());
            later();
        }),
        // What an open editor shows is what was read, and it says so itself when it follows its file.
        ...[watcher.onDidChange, watcher.onDidCreate, watcher.onDidDelete].map(event => event(uri => {
            // Another ontology can have come to list the axioms, or to have the same name. A state counts as it was saved.
            if (!/\.(tonto|state)$/.test(uri.path) && vscode.workspace.textDocuments.some(d => d.uri.toString() === uri.toString())) return;
            unknown.clear();
            doubt();
            later();
        })));
    later();
}

/** A counterexample as a document that was not saved, beside the axioms. Saving it keeps it as a test of them. */
async function openState(text: string, axioms: vscode.Uri): Promise<void> {
    const place = { viewColumn: vscode.ViewColumn.Beside, preview: false };
    const name = /^state\s+(\S+)/m.exec(text)?.[1] ?? 'Counterexample', open = vscode.workspace.textDocuments;
    for (let i = 1; ; i++) {
        const file = vscode.Uri.joinPath(axioms, '..', `${name}${i === 1 ? '' : i}.state`), uri = file.with({ scheme: 'untitled' });
        const shown = open.find(d => [file.toString(), uri.toString()].includes(d.uri.toString()));
        if (shown?.getText() === text) return void await vscode.window.showTextDocument(shown, place);
        if (shown || await exists(file)) continue;
        const document = await vscode.workspace.openTextDocument(uri), edit = new vscode.WorkspaceEdit();
        edit.insert(uri, new vscode.Position(0, 0), text);
        await vscode.workspace.applyEdit(edit);
        return void await vscode.window.showTextDocument(document, place);
    }
}

const exists = (uri: vscode.Uri) => vscode.workspace.fs.stat(uri).then(() => true, () => false);
