import * as ast from '../generated-axioms/ast.js';
import { labelsOf, type Cause } from './causes.js';
import type { Individual } from './individual.js';
import { idleOf, neededBy, writtenIn, type Written } from './invariants.js';
import { and, FALSE, not, some, TRUE, type Formula } from './logic.js';
import { enumerate, type Notices } from './notices.js';
import { onPage, repair, statementAt, type Page } from './repairs.js';
import type { Edit, Expression, Location, Repair } from './syntax.js';

/** Under which condition a formula says something. */
const conditionOf = (f: Formula): Formula => f.op === 'implies' ? and(f.args[0], conditionOf(f.args[1]))
    : f.op === 'all' ? some(f.variable, and(f.args[0], conditionOf(f.args[1]))) : TRUE;

/** Where each part of an expression is. */
function* placesIn({ at, args, domains = [] }: Expression): Generator<Location> {
    yield at;
    for (const part of [...args, ...domains.flatMap(d => d.values ?? [])]) yield* placesIn(part);
}

export const asConjecture = (page: Page, { $cstNode }: ast.Invariant): Edit => page.edit($cstNode!.offset, $cstNode!.offset + 'invariant'.length, 'conjecture');

/** What can be done with an invariant or a constraint that says nothing new. A conjecture still says it, and each state tests it. */
export const spared = (page: Page, node: NonNullable<ReturnType<typeof statementAt>>): Repair[] => [
    ...ast.isInvariant(node) ? [repair('Turn into a conjecture, which is tested and constrains nothing', [asConjecture(page, node)])] : [],
    repair(`Remove the ${ast.isInvariant(node) ? 'invariant' : 'constraint'}`, [page.without(node)])
];

/**
 * Looks for invariants that say nothing new, since they follow from the
 * declarations and the other axioms (relational-extension.md, section 10.2).
 * What follows for one individual without a calculation is found, and nothing
 * is said of the rest. Of two that say the same the later one is reported, so
 * that all that are reported can go together.
 */
export class Redundancy {
    /** Where the invariants begin of which this was said. */
    readonly reported: Location[] = [];
    /** The statements of all of these. */
    private readonly gone = new Set<number>();

    constructor(private readonly individual: Individual, private readonly empty: ReadonlySet<string>, isOwn: (at: Location) => boolean, private readonly notices: Notices) {
        const { known, theory } = individual, found: { one: Written; claims: Formula[] }[] = [];
        // From axioms that contradict each other everything follows.
        if (known.follows(FALSE)) return;
        for (const one of writtenIn(theory, isOwn).reverse()) {
            const claims = one.axioms.flatMap(axiom => individual.claimOf(axiom) ?? []), own = one.axioms.flatMap(axiom => individual.statementsOf(axiom)), without = new Set([...this.gone, ...own]);
            if (claims.length < one.axioms.length || !claims.every(claim => known.follows(claim, without))) continue;
            for (const statement of own) this.gone.add(statement);
            found.push({ one, claims });
        }
        for (const { one, claims } of found.reverse()) this.report(one, claims);
    }

    /** As few statements as that takes from which a formula follows, those that stay among them only. */
    private reasonsFor(f: Formula): Cause[] | undefined {
        const { known, causes } = this.individual, enough = known.follows(f, this.gone);
        // Where the declarations suffice, no axiom is needed.
        return enough && known.leastFor(f, [...enough].sort((a, b) => Number(!causes[a].form) - Number(!causes[b].form) || a - b)).sort((a, b) => a - b).map(i => causes[i]);
    }

    private report({ at, axioms, body }: Written, claims: readonly Formula[]): void {
        // Whatever is said of a type without instances follows. What is wrong is that it has none.
        if (axioms.some(axiom => neededBy(this.individual.theory, idleOf(axiom)).some(name => this.empty.has(name)))) return;
        const conditions = claims.map(conditionOf), isConditional = conditions.length > 0 && !conditions.includes(TRUE);
        const excluding = isConditional ? this.reasonsFor(and(...conditions.map(not))) : undefined, reasons = excluding ?? this.reasonsFor(and(...claims));
        if (!reasons) return;
        const labels = labelsOf(reasons, at), named = enumerate(labels);
        const message = !reasons.length ? 'This is true whatever a state says.'
            : excluding ? `This says nothing, since nothing can satisfy its condition.${labels.length ? ` ${named[0].toUpperCase()}${named.slice(1)} exclude${labels.length > 1 ? '' : 's'} it.` : ''}`
                : `This follows from ${named || 'what the ontology declares of its types'}.`;
        this.reported.push(at);
        // That a test in it is always true is no more than a part of this.
        if (body) this.notices.withdraw('presence-test-redundant', placesIn(body));
        this.notices.add('hint', at, 'invariant-redundant', `${message} ${excluding || !reasons.length ? 'Correct it, or remove it.' : 'Write it as a conjecture, which constrains nothing, or remove it.'}`, onPage(at, page => {
            const node = statementAt(page, at);
            return node ? spared(page, node) : [];
        }));
    }
}
