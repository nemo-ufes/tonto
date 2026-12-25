/** Limits belong to an interactive caller; command-line evaluations remain unrestricted. */
export interface EvaluationBudget {
    milliseconds?: number;
    steps?: number;
    canceled?: () => boolean;
}

export class EvaluationInterrupted extends Error {
    constructor(readonly reason: 'time' | 'steps' | 'canceled') {
        super(reason === 'canceled' ? 'Evaluation was canceled.' : 'Evaluation exceeded its work budget.');
    }
}

/** A shared budget covers definitions, quantifiers and queries of one evaluation. */
export class EvaluationWork {
    private readonly until: number;
    private remaining: number;
    private ticks = 0;

    constructor(private readonly budget: EvaluationBudget) {
        this.until = performance.now() + (budget.milliseconds ?? Infinity);
        this.remaining = budget.steps ?? Infinity;
        this.check();
    }

    check(): void {
        if (this.budget.canceled?.()) throw new EvaluationInterrupted('canceled');
        if (--this.remaining < 0) throw new EvaluationInterrupted('steps');
        // Reading the clock for every subexpression is measurable on large states.
        if ((this.ticks++ & 63) === 0 && performance.now() >= this.until) throw new EvaluationInterrupted('time');
    }
}
