import { readFileSync } from 'node:fs';
import * as language from '../src/index.js';
import type { AxiomDocument, AxiomRequest, HistoryRequest, StateRequest } from '../src/index.js';
import { identifier } from '../src/state/syntax.js';
import { STEREOTYPES } from '../src/validation/stereotype-model.js';

/** The strings below mix two formats, so the lexer of neither reads them. */
function tokenize(text: string): { text: string; offset: number }[] {
    const pattern = new RegExp([/\s+|\/\/[^\n\r]*|\/\*[\s\S]*?\*\/|"[^"]*"|'[^']*'/.source, identifier.source.slice(1, -1),
        /\d+(?:\.\d+)?|<>--|--<>|--|\.\.|!=|<=|>=|./.source].join('|'), 'g');
    return [...text.matchAll(pattern)].map(match => ({ text: match[0], offset: match.index }))
        .filter(token => !/^\s|^\/\/|^\/\*/.test(token.text));
}

/**
 * An ontology and its axioms are two documents. Many tests vary both, so here
 * they may write the statements of both in one string, in any order. This is
 * no format: each statement has the syntax of its own document, and each
 * document gets blanks for the statements of the other. Lines and columns are
 * those of the string.
 */
export function documents(text: string): { ontology: string; axioms: string } {
    const tokens = tokenize(text), word = (i: number) => tokens[i]?.text ?? '';
    const name = (i: number) => identifier.test(word(i)) && !['iff', 'in', 'and', 'or', 'implies'].includes(word(i));
    const structural = (i: number) => word(i) === '@' || name(i + 1) && (Object.hasOwn(STEREOTYPES, word(i)) ||
        ['ontology', 'package', 'import', 'use', 'relation', 'datatype', 'enum', 'genset'].includes(word(i)) ||
        ['disjoint', 'complete'].includes(word(i)) && ['complete', 'genset'].includes(word(i + 1)));
    const axiom = (i: number) => {
        // The name of what is being declared, and not the start of an axiom.
        if (i && (Object.hasOwn(STEREOTYPES, word(i - 1)) || ['relation', '--', '@', '.', ','].includes(word(i - 1))) && word(i + 1) !== 'iff') return false;
        if (['definition', 'invariant', 'context', 'let', 'individual', 'no'].includes(word(i)) && (name(i + 1) || word(i + 1) === ':')) return true;
        let end = i + 1;
        while (word(end) === '.') end += 2;
        return name(i) && (['iff', '='].includes(word(end)) || word(end) === 'in' && name(end + 1) || word(end) === '(' && word(end + 1) !== 'instanceOf');
    };
    const result = { ontology: '', axioms: '' };
    const take = (to: 'ontology' | 'axioms', part: string) => {
        const blank = part.replace(/[^\r\n]/g, ' ');
        result.ontology += to === 'ontology' ? part : blank;
        result.axioms += to === 'axioms' ? part : blank;
    };
    let current: 'ontology' | 'axioms' = 'ontology', start = 0, depth = 0;
    for (const [i, { text: token, offset }] of tokens.entries()) {
        const next = depth ? current : structural(i) ? 'ontology' : current === 'ontology' && axiom(i) ? 'axioms' : current;
        if (next !== current) {
            take(current, text.slice(start, offset));
            [current, start] = [next, offset];
        }
        if (['{', '(', '['].includes(token)) depth++;
        if (['}', ')', ']'].includes(token)) depth--;
    }
    take(current, text.slice(start));
    return result;
}

function separate<T extends AxiomRequest>(request: T): T {
    const { ontology, axioms } = documents(request.ontology);
    const others = typeof request.axioms === 'string' ? [{ source: 'axioms', text: request.axioms }] : request.axioms ?? [];
    const own: AxiomDocument[] = axioms.trim() ? [{ source: 'axioms', text: axioms }] : [];
    return { ...request, ontology, axioms: [...own, ...others] };
}

export const evaluateState = (request: StateRequest) => language.evaluateState(separate(request));
export const evaluateHistory = (request: HistoryRequest) => language.evaluateHistory(separate(request));
export const checkAxioms = (request: AxiomRequest) => language.checkAxioms(separate(request));

/** A file below `docs/examples`. */
export const read = (path: string) => readFileSync(new URL('../../../docs/examples/' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

/** An example's ontology with its axioms, whose header is left out. */
export const example = (path: string) => `${read(path + '.tonto')}\n${read(path + '.axioms').replace(/^axioms .*\n/, '')}`;
