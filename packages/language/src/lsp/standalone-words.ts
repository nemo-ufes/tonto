import type { Inferred } from '../state/insight.js';
import { conditions, statements } from '../state/recovery.js';
import { givesTypes, introduced, isName, type Token } from '../state/syntax.js';
import { bindsVariable } from './completion-place.js';
import { STEREOTYPES } from '../validation/stereotype-model.js';

const present = 'Where each has at most one value, both have to be present.';

/** What an operator says in an expression, and above all what it says of a missing value (relational-extension.md, 5.2 and 8.4.3). */
const operators: Record<string, string> = {
    and: 'Both sides hold. Each one can rely on what the other one tests.',
    or: 'At least one side holds. Each one can rely on the other one being false.',
    implies: 'If the left side holds, so does the right one. The whole is true wherever the left side is false.',
    iff: 'Both sides hold, or neither does.',
    not: 'The formula that follows is false.',
    in: 'The value on the left is among those on the right. There has to be exactly one on the left.',
    subsets: 'Every value on the left is also on the right. That is so too if there is none on the left.',
    disjoint: 'No value is on both sides. That is so too if there is none on one of them.',
    '=': `Both sides have the same values. ${present}`,
    '!=': `The two sides do not have the same values. ${present}`,
    ...Object.fromEntries(['<', '<=', '>', '>='].map(op => [op, 'Compares two numbers, dates or times. Both have to be present.'])),
    '#': 'How many different values there are. Without any it is `0`, so a count is never absent.',
    '&': 'The values that are on both sides.',
    else: 'The values on the left or, if there are none, those on the right.'
};
const arithmetic: Record<string, string> = { '+': 'The sum of two numbers.', '-': 'The difference of two numbers, or a number with its sign reversed.', '*': 'The product of two numbers.',
    '/': 'The quotient of two numbers. There is none if the divisor is zero.' };
const sets: Record<string, string> = { '+': 'The values that are on either side, each of them once.', '-': 'The values on the left that are not on the right.' };
const tests: Record<string, string> = {
    some: 'There is at least one value. What `and` or `implies` joins to this test can rely on it.',
    no: 'There is no value.', one: 'There is exactly one value.'
};
const quantifiers: Record<string, string> = {
    all: 'The formula after the bar holds for every choice of values for the variables. If there is nothing to choose, that is so too.',
    some: 'The formula after the bar holds for at least one choice of values for the variables.',
    no: 'The formula after the bar holds for no choice of values for the variables.',
    one: 'The formula after the bar holds for exactly one choice of values for the variables.'
};
const aggregates: Record<string, string> = {
    sum: 'Adds up the number after the bar for each choice of values for the variables, so that two equal numbers both count. If there is nothing to choose, it is `0`.',
    min: 'The least of what the expression after the bar gives for each choice of values for the variables. There is none if there is nothing to choose.',
    max: 'The greatest of what the expression after the bar gives for each choice of values for the variables. There is none if there is nothing to choose.'
};
const closures: Record<string, string> = { '+': 'Repeats the step before it: whatever one or more such steps lead to.',
    '*': 'Repeats the step before it: whatever zero or more such steps lead to, which includes the start.' };

/** The steps that no declaration explains. */
const steps: Record<string, string> = {
    instances: 'Everything that instantiates the type, the instances of its subtypes included.',
    types: 'Every type that it instantiates, supertypes included.',
    supertypes: 'Every type that it specializes, directly or not. The type itself is not among them.',
    subtypes: 'Every type that specializes it, directly or not. The type itself is not among them.'
};

const properties: Record<string, string> = {
    unique: 'No two instances of the context share a value of each of these. An instance without a value for one of them clashes with none.',
    acyclic: 'Following this end never leads back to where it began.'
};

const headers: Record<string, string> = {
    axioms: 'Axioms of the ontology that is named after `of`. They apply where the header of the ontology lists this file.',
    state: 'One situation to try the axioms on. What neither its facts nor the definitions give is not the case.',
    like: 'This state starts from the individuals, types and facts of the one named here, and changes what is written below. What follows from them is concluded again, and what that state expects is not taken over. Neither state comes before the other.',
    without: 'Leaves out an individual, a type or a fact of the state after `like`. An individual or a type goes with every fact about it. What only follows from other facts goes with those.',
    former: 'An individual that has ceased to exist. It is an instance of nothing, and only what is past still holds of it, such as its links to events and its const attributes. Say what it was with a rigid type, as a kind is.',
    context: 'What follows in braces is about each instance of this type, `self`, whose members need no `self.` before them.',
    definition: 'What instantiates a type, which pairs a relation has, or within a context what an attribute or an end has. Nothing else adds to it.',
    invariant: 'A condition that has to hold in every state, and within a context for every instance of its type.',
    conjecture: 'A condition that should follow from the axioms. It adds nothing to them, and a state that satisfies them but not this one refutes it.',
    independence: 'A condition that the axioms should leave open, so that it is true in some states and false in others. It adds nothing to them, and any state may do either.',
    let: 'A name for an expression, to use it in others. It adds nothing to the ontology.',
    instanceOf: 'The types that it instantiates. Definitions can give it further ones.',
    specializes: 'The supertypes of a type that belongs to this state alone.',
    expect: 'What this state is an example of. Every check of it evaluates the state and says whether that is so.',
    violation: 'The state is meant to break this, or to refute it if it is a conjecture. Any other violation is still an error.'
};

const before = (tokens: readonly Token[], i: number) => tokens[i - 1]?.text ?? '';
/** Whether a name and what it ranges over follow, and not a set to test. */
const binds = (tokens: readonly Token[], i: number) => [':', 'in', ','].includes(tokens[i + 2]?.text) && tokens[i + 1].text !== '(';

/** Whether this sign belongs to a `let`, after its name and its parameters. */
function names(tokens: readonly Token[], i: number): boolean {
    let last = i - 1;
    if (tokens[last]?.text === ')') while (last > 0 && tokens[last].text !== '(') last--;
    return before(tokens, tokens[last]?.text === '(' ? last - 1 : last) === 'let';
}

/** What a word or a sign of the language says at a place, for which nothing is declared anywhere. */
export function explained(tokens: readonly Token[], i: number, format: 'axioms' | 'state', inferred: Inferred | undefined): string | undefined {
    const { text, closure } = tokens[i], word = (table: Record<string, string>) => Object.hasOwn(table, text) ? table[text] : undefined;
    if (closure) return word(closures);
    if (before(tokens, i) === '.' || inferred?.type && word(steps)) return word(steps);
    if (text === 'not' && tokens[i + 1]?.text === 'in') return 'The value on the left is not among those on the right. There has to be exactly one on the left.';
    if (word(quantifiers) && binds(tokens, i)) return word(quantifiers);
    if (word(aggregates) && binds(tokens, i) && isName(tokens[i + 1].text)) return word(aggregates);
    if (['=', 'iff'].includes(text) && names(tokens, i)) return 'What follows is what the name stands for.';
    if (text === '{' && inferred) return binds(tokens, i) ? 'The values that meet the condition after the bar.' : inferred.type === 'nothing' ? 'No value at all.' : 'The listed values.';
    if (inferred) return word(tests) ?? (inferred.type === 'number' ? word(arithmetic) : word(sets)) ?? word(operators);
    const { found } = statements(format, tokens.slice(0, -1)), statement = found.find(s => s.from <= i && i < s.to);
    if (!statement) return undefined;
    const isDeclaration = i === statement.from + (tokens[statement.from].text === 'former' ? 1 : 0);
    if (text === 'former' && tokens[i + 1]?.text === 'individual') return headers.former;
    if (text === 'individual' && !isDeclaration && introduced(tokens, i)) return 'An individual that is declared where it is a value. Only one with a name can be referred to elsewhere.';
    const head = tokens[statement.from].text, isFirst = i === statement.from || ['axioms', 'state'].includes(text) && i === 0;
    if (isDeclaration && text === 'individual') return format === 'state' ? 'An individual of this state, with the facts about it.' : 'An individual that every state has, with the facts that always hold of it.';
    if (isFirst && format === 'state' && Object.hasOwn(STEREOTYPES, text)) return 'Declares a type that belongs to this state alone.';
    if (word(properties) && before(tokens, i) === ':') return word(properties);
    if (givesTypes(tokens, i)) return headers.instanceOf;
    if (isFirst || ['specializes', 'violation'].includes(text) || text === 'like' && i === statement.from + 2) if (word(headers)) return word(headers);
    if (text === 'let') return word(headers);
    const block = found.filter(b => b.from < statement.from && statement.from < b.end && ['context', 'individual', 'former'].includes(tokens[b.from].text)).at(-1);
    let depth = 0;
    // The sign of the statement itself comes before any other one outside brackets.
    const sign = tokens.findIndex(({ text }, j) => {
        if (j < statement.from) return false;
        if (['(', '{', '['].includes(text)) depth++;
        if ([')', '}', ']'].includes(text)) depth--;
        return !depth && ['=', 'iff'].includes(text);
    });
    const isFormula = [...conditions, 'expect', 'let'].includes(head);
    // Nothing in a fact is an expression.
    if (!isFormula && (format === 'state' || (block ? tokens[block.from].text !== 'context' : tokens[sign]?.text !== 'iff'))) {
        if (head === 'without' && text === 'in') return 'What is before it is left out of the values after it. The others stay.';
        return { '=': 'These are all the values.', in: 'This is one of the values. There can be others.', no: 'There is no value.' }[text];
    }
    if (text === ':' && bindsVariable(tokens, i)) return 'The variable before it stands in turn for each instance of the type after it, or for each of the values.';
    if (isFormula || i !== sign) return text === 'in' ? 'The variable before it stands for each of the values after it in turn.' : word(tests) ?? word(operators);
    if (text === 'iff') {
        return tokens.slice(statement.from, i).some(t => t.text === '(') ? 'Exactly the pairs that meet the condition are related. A fact about them is checked and adds nothing.'
            : 'Something instantiates this type exactly if it instantiates its supertypes and meets the condition. A fact about it is checked and adds nothing.';
    }
    return 'Gives the value of this member for every instance of the context. A fact about it is checked and adds nothing.';
}
