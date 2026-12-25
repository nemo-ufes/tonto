import type { LangiumSharedServices } from 'langium/lsp';
import type { Examine } from './prove.js';
import { evaluateStandaloneState, type StandaloneFinding } from './standalone-check.js';
import type { AxiomDocument } from './state/evaluate.js';
import type { Unsaved } from './state/imports.js';
import { formatStandalone } from './state/format.js';
import type { Claim, Search } from './state/questions.js';
import { Situation, type Part } from './state/situation.js';
import type { Theory } from './state/theory.js';

/** How long to look for a smaller example, in milliseconds. */
const PATIENCE = 400;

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
        const situation = new Situation(this.theory, search.names, output), title = this.titleOf(claim), header = `state ${title} of ${this.theory.name}`;
        const isExample = (without?: ReadonlySet<Part>) => this.shows(situation.write(header, '', without), title, claim);
        const isShown = !situation.obstacles.has('values') && await isExample();
        if (!isShown) {
            const doubt = situation.obstacles.has('values') ? 'dates' : search.doubt;
            return search.isExact && doubt === 'unconfirmed' && situation.obstacles.has('words') ? {} : { doubt };
        }
        const shown = situation.shown;
        if (!claim || claim.types) return { shown };
        const without = await this.least(situation, isExample);
        const expected = claim.isQuery ? '' : `expect violation of ${claim.isNamed ? claim.name.slice(claim.name.lastIndexOf('.') + 1) : '"conjecture-refuted"'}`;
        const [plain, marked] = [`${claim.isQuery ? `// False here: ${claim.name.replace(/\s+/g, ' ')}\n` : ''}${situation.write(header, '', without)}`, situation.write(header, expected, without)];
        // The state says what it is an example of, so that every later check tests it.
        const text = expected && !(await this.evaluate(marked, title)).findings.some(d => d.severity === 'error' || this.isAbout(claim, d)) ? marked : plain;
        return { state: formatStandalone('state', text) ?? text, shown };
    };

    private titleOf(claim?: Claim): string {
        if (!claim?.isNamed) return 'Counterexample';
        const word = claim.name.replace(/[^\p{L}\p{N}_.]/gu, '').split('.').at(-1)!;
        return `${word[0].toUpperCase()}${word.slice(1)}Fails`;
    }

    private evaluate(text: string, title: string, queries: readonly string[] = []) {
        return evaluateStandaloneState(this.shared, { source: this.source.replace(/[^/]*$/, `${title}.state`), text }, this.axioms, queries, this.unsaved);
    }

    /** Whether a state satisfies the axioms and makes a claim false. */
    private async shows(text: string, title: string, claim?: Claim): Promise<boolean> {
        const query = claim?.types ? claim.types.map(type => `some ${type}.instances`).join(' and ') : claim?.isQuery ? claim.name : undefined;
        const { findings, answers } = await this.evaluate(text, title, query ? [query] : []);
        if (findings.some(d => d.severity === 'error')) return false;
        if (!claim) return true;
        if (query) return answers[0]?.result === (claim.types ? 'true' : 'false');
        return findings.some(d => this.isAbout(claim, d));
    }

    /** Whether an evaluation finds a conjecture false. A theory numbers its documents, and an evaluation names their files. */
    private isAbout({ at }: Claim, { code, source, line, column }: StandaloneFinding): boolean {
        return code === 'conjecture-refuted' && source === (this.theory.documents.get(at.source)?.file ?? at.source) && line === at.line && column === at.column;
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
