import { getDirectGeneralizations } from '../utils/generalizations.js';
import { writeMultiplicity } from '../validation/derivation-checks.js';
import { canSpecializeByStereotype } from '../validation/stereotype-model.js';
import { Analysis, Change, type Interval, type Read, type Reading } from './analysis.js';
import { Existence } from './existence.js';
import type { Notify } from './notices.js';
import { onPage, repair, statementAt, together } from './repairs.js';
import type { Schema, Slot } from './schema.js';
import type { Definition, Edit, Location, Remedy, StateDiagnostic } from './syntax.js';

const list = (items: string[]) => [...new Set(items)].join(', ');

/**
 * What the definitions commit to, whatever a state contains
 * (relational-extension.md, 8.4.1 and 8.7).
 */
export class Checks {
    readonly errors: StateDiagnostic[] = [];

    constructor(private readonly schema: Schema, private readonly analysis: Analysis, private readonly notify: Notify) {
        const { ends, completions } = Existence.of(schema), marked = new Set([...ends, ...completions]);
        for (const [name, def] of schema.definitions) if (def.body.op !== 'historical') this.checkType(name, def);
        for (const slot of schema.slots) {
            if (!slot.defined || slot.relation?.stereotype === 'instantiation') continue;
            this.checkFlag(slot);
            // An end is not computed at all, so how many values an equation gives does not matter.
            if (!marked.has(slot)) this.checkMultiplicity(slot);
        }
        for (const slot of schema.relations) if (slot.relation!.stereotype === 'comparative') this.checkComparison(slot);
        for (const slot of marked) if (slot.equation) this.error(slot.equation.at, 'end-computed', !ends.has(slot)
            ? `${slot.owner}.${slot.name} says when an instance of ${slot.owner} was completed, and that decides what else holds of it. So a state gives it. A planned end is an attribute without "@end", and can be computed.`
            : `${slot.owner}.${slot.name} says when an instance of ${slot.owner} ceased to exist, and only what exists has computed values. A state gives this one. A planned end is an attribute without "@end", and can be computed.`);
        this.checkConstraints();
    }

    private error({ source, line, column }: Location, code: string, message: string, remedy?: Remedy): void {
        this.errors.push({ source, line, column, code, message, remedy });
    }

    /** Another stereotype for a type, if what it specializes and what specializes it allow that. */
    private restereotyped(name: string, stereotype: string): Remedy | undefined {
        const { classes, edits } = this.schema, type = classes.get(name)!;
        const fits = getDirectGeneralizations(type).every(general => canSpecializeByStereotype(stereotype, general.stereotype)) &&
            [...classes.values()].every(other => !getDirectGeneralizations(other).includes(type) || canSpecializeByStereotype(other.stereotype, stereotype));
        return fits ? this.schema.inOntology(`Make ${name} a ${stereotype}`, [edits.stereotype(type, stereotype)]) : undefined;
    }

    /** Leave an invariant out, where the ontology says as much or will. */
    private withoutStatement(at: Location, title: string, edits: Array<Edit | undefined> = []): Remedy {
        return onPage(at, page => {
            const node = statementAt(page, at);
            return [node && edits.every(e => e !== undefined) ? repair(title, [page.without(node), ...edits], !edits.length) : undefined];
        });
    }

    private checkType(name: string, def: Definition): void {
        const { stereotype } = this.schema.classes.get(name)!, condition = this.analysis.condition(def);
        if (stereotype === 'mixin') {
            this.notify('information', def.at, 'modal-analysis-unavailable',
                `The condition of the mixin ${name} does not show which of its instances could cease to be one.`);
        }
        if (!condition) return;
        const { reads } = condition, said = (found: Read[]) => list(found.map(r => r.label));
        const changing = reads.filter(r => r.change !== Change.Fixed), relational = reads.filter(r => r.relational);
        const [, mixin] = /^(role|phase|historicalRole)(Mixin)?$/.exec(stereotype) ? [stereotype, stereotype.endsWith('Mixin') ? 'Mixin' : ''] : [];
        if (['subkind', 'category'].includes(stereotype) && changing.length) {
            const [slot, ...others] = new Set(changing.map(r => r.slot)), { edits } = this.schema;
            const isFixable = slot && !others.length && !slot.relation && !slot.equation && !slot.addOnly;
            this.error(changing[0].at, 'rigid-definition-reads-mutable',
                `${name} is a ${stereotype}, so its instances never leave it. Its definition reads ${said(changing)}, which can change.`, together(
                isFixable ? this.schema.inOntology(`Make ${slot.owner}.${slot.name} const`, [edits.fixed(slot)]) : undefined,
                this.restereotyped(name, (relational.length ? 'role' : 'phase') + (stereotype === 'category' ? 'Mixin' : ''))));
        }
        if (stereotype.startsWith('phase') && relational.length) {
            this.notify('warning', def.at, 'phase-definition-not-intrinsic',
                `${name} is a ${stereotype}, but its definition reads ${said(relational)}, which depends on other entities. A role${mixin} is defined that way.`, this.restereotyped(name, `role${mixin}`));
        }
        if (/^(role|phase)/.test(stereotype) && !changing.length) {
            this.notify('warning', def.at, 'anti-rigid-definition-immutable',
                `${name} is a ${stereotype}, but nothing that its definition reads can change, so no instance could leave it. Use ${mixin ? 'category' : 'subkind'} if that is meant.`, this.restereotyped(name, mixin ? 'category' : 'subkind'));
        }
        if (/^role/.test(stereotype) && !relational.length && !this.isRelational(name)) {
            this.notify('warning', def.at, 'role-definition-intrinsic',
                `${name} is a ${stereotype}, but its definition reads only what is intrinsic to the entity. A phase${mixin} is defined that way.`, this.restereotyped(name, `phase${mixin}`));
        }
        if (stereotype.startsWith('historicalRole')) this.checkLasting(name, def, condition);
    }

    // The candidates of a role can already be in another one.
    private isRelational(name: string): boolean {
        return this.parents(name).some(p => /^(role|historicalRole)/.test(this.schema.classes.get(p)!.stereotype) || this.isRelational(p));
    }

    private parents(name: string): string[] {
        return getDirectGeneralizations(this.schema.classes.get(name)!).map(p => this.schema.vocabulary.key(p));
    }

    private checkLasting(name: string, def: Definition, condition: Reading): void {
        const { stereotype } = this.schema.classes.get(name)!, code = 'historical-definition-can-lapse';
        const lasting = `${name} is a ${stereotype}, which nobody leaves once in it, but`;
        if (condition.change === Change.Mutable) {
            this.error(condition.because?.at ?? def.at, code, `${lasting} its condition can become false again: ${condition.because?.text ?? 'what it reads can change'}.`);
        }
        const temporary = this.parents(name).filter(p => this.analysis.membership(p).change === Change.Mutable);
        if (temporary.length) this.error(def.at, code, `${lasting} its instances can leave ${list(temporary)}.`);
    }

    private label(slot: Slot): string {
        return slot.name ? `${slot.owner}.${slot.name}` : `The end of ${slot.relation!.name ?? slot.forward.name ?? 'the relation'} at ${slot.target}`;
    }

    /** Where a flag or a multiplicity of this end is written. */
    private place(slot: Slot): Location {
        const { relation, forward } = slot;
        if (!relation) return slot.equation!.at;
        const written = slot === forward ? relation.targetMeta ?? relation.targetCardinality : relation.sourceMeta ?? relation.sourceCardinality;
        return this.schema.vocabulary.location(written ?? relation);
    }

    // A written flag still holds. Only a history can break it.
    private checkFlag(slot: Slot): void {
        const flag = slot.constant ? 'const' : slot.addOnly ? 'addOnly' : undefined;
        if (!flag) return;
        const { change, because } = this.analysis.implied(slot);
        if (change <= (slot.constant ? Change.Fixed : Change.Growing)) return;
        this.notify('hint', this.place(slot), 'definition-flag-not-implied',
            `${this.label(slot)} is ${flag}, which its definition alone does not ensure${because ? `: ${because.text}` : ''}. Check it over a history.`,
            this.schema.inOntology(`Remove "${flag}" from the ontology`, [this.schema.edits.unflagged(slot, flag)]));
    }

    private checkMultiplicity(slot: Slot): void {
        const derived: Interval | undefined = slot.relation ? this.analysis.partners(slot) : this.analysis.equation(slot);
        if (!derived?.known) return;
        const prefix = slot.relation?.stereotype === 'material' ? 'material-cardinality' : 'definition-multiplicity';
        const { lower, upper } = slot.bounds, place = this.place(slot), label = this.label(slot), found = writeMultiplicity(derived);
        const both = { lower: Math.max(lower, derived.lower), upper: Math.min(upper, derived.upper) };
        if (both.lower > both.upper) {
            this.error(place, prefix + '-mismatch', `${label} is ${slot.label}, but its definition gives ${found}. No number of values satisfies both.`);
        } else if (lower < derived.lower || upper > derived.upper) {
            this.notify('warning', place, prefix + '-weaker', `${label} is ${slot.label}, but its definition gives ${found}. Write ${writeMultiplicity(both)}.`,
                this.schema.inOntology(`Write ${writeMultiplicity(both)} in the ontology`, [this.schema.edits.multiplicity(slot, both)]));
        } else if (lower > derived.lower || upper < derived.upper) {
            this.notify('hint', place, prefix + '-narrower',
                `${label} is ${slot.label}, but its definition alone gives ${found}. The multiplicity is a further constraint, checked in each state.`);
        }
    }

    /** A comparison reads its participants through the aspects it is derived from (relational-extension.md, 2.7.4). */
    private checkComparison(slot: Slot, grounds = this.grounds(slot), at = slot.predicate?.at, seen = new Set<Slot>()): void {
        if (!slot.predicate || !grounds.length || seen.has(slot)) return;
        seen.add(slot);
        const { lineage } = this.schema;
        // An aspect, something more specific, or a supertype of one.
        const isGround = (types: Set<string>) => grounds.some(g => types.has(g) || types.size && [...types].every(t => lineage.get(g)!.has(t)));
        for (const read of this.analysis.predicate(slot)?.reads ?? []) {
            const { slot: member, types = [] } = read;
            if (member?.relation?.stereotype === 'comparative' && member.forward.predicate) {
                this.checkComparison(member.forward, grounds, at, seen);
                continue;
            }
            const allowed = member?.relation && member.kind === 'entity' ? member.relation.stereotype === 'characterization' && isGround(lineage.get(member.forward.owner)!)
                // What a value consists of comes with the attribute that has it.
                : member ? !lineage.has(member.owner) || isGround(lineage.get(member.owner)!) : types.length && types.every(isGround);
            if (!allowed) this.error(seen.size > 1 ? at! : read.at, 'comparative-reads-beyond-ground',
                `${slot.relation!.name ?? slot.name} compares by ${list(grounds)}, but its definition reads ${read.label}.`);
        }
    }

    private grounds(slot: Slot): string[] {
        return slot.relation!.derivedFrom.map(g => this.schema.vocabulary.key(g.ref!));
    }

    private checkConstraints(): void {
        for (const [{ at, kind, unnamed, owner, body }, [slot, ...others]] of this.schema.properties) {
            if (kind !== 'invariant' || body.op !== 'unique' || others.length || slot.owner !== owner) continue;
            if (slot.relation) {
                const said = slot.inverse!.bounds.upper === 1;
                this.notify('hint', at, 'unique-restates-multiplicity', `This says that each ${slot.target} has at most one ${owner}. ` +
                    (said ? `The multiplicity at the ${owner} end already does. Remove this invariant.` : `Write that as a maximum of one at the ${owner} end.`), said ? this.withoutStatement(at, 'Remove the invariant')
                    : this.withoutStatement(at, `Write a maximum of one at the ${owner} end instead`, [this.schema.edits.multiplicity(slot.inverse!, { ...slot.inverse!.bounds, upper: 1 })]));
                continue;
            }
            // A name says that somebody wants to refer to it.
            const { edits } = this.schema, isSaid = slot.unique;
            if (isSaid || unnamed) this.notify('hint', at, 'unique-belongs-to-declaration', isSaid ? `${owner}.${slot.name} is declared "unique" in the ontology already. Remove this invariant.`
                : `The ontology can say this of one attribute, as in "${slot.name}: unique ${slot.target}".`,
                isSaid ? this.withoutStatement(at, 'Remove the invariant') : this.withoutStatement(at, `Declare ${owner}.${slot.name} "unique" instead`, [edits.unique(slot)]));
        }
        for (const { body, owner, at } of this.schema.invariants) {
            if (body.op !== 'disjoint' || !owner) continue;
            const [a, b] = body.args.map(arg => arg.op === 'atom' || arg.op === '.' && !arg.closure && arg.args[0].name === 'self'
                ? this.schema.slots.find(s => s.name === arg.name && this.schema.lineageOf(owner).has(s.owner)) : undefined);
            const within = a && b && (a === b || this.schema.narrows(a, b) ? [a, b] : this.schema.narrows(b, a) ? [b, a] : undefined);
            if (!within) continue;
            const [specific, general] = within.map(s => s.name!);
            this.notify('warning', body.at, 'disjoint-ends-related', `${a === b ? `This compares ${specific} with itself` : `Every value of ${specific} is one of ${general}`}, so it leaves ${specific} empty. Write "no ${specific}" if that is meant.`,
                onPage(at, page => { const formula = statementAt(page, at)?.formula.$cstNode; return [formula && repair(`Write "no ${specific}"`, [page.edit(formula.offset, formula.end, `no ${specific}`)])]; }));
        }
        for (const { owner, body, at } of this.schema.invariants) {
            const [read] = body.args;
            const implicit = read?.op === 'atom' || read?.op === '.' && !read.closure && read.args[0].op === 'atom' && read.args[0].name === 'self';
            if (body.op !== 'one' || !owner || !implicit) continue;
            const slot = this.schema.slots.find(s => s.owner === owner && s.name === read.name);
            // Where that is its multiplicity already, the invariant follows from it.
            if (!slot || slot.bounds.lower === 1 && slot.bounds.upper === 1) continue;
            this.notify('hint', at, 'one-restates-multiplicity', `Give ${owner}.${slot.name} the multiplicity [1] instead of this invariant.`,
                this.withoutStatement(at, `Write [1] at ${owner}.${slot.name} instead`, [this.schema.edits.multiplicity(slot, { lower: 1, upper: 1 })]));
        }
    }
}
