import type { Location, Remedy, StateDiagnostic } from './syntax.js';

/** Findings that leave the model usable. An error ends the evaluation instead. */
export type Severity = 'warning' | 'information' | 'hint';

export const enumerate = (items: readonly string[], word: 'and' | 'or' = 'and'): string => items.length < 2 ? items.join() : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`;

export type Notify = (severity: Severity, at: Location, code: string, message: string, remedy?: Remedy) => void;

/**
 * An expression is evaluated for each instance and at each position of a
 * history, though what is said about its text holds for all of them.
 */
export class Notices {
    private readonly found = new Map<string, StateDiagnostic & { severity: Severity }>();

    readonly add: Notify = (severity, { source, line, column }, code, message, remedy) => {
        const key = [source, line, column, code].join(' ');
        if (!this.found.has(key)) this.found.set(key, { severity, source, line, column, code, message, remedy });
    };

    /** Take back what was said at some places, where something else says more. */
    withdraw(code: string, places: Iterable<Location>): void {
        for (const { source, line, column } of places) this.found.delete([source, line, column, code].join(' '));
    }

    /** An error says what is wrong with a declaration, so a hint about the same one adds nothing. */
    of(severity: Severity, errors: StateDiagnostic[] = []): StateDiagnostic[] {
        const reported = (n: StateDiagnostic) => severity === 'hint' &&
            errors.some(e => e.source === n.source && e.line === n.line && e.column === n.column);
        return [...this.found.values()].filter(n => n.severity === severity && !reported(n)).map(({ severity: _, ...notice }) => notice);
    }
}
