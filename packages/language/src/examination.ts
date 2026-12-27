import type { LangiumSharedServices } from 'langium/lsp';
import { changeOf, Changes, spareIn, type Mentioned } from './contrast.js';
import { comment, unsaidIn } from './example-report.js';
import type { Compare, Examine, Shown } from './prove.js';
import { evaluateStandaloneState, statementAt, type StandaloneFinding } from './standalone-check.js';
import type { AxiomDocument } from './state/evaluate.js';
import type { Unsaved } from './state/imports.js';
import { formatStandalone } from './state/format.js';
import { Draft, type Fact } from './state/draft.js';
import type { Kind } from './state/expressions.js';
import { tokenize } from './state/parse.js';
import type { Claim } from './state/questions.js';
import { References } from './state/references.js';
import { Situation, type Part } from './state/situation.js';
import type { Location } from './state/syntax.js';
import { isTemporal, readTemporal } from './state/temporal.js';
import type { Theory } from './state/theory.js';

/** How long to look for a smaller example, in milliseconds. */
const PATIENCE = 400;

/** How long to look for the smallest change that breaks an invariant, and then for what has no part in it. */
const [SEARCHING, SORTING] = [3000, 1000];

/** Above the individuals of an example that an invariant does not concern. */
export const REST = '// The rest is only here because the ontology or other axioms require it.';

/** How to evaluate a state. If it is lenient, what no fact can say is no error, and an example says that it lacks it. */
interface Manner { readonly isLenient: boolean }

/** For how many individuals an example says what a definition gives them. */
const FEW = 3;

/**
 * Evaluates the situations that a prover finds. What the prover is told of
 * numbers, days and paths is a description of them, and the evaluator is what
 * decides whether a state is valid. So a counterexample counts if a state shows it.
 */
export class Examination {
    constructor(private readonly shared: LangiumSharedServices, private readonly theory: Theory, private readonly source: string,
        private readonly axioms: AxiomDocument[], private readonly unsaved?: Unsaved) {}

    /** The caller holds the lock of the workspace. */
    readonly of: Examine = async (output, search, claim?: Claim) => {
        // The prover can end between saying that there is a model and the end of the model.
        if (!output.includes('SZS output end FiniteModel')) return search.isExact ? {} : { doubt: search.doubt };
        const situation = new Situation(this.theory, search.names, output), title = claim?.example?.title ?? this.titleOf(claim), header = `state ${title} of ${this.theory.name}`;
        let manner: Manner = { isLenient: false }, left: ReadonlySet<Part> = new Set(), isShown = false;
        const isExample = (without?: ReadonlySet<Part>) => this.shows(situation.write(header, '', without), title, claim, manner);
        // An ontology can require links that no fact can state. What was found has them, and it is worth seeing without them.
        for (const isLenient of this.isSayable ? [false] : [false, true]) if (!isShown && !situation.obstacles.has('values')) {
            manner = { isLenient };
            left = new Set();
            isShown = await isExample();
            if (!isShown && situation.unsaid.size) {
                // The claim may not need what depends on an individual that no state can refer to.
                left = situation.withNeedy(situation.unsaid, []);
                isShown = await isExample(left);
            }
        }
        if (!isShown) {
            const doubt = situation.obstacles.has('values') ? 'dates' : search.doubt;
            return search.isExact && doubt === 'unconfirmed' && situation.obstacles.has('words') ? {} : { doubt };
        }
        const shown = situation.shown(left);
        if (!claim || claim.possible) return { shown };
        const without = await this.least(situation, isExample, left);
        return { shown, ...await this.presented(situation.write(header, '', without), title, claim, manner) };
    };

    /** Whether some fact can state each link that the ontology requires. */
    private get isSayable(): boolean {
        const { schema } = this.theory;
        return !schema.slots.some(slot => slot.relation && slot.bounds.lower > 0 && !schema.isReachable(slot));
    }

    /**
     * Whether a state that was found for a claim is still an example, now that the axioms are others or the claim
     * has another name. The caller holds the lock of the workspace.
     */
    readonly again = async (plain: string, claim: Claim): Promise<Shown | undefined> => {
        const title = claim.example?.title ?? this.titleOf(claim), text = plain.replace(/^state \S+ of \S+/, `state ${title} of ${this.theory.name}`);
        for (const isLenient of this.isSayable ? [false] : [false, true]) if (await this.shows(text, title, claim, { isLenient })) return this.presented(text, title, claim, { isLenient });
        return undefined;
    };

    /** What an author wrote where a statement begins. */
    textOf({ source, line, column }: Location): string {
        const file = this.theory.documents.get(source)?.file ?? source;
        return statementAt(this.axioms.find(document => document.source === file)?.text ?? '', { line, column });
    }

    /** The names and the values in a statement, and then the values in the other axioms, which it can depend on. */
    private mentionedIn(at: Location): Mentioned {
        const own = tokenize('', this.textOf(at)), all = [...own, ...this.axioms.flatMap(({ text }) => tokenize('', text))], values = new Map<Kind, string[]>();
        const add = (kind: Kind, value: string) => { if (!values.get(kind)?.includes(value)) values.set(kind, [...values.get(kind) ?? [], value]); };
        for (const [i, { text }] of all.entries()) {
            const type = all[i - 1]?.text ?? '';
            if (/^\d/.test(text)) add('number', text);
            else if (text.startsWith('"')) {
                const value = isTemporal(type) ? readTemporal(type, text.slice(1, -1)) : text;
                if (value) add(isTemporal(type) ? type : 'string', value);
            }
        }
        return { names: own.map(token => token.text).filter(text => /^[\p{L}_]/u.test(text)), values };
    }

    /**
     * Two states of which one breaks an invariant, and that differ in as little as possible. The lock of the
     * workspace is taken for each evaluation, so that whoever writes meanwhile does not wait.
     */
    comparing(exclusive: <T>(work: () => Promise<T>) => Promise<T>, signal?: AbortSignal): Compare {
        return async ({ statement, satisfied, broken }, holds, fails) => {
            const wanted = holds.claim ?? [...satisfied].reverse().find(one => one.isNeeded)?.claim ?? satisfied.at(-1)?.claim, claim = fails.claim ?? broken?.[0]?.claim;
            if (!wanted || !claim) return undefined;
            const within = (milliseconds: number) => { const until = performance.now() + milliseconds; return () => performance.now() > until || !!signal?.aborted; };
            const [title, other] = [wanted, claim].map(one => one.example!.title), [allowed, forbidden] = [holds, fails].map(({ plain }) => plain === undefined ? undefined : Draft.read(plain));
            const manner = { isLenient: !!(holds.unsaid ?? fails.unsaid) };
            const trial = { allows: (draft: Draft) => exclusive(() => this.shows(draft.write(), title, wanted, manner)), forbids: (draft: Draft) => exclusive(() => this.shows(draft.write(), other, claim, manner)) };
            const mentioned = this.mentionedIn(statement.at), pair = holds.verdict === 'none' ? undefined : await new Changes(this.theory.schema, mentioned, trial, within(SEARCHING)).least({ allowed, forbidden });
            const wrong = pair?.forbidden ?? forbidden;
            if (!wrong) return undefined;
            const differences = pair?.allowed.differences(pair.forbidden) ?? [], changed = new Set(differences.flatMap(one => 'fact' in one ? one.fact.flatMap(fact => fact ? [fact.owner, `${fact.owner}.${fact.name}`] : []) : 'individual' in one ? one.individual.flatMap(member => member?.name ?? []) : []));
            const breaks = (draft: Draft) => exclusive(async () => (await this.evaluate(draft.write(), other)).findings.some(d => this.isAbout(claim, d))), spare = await spareIn(wrong, changed, new Set(mentioned.names), breaks, within(SORTING));
            const write = (draft: Draft, name: string) => draft.arranged(spare.individuals, (fact: Fact) => spare.facts.has(`${fact.owner}.${fact.name}`), REST).write({ header: `state ${name} of ${this.theory.name} {` });
            const present = (draft: Draft, name: string, about: Claim) => exclusive(() => this.presented(write(draft, name), name, about, manner));
            return { ...pair && { satisfied: await present(pair.allowed, title, wanted), change: changeOf(pair) }, broken: await present(wrong, other, claim) };
        };
    }

    /** A state that says what it is an example of, so that every later check tests it. */
    private async presented(plain: string, title: string, claim: Claim, manner: Manner): Promise<Shown> {
        const isVacuous = await this.isVacuous(claim, plain, title, manner), message = await this.messageOf(claim, plain, title, manner), unsaid = manner.isLenient ? (await this.evaluate(plain, title, [], manner)).unsaid : [];
        const introduced = this.introduced(claim, isVacuous) + (unsaid.length ? `${comment(unsaidIn(unsaid))}\n` : '');
        const shown = (text: string): Shown => ({ state: formatStandalone('state', text) ?? text, plain, ...message, ...isVacuous && { isVacuous }, ...unsaid.length && { unsaid } });
        for (const expected of await this.expectations(claim, plain, title, manner)) {
            const marked = introduced + plain.trimEnd().replace(/\s*\}$/, `\n${expected}\n}`);
            if (!(await this.evaluate(marked, title, [], manner)).findings.some(d => d.severity === 'error' || !claim.example && this.isAbout(claim, d))) return shown(marked);
        }
        return shown(introduced + plain);
    }

    private titleOf(claim?: Claim): string {
        if (!claim?.isNamed) return 'Counterexample';
        const word = claim.name.replace(/[^\p{L}\p{N}_.]/gu, '').split('.').at(-1)!;
        return `${word[0].toUpperCase()}${word.slice(1)}Fails`;
    }

    /** Whether a state shows its side of an independence claim only because it has nothing that the claim is about. */
    private async isVacuous({ example }: Claim, text: string, title: string, manner: Manner): Promise<boolean> {
        const premises = example?.side?.premises ?? [];
        return premises.length > 0 && (await this.evaluate(text, title, premises, manner)).answers.some(({ result }) => result === 'false');
    }

    /** What no expectation can say of a counterexample to a query, nor of a claim that has a state for either side. */
    private introduced({ isQuery, example, name }: Claim, isVacuous: boolean): string {
        if (example?.side) return `// Independence: ${example.side.name.replace(/^Independence (?=["'])/, '').replace(/\s+/g, ' ')} is ${example.side.isTrue} here.\n${isVacuous ? '// Nothing here satisfies its condition.\n' : ''}`;
        return isQuery && !example ? `// False here: ${name.replace(/\s+/g, ' ')}\n` : '';
    }

    /** What a state can say that it shows, the most telling first. */
    private async expectations({ name, isQuery, example, at }: Claim, text: string, title: string, manner: Manner): Promise<string[]> {
        if (!example && isQuery) return [];
        if (!example || example.isBroken) {
            const references = References.of(this.theory.schema), statement = references.at(at), written = statement && references.to(statement);
            return written ? [`expect violation of ${written}`] : [];
        }
        const expect = (formulas: readonly string[]) => formulas.map(formula => `expect: ${formula}`).join('\n'), { gives, side } = example;
        // One at document level can use a name that only the axioms define. The comment has to do then.
        if (side) return [expect([side.isTrue ? side.formula : `not (${side.formula})`])];
        const ask = async (queries: readonly string[]) => (await this.evaluate(text, title, queries, manner)).answers.map(a => a.result);
        if (!gives) return [expect([name.replace(/\s+/g, ' ')])];
        const query = `${gives.type}.instances`, [instances = '{}'] = await ask([query]);
        if (!gives.member) return [expect([`${query} = ${instances}`]), expect([name])];
        const paths = instances.slice(1, -1).split(', ').filter(Boolean).map(one => `${one}.${gives.member}`), values = await ask(paths);
        // A value says more than that there is none.
        const given = paths.flatMap((path, i) => values[i] === '{}' ? [] : [`${path} = ${values[i]}`]), absent = paths.flatMap((path, i) => values[i] === '{}' ? [`no ${path}`] : []);
        return [expect([...given, ...absent].slice(0, FEW)), expect([name])];
    }

    /** What an evaluation says of the invariant that a state breaks. */
    private async messageOf({ example }: Claim, text: string, title: string, manner: Manner): Promise<{ message?: string }> {
        return example?.isBroken ? { message: (await this.evaluate(text, title, [], manner)).findings.find(d => d.severity === 'error')?.message } : {};
    }

    private async evaluate(text: string, title: string, queries: readonly string[] = [], { isLenient }: Manner = { isLenient: false }) {
        const unsaid: string[] = [], state = { source: this.source.replace(/[^/]*$/, `${title}.state`), text };
        return { ...await evaluateStandaloneState(this.shared, state, this.axioms, queries, this.unsaved, undefined, undefined, isLenient ? unsaid : undefined), unsaid: [...new Set(unsaid)] };
    }

    /** Whether a state satisfies the axioms and makes a claim false. One that is to break an invariant does so and breaks nothing else. */
    private async shows(text: string, title: string, claim: Claim | undefined, manner: Manner): Promise<boolean> {
        const query = claim?.possible ? claim.possible.map(({ formula }) => `(${formula})`).join(' and ') : claim?.isQuery ? claim.name : undefined;
        const { findings, answers, independences } = await this.evaluate(text, title, query ? [query] : [], manner);
        if (claim?.example?.isBroken) {
            const errors = findings.filter(d => d.severity === 'error');
            return errors.length > 0 && errors.every(d => this.isAbout(claim, d));
        }
        if (findings.some(d => d.severity === 'error')) return false;
        if (!claim) return true;
        const side = claim.example?.side;
        if (side && independences.find(one => this.isAt(claim, one))?.holds !== side.isTrue) return false;
        if (side && !query) return true;
        if (query) return answers[0]?.result === (claim.possible || claim.example ? 'true' : 'false');
        return findings.some(d => this.isAbout(claim, d));
    }

    /** Whether an evaluation finds a conjecture or an invariant false. A theory numbers its documents, and an evaluation names their files. */
    private isAbout(claim: Claim, found: StandaloneFinding): boolean {
        return found.code === (claim.example ? 'invariant-violated' : 'conjecture-refuted') && this.isAt(claim, found);
    }

    private isAt({ at }: Claim, { source, line, column }: { source: string; line: number; column: number }): boolean {
        return source === (this.theory.documents.get(at.source)?.file ?? at.source) && line === at.line && column === at.column;
    }

    /** What an example does not need. The prover gives things and links that have nothing to do with the claim. */
    private async least(situation: Situation, isExample: (without: ReadonlySet<Part>) => Promise<boolean>, left: ReadonlySet<Part>): Promise<ReadonlySet<Part>> {
        const until = performance.now() + PATIENCE;
        let without = left;
        const leaveOut = async (parts: readonly Part[]) => {
            const fewer = situation.withNeedy(without, parts), isLess = await isExample(fewer);
            if (isLess) without = fewer;
            return isLess;
        };
        // A situation can have something of every kind of a large ontology, of which an example needs one or two.
        const leaveOutMost = async (islands: readonly Part[][]): Promise<void> => {
            if (performance.now() > until || await leaveOut(islands.flat()) || islands.length < 2) return;
            const half = islands.length >> 1;
            await leaveOutMost(islands.slice(half));
            await leaveOutMost(islands.slice(0, half));
        };
        const { islands } = situation;
        if (islands.length > 1) await leaveOutMost(islands);
        for (const part of [...[...situation.things].reverse(), ...situation.links]) {
            if (performance.now() > until) break;
            if (!without.has(part)) await leaveOut([part]);
        }
        return without;
    }
}
