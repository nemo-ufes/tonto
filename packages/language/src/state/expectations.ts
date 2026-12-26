import { enumerate } from './notices.js';
import { References, type Statement } from './references.js';
import { change, nearest, onPage, repair, similar } from './repairs.js';
import { isExpectedViolation, isViolation } from '../generated-axioms/ast.js';
import type { Schema } from './schema.js';
import { attempt, fail, quoted, type Definition, type Location, type Remedy, type StateDiagnostic, type Violation } from './syntax.js';

/**
 * What a state can be an example of breaking. The other codes say that a
 * document cannot be read, or that an axiom is wrong whatever the state.
 */
export const VIOLATIONS: ReadonlySet<string> = new Set([
    'invariant-violated', 'multiplicity-violated', 'coverage-violated', 'disjointness-violated', 'subsets-violated', 'redefinition-violated',
    'exact-set-mismatch', 'membership-contradicts-definition', 'tuple-contradicts-definition', 'definition-exceeds-ground',
    'comparative-not-supervenient', 'parthood-cycle', 'constitution-cycle', 'invalid-ultimate-sortal', 'incompatible-classifications',
    'missing-common-subtype', 'categorizer-enumeration-violated', 'instance-is-its-own-base', 'instance-not-specializing-base',
    'instantiation-cycle', 'order-conflict'
]);

/** What is found of an axiom. Any number of them share the code, so a state says which one it means. */
const OF_AXIOMS: ReadonlySet<string> = new Set(['invariant-violated', 'conjecture-refuted']);

/** The rules of the language, which have no other name than their code. */
export const RULES: ReadonlySet<string> = new Set([...VIOLATIONS].filter(code => !OF_AXIOMS.has(code)));

/** For a violation that the facts do not give. */
const removed = (at: Location): Remedy => onPage(at, page => {
    const node = page.find(at, isViolation), statement = node?.$container;
    if (!node || !isExpectedViolation(statement)) return [];
    return [repair('Stop expecting it', [statement.violations.length > 1 ? page.withoutEntry(at, node.$cstNode!.length) : page.without(statement)])];
});

/** Each of these in place of an entry of the list. */
const instead = (at: Location, entries: Iterable<string>, batchSafe = false): Remedy => onPage(at, page => {
    const cst = page.find(at, isViolation)?.$cstNode;
    return cst ? [...entries].map(entry => repair(`Write ${entry}`, [page.edit(cst.offset, cst.end, entry)], batchSafe)) : [];
});

interface Expected { at: Location; name: string; isConjecture?: boolean; covers(found: StateDiagnostic): boolean }

/** An entry that does not say which axiom it means. Only what the state violates can tell. */
interface Unclear { at: Location; name: string; text: string; place?: string }

/** What a state says that it violates (docs/instances-extension.md, section 5.1). */
export class ExpectedViolations {
    private readonly all: Expected[] = [];
    private readonly open: Unclear[] = [];
    private readonly references: References;

    constructor(private readonly schema: Schema, violations: readonly Violation[]) {
        this.references = References.of(schema);
        for (const { at, name, quotation } of violations) attempt(schema.observer, () => {
            if (quotation) this.quotation(at, quotation, name);
            else this.condition(at, name!);
        });
    }

    private condition(at: Location, name: string): void {
        const { references, schema } = this, matches = references.called(name);
        if (matches.length !== 1) {
            const names = references.all.flatMap(s => s.name ? references.to(s, true) ?? [] : []), other = references.all.flatMap(s => s.name ? [] : references.to(s) ?? [])[0];
            const known = names.length ? ` The axioms name ${names.join(', ')}.` : ' The axioms of this state name none.';
            fail(at, 'expected-violation-unresolved', matches.length ? `Several conditions are named ${name}. Write ${matches.map(s => references.to(s, true)).join(' or ')}.`
                : `No invariant or conjecture is named ${name}.${known}${other ? ` One without a name is quoted as it is written, as in ${other}.` : ''} A rule of the language goes by its code, as in "multiplicity-violated".`,
            { remedy: matches.length ? change(at, matches.map(s => references.to(s, true)!)) : similar(at, name, () => references.names) });
        }
        const [statement] = matches;
        schema.observer?.resolved?.(at, statement.name!, [statement.at], statement.place ? schema.locations.get(statement.place) : undefined);
        this.expect(at, name, matches);
    }

    private quotation(at: Location, { text, at: from }: { text: string; at: Location }, place?: string): void {
        const { references, schema } = this, mark = quoted(text)!, name = place ? `${place}.${mark}` : mark;
        const refuse = (message: string, entries: Iterable<string>, batchSafe = false) => fail(at, 'expected-violation-unresolved', message, { remedy: instead(at, entries, batchSafe) });
        if (!place && RULES.has(text)) {
            this.all.push({ at, name, covers: d => d.code === text });
            return;
        }
        const found = references.reading(text, place);
        if (found.length > 1) {
            const each = found.map(([s]) => references.to(s, true) ?? mark);
            refuse(`Several axioms read ${mark}. Write ${enumerate(each, 'or')}.`, each);
        }
        if (found.length) {
            const [[statement]] = found, owner = place && schema.locations.get(place);
            if (owner) schema.observer?.resolved?.(at, place.slice(place.lastIndexOf('.') + 1), [owner]);
            schema.observer?.quoted?.({ text, at: from }, statement.from, statement.at);
            this.expect(at, name, found[0]);
            return;
        }
        const named = references.named(text, place), [known] = !place ? references.called(text) : [];
        if (known) refuse(`${text} is the name of ${known.isConjecture ? 'a conjecture' : 'an invariant'}. Write it without quotation marks.`, [text], true);
        if (named.length) refuse(`What reads ${mark} has a name. Write ${enumerate(named.map(s => references.to(s)!), 'or')}.`, named.map(s => references.to(s)!), named.length === 1);
        // A formula does not look like a code.
        if (!place && !OF_AXIOMS.has(text) && /^[a-z]+(-[a-z]+)+$/.test(text)) {
            refuse(`"${text}" is no code of a violation. Write one that an evaluation of this state reports, such as "multiplicity-violated".`, nearest(text, RULES).map(code => `"${code}"`));
        }
        this.open.push({ at, name, text, place });
    }

    /** Several axioms with the same text in the same class are false together. */
    private expect(at: Location, name: string, statements: readonly Statement[]): void {
        const [{ isConjecture }] = statements, code = isConjecture ? 'conjecture-refuted' : 'invariant-violated';
        this.all.push({ at, name, isConjecture, covers: d => d.code === code && statements.some(({ at: { source, line, column } }) => d.source === source && d.line === line && d.column === column) });
    }

    covers(found: StateDiagnostic): boolean {
        return this.isExpected(found) || this.open.length > 0 && OF_AXIOMS.has(found.code);
    }

    private isExpected(found: StateDiagnostic): boolean { return this.all.some(e => e.covers(found)); }

    /** The entries that leave open which axiom is meant, with those that the state violates once it is evaluated. */
    unclear(found?: readonly StateDiagnostic[]): StateDiagnostic[] {
        if (!this.open.length) return [];
        const { references } = this, violated = [...new Set(found?.filter(d => OF_AXIOMS.has(d.code) && !this.isExpected(d)).flatMap(d => references.at(d) ?? []))];
        const isRefuted = violated.length > 0 && violated.every(s => s.isConjecture), each = violated.flatMap(s => references.to(s) ?? []), list = each.join(', ');
        const others = this.all.length ? 'no axiom that is not listed already' : 'no axiom', said = !found ? '' : each.length ? ` This state ${isRefuted ? 'refutes' : 'violates'} ${enumerate(each)}.` : ` This state violates ${others}.`;
        return this.open.map(({ at: { source, line, column }, at, name, text, place }): StateDiagnostic => {
            const isCode = !place && OF_AXIOMS.has(text), near = isCode ? [] : references.similar(text, place);
            // What the state violates and what resembles the text together are the likeliest.
            const entries = [...new Set([...near.filter(entry => each.includes(entry)), ...list ? [list] : [], ...near])];
            return { source, line, column, code: 'expected-violation-unresolved',
                message: (isCode ? `${name} does not say which ${text === 'conjecture-refuted' ? 'conjecture' : 'axiom'}. Write its name, or quote one that has no name as it is written.`
                    : `No axiom${place ? ` of ${place}` : ''} without a name reads ${name.slice(place ? place.length + 1 : 0)}.`) + said,
                remedy: entries.length ? instead(at, entries) : found ? removed(at) : undefined };
        });
    }

    /** What the state was meant to violate and does not. */
    absent(found: readonly StateDiagnostic[]): StateDiagnostic[] {
        const violation = found.find(d => VIOLATIONS.has(d.code));
        return this.left(found).map(({ at, name, isConjecture }): StateDiagnostic => {
            const { source, line, column } = at;
            return isConjecture && violation ? { source, line, column, code: 'expectation-not-tested',
                message: `Only a state that satisfies the axioms refutes a conjecture, and this one is an example of ${violation.code}. Expect it in another state.` }
                : { source, line, column, code: 'expected-violation-absent', remedy: removed(at),
                    message: `This state does not ${isConjecture ? 'refute' : 'violate'} ${name}. Change its facts so that it does, or remove this line.` };
        });
    }

    /** How many of the conjectures that the state is meant to refute it does refute. */
    refuted(found: readonly StateDiagnostic[]): number {
        return this.all.filter(e => e.isConjecture && found.some(d => e.covers(d))).length;
    }

    /** What an evaluation that ended early leaves open. */
    untested(found: readonly StateDiagnostic[], formulas: readonly Definition[]): StateDiagnostic[] {
        const last = found.at(-1)!.code;
        return [...formulas, ...this.left(found), ...this.open].map(({ at: { source, line, column } }) => ({ source, line, column, code: 'expectation-not-tested',
            message: `The evaluation of this state ends with ${last}, so this cannot be tested. Expect it in another state.` }));
    }

    private left(found: readonly StateDiagnostic[]): Expected[] {
        return this.all.filter(e => !found.some(d => e.covers(d)));
    }
}
