import type { Schema } from './schema.js';
import { attempt, fail, type Definition, type Location, type StateDiagnostic, type Violation } from './syntax.js';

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

interface Expected { at: Location; name: string; covers(found: StateDiagnostic): boolean }

/** What a state says that it violates (docs/instances-extension.md, section 5.1). */
export class ExpectedViolations {
    private readonly all: Expected[] = [];

    constructor(schema: Schema, violations: readonly Violation[]) {
        for (const violation of violations) attempt(schema.observer, () => {
            const { at, code } = violation;
            if (code === undefined) this.all.push(this.invariant(schema, at, violation.name!));
            else if (VIOLATIONS.has(code)) this.all.push({ at, name: `"${code}"`, covers: d => d.code === code });
            else {
                fail(at, 'expected-violation-unresolved', schema.invariants.some(i => !i.unnamed && i.name === code)
                    ? `${code} is the name of an invariant. Write it without quotation marks.`
                    : `"${code}" is no code of a violation. Write one that an evaluation of this state reports, such as "multiplicity-violated".`);
            }
        });
    }

    private invariant(schema: Schema, at: Location, name: string): Expected {
        const qualified = ({ owner, name }: Definition) => owner ? `${owner}.${name}` : name;
        // The class can be left out, and the qualifier of an imported ontology cannot.
        const short = ({ owner = '', name }: Definition) => /^(.*(\.|::))?/.exec(owner)![0] + name;
        // Nothing here can name what only an imported ontology imports.
        const named = schema.invariants.filter(i => !i.unnamed && !qualified(i).includes('::'));
        const found = named.filter(i => name === qualified(i)), matches = found.length ? found : named.filter(i => name === short(i));
        if (matches.length !== 1) {
            fail(at, 'expected-violation-unresolved', matches.length ? `Several invariants are named ${name}. Write ${matches.map(qualified).join(' or ')}.`
                : `No invariant is named ${name}.` + (named.length ? ` The axioms name ${named.map(qualified).join(', ')}.` : ' The axioms of this state name none.') +
                    ' A rule of the language goes by its code, as in "multiplicity-violated".');
        }
        const [{ at: declared, owner }] = matches;
        schema.observer?.resolved?.(at, matches[0].name, [declared], owner ? schema.locations.get(owner) : undefined);
        return { at, name, covers: d => d.code === 'invariant-violated' && d.source === declared.source && d.line === declared.line && d.column === declared.column };
    }

    covers(found: StateDiagnostic): boolean {
        return this.all.some(e => e.covers(found));
    }

    /** What the state was meant to violate and does not. */
    absent(found: readonly StateDiagnostic[]): StateDiagnostic[] {
        return this.left(found).map(({ at: { source, line, column }, name }) => ({ source, line, column, code: 'expected-violation-absent',
            message: `This state does not violate ${name}. Change its facts so that it does, or remove this line.` }));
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
