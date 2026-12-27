/** One attribute or end with its values in a state, as `age = 18`. */
export interface Fact {
    readonly owner: string;
    readonly name: string;
    readonly values: readonly string[];
    /** Whether it is written in braces, also with one value. */
    readonly isSet: boolean;
}

export interface Member { readonly isFormer?: boolean; readonly name: string; readonly types: readonly string[]; readonly facts: readonly Fact[] }

type Part =
    | { readonly op: 'individual'; readonly individual: Member }
    /** Of something that is declared elsewhere, as `Ana.age = 18`. */
    | { readonly op: 'fact'; readonly fact: Fact }
    /** A type that the state introduces, a claim, an expectation or a comment. */
    | { readonly op: 'line'; readonly text: string };

const isNote = (text: string) => text.startsWith('//'), isExpectation = (text: string) => /^expect\b/.test(text);

/** The parts of a list that commas separate, but for those within quotes and brackets. */
function split(list: string): string[] {
    const found: string[] = [];
    let depth = 0, isQuoted = false, from = 0;
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (isQuoted) { if (c === '\\') i++; else isQuoted = c !== '"'; }
        else if (c === '"') isQuoted = true;
        else if ('{(['.includes(c)) depth++;
        else if ('})]'.includes(c)) depth--;
        else if (c === ',' && !depth) { found.push(list.slice(from, i)); from = i + 1; }
    }
    return [...found, list.slice(from)].map(one => one.trim()).filter(Boolean);
}

function factOf(owner: string, name: string, value: string): Fact {
    const isSet = value.startsWith('{');
    return { owner, name, isSet, values: isSet ? split(value.slice(1, -1)) : [value] };
}

export const valueOf = ({ values, isSet }: Fact): string => isSet ? `{${values.join(', ')}}` : values.join(', ');
const sayFact = (fact: Fact) => `${fact.name} = ${valueOf(fact)}`;
const isSame = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(x => b.includes(x));
const keyOf = ({ owner, name }: Fact) => `${owner}.${name}`;

/** What two states differ in. Of an individual that only one of them has, the links to it are no difference of their own. */
export type Difference =
    | { readonly fact: readonly [Fact | undefined, Fact | undefined] }
    | { readonly individual: readonly [Member | undefined, Member | undefined] }
    | { readonly line: readonly [string | undefined, string | undefined] };

/**
 * A state that `Situation` has written, taken apart so that something in it
 * can be changed. It reads only what is written there, one statement in a line.
 */
export class Draft {
    private constructor(readonly header: string, private readonly parts: readonly Part[]) {}

    static read(text: string): Draft {
        const all = text.split('\n').map(line => line.trim()).filter(Boolean), [header, ...lines] = all.slice(all.findIndex(line => !isNote(line))), parts: Part[] = [];
        lines.pop();
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i], [, former, name, types, opens] = /^(former )?individual (\S+?)(?::| instanceOf) (.+?)( \{)?$/.exec(line) ?? [];
            if (name) {
                const facts: Fact[] = [];
                if (opens) while (lines[++i] !== '}') {
                    const at = lines[i].indexOf(' = ');
                    if (at > 0) facts.push(factOf(name, lines[i].slice(0, at), lines[i].slice(at + 3)));
                }
                parts.push({ op: 'individual', individual: { ...former && { isFormer: true }, name, types: split(types), facts } });
                continue;
            }
            const [, owner, member, value] = !isNote(line) && !isExpectation(line) && /^([^\s="(]+)\.([^\s."(]+) = (.*)$/.exec(line) || [];
            parts.push(owner ? { op: 'fact', fact: factOf(owner, member, value) } : { op: 'line', text: line });
        }
        return new Draft(header, parts);
    }

    get individuals(): readonly Member[] {
        return this.parts.flatMap(part => part.op === 'individual' ? [part.individual] : []);
    }

    get facts(): readonly Fact[] {
        return this.parts.flatMap(part => part.op === 'individual' ? part.individual.facts : part.op === 'fact' ? [part.fact] : []);
    }

    /** What is claimed of several things at once, or of something that is declared elsewhere. */
    get claims(): readonly string[] {
        return this.parts.flatMap(part => part.op === 'line' && /^[^\s"(]+\(/.test(part.text) ? [part.text] : []);
    }

    private changed(change: (part: Part) => Part | undefined): Draft {
        return new Draft(this.header, this.parts.flatMap(part => change(part) ?? []));
    }

    private eachFact(change: (fact: Fact) => Fact | undefined): Draft {
        return this.changed(part => {
            if (part.op === 'line') return part;
            if (part.op === 'individual') return { op: 'individual', individual: { ...part.individual, facts: part.individual.facts.flatMap(fact => change(fact) ?? []) } };
            const fact = change(part.fact);
            return fact && { op: 'fact', fact };
        });
    }

    /** With other values for something. Without any, nothing is said of it. */
    giving(fact: Fact, values: readonly string[]): Draft {
        return this.eachFact(one => keyOf(one) !== keyOf(fact) ? one : values.length ? { ...one, values } : undefined);
    }

    typing(name: string, types: readonly string[]): Draft {
        return this.changed(part => part.op === 'individual' && part.individual.name === name ? { op: 'individual', individual: { ...part.individual, types } } : part);
    }

    withoutLine(text: string): Draft {
        return this.changed(part => part.op === 'line' && part.text === text ? undefined : part);
    }

    /** Without some individuals and whatever is said of them. */
    without(names: ReadonlySet<string>): Draft {
        const isGone = (part: Part) => part.op === 'individual' ? names.has(part.individual.name) : part.op === 'fact' ? names.has(part.fact.owner)
            : !isNote(part.text) && (part.text.match(/[\p{L}\p{N}_]+/gu) ?? []).some(word => names.has(word));
        return this.changed(part => isGone(part) ? undefined : part).eachFact(fact => {
            const values = fact.values.filter(value => !names.has(value));
            return values.length ? { ...fact, values } : undefined;
        });
    }

    /** Nothing but some individuals. */
    only(names: ReadonlySet<string>): Draft {
        return this.changed(part => part.op === 'individual' && names.has(part.individual.name) ? part : undefined);
    }

    /** The formulas that it says are true in it. */
    get expectations(): readonly string[] {
        return this.parts.flatMap(part => part.op === 'line' ? /^expect: (.*)$/.exec(part.text)?.[1] ?? [] : []);
    }

    /** Without the formulas that it shows to be true, which a check reads and not a person. What it is expected to violate stays, since the state is an error without that. */
    get unexpecting(): Draft {
        return this.changed(part => part.op === 'line' && part.text.startsWith('expect:') ? undefined : part);
    }

    /** What matters first, and after a comment the individuals that do not. */
    arranged(rest: ReadonlySet<string>, isLess: (fact: Fact) => boolean, note: string): Draft {
        const last = this.parts.filter(part => part.op === 'individual' && rest.has(part.individual.name)), first = this.parts.filter(part => !last.includes(part)).map((part): Part => {
            if (part.op !== 'individual') return part;
            const { facts } = part.individual;
            return { op: 'individual', individual: { ...part.individual, facts: [...facts.filter(fact => !isLess(fact)), ...facts.filter(isLess)] } };
        });
        return new Draft(this.header, last.length && first.length ? [...first, { op: 'line', text: note }, ...last] : [...first, ...last]);
    }

    differences(other: Draft): Difference[] {
        const [mine, others] = [this, other].map(draft => new Map(draft.individuals.map(one => [one.name, one]))), found: Difference[] = [], gone = new Set<string>();
        for (const name of new Set([...mine.keys(), ...others.keys()])) {
            const pair = [mine.get(name), others.get(name)] as const;
            if (!pair[0] || !pair[1]) gone.add(name);
            if (!pair[0] || !pair[1] || !isSame(pair[0].types, pair[1].types) || !pair[0].isFormer !== !pair[1].isFormer) found.push({ individual: pair });
        }
        const [own, rest] = [this.without(gone), other.without(gone)], [facts, changed] = [own, rest].map(draft => new Map(draft.facts.map(fact => [keyOf(fact), fact])));
        for (const key of new Set([...facts.keys(), ...changed.keys()])) {
            const pair = [facts.get(key), changed.get(key)] as const;
            if (!pair[0] || !pair[1] || !isSame(pair[0].values, pair[1].values)) found.push({ fact: pair });
        }
        for (const line of own.claims) if (!rest.claims.includes(line)) found.push({ line: [line, undefined] });
        for (const line of rest.claims) if (!own.claims.includes(line)) found.push({ line: [undefined, line] });
        return found;
    }

    /** The state, with a comment after some of its lines. */
    write({ header = this.header, note }: { header?: string; note?: (of: Fact | Member | string) => string | undefined } = {}): string {
        const noted = (text: string, of: Fact | Member | string) => { const said = note?.(of); return said ? `${text} // ${said}` : text; };
        const lines = this.parts.flatMap(part => {
            if (part.op === 'line') return [noted(part.text, part.text)];
            if (part.op === 'fact') return [noted(`${part.fact.owner}.${sayFact(part.fact)}`, part.fact)];
            const { individual } = part, { name, types, facts, isFormer } = individual, head = `${isFormer ? 'former ' : ''}individual ${name}: ${types.join(', ')}`;
            return facts.length ? [noted(`${head} {`, individual), ...facts.map(fact => noted(sayFact(fact), fact)), '}'] : [noted(head, individual)];
        });
        return `${header}\n${lines.join('\n')}\n}\n`;
    }
}
