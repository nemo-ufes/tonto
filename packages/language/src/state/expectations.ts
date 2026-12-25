import { change, nearest, onPage, repair, similar } from './repairs.js';
import { isExpectedViolation, isViolation } from '../generated-axioms/ast.js';
import type { Schema } from './schema.js';
import { attempt, fail, type Definition, type Location, type Remedy, type StateDiagnostic, type Violation } from './syntax.js';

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

/** For a violation that the facts do not give. */
const removed = (at: Location): Remedy => onPage(at, page => {
    const node = page.find(at, isViolation), statement = node?.$container;
    if (!node || !isExpectedViolation(statement)) return [];
    return [repair('Stop expecting it', [statement.violations.length > 1 ? page.withoutEntry(at, node.$cstNode!.length) : page.without(statement)])];
});

interface Expected { at: Location; name: string; isConjecture?: boolean; covers(found: StateDiagnostic): boolean }

/** What a state says that it violates (docs/instances-extension.md, section 5.1). */
export class ExpectedViolations {
    private readonly all: Expected[] = [];

    constructor(schema: Schema, violations: readonly Violation[]) {
        for (const violation of violations) attempt(schema.observer, () => {
            const { at, code } = violation;
            if (code === undefined) this.all.push(this.condition(schema, at, violation.name!));
            else if (VIOLATIONS.has(code)) this.all.push({ at, name: `"${code}"`, covers: d => d.code === code });
            else {
                const named = [...schema.invariants, ...schema.conjectures].find(i => !i.unnamed && i.name === code);
                fail(at, 'expected-violation-unresolved', named
                    ? `${code} is the name of ${named.kind === 'invariant' ? 'an invariant' : 'a conjecture'}. Write it without quotation marks.`
                    : `"${code}" is no code of a violation. Write one that an evaluation of this state reports, such as "multiplicity-violated".`,
                { remedy: named ? change(at, [code], true) : onPage(at, page => nearest(code, VIOLATIONS).map(known => repair(`Change to "${known}"`, [page.edit(page.offset(at) + 1, page.offset(at) + 1 + code.length, known)]))) });
            }
        });
    }

    private condition(schema: Schema, at: Location, name: string): Expected {
        const qualified = ({ owner, name }: Definition) => owner ? `${owner}.${name}` : name;
        // The class can be left out, and the qualifier of an imported ontology cannot.
        const short = ({ owner = '', name }: Definition) => /^(.*(\.|::))?/.exec(owner)![0] + name;
        // Nothing here can name what only an imported ontology imports.
        const named = [...schema.invariants, ...schema.conjectures].filter(i => !i.unnamed && !qualified(i).includes('::'));
        const found = named.filter(i => name === qualified(i)), matches = found.length ? found : named.filter(i => name === short(i));
        if (matches.length !== 1) {
            fail(at, 'expected-violation-unresolved', matches.length ? `Several conditions are named ${name}. Write ${matches.map(qualified).join(' or ')}.`
                : `No invariant or conjecture is named ${name}.` + (named.length ? ` The axioms name ${named.map(qualified).join(', ')}.` : ' The axioms of this state name none.') +
                    ' A rule of the language goes by its code, as in "multiplicity-violated".',
            { remedy: matches.length ? change(at, matches.map(qualified)) : similar(at, name, () => named.flatMap(i => [short(i), qualified(i)])) });
        }
        const [{ at: declared, owner, kind }] = matches, isConjecture = kind === 'conjecture', code = isConjecture ? 'conjecture-refuted' : 'invariant-violated';
        schema.observer?.resolved?.(at, matches[0].name, [declared], owner ? schema.locations.get(owner) : undefined);
        return { at, name, isConjecture, covers: d => d.code === code && d.source === declared.source && d.line === declared.line && d.column === declared.column };
    }

    covers(found: StateDiagnostic): boolean {
        return this.all.some(e => e.covers(found));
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
        return [...formulas, ...this.left(found)].map(({ at: { source, line, column } }) => ({ source, line, column, code: 'expectation-not-tested',
            message: `The evaluation of this state ends with ${last}, so this cannot be tested. Expect it in another state.` }));
    }

    private left(found: readonly StateDiagnostic[]): Expected[] {
        return this.all.filter(e => !found.some(d => e.covers(d)));
    }
}
