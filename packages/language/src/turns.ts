/**
 * Shares the processors among all who ask a prover at the same time. Each has a
 * line of questions or two, and the next turn goes to whoever has the fewest under way,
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
            for (const line of this.lines) if (line.isOpen && (!next || line.isBefore(next))) next = line;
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

/** Somebody with one line of questions or several, who waits for others only if none of the lines has a turn. */
class Asker {
    readonly lines: Line[] = [];
    private isTold = false;

    constructor(private readonly tell?: (isWaiting: boolean) => void) {}

    get busy(): number { return this.lines.reduce((sum, line) => sum + line.busy, 0); }

    look(): void {
        const isWaiting = !this.busy && this.lines.some(line => line.isOpen);
        if (isWaiting === this.isTold) return;
        this.isTold = isWaiting;
        this.tell?.(isWaiting);
    }
}

/** The questions of one asker, or some of them. */
export class Line {
    /** How many of them have a turn. */
    busy = 0;
    /** Which of all turns was its last one. */
    last = 0;
    private waiting: ((hasTurn: boolean) => void)[] = [];
    private since?: number;
    private lost = 0;

    private readonly asker: Asker;

    /** `tell` learns when all of its questions wait for those of others, and when that is over. */
    constructor(private readonly turns: Turns, private readonly signal?: AbortSignal, tell?: ((isWaiting: boolean) => void) | Asker) {
        this.asker = tell instanceof Asker ? tell : new Asker(tell);
        this.asker.lines.push(this);
        signal?.addEventListener('abort', () => {
            const all = this.waiting;
            this.waiting = [];
            this.turns.next(this);
            all.forEach(resolve => resolve(false));
        }, { once: true });
    }

    /**
     * Another line of the same asker, for questions that share a time of their own.
     * They have it even if those of the first line take every turn for a while.
     */
    beside(): Line { return new Line(this.turns, this.signal, this.asker); }

    get isOpen(): boolean { return this.waiting.length > 0; }

    /** Nobody has more turns for having more lines. */
    isBefore(other: Line): boolean {
        return (this.asker.busy - other.asker.busy || this.busy - other.busy || this.last - other.last) < 0;
    }

    /** A clock that stands still while other lines have every turn, since a question must not run out of time before it is asked. */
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
        if (isWaiting) this.since ??= performance.now();
        else if (this.since !== undefined) {
            this.lost += performance.now() - this.since;
            this.since = undefined;
        }
        this.asker.look();
    }
}
