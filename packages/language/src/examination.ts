import type { LangiumSharedServices } from 'langium/lsp';
import type { Examine, Shown } from './prove.js';
import { evaluateStandaloneState, type StandaloneFinding } from './standalone-check.js';
import type { AxiomDocument } from './state/evaluate.js';
import type { Unsaved } from './state/imports.js';
import { formatStandalone } from './state/format.js';
import type { Claim, Search } from './state/questions.js';
import { Situation, type Part } from './state/situation.js';
import type { Theory } from './state/theory.js';

/** How long to look for a smaller example, in milliseconds. */
const PATIENCE = 400;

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
    readonly of: Examine = async (output: string, search: Search, claim?: Claim) => {
        // The prover can end between saying that there is a model and the end of the model.
        if (!output.includes('SZS output end FiniteModel')) return search.isExact ? {} : { doubt: search.doubt };
        const situation = new Situation(this.theory, search.names, output), title = claim?.example?.title ?? this.titleOf(claim), header = `state ${title} of ${this.theory.name}`;
        const isExample = (without?: ReadonlySet<Part>) => this.shows(situation.write(header, '', without), title, claim);
        const isShown = !situation.obstacles.has('values') && await isExample();
        if (!isShown) {
            const doubt = situation.obstacles.has('values') ? 'dates' : search.doubt;
            return search.isExact && doubt === 'unconfirmed' && situation.obstacles.has('words') ? {} : { doubt };
        }
        const shown = situation.shown;
        if (!claim || claim.types) return { shown };
        const without = await this.least(situation, isExample);
        return { shown, ...await this.presented(situation.write(header, '', without), title, claim) };
    };

    /**
     * Whether a state that was found for a claim is still an example, now that the axioms are others or the claim
     * has another name. The caller holds the lock of the workspace.
     */
    readonly again = async (plain: string, claim: Claim): Promise<Shown | undefined> => {
        const title = claim.example?.title ?? this.titleOf(claim), text = plain.replace(/^state \S+ of \S+/, `state ${title} of ${this.theory.name}`);
        return await this.shows(text, title, claim) ? this.presented(text, title, claim) : undefined;
    };

    /** A state that says what it is an example of, so that every later check tests it. */
    private async presented(plain: string, title: string, claim: Claim): Promise<Shown> {
        const introduced = this.introduced(claim), message = await this.messageOf(claim, plain, title), shown = (text: string): Shown => ({ state: formatStandalone('state', text) ?? text, plain, ...message });
        for (const expected of await this.expectations(claim, plain, title)) {
            const marked = introduced + plain.trimEnd().replace(/\}$/, `${expected}\n}`);
            if (!(await this.evaluate(marked, title)).findings.some(d => d.severity === 'error' || !claim.example && this.isAbout(claim, d))) return shown(marked);
        }
        return shown(introduced + plain);
    }

    private titleOf(claim?: Claim): string {
        if (!claim?.isNamed) return 'Counterexample';
        const word = claim.name.replace(/[^\p{L}\p{N}_.]/gu, '').split('.').at(-1)!;
        return `${word[0].toUpperCase()}${word.slice(1)}Fails`;
    }

    /** What no expectation can say of a counterexample to a query. */
    private introduced({ isQuery, example, name }: Claim): string {
        return isQuery && !example ? `// False here: ${name.replace(/\s+/g, ' ')}\n` : '';
    }

    /** What a state can say that it shows, the most telling first. */
    private async expectations({ name, isNamed, isQuery, example }: Claim, text: string, title: string): Promise<string[]> {
        const violated = (code: string) => [`expect violation of ${isNamed ? name.slice(name.lastIndexOf('.') + 1) : `"${code}"`}`, ...isNamed ? [`expect violation of ${name}`] : []];
        if (!example) return isQuery ? [] : violated('conjecture-refuted');
        if (example.isBroken) return violated('invariant-violated');
        const expect = (formulas: readonly string[]) => formulas.map(formula => `expect: ${formula}`).join('\n'), { gives } = example;
        const ask = async (queries: readonly string[]) => (await this.evaluate(text, title, queries)).answers.map(a => a.result);
        if (!gives) return [expect([name.replace(/\s+/g, ' ')])];
        const query = `${gives.type}.instances`, [instances = '{}'] = await ask([query]);
        if (!gives.member) return [expect([`${query} = ${instances}`]), expect([name])];
        const paths = instances.slice(1, -1).split(', ').filter(Boolean).map(one => `${one}.${gives.member}`), values = await ask(paths);
        // A value says more than that there is none.
        const given = paths.flatMap((path, i) => values[i] === '{}' ? [] : [`${path} = ${values[i]}`]), absent = paths.flatMap((path, i) => values[i] === '{}' ? [`no ${path}`] : []);
        return [expect([...given, ...absent].slice(0, FEW)), expect([name])];
    }

    /** What an evaluation says of the invariant that a state breaks. */
    private async messageOf({ example }: Claim, text: string, title: string): Promise<{ message?: string }> {
        return example?.isBroken ? { message: (await this.evaluate(text, title)).findings.find(d => d.severity === 'error')?.message } : {};
    }

    private evaluate(text: string, title: string, queries: readonly string[] = []) {
        return evaluateStandaloneState(this.shared, { source: this.source.replace(/[^/]*$/, `${title}.state`), text }, this.axioms, queries, this.unsaved);
    }

    /** Whether a state satisfies the axioms and makes a claim false. One that is to break an invariant does so and breaks nothing else. */
    private async shows(text: string, title: string, claim?: Claim): Promise<boolean> {
        const query = claim?.types ? claim.types.map(type => `some ${type}.instances`).join(' and ') : claim?.isQuery ? claim.name : undefined;
        const { findings, answers } = await this.evaluate(text, title, query ? [query] : []);
        if (claim?.example?.isBroken) {
            const errors = findings.filter(d => d.severity === 'error');
            return errors.length > 0 && errors.every(d => this.isAbout(claim, d));
        }
        if (findings.some(d => d.severity === 'error')) return false;
        if (!claim) return true;
        if (query) return answers[0]?.result === (claim.types || claim.example ? 'true' : 'false');
        return findings.some(d => this.isAbout(claim, d));
    }

    /** Whether an evaluation finds a conjecture or an invariant false. A theory numbers its documents, and an evaluation names their files. */
    private isAbout({ at, example }: Claim, { code, source, line, column }: StandaloneFinding): boolean {
        return code === (example ? 'invariant-violated' : 'conjecture-refuted') && source === (this.theory.documents.get(at.source)?.file ?? at.source) && line === at.line && column === at.column;
    }

    /** What an example does not need. The prover gives things and links that have nothing to do with the claim. */
    private async least(situation: Situation, isExample: (without: ReadonlySet<Part>) => Promise<boolean>): Promise<ReadonlySet<Part>> {
        const until = performance.now() + PATIENCE;
        let without = new Set<Part>();
        for (const part of [...[...situation.things].reverse(), ...situation.links]) {
            if (performance.now() > until) break;
            const fewer = new Set([...without, part]);
            if (await isExample(fewer)) without = fewer;
        }
        return without;
    }
}
