import type { AxiomConflict, Declared, NeededInvariant, ProofReport, ProofStep, ProvedClaim, ProvedOntology, RedundantInvariant, ShownExample } from './proofs.js';
import type { Doubt } from './prove.js';
import type { SavedAs, SavedState } from './saved-states.js';
import { refutation } from './standalone-check.js';
import { enumerate } from './state/notices.js';

/** Why nothing is known of a claim, or with `isSide` of whether its formula can be true, or false. */
const why = (doubt: Doubt, seconds: number, isSide = false): string => ({
    unavailable: 'No external prover is available. Saved states and applicable cached proofs did not settle this question.',
    time: `No answer in ${seconds} second${seconds === 1 ? '' : 's'}. More time may settle it.`,
    calculation: `No proof in ${seconds} second${seconds === 1 ? '' : 's'}. The axioms calculate, and no ${isSide ? 'such state' : 'counterexample'} was found among those that were tried.`,
    infinite: isSide ? 'Nothing was found to exclude it, and no finite state that shows it.' : 'It has no proof, and no finite counterexample was found.',
    kinds: `The only ${isSide ? 'situation' : 'counterexample'} that was found needs an individual of a kind, or of a common subtype, that the ontology does not declare. An ontology that imports it could declare one.`,
    dates: `A ${isSide ? 'situation' : 'counterexample'} was found, but it needs more days or times than there are between those that the axioms name.`,
    unconfirmed: isSide ? 'A situation was found, but no state that an evaluation confirms.' : 'A counterexample was found, but its evaluation did not confirm it.',
    disagreement: `There is a proof that ${isSide ? 'it cannot' : 'it holds'}, and a saved state shows the opposite.`
})[doubt];

/** What would help where a claim is undecided because the axioms calculate. */
export const WITHOUT_Z3 = 'Z3 decides many questions about axioms that calculate, and was not found. Install it beside Vampire, as with "brew install z3" or from https://github.com/Z3Prover/z3.';

/** Some names in a sentence, of which there can be hundreds. */
export const someOf = (all: readonly string[], by: 'or' | 'and' = 'or'): string => enumerate(all.length > 6 ? [...all.slice(0, 5), `${all.length - 5} others`] : all, by);

export const indent = (text: string, by: string) => text.trimEnd().split('\n').map(line => line && by + line).join('\n');

export const step = ({ label, file, line }: ProofStep, display: (file: string) => string, own?: string) => file === undefined ? label : `${label} (${file === own ? 'line ' : `${display(file)}:`}${line})`;
const from = (uses: readonly ProofStep[], display: (file: string) => string, own: string) => uses.length ? `From ${enumerate(uses.map(use => step(use, display, own)))}.` : '';

/** What a conflict leaves impossible, with what specializes it. */
export const impossibleIn = (conflicts: readonly AxiomConflict[]): Declared[] =>
    [...new Map(conflicts.flatMap(c => c.impossible).flatMap(({ kind, name, below }) => [name, ...below].map(one => [one, { kind, name: one }] as const))).values()];

/** What a state would have of some types, relations and attributes: `an instance of Person or a value of Person.friend`, or with `no` that it has neither. */
export function had(all: readonly Declared[], article: 'a' | 'no' = 'a'): string {
    const [types, members] = [all.filter(one => one.kind === 'type'), all.filter(one => one.kind !== 'type')].map(some => some.map(one => one.name));
    return [
        types.length ? `${article === 'a' ? 'an' : 'no'} instance of ${someOf(types)}` : '',
        members.length ? `${article} value of ${someOf(members)}` : ''
    ].filter(Boolean).join(article === 'a' ? ' or ' : ' and ');
}

/** How many of each kind there are. */
const countOf = (all: readonly Declared[]): string[] => (['type', 'relation', 'attribute'] as const).flatMap(kind => {
    const count = all.filter(one => one.kind === kind).length;
    return count ? [`${count} impossible ${kind}${count > 1 ? 's' : ''}`] : [];
});

/** What it would take to resolve a conflict, as far as that is known. */
function remedy({ uses, cures }: AxiomConflict, then: string): string {
    if (!cures.length) return '';
    const axioms = uses.filter(use => use.isAxiom).length;
    const what = axioms > 1 && cures.length === axioms ? axioms === 2 ? 'either of the two axioms' : `any one of the ${axioms} axioms` : enumerate(cures.map(use => use.label), 'or');
    return `If ${what} is left out, ${then}.`;
}

/** Which statements exclude something together. */
export const excluded = ({ uses }: Pick<AxiomConflict, 'uses'>, display: (file: string) => string, own?: string): string =>
    uses.length ? `Excluded by ${enumerate(uses.map(use => step(use, display, own)))}${uses.length > 1 ? ' together' : ''}.` : 'What the ontology declares of its types is enough to exclude it.';

/** What to say where a proof and a state cannot both be right. */
const DEFECT = 'One of the two is wrong, which is a defect in Tonto or in the prover, and worth reporting.';

/** That no state satisfies the axioms, or that there is a proof of this and some state does. */
export function contradictory(found: ProvedOntology, display: (file: string) => string): string {
    const { ontology, consistency, conflicts: [conflict], states } = found, uses = enumerate(conflict.uses.map(use => step(use, display)));
    if (consistency === 'disputed') return `Nothing can be concluded from the axioms of ${ontology}. A contradiction was derived from ${uses || 'the ontology'}, but ${states?.used.length ? `${savedIn(states.used[0], display)} satisfies them` : 'an evaluation finds that they are satisfied where there is nothing but the individuals that they name'}. ${DEFECT}`;
    return [`The axioms of ${ontology} contradict each other, so everything would follow from them. No state satisfies ${uses}.`, remedy(conflict, 'the rest is consistent')].filter(Boolean).join('\n');
}

/** Why something is impossible: the statements that exclude the first of what is, and what follows. */
export function explainedConflict(conflict: AxiomConflict, display: (file: string) => string, own?: string): string {
    const [first, ...others] = impossibleIn([conflict]);
    return [excluded(conflict, display, own), others.length ? `Then there can be ${had(others, 'no')} either.` : '', remedy(conflict, `there can be ${had([first])}`)].filter(Boolean).join('\n');
}

/** Its two sides, in the order in which they are told. */
export const sidesOf = ({ sides }: Pick<ProvedClaim, 'sides'>): { isTrue: boolean; found: ShownExample }[] => sides ? [{ isTrue: true, found: sides.true }, { isTrue: false, found: sides.false }] : [];

/** Give the state name unless the file name already says it. */
export const savedIn = ({ file, state }: SavedState, display: (file: string) => string): string =>
    state === undefined || file.split(/[\\/]/).at(-1) === `${state}.state` ? display(file) : `${state} (${display(file)})`;

/** That a claim is true or false in a state that somebody saved. */
const seenIn = (isTrue: boolean, saved: SavedAs, display: (file: string) => string): string =>
    `It is ${isTrue} in ${savedIn(saved, display)}, which satisfies the axioms.${saved.isUntested ? ' That state has no "expect", so check that it is as you mean it.' : ''}`;

/** That it is true or false there, although there is a proof that it never is. */
const disputed = (isTrue: boolean, { uses, saved }: Pick<ShownExample, 'uses' | 'saved'>, display: (file: string) => string, own: string): string =>
    `There is a proof that it is always ${!isTrue}${uses.length ? `, from ${enumerate(uses.map(use => step(use, display, own)))}` : ''}, but it is ${isTrue} in ${savedIn(saved!, display)}, which satisfies the axioms. ${DEFECT}`;

/** What the verdict on one claim rests on, without the states that show it. With `isShort`, a conflict is explained elsewhere. */
export function explained(claim: ProvedClaim, conflicts: readonly AxiomConflict[], display: (file: string) => string, seconds: number, isShort = false): string {
    const explanation = reasonFor(claim, conflicts, display, seconds, isShort);
    return claim.solver ? explanation + (claim.solver === 'cvc5' ? ' (cvc5)' : ' (bundled Z3 WASM)') : explanation;
}

function reasonFor(claim: ProvedClaim, conflicts: readonly AxiomConflict[], display: (file: string) => string, seconds: number, isShort: boolean): string {
    const { kind, file, verdict, uses, doubt, seconds: tried = seconds, isIdle, missing, state, saved, forced } = claim, conflict = claim.conflict === undefined ? undefined : conflicts[claim.conflict];
    const rounded = (time: number) => Math.round(time * 10) / 10, isOpen = kind === 'independence';
    const vacuous = ({ isTrue, found: { isVacuous, isAlwaysVacuous } }: { isTrue: boolean; found: ShownExample }) => isAlwaysVacuous ? ` It is ${isTrue} only where nothing satisfies its condition.` : isVacuous ? ` Nothing satisfies its condition in the state in which it is ${isTrue}.` : '';
    const admitted = ({ isTrue, found: { saved } }: { isTrue: boolean; found: ShownExample }) => saved ? seenIn(isTrue, saved, display) : `The axioms admit a state in which it is ${isTrue}.`;
    if (verdict === 'independent' && sidesOf(claim).some(side => side.found.saved)) return sidesOf(claim).map(side => admitted(side) + vacuous(side)).join('\n');
    if (verdict === 'independent') return `The axioms admit a state in which it is true and one in which it is false.${sidesOf(claim).map(vacuous).join('')}`;
    if (isOpen && forced === undefined) return sidesOf(claim).map(side => ({ ...side, vacuous: vacuous(side) })).map(({ isTrue, found, vacuous }) => found.verdict === 'found' ? admitted({ isTrue, found }) + vacuous : found.doubt === 'disagreement' ? disputed(isTrue, found, display, file)
        : `Whether it can be ${isTrue} is undecided. ${why(found.doubt!, rounded(found.seconds ?? tried), true)}`).join('\n');
    if (!isOpen && doubt === 'disagreement') return disputed(false, claim, display, file);
    if (!isOpen && verdict === 'refuted' && saved) return seenIn(false, saved, display);
    if (!isOpen && verdict === 'refuted') return state === undefined ? 'The axioms admit a situation in which it is false, for which no state could be written.' : 'The axioms admit a state in which it is false.';
    if (!isOpen && verdict === 'undecided') return why(doubt!, rounded(tried));
    const settled = `It is ${forced} in every state${verdict === 'undecided' ? ', unless the axioms contradict each other, which is undecided' : ''}`;
    if (!isIdle) return `${isOpen ? `${settled}. ` : ''}${from(uses, display, file) || 'No axiom is needed for it. What the ontology declares of its types is enough.'}`;
    // What the proof uses would only be another way to say so.
    return [`${isOpen ? settled : 'It says nothing'}, since ${missing === undefined ? 'nothing can satisfy its condition' : `no state can have ${had([missing])}`}.`,
        ...conflict && !(isShort && conflict.impossible.length) ? [excluded(conflict, display, file), remedy(conflict, missing === undefined ? 'something can satisfy it' : `there can be ${had([conflict.impossible[0]])}`)] : []].filter(Boolean).join('\n');
}

/** What to write in place of an independence claim that is wrong, unless an axiom is. */
const replaced = ({ instead }: ProvedClaim): string => instead ? `If the axioms are right, write instead${instead.isMoved ? ', outside of the context' : ''}: ${instead.text.replace(/\r?\n/g, '\n    ')}` : '';

/** What to call the verdict on a claim. An independence claim is refuted by a proof, and a conjecture by a state. */
export const verdictOf = ({ kind, verdict }: Pick<ProvedClaim, 'kind' | 'verdict'>): string => kind === 'independence' && verdict === 'refuted' ? 'not independent' : verdict;

/**
 * What is wrong with a claim, to be reported where it is written: a conjecture that a state refutes,
 * unless that state is meant to, and an independence claim whose formula the axioms settle.
 */
export function mistakeIn(claim: ProvedClaim, conflicts: readonly AxiomConflict[], display: (file: string) => string, seconds: number): string | undefined {
    const { kind, name, verdict, saved, instead } = claim;
    if (verdict !== 'refuted' || saved?.isExpected) return undefined;
    if (kind === 'independence') return `${name} is not independent. ${explained(claim, conflicts, display, seconds)}${instead ? ' If the axioms are right, write it as a conjecture.' : ''}`;
    return saved ? refutation(name, [savedIn(saved, display)]) : `The axioms admit a state in which ${name} is false, so it does not follow from them. Correct it, or add the axiom that is missing.`;
}

/** Why an invariant says nothing new. */
export function explainedInvariant({ uses, isIdle, file }: RedundantInvariant, display: (file: string) => string): string {
    const said = enumerate(uses.map(use => step(use, display, file)));
    if (isIdle) return `It says nothing, since nothing can satisfy its condition.${uses.length ? ` ${excluded({ uses }, display, file)}` : ''}`;
    return uses.length ? `Follows from ${said}.` : 'It is true whatever a state says.';
}

/** Which of several redundant invariants can go, since one of two that say the same is needed. */
export function spared(redundant: readonly RedundantInvariant[]): string {
    if (redundant.length < 2) return '';
    const staying = redundant.filter(one => one.stays).map(one => one.name);
    return staying.length ? `If the other redundant ones go, ${someOf(staying, 'and')} ${staying.length > 1 ? 'have' : 'has'} to stay.` : `${redundant.length > 2 ? `All ${redundant.length}` : 'Both'} redundant invariants can go together.`;
}

/** Which invariants a saved state shows to be no consequence of the others. */
function shownNeeded(needed: readonly NeededInvariant[], display: (file: string) => string): string {
    if (!needed.length) return '';
    const [first] = needed, isOne = needed.length === 1;
    return isOne ? `${first.name} does not follow from the others, since ${savedIn(first.state, display)} breaks nothing else.`
        : `${someOf(needed.map(one => `${one.name} (${savedIn(one.state, display)})`), 'and')} do not follow from the others, since the state beside each breaks nothing else.`;
}

/** How many claims have each verdict, and how many hold only because nothing satisfies their condition. */
export function tally(claims: readonly ProvedClaim[]): string[] {
    const idle = claims.filter(c => c.isIdle && c.verdict === 'proved').length;
    return ['proved', 'independent', 'refuted', 'not independent', 'undecided'].flatMap(verdict => {
        const count = claims.filter(c => verdictOf(c) === verdict).length;
        return count ? [`${count} ${verdict}${verdict === 'proved' && idle ? ` (${idle < count ? idle : idle > 1 ? 'all' : 'which'} ${idle > 1 ? 'say' : 'says'} nothing)` : ''}`] : [];
    });
}

/** Which saved states the answer builds on, and which it does not although their author may think so. */
function builtOn({ used, unused }: NonNullable<ProvedOntology['states']>, display: (file: string) => string): string {
    const [some, others] = [used, unused].map(all => someOf(all.map(one => savedIn(one, display)), 'and'));
    return [some && `${some} ${used.length > 1 ? 'satisfy' : 'satisfies'} them.`, others && `${others} ${unused.length > 1 ? 'do' : 'does'} not satisfy them, so nothing is concluded from ${unused.length > 1 ? 'those states' : 'that state'}.`].filter(Boolean).join(' ');
}

/** What a prover found, for a person or an agent to read. Every file is named by `display`. */
export function renderProofs({ ontologies }: Pick<ProofReport, 'ontologies'>, display: (file: string) => string, seconds: number): string {
    const entry = ({ name, file, line, column }: { name: string; file: string; line: number; column: number }, verdict: string, ...reasons: string[]) =>
        [`${file.startsWith('query ') ? file : `${display(file)}:${line}:${column}`}  ${verdict}  ${name}`, ...reasons.filter(Boolean).map(text => indent(text, '    '))].join('\n');
    const claim = (one: ProvedClaim, conflicts: readonly AxiomConflict[]) => {
        const { kind, state, saved } = one, verdict = verdictOf(one), reason = explained(one, conflicts, display, seconds, true);
        // Where the axioms settle the formula, the state that is left shows nothing that they do not say.
        if (kind === 'independence') return entry(one, verdict, reason, replaced(one), ...one.forced !== undefined ? [] : sidesOf(one).flatMap(({ isTrue, found }) => found.state === undefined || found.saved ? [] : [`It is ${isTrue} here:`, indent(found.state, '    ')]));
        // A file is there to be opened.
        return state === undefined || saved ? entry(one, verdict, reason) : entry(one, verdict, reason.replace(/\.$/, ':'), indent(state, '    '));
    };
    const about = (found: ProvedOntology) => {
        const { ontology, consistency, conflicts, claims, undecided, redundant, undecidedInvariants = [], needed = [], states } = found;
        if (consistency === 'contradictory' || consistency === 'disputed') return contradictory(found, display);
        const empty = conflicts.filter(c => c.impossible.length), none = impossibleIn(empty);
        const heading = consistency === 'undecided' ? `Whether the axioms of ${ontology} are consistent is undecided. If they are not, a proof from them means nothing.`
            : none.length ? `The axioms of ${ontology} are consistent only without ${had(none)}.` : `The axioms of ${ontology} are consistent${undecided && !undecided.length ? ', every type can have instances, and every relation and attribute can have values' : ''}.`;
        const counts = [...countOf(none), ...tally(claims), redundant?.length ? `${redundant.length} redundant` : ''].filter(Boolean).join(', ');
        return [
            heading,
            found.reasoningNotice ?? '',
            states ? builtOn(states, display) : '',
            undecided?.length ? `Whether there can be ${had(undecided)} is undecided.` : '',
            ...empty.map(one => entry(one.impossible[0], 'impossible', explainedConflict(one, display, one.impossible[0].file))),
            ...claims.map(one => claim(one, conflicts)),
            ...(redundant ?? []).map(one => entry(one, 'redundant', explainedInvariant(one, display))),
            shownNeeded(needed, display),
            // Of what is said of something impossible nothing is reported, although it follows.
            redundant && !redundant.length && !undecidedInvariants.length && !empty.length ? 'No invariant follows from the others.' : '',
            spared(redundant ?? []),
            undecidedInvariants.length ? `Whether ${someOf(undecidedInvariants)} ${undecidedInvariants.length > 1 ? 'follow' : 'follows'} from the others is undecided.` : '',
            found.isWithoutZ3 ? WITHOUT_Z3 : '',
            counts || 'There is no conjecture to prove.'
        ].filter(Boolean).join('\n');
    };
    return ontologies.length ? `Scope: ${ontologies[0].scope} states.\n${ontologies.map(about).join('\n\n')}` : '';
}

/** Whether the axioms are known to be consistent, nothing declared is impossible, every conjecture follows and every independence claim has its two states. */
export const isAllProved = ({ ontologies, diagnostics }: ProofReport): boolean => !diagnostics.length && ontologies.length > 0
    && ontologies.every(({ consistency, claims, conflicts }) => consistency === 'consistent' && !conflicts.some(c => c.impossible.length) && claims.every(claim => ['proved', 'independent'].includes(claim.verdict)));
