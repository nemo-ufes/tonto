import type { AxiomDocument } from './evaluate.js';
import { enumerate } from './notices.js';
import { comments, tokenize } from './parse.js';
import { relations, stateHeaders } from './recovery.js';
import { change, nearest, onPage, Page, repair, together } from './repairs.js';
import { isName, type Location, type Remedy, type StateDiagnostic, type Token } from './syntax.js';

/** One of the states that a file describes. Everything else in the file is blank in its text, so each place is that of the file. */
export interface StateDocument extends AxiomDocument {
    /** Where it begins, and its name. A header that cannot be read gives none. */
    readonly at: Location;
    readonly name?: string;
    readonly title?: Token;
    /** Where it names the state that it starts from, and the name of that state in its own header. */
    readonly base?: { readonly at: Token; readonly title: Token };
    /** The names of the other states of the file. */
    readonly others: readonly string[];
    /** The ontology that its header names, or that of the state where its references lead. */
    readonly ontology?: string;
    /** The texts of the states that it starts from, of which the first names the ontology. Without them it cannot be read. */
    readonly bases?: readonly string[];
    /** True only for a resolved chain of zero or more "like" steps from "of". */
    readonly isStandalone: boolean;
    /** What is wrong with the names of states that it depends on. */
    readonly problems: readonly StateDiagnostic[];
    /** Whether the file has another state. */
    readonly isOneOfSeveral: boolean;
}

interface Part { text: string; at: Location; name?: Token; relation?: string; other?: Token }

/** A state that says nothing but which one it is about is as long as one with everything written out. */
function partsOf(source: string, text: string): Part[] {
    const tokens = tokenize(source, text).slice(0, -1), later = stateHeaders(tokens).filter(from => from > 0);
    return [0, ...later].map((from, i) => {
        const to = later[i] ?? tokens.length, [, name, word, other] = tokens.slice(from, to), last = tokens[to - 1], relation = word && relations.includes(word.text) ? word.text : undefined;
        // Around a state that is alone there is nothing to leave out, and what is not closed goes on to the end.
        const begin = i ? tokens[from].offset : 0, end = i < later.length ? last.offset + last.text.length : text.length;
        return { text: text.slice(0, begin).replace(/[^\r\n]/g, ' ') + text.slice(begin, end), at: tokens[from] ?? { source, line: 1, column: 1 }, ...name && isName(name.text) && { name },
            ...relation && { relation }, ...relation && other && isName(other.text) && { other } };
    });
}

/** The text of a file, divided into its states. What is written above a state goes with it, as does the rest of the line on which it ends. */
export function stretches(text: string): string[] {
    const tokens = tokenize('', text).slice(0, -1), notes = comments(text);
    const ends = stateHeaders(tokens).filter(from => from > 0).map(from => {
        const { line, offset, text: brace } = tokens[from - 1], note = notes.filter(note => note.line === line && note.offset > offset && note.offset < tokens[from].offset).at(-1);
        return note ? note.offset + note.text.length : offset + brace.length;
    });
    return [0, ...ends].map((from, i) => text.slice(from, ends[i]));
}

/** The states that a file describes. Each of them is read, checked and evaluated on its own. */
export function statesOf({ source, text }: AxiomDocument): StateDocument[] {
    const parts = partsOf(source, text), called = (name: string) => parts.filter(part => part.name?.text === name);
    const page = new Page(source, text, 'state', (part = text) => tokenize(source, part), () => undefined);
    const problem = ({ line, column }: Location, code: string, message: string, remedy?: Remedy): StateDiagnostic => {
        const repairs = remedy?.(new Map([[source, page]]));
        return { source, line, column, code, message, ...repairs?.length ? { repairs } : {} };
    };
    const names = [...new Set(parts.flatMap(({ name }) => name ? [name.text] : []))];

    const repeated = ({ name }: Part): StateDiagnostic[] => {
        const same = name ? called(name.text) : [];
        if (same.length < 2) return [];
        const lines = same.map(({ name }) => String(name!.line)), other = same.find(part => part.name !== name)!.name!;
        return [problem(name!, 'duplicate-state-name', `${same.length === 2 ? 'Two' : same.length} states of this file are named ${name!.text}, on ${new Set(lines).size > 1 ? 'lines' : 'line'} ${enumerate([...new Set(lines)])}. Give each a name of its own.`,
            other.offset < name!.offset ? onPage(name!, page => {
                const { text } = name!, free = page.unused([2, 3, 4, 5, 6, 7, 8, 9].map(n => `${text}${n}`));
                return [repair(`Change to "${free}"`, [page.edit(name!.offset, name!.offset + text.length, free)])];
            }) : undefined)];
    };
    const unresolved = ({ relation, other }: Part, own?: string): StateDiagnostic[] => {
        if (!other || called(other.text).length) return [];
        const others = names.filter(name => name !== own);
        return [problem(other, 'state-reference-unresolved', `No state of this file is named ${other.text}. ${others.length ? `It has ${enumerate(others)}. ` : ''}` +
            `Only "of" is followed by an ontology.`, together(change(other, nearest(other.text, others)), !others.length || relation === 'of' ? change(page.tokens[page.index(other) - 1], ['of']) : undefined))];
    };

    return parts.map((part): StateDocument => {
        const { text, at, name, relation, other } = part, chain = [part], problems = repeated(part), base = relation !== 'of' && other ? called(other.text) : [];
        let isComplete = true;
        for (let last = part; last.relation !== 'of' && last.other;) {
            const { other, name } = last, found = called(other.text), [next] = found;
            if (found.length !== 1) {
                problems.push(...found.length ? repeated(next) : unresolved(last, name?.text));
                isComplete = false;
                break;
            }
            const start = chain.indexOf(next);
            if (start >= 0) {
                const cycle = [...chain.slice(start), next].map(({ name }) => name!.text);
                // A state leading into the cycle also fails if selected alone.
                // Point at the cycle itself so the file reports each error once.
                problems.push(problem(next.other!, 'state-reference-cycle', cycle.length === 2 ? `${cycle[0]} starts from itself. Name another state, or its ontology after "of".`
                    : `These states start from each other: ${cycle.join(' → ')}. One of them has to name its ontology after "of".`));
                isComplete = false;
                break;
            }
            chain.push(next);
            last = next;
        }
        const root = chain.at(-1)!, bases = chain.slice(1).reverse().map(({ text }) => text);
        const isStandalone = isComplete && root.relation === 'of' && !!root.other && chain.every(one => one === root || one.relation === 'like');
        return { source, text, at, isStandalone, name: name?.text, title: name, ontology: isComplete && root.relation === 'of' ? root.other?.text : undefined, bases: isComplete ? bases : undefined,
            ...base.length === 1 && { base: { at: other!, title: base[0].name! } }, others: names.filter(one => one !== name?.text), problems, isOneOfSeveral: parts.length > 1 };
    });
}

/** The one that somebody points at, or the one above. */
export const stateAt = (states: readonly StateDocument[], { line, column }: Pick<Location, 'line' | 'column'>): StateDocument =>
    states.filter(({ at }) => at.line < line || at.line === line && at.column <= column).at(-1) ?? states[0];

/** What to call a state where its file would not tell which one is meant. */
export const calledIn = ({ name, isOneOfSeveral }: Partial<StateDocument>, file: string): string => isOneOfSeveral && name ? `${name} (${file})` : file;

/** Nobody can tell which state of a file is meant. The caller knows how to name one. */
export class StateSelectionError extends Error {}

/** The state of a file that somebody asks about. One that is alone needs no name. */
export function selected(document: AxiomDocument, name?: string): StateDocument {
    const states = statesOf(document), names = [...new Set(states.flatMap(({ name }) => name ?? []))];
    if (name === undefined && states.length > 1) throw new StateSelectionError(`This file has ${states.length} states: ${enumerate(names)}.`);
    return (name === undefined ? states[0] : states.find(state => state.name === name)) ??
        (() => { throw new StateSelectionError(`No state of this file is named ${name}.${names.length ? ` It has ${enumerate(names)}.` : ''}`); })();
}

/** A state with those that it starts from, which it cannot be read without. */
export function readable({ text, bases = [] }: Pick<StateDocument, 'text' | 'bases'>): string {
    if (!bases.length) return text;
    return [...bases, text].map(one => one.trim()).join('\n\n') + '\n';
}

/** The text of a file as far as a state and those that it starts from fill it. */
export function placed({ text, bases = [] }: Pick<StateDocument, 'text' | 'bases'>): string {
    const all = [...bases, text], longest = all.reduce((a, b) => b.length > a.length ? b : a);
    return all.length === 1 ? text : longest.split('').map((blank, i) => all.find(one => one[i]?.trim())?.[i] ?? blank).join('');
}
