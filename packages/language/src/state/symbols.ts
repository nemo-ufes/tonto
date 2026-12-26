import type { Location } from './syntax.js';

/** What a translation cannot say, with the axiom that says it. */
export interface Omission { at: Location; name: string; reason: string }

/** What a language says only in part, and where that shows: its numbers, paths of any length, or sums. */
export interface Approximation { what: 'numbers' | 'closures' | 'sums'; where: string }

/** The text of an exported theory, and what is missing from it. */
export interface Translation {
    text: string;
    omitted: Omission[];
    approximated?: readonly Approximation[];
}

/** Thrown where a formula has no counterpart in the language of the translation. */
export class Untranslatable extends Error {}

/**
 * Names for a language that has other rules for them than Tonto. Two
 * declarations never share one, however alike their names are.
 */
export class Symbols {
    private readonly given = new Map<string, string>();
    private readonly taken = new Set<string>();

    /** Comparing without case keeps apart what a reader or a file system would confuse, unless the language itself tells them apart by it. */
    constructor(reserved: Iterable<string> = [], private readonly shape: (word: string) => string = word => word, private readonly fold: (word: string) => string = word => word.toLowerCase()) {
        for (const word of reserved) this.taken.add(this.fold(word));
    }

    has(name: string): boolean {
        return this.taken.has(this.fold(name));
    }

    /** Whether something has been given its name. */
    isGiven(key: string): boolean {
        return this.given.has(key);
    }

    of(key: string, wanted = key): string {
        const known = this.given.get(key);
        if (known) return known;
        const base = this.shape(plain(wanted));
        let name = base;
        for (let i = 2; this.has(name); i++) name = `${base}_${i}`;
        this.taken.add(this.fold(name));
        this.given.set(key, name);
        return name;
    }
}

/** A name of letters, digits and underscores, which every one of the languages takes. */
export function plain(name: string): string {
    const word = name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9_]/gu, c => /[\p{L}\p{N}]/u.test(c) ? `u${c.codePointAt(0)!.toString(16)}` : '_').replace(/^_+(?=\w)/, '');
    return /^[A-Za-z]/.test(word) ? word : `n${word}`;
}

/** What a value says without the marks that a state writes it with, such as `date "2026-01-05"`. */
export function contentOf(kind: string, text: string): string {
    if (kind === 'string') return JSON.parse(text) as string;
    return kind === 'date' || kind === 'time' || kind === 'datetime' ? /"(.*)"$/.exec(text)![1] : text;
}

/** Whether a text has none of these at its top level, outside every bracket. */
export function lacks(text: string, pattern: RegExp): boolean {
    // Each part of a long formula is asked about, so what can be told at once is.
    if (!pattern.test(text)) return true;
    let depth = 0, from = 0, outside = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '(' || c === '[' || c === '{') {
            if (!depth++) outside += text.slice(from, i);
        } else if ((c === ')' || c === ']' || c === '}') && !--depth) from = i + 1;
    }
    return !pattern.test(depth ? outside : outside + text.slice(from));
}
