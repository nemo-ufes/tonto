import { constraints, isName } from './syntax.js';

/** A constraint as somebody wrote it who expected another notation. */
export interface WrittenConstraint {
    form: string;
    members: string;
    /** The type that each of its members names. */
    owner?: string;
    isInParentheses: boolean;
    /** Where it ends among the words. */
    end: number;
}

/** What a constraint should say that has parentheses or names its type, as `unique Person.name` does for `context Person { unique name }`. */
export function writtenConstraint(words: readonly string[], start = 0): WrittenConstraint | undefined {
    const form = words[start], isInParentheses = words[start + 1] === '(', members: string[] = [], owners = new Set<string>();
    if (!constraints.includes(form)) return undefined;
    for (let i = start + (isInParentheses ? 2 : 1); isName(words[i]); i++) {
        const from = i;
        while (words[i + 1] === '.' && isName(words[i + 2])) i += 2;
        members.push(words[i]);
        owners.add(words.slice(from, Math.max(from, i - 1)).join(''));
        if (words[i + 1] === ',') { i++; continue; }
        if (isInParentheses && words[i + 1] !== ')') return undefined;
        const [owner] = owners;
        return { form, members: members.join(', '), owner: owners.size === 1 && owner ? owner : undefined, isInParentheses, end: isInParentheses ? i + 2 : i + 1 };
    }
    return undefined;
}

export const inItsContext = ({ owner, form, members }: WrittenConstraint) => `context ${owner} { ${form} ${members} }`;

/** For a constraint, or what looks like one, outside of the context that it needs. */
export const withoutContext = (form: string, written?: string) => `A constraint names attributes or ends of one type, in the context of that type. Write "${written ?? `context … { ${form} … }`}".` +
    (form === 'disjoint' && !written ? ' Which types are disjoint is declared in the ontology.' : '');
