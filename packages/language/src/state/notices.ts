import type { Location, StateDiagnostic } from './syntax.js';

/** Findings that leave the model usable. An error ends the evaluation instead. */
export type Severity = 'warning' | 'information' | 'hint';

export type Notify = (severity: Severity, at: Location, code: string, message: string) => void;

/**
 * An expression is evaluated for each instance and at each position of a
 * history, though what is said about its text holds for all of them.
 */
export class Notices {
    private readonly found = new Map<string, StateDiagnostic & { severity: Severity }>();

    readonly add: Notify = (severity, { source, line, column }, code, message) => {
        const key = [source, line, column, code].join(' ');
        if (!this.found.has(key)) this.found.set(key, { severity, source, line, column, code, message });
    };

    of(severity: Severity): StateDiagnostic[] {
        return [...this.found.values()].filter(n => n.severity === severity).map(({ severity: _, ...notice }) => notice);
    }
}
