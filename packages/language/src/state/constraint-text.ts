import { conditions } from './recovery.js';
import { isName, memberProperties } from './syntax.js';

/** `unique a, b` and the like where no word says what kind of axiom it is, or as somebody wrote it who expected another notation. */
export interface BareConstraint {
    form: string;
    members: readonly string[];
    /** The same as they are written. */
    paths: readonly string[];
    /** The type that each of its members names. */
    owner?: string;
    /** Where it ends among the words. */
    end: number;
}

const forms = [...memberProperties, 'disjoint'];

/** What such a constraint names, also one that has parentheses or names its type, as `unique (Person.name)` does. */
export function bareConstraint(words: readonly string[], start = 0): BareConstraint | undefined {
    const form = words[start], isInParentheses = words[start + 1] === '(', members: string[] = [], paths: string[] = [], owners = new Set<string>();
    if (!forms.includes(form)) return undefined;
    for (let i = start + (isInParentheses ? 2 : 1); isName(words[i]); i++) {
        const from = i;
        while (words[i + 1] === '.' && isName(words[i + 2])) i += 2;
        members.push(words[i]);
        paths.push(words.slice(from, i + 1).join(''));
        owners.add(words.slice(from, Math.max(from, i - 1)).join(''));
        if (words[i + 1] === ',') { i++; continue; }
        if (isInParentheses && words[i + 1] !== ')') return undefined;
        const [owner] = owners;
        return { form, members, paths, owner: owners.size === 1 && owner ? owner : undefined, end: isInParentheses ? i + 2 : i + 1 };
    }
    return undefined;
}

/** The same with the word at the front and a comma between two names, as `name is unique` and `unique name and age` do not have them. */
function inOrder(words: readonly string[], start: number): readonly string[] {
    const last = words.length - 1, isLast = memberProperties.includes(words[last]) && last > start && words[last - 1] !== '.', to = !isLast ? last + 1 : ['is', 'are'].includes(words[last - 1]) ? last - 1 : last;
    if (!isLast && !memberProperties.includes(words[start])) return words;
    const names = words.slice(isLast ? start : start + 1, to), found: string[] = [];
    if (names.includes('(')) return words;
    for (const [i, name] of names.entries()) {
        const isSeparator = i > 0 && [',', 'and'].includes(name);
        if (!isSeparator && name !== '.' && !isName(name)) return words;
        if (!isSeparator && name !== '.' && i && names[i - 1] !== '.' || isSeparator && i === names.length - 1) found.push(',');
        if (!isSeparator) found.push(name);
    }
    return [...words.slice(0, start), isLast ? words[last] : words[start], ...found];
}

/** The formulas that say the same. An operator joins two sets, so of several each pair gets one. There is none for a set alone. */
export function formulasFor({ form, members }: Pick<BareConstraint, 'form' | 'members'>): string[] {
    const each = [...new Set(members)];
    if (form === 'unique') return [`unique ${members.join(', ')}`];
    if (form === 'acyclic') return each.map(member => `acyclic ${member}`);
    const pairs = each.flatMap((a, i) => each.slice(i + 1).map(b => `${a} disjoint ${b}`));
    return pairs.length ? [pairs.join(' and ')] : [];
}

/** The invariants that say what a constraint of a context does. */
export const asInvariants = (constraint: BareConstraint): string => formulasFor(constraint).map(formula => `invariant: ${formula}`).join(' ');

export const inItsContext = (constraint: BareConstraint): string | undefined => constraint.owner && asInvariants(constraint) && `context ${constraint.owner} { ${asInvariants(constraint)} }`;

/**
 * The statements that say in this language what one says that begins with
 * `unique`, `disjoint` or `acyclic`, or whose formula does and cannot be read.
 * `context` is the type whose block it stands in.
 */
export function claimed(statement: readonly string[], context?: string): { text: string; said: string } | undefined {
    const colon = conditions.includes(statement[0]) ? statement.slice(0, 3).indexOf(':') : -1, isClaim = colon > 0, words = inOrder(statement, colon + 1);
    const read = bareConstraint(words, colon + 1);
    if (!read || read.end !== words.length) return undefined;
    // An operator takes any path, and a property only the members of the context.
    const isPath = read.form === 'disjoint' && read.paths.some(path => path.includes('.')) && (read.owner === undefined || (isClaim || !!context) && read.owner !== context);
    const bare: BareConstraint = isPath ? { ...read, members: read.paths, owner: undefined } : read, { owner } = bare;
    if (context && owner && owner !== context) return undefined;
    const [formula] = formulasFor(bare), head = isClaim ? [words[0], ...words.slice(1, colon)].join(' ') + ': ' : 'invariant: ';
    if (!formula || isClaim && bare.form === 'acyclic' && bare.members.length > 1) return undefined;
    const text = isClaim ? head + formula : asInvariants(bare);
    if (!context && !isPath) return owner ? { text: `context ${owner} { ${text} }`, said: withoutContext(bare.form, `context ${owner} { ${text} }`) } : undefined;
    return { text, said: !isClaim ? `Say what kind of axiom this is. Write "${text}".`
        : bare.form === 'disjoint' ? `"disjoint" stands between two sets. Write "${formula}".` : `Name ${bare.members.length > 1 ? 'the attributes or ends' : 'the attribute or the end'} after "${bare.form}"${bare.members.length > 1 ? ', with a comma between them' : ''}. Write "${formula}".` };
}

/** For a constraint, or what looks like one, outside of the context that it needs. */
export const withoutContext = (form: string, written?: string): string => form === 'disjoint' && !written
    ? 'Write "disjoint" between two sets, as in "invariant: Cat.instances disjoint Dog.instances". Which types are disjoint is declared in the ontology.'
    : `"${form}" is about attributes or ends of one type, in the context of that type. Write "${written ?? `context … { invariant: ${form} … }`}".`;
