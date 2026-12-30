import type { AxiomConflict, AxiomExamples, ProofReport, ShownExample } from './proofs.js';
import { contradictory, excluded, explainedConflict, had, indent, step, WITHOUT_Z3 } from './proof-report.js';
import type { Doubt } from './prove.js';
import { Draft, type Fact, type Member } from './state/draft.js';
import { formatStandalone } from './state/format.js';
import { enumerate } from './state/notices.js';

/** Why an example that was looked for is not there. */
const whyNone = (doubt: Doubt, seconds: number): string => ({
    unavailable: 'No external prover is available. Saved states and cached proofs did not settle this question.',
    time: `None was found in ${seconds} second${seconds === 1 ? '' : 's'}. More time may settle it.`,
    calculation: `None was found in ${seconds} second${seconds === 1 ? '' : 's'}. The axioms calculate, and only some numbers were tried.`,
    infinite: 'No finite one was found, and no proof that there is none.',
    kinds: 'The only one that was found needs an individual of a kind, or of a common subtype, that the ontology does not declare. An ontology that imports it could declare one.',
    dates: 'One was found, but it needs more days or times than there are between those that the axioms name.',
    unconfirmed: 'One was found, but its evaluation did not confirm it.',
    disagreement: 'There is a proof that there is none, and a saved state shows the opposite.'
})[doubt];

/** How files are named, and how long each state was looked for. */
interface Manner { display: (file: string) => string; seconds: number }

/** One of the states that show an axiom, with what to say above it, or what to say where there is none. */
interface Told { text: string; state?: string }

/** What the axioms allow, or an instance or a value of what is defined. */
function allowedBy({ kind, satisfied, file }: AxiomExamples, { display, seconds }: Manner): Told {
    const { verdict, state, uses, doubt } = satisfied, isInvariant = kind === 'invariant';
    if (verdict === 'undecided') return { text: `Whether ${isInvariant ? 'the axioms allow a state that it says something of' : 'a state has an example of it'} is undecided. ${whyNone(doubt!, seconds)}` };
    if (verdict === 'none') return { text: `${isInvariant ? 'No state that satisfies the axioms meets its condition.' : 'No state has an example of it.'}${uses.length ? ` ${excluded({ uses }, display, file)}` : ''}` };
    if (state === undefined) return { text: `The axioms allow a situation that ${isInvariant ? 'satisfies' : 'shows'} it, for which no state could be written.` };
    return { text: isInvariant ? 'Allowed:' : 'Example:', state };
}

/** What an evaluation says of an invariant, without a name that stands above it already. */
const reasonOf = (name: string, message = ''): string => message.startsWith(`${name} fails. `) ? message.slice(name.length + 8) : message.startsWith(`${name} fails `) ? `it${message.slice(name.length)}` : message;

/** What an invariant forbids that nothing else does. */
function forbiddenBy({ name, change, file }: AxiomExamples, { verdict, state, message, uses, doubt }: ShownExample, { display, seconds }: Manner): Told {
    if (verdict === 'undecided') return { text: `Whether it forbids anything that the other axioms allow is undecided. ${whyNone(doubt!, seconds)}` };
    if (verdict === 'none') return { text: uses.length ? `It forbids nothing that ${enumerate(uses.map(use => step(use, display, file)))} ${uses.length > 1 ? 'do' : 'does'} not forbid already.` : 'It forbids nothing, since it is always true.' };
    if (state === undefined) return { text: 'It forbids a situation that the other axioms allow, for which no state could be written.' };
    const reason = reasonOf(name, message);
    return { text: change === undefined ? `Forbidden${reason && `, since ${reason.replace(/\.$/, '')}`}:` : `Forbidden ${change}${reason ? `: ${reason}` : '.'}`, state };
}

/** Why there is nothing to show of an axiom about something impossible. */
const missingFrom = ({ missing, file }: AxiomExamples, conflict: AxiomConflict | undefined, { display }: Manner): string[] =>
    [`There can be ${had([missing!], 'no')}, so there is nothing to show.`, ...conflict ? [explainedConflict(conflict, display, file)] : []];

/** The two states of an invariant, if they differ in only one thing. */
const pairOf = ({ satisfied, broken, change }: AxiomExamples) => change === undefined ? undefined : [satisfied, broken!].map(({ state }) => Draft.read(state!)) as [Draft, Draft];

/** The individuals that only the state that breaks an invariant has. Of any other change the words say everything. */
function addedIn([allowed, forbidden]: readonly [Draft, Draft]): string {
    const names = new Set(allowed.individuals.map(one => one.name)), added = forbidden.only(new Set(forbidden.individuals.map(one => one.name).filter(name => !names.has(name))));
    return added.individuals.length ? formatStandalone('state', added.write())!.trimEnd().split('\n').slice(1, -1).map(line => line.slice(4)).join('\n') : '';
}

/** What a state lacks because the ontology gives no name to an association that it requires. */
export const unsaidIn = (unsaid: readonly string[]): string =>
    ['The ontology requires these links too, and no fact can state them until it names an end of each:', ...unsaid.map(one => `    ${one}`)].join('\n');

/** The states that show what axioms say, for a person or an agent to read. */
export function renderExamples({ ontologies }: Pick<ProofReport, 'ontologies'>, display: (file: string) => string, seconds: number): string {
    const manner = { display, seconds }, told = ({ text, state }: Told) => [text, ...state === undefined ? [] : [indent(state, '    ')]];
    const reports = ontologies.map(found => {
        const { ontology, consistency, conflicts, examples = [], situations = [] } = found, explained = new Set<number>();
        if (consistency === 'contradictory' || consistency === 'disputed') return contradictory(found, display);
        const about = (one: AxiomExamples): string[] => {
            const { broken, change, conflict = -1 } = one, pair = pairOf(one);
            if (one.missing !== undefined) {
                // Often one mistake leaves nothing to show of many axioms.
                if (explained.has(conflict)) return [`There can be ${had([one.missing], 'no')}, as above.`];
                explained.add(conflict);
                return missingFrom(one, conflicts[conflict], manner);
            }
            const forbidden = broken && forbiddenBy(one, broken, manner), added = pair && addedIn(pair);
            return [...told(allowedBy(one, manner)), ...forbidden ? change === undefined ? told(forbidden) : [forbidden.text, ...added ? [indent(added, '    ')] : []] : []];
        };
        const parts = [
            ...examples.map(one => [`${display(one.file)}:${one.line}:${one.column}  ${one.name}`, ...about(one).map(text => indent(text, '    '))].join('\n')),
            ...situations.map((one, i) => [`query ${i + 1}  ${one.formula}`, ...told(situation(one, manner)).map(text => indent(text, '    '))].join('\n'))
        ];
        return [...parts, ...parts.length && found.isWithoutZ3 ? [WITHOUT_Z3] : [], ...parts.length && found.failedProvers ? [found.reasoningNotice!] : []].join('\n\n') || `The axioms of ${ontology} say nothing that a state could show.`;
    }).join('\n\n');
    return ontologies.length ? `Scope: ${ontologies[0].scope} states.\n${reports}` : '';
}

/** A state in which a formula is true, or why there is none. */
function situation({ verdict, state, uses, doubt, message }: ShownExample, { display, seconds }: Manner): Told {
    if (verdict === 'undecided') return { text: `Whether a state makes it true is undecided. ${doubt ? whyNone(doubt, seconds) : message}` };
    if (verdict === 'none') return { text: `No state that satisfies the axioms makes it true.${uses.length ? ` ${excluded({ uses }, display, '')}` : ''}` };
    return state === undefined ? { text: 'The axioms admit a situation that makes it true, for which no state could be written.' } : { text: 'This state makes it true:', state };
}

/** What an editor shows of an axiom: two texts that differ in one line, or a single one with all there is to say. */
export interface ExampleView {
    allowed?: string;
    forbidden?: string;
    text?: string;
    /** The states themselves, for a reader to save as tests. */
    tests: string[];
    /** Why an example could not be saved as a test. */
    saveNotes?: string[];
}

/** How wide a line of a comment may be. Two of them stand side by side. */
const WIDTH = 100;

/** A text as a comment. What goes on in the next line is indented. */
export const comment = (text: string): string => text.split('\n').flatMap(line => {
    const margin = /^ */.exec(line)![0], lines: string[] = [];
    let current = margin;
    for (const word of line.trim().split(' ')) {
        if (current.trim() && current.length + word.length >= WIDTH) { lines.push(current); current = `${margin}    `; }
        current += `${current.trim() ? ' ' : ''}${word}`;
    }
    return [...lines, current].map(one => `// ${one}`.trimEnd());
}).join('\n');

/** An axiom as its author wrote it, within its context. */
function statementOf({ text, owner, column }: AxiomExamples): string {
    // The first line begins where the statement does, and the others are as far to the right as in the document.
    const lines = text.split('\n').map((line, i) => i ? line.slice(Math.min(/^\s*/.exec(line)![0].length, column - 1)) : line);
    if (!owner) return lines.join('\n');
    return lines.length > 1 ? `context ${owner} {\n${lines.map(line => `    ${line}`).join('\n')}\n}` : `context ${owner} { ${text} }`;
}

export function viewOf(one: AxiomExamples, conflicts: readonly AxiomConflict[], manner: Manner): ExampleView {
    const { satisfied, broken, missing, conflict = -1 } = one, found = [satisfied, ...broken ? [broken] : []], pair = pairOf(one);
    // One that lacks something is an error in a check, and no test.
    const tests = found.flatMap(({ state, unsaid }) => state !== undefined && !unsaid ? [state] : []), lacking = found.flatMap(one => one.unsaid ?? []);
    // Two states can lack a link of the same association for different individuals, and one name helps both.
    const lackOf = (one: string) => one.slice(one.indexOf(' requires ')), unsaid = lacking.filter((one, i) => lacking.findIndex(other => lackOf(other) === lackOf(one)) === i);
    const said = [statementOf(one), ...unsaid.length ? [unsaidIn(unsaid)] : []].join('\n');
    const forbidden = broken && forbiddenBy(one, broken, manner), format = (text: string) => formatStandalone('state', text) ?? text;
    const allowed = allowedBy(one, manner);
    const saveNote = (shown: ShownExample, description: Told, label: string) => shown.unsaid
        ? [`The ${label} requires links whose association ends need names. See the example for the ends to name.`]
        : shown.state === undefined ? [description.text] : [];
    const saveNotes = missing === undefined
        ? [...saveNote(satisfied, allowed, one.kind === 'invariant' ? 'allowed state' : 'example'), ...broken && forbidden ? saveNote(broken, forbidden, 'forbidden state') : []]
        : missingFrom(one, conflicts[conflict], manner);
    const saving = { tests, ...saveNotes.length ? { saveNotes } : {} };
    if (!pair) {
        const all = missing === undefined ? [allowed, ...forbidden ? [forbidden] : []] : [{ text: saveNotes.join('\n') }];
        // What a definition gives is computed, and stands nowhere in the state.
        const shows = (text: string, state?: string) => one.kind === 'definition' && state !== undefined ? text.replace(/:$/, `, in which ${enumerate(Draft.read(state).expectations)}:`) : text;
        return { text: [comment(said), ...all.map(({ text, state }: Told) => [comment(shows(text, state)), ...state === undefined ? [] : [format(Draft.read(state).unexpecting.write())]].join('\n').trimEnd())].join('\n\n') + '\n', ...saving };
    }
    // The same words stand above both, so that only the change is marked as one.
    const header = /^state (\S+?)(?:Holds)? of (\S+) \{$/.exec(pair[0].header)!, differences = pair[0].differences(pair[1]), above = comment(`${said}\n${forbidden!.text}`);
    const nameOf = (of: Fact | Member | string) => typeof of === 'string' ? of : 'owner' in of ? `${of.owner}.${of.name}` : of.name;
    const write = (side: 0 | 1) => {
        const word = side ? 'forbidden' : 'allowed', notes = new Map(differences.flatMap(one => {
            const sides = 'fact' in one ? one.fact : 'individual' in one ? one.individual : one.line, own = sides[side];
            return own === undefined ? [] : [[nameOf(own), sides[1 - side] === undefined ? `${word} with this` : word] as const];
        }));
        return `${above}\n${format(pair[side].unexpecting.write({ header: `state ${header[1]} of ${header[2]} {`, note: of => notes.get(nameOf(of)) }))}`;
    };
    return { allowed: write(0), forbidden: write(1), ...saving };
}

/** Whether each example that was asked for was found. */
export const isAllShown = ({ ontologies, diagnostics }: ProofReport): boolean => !diagnostics.length && ontologies.length > 0
    && ontologies.every(({ consistency, examples = [], situations = [] }) => !['contradictory', 'disputed'].includes(consistency) && [...examples.flatMap(({ satisfied, broken }) => broken ? [satisfied, broken] : [satisfied]), ...situations].every(({ state }) => state !== undefined));
