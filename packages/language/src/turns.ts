/**
 * Shares the processors among all who ask a prover at the same time. Each has a
 * line of questions, and the next turn goes to whoever has the fewest under way,
 * and among those to the one that had its last turn the longest time ago. So one
 * question does not wait for the hundreds of somebody else.
 */
export class Turns {
    /** Those that have something to ask, in the order in which they came. */
    private readonly lines = new Set<Line>();
    private busy = 0;
    private given = 0;

    /** `most` is how many questions there are at a time, of all lines together. */
    constructor(readonly most: number) {}

    /** Whoever can begin does. Then each line knows whether it is waiting for others. */
    next(changed: Line): void {
        this.lines.add(changed);
        while (this.busy < this.most) {
            let next: Line | undefined;
            for (const line of this.lines) if (line.isOpen && (!next || line.busy < next.busy || line.busy === next.busy && line.last < next.last)) next = line;
            if (!next) break;
            this.busy++;
            next.last = ++this.given;
            next.begin();
        }
        for (const line of this.lines) {
            line.look();
            if (!line.busy && !line.isOpen) this.lines.delete(line);
        }
    }

    end(line: Line): void {
        this.busy--;
        this.next(line);
    }
}

/** The questions of one asker. */
export class Line {
    /** How many of them have a turn. */
    busy = 0;
    /** Which of all turns was its last one. */
    last = 0;
    private waiting: ((hasTurn: boolean) => void)[] = [];
    private since?: number;
    private lost = 0;

    /** `tell` learns when all of its questions wait for those of others, and when that is over. */
    constructor(private readonly turns: Turns, private readonly signal?: AbortSignal, private readonly tell?: (isWaiting: boolean) => void) {
        signal?.addEventListener('abort', () => {
            const all = this.waiting;
            this.waiting = [];
            this.turns.next(this);
            all.forEach(resolve => resolve(false));
        }, { once: true });
    }

    get isOpen(): boolean { return this.waiting.length > 0; }

    /** A clock that stands still while others have every turn, since a question must not run out of time before it is asked. */
    now(): number {
        return (this.since ?? performance.now()) - this.lost;
    }

    /** Whoever was stopped needs no turn to find out. */
    async take<T>(work: () => Promise<T>): Promise<T> {
        const hasTurn = !this.signal?.aborted && await new Promise<boolean>(resolve => {
            this.waiting.push(resolve);
            this.turns.next(this);
        });
        try {
            return await work();
        } finally {
            if (hasTurn) {
                this.busy--;
                this.turns.end(this);
            }
        }
    }

    begin(): void {
        this.busy++;
        this.waiting.shift()!(true);
    }

    look(): void {
        const isWaiting = !this.busy && this.isOpen;
        if (isWaiting === (this.since !== undefined)) return;
        if (isWaiting) this.since = performance.now();
        else {
            this.lost += performance.now() - this.since!;
            this.since = undefined;
        }
        this.tell?.(isWaiting);
    }
}
