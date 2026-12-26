import { isSame, isUnbounded, Multiplicities } from './multiplicities.js';
import { enumerate } from './notices.js';
import { References, type Statement } from './references.js';
import { change, nearest, onPage, repair, similar } from './repairs.js';
import { isExpectedViolation, isViolation } from '../generated-axioms/ast.js';
import type { Schema, Slot } from './schema.js';
import { attempt, fail, quoted, type Definition, type Location, type Remedy, type StateDiagnostic, type Violation } from './syntax.js';

const MULTIPLICITY = 'multiplicity-violated';

/**
 * What a state can be an example of breaking. The other codes say that a
 * document cannot be read, or that an axiom is wrong whatever the state.
 */
export const VIOLATIONS: ReadonlySet<string> = new Set([
    'invariant-violated', 'unique-violated', MULTIPLICITY, 'coverage-violated', 'disjointness-violated', 'subsets-violated', 'redefinition-violated', 'refined-type-violated',
    'exact-set-mismatch', 'membership-contradicts-definition', 'tuple-contradicts-definition', 'definition-exceeds-ground',
    'comparative-not-supervenient', 'parthood-cycle', 'constitution-cycle', 'inherence-cycle', 'historical-dependence-cycle',
    'relator-binds-one', 'depends-on-bearer', 'end-before-beginning', 'part-outside-event', 'participant-outside-event', 'invalid-ultimate-sortal', 'incompatible-classifications',
    'missing-common-subtype', 'categorizer-enumeration-violated', 'instance-is-its-own-base', 'instance-not-specializing-base',
    'instantiation-cycle', 'order-conflict'
]);

/** What is found of an axiom. Any number of them share the code, so a state says which one it means. */
const OF_AXIOMS: ReadonlySet<string> = new Set(['invariant-violated', 'conjecture-refuted', 'unique-violated']);

/** The rules of the language, which have no other name than their code. The ontology says which multiplicity there is where. */
export const RULES: ReadonlySet<string> = new Set([...VIOLATIONS].filter(code => !OF_AXIOMS.has(code) && code !== MULTIPLICITY));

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

/** An entry that does not say which axiom or multiplicity it means. Only what the state violates can tell. */
interface Unclear { at: Location; name: string; text: string; place?: string; isMultiplicity?: boolean }

const concerns = ({ isMultiplicity }: Unclear, { code }: StateDiagnostic) => isMultiplicity ? code === MULTIPLICITY : OF_AXIOMS.has(code);

/** What a state says that it violates (docs/instances-extension.md, section 5.1). */
export class ExpectedViolations {
    private readonly all: Expected[] = [];
    private readonly open: Unclear[] = [];
    private readonly references: References;
    private readonly independences: References;
    private readonly multiplicities: Multiplicities;

    constructor(private readonly schema: Schema, violations: readonly Violation[]) {
        this.references = References.of(schema);
        this.independences = new References(schema.independences);
        this.multiplicities = new Multiplicities(schema);
        for (const { at, name, quotation, multiplicity } of violations) attempt(schema.observer, () => {
            if (quotation) this.quotation(at, quotation, name);
            else if (multiplicity) this.multiplicity(at, name!, multiplicity);
            else this.condition(at, name!);
        });
    }

    private refuse(at: Location, message: string, entries: Iterable<string>, batchSafe = false): never {
        fail(at, 'expected-violation-unresolved', message, { remedy: instead(at, entries, batchSafe) });
    }

    /** What a state writes for some multiplicities that it could violate. */
    private written(slots: Iterable<Slot | undefined>): string[] {
        return [...new Set([...slots].flatMap(s => s && !isUnbounded(s) ? this.multiplicities.to(s) ?? [] : []))];
    }

    private multiplicity(at: Location, name: string, { label, bounds, isOpposite }: NonNullable<Violation['multiplicity']>): void {
        const { multiplicities } = this, there = (slot: Slot) => isOpposite ? slot.inverse : slot;
        const named = multiplicities.called(name), text = isOpposite ? `${label} ${name}` : `${name} ${label}`;
        if (!named.length && this.schema.classes.has(name)) {
            const entries = [...multiplicities.all].flatMap(([entry, s]) => s.owner === name && isSame(s, bounds) ? [entry] : []);
            this.refuse(at, `${name} is a class. Write which of its attributes or ends has the multiplicity ${label}${entries.length ? `, as in ${entries[0]}` : ''}.`, entries);
        }
        if (!named.length) {
            const above = multiplicities.inherited(name), entries = this.written((above.length ? above : multiplicities.similar(name)).map(there));
            this.refuse(at, above.length ? `${name} is declared as ${enumerate(above.map(s => `${s.owner}.${name.slice(name.lastIndexOf('.') + 1)}`), 'or')}.${entries.length ? ` Write ${enumerate(entries, 'or')}.` : ''}`
                : `No attribute, end or relation is named ${name}.`, entries, above.length > 0 && entries.length === 1);
        }
        if (named.length === 1) multiplicities.refer(at, name, named[0]);
        const found = named.flatMap(s => there(s) ?? []).filter(s => isSame(s, bounds));
        if (found.length > 1) this.refuse(at, `Several attributes or ends are named ${name}. Write ${enumerate(this.written(found), 'or')}.`, this.written(found));
        const [slot] = found;
        if (slot && isUnbounded(slot)) fail(at, 'expected-violation-unresolved', `No state violates ${text}, which allows any number.`, { remedy: removed(at) });
        if (!slot) {
            // The bracket can be on the wrong side of the name, or be that of an earlier version of the ontology.
            const entries = this.written([...named.flatMap(s => [s, s.inverse]).filter(s => s && isSame(s, bounds)), ...named.map(there), ...named]);
            this.refuse(at, `The ontology has no multiplicity ${text}.${entries.length ? ` Write ${enumerate(entries, 'or')}.` : ` ${name} allows any number.`}`, entries);
        }
        this.all.push({ at, name: text, covers: d => d.code === MULTIPLICITY && d.slot === slot });
    }

    /** Any state may do either to an independence claim, so none violates it. */
    private independent(at: Location, name: string, found: readonly Statement[]): void {
        if (found.length) fail(at, 'expected-violation-unresolved', `${name} is an independence claim. A state can make its formula true or false, so none violates it. To say which of the two it is here, write "expect: …" with a formula.`, { remedy: removed(at) });
    }

    private condition(at: Location, name: string): void {
        const { references, schema } = this, matches = references.called(name), members = matches.length ? [] : this.written(this.multiplicities.called(name));
        if (!matches.length) this.independent(at, name, this.independences.called(name));
        if (members.length) this.refuse(at, `${name} is no invariant or conjecture. If you mean its multiplicity, write ${enumerate(members, 'or')}.`, members, members.length === 1);
        if (matches.length !== 1) {
            const names = references.all.flatMap(s => s.name ? references.to(s, true) ?? [] : []), other = references.all.flatMap(s => s.name ? [] : references.to(s) ?? [])[0];
            const [multiplicity] = this.multiplicities.all.keys();
            const known = names.length ? ` The axioms name ${names.join(', ')}.` : ' The axioms of this state name none.';
            fail(at, 'expected-violation-unresolved', matches.length ? `Several conditions are named ${name}. Write ${matches.map(s => references.to(s, true)).join(' or ')}.`
                : `No invariant or conjecture is named ${name}.${known}${other ? ` One without a name is quoted as it is written, as in ${other}.` : ''}` +
                `${multiplicity ? ` A multiplicity goes with the name of its attribute or end, as in ${multiplicity}.` : ''} Another rule of the language goes by its code, as in "coverage-violated".`,
            { remedy: matches.length ? change(at, matches.map(s => references.to(s, true)!)) : similar(at, name, () => references.names) });
        }
        const [statement] = matches;
        schema.observer?.resolved?.(at, statement.name!, [statement.at], statement.place ? schema.locations.get(statement.place) : undefined);
        this.expect(at, name, matches);
    }

    private quotation(at: Location, { text, at: from }: { text: string; at: Location }, place?: string): void {
        const { references, schema } = this, mark = quoted(text)!, name = place ? `${place}.${mark}` : mark;
        const refuse = (message: string, entries: Iterable<string>, batchSafe = false) => this.refuse(at, message, entries, batchSafe);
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
        this.independent(at, name, this.independences.reading(text, place).flat());
        const named = references.named(text, place), [known] = !place ? references.called(text) : [];
        if (known) refuse(`${text} is the name of ${known.isConjecture ? 'a conjecture' : 'an invariant'}. Write it without quotation marks.`, [text], true);
        if (named.length) refuse(`What reads ${mark} has a name. Write ${enumerate(named.map(s => references.to(s)!), 'or')}.`, named.map(s => references.to(s)!), named.length === 1);
        const plain = (written: string) => written.replace(/\s/g, ''), sought = plain(place ? `${place}.${text}` : text);
        const unquoted = text.includes('[') ? [...this.multiplicities.all.keys()].filter(m => [plain(m), plain(m).slice(plain(m).indexOf('.') + 1)].includes(sought)) : [];
        if (unquoted.length) refuse(`A multiplicity is written without quotation marks. Write ${enumerate(unquoted, 'or')}.`, unquoted, unquoted.length === 1);
        // A formula does not look like a code.
        const isMultiplicity = !place && (text === MULTIPLICITY || nearest(text, VIOLATIONS)[0] === MULTIPLICITY);
        if (!place && !isMultiplicity && !OF_AXIOMS.has(text) && /^[a-z]+(-[a-z]+)+$/.test(text)) {
            refuse(`"${text}" is no code of a violation. Write one that an evaluation of this state reports, such as "coverage-violated".`, nearest(text, RULES).map(code => `"${code}"`));
        }
        this.open.push({ at, name, text, place, isMultiplicity });
    }

    /** Several axioms with the same text in the same class are false together. */
    private expect(at: Location, name: string, statements: readonly Statement[]): void {
        const [{ isConjecture }] = statements;
        this.all.push({ at, name, isConjecture, covers: d => statements.some(({ code, at: { source, line, column } }) => d.code === code && d.source === source && d.line === line && d.column === column) });
    }

    /** What a state writes to expect all of these, which has to be all that it violates: any other violation is then an error. */
    listing(found: readonly StateDiagnostic[]): string[] {
        const entries = found.map(d => {
            if (d.code === MULTIPLICITY) return d.slot && this.multiplicities.to(d.slot);
            const statement = OF_AXIOMS.has(d.code) ? this.references.at(d) : undefined;
            return statement ? this.references.to(statement, !!statement.name) : RULES.has(d.code) ? `"${d.code}"` : undefined;
        });
        const written = new Set(entries.flatMap(entry => entry ?? []));
        return entries.every(Boolean) ? [...written] : [];
    }

    covers(found: StateDiagnostic): boolean {
        return this.isExpected(found) || this.open.some(entry => concerns(entry, found));
    }

    private isExpected(found: StateDiagnostic): boolean { return this.all.some(e => e.covers(found)); }

    /** The entries that leave open what is meant, with what the state violates. Without an evaluation, there can be more of that. */
    unclear(found: readonly StateDiagnostic[], isEvaluated = true): StateDiagnostic[] {
        return this.open.length ? [...this.unclearAxioms(isEvaluated ? found : undefined), ...this.unclearMultiplicities(found, isEvaluated)] : [];
    }

    private unclearMultiplicities(found: readonly StateDiagnostic[], isEvaluated = true): StateDiagnostic[] {
        const slots = new Set(found.filter(d => !this.isExpected(d)).flatMap(d => d.slot ?? [])), each = this.written(slots), list = each.join(', '), [slot] = slots, [example] = this.multiplicities.all.keys();
        const said = each.length ? ` This state violates ${enumerate(each)}.`
            : slot ? ` This state violates one of ${slot.owner.split('::')[0]}. Import that ontology too, so that its names can be written here.`
            : isEvaluated ? ` This state violates no multiplicity${this.all.length ? ' that is not listed already' : ''}.` : '';
        return this.open.filter(entry => entry.isMultiplicity).map(({ at, at: { source, line, column }, name }): StateDiagnostic => ({ source, line, column, code: 'expected-violation-unresolved',
            message: `${name} does not say which one. Write the multiplicity with the name of its attribute or end${each.length || !example ? '' : `, as in ${example}`}.${said}`,
            remedy: list ? instead(at, [list]) : isEvaluated && !slot ? removed(at) : undefined }));
    }

    private unclearAxioms(found?: readonly StateDiagnostic[]): StateDiagnostic[] {
        const { references } = this, violated = [...new Set(found?.filter(d => OF_AXIOMS.has(d.code) && !this.isExpected(d)).flatMap(d => references.at(d) ?? []))];
        const isRefuted = violated.length > 0 && violated.every(s => s.isConjecture), each = violated.flatMap(s => references.to(s) ?? []), list = each.join(', ');
        const others = this.all.length ? 'no axiom that is not listed already' : 'no axiom', said = !found ? '' : each.length ? ` This state ${isRefuted ? 'refutes' : 'violates'} ${enumerate(each)}.` : ` This state violates ${others}.`;
        return this.open.filter(entry => !entry.isMultiplicity).map(({ at: { source, line, column }, at, name, text, place }): StateDiagnostic => {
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
        const last = found.at(-1)!;
        return [...last.code === MULTIPLICITY ? this.unclearMultiplicities(found) : [],
            ...[...formulas, ...this.left(found), ...this.open.filter(entry => !concerns(entry, last))].map(({ at: { source, line, column } }) => ({ source, line, column, code: 'expectation-not-tested',
                message: `The evaluation of this state ends with ${last.code}, so this cannot be tested. Expect it in another state.` }))];
    }

    private left(found: readonly StateDiagnostic[]): Expected[] {
        return this.all.filter(e => !found.some(d => e.covers(d)));
    }
}
