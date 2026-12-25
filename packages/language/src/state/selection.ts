import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { URI } from 'langium';
import { canonicalRealPath } from '../utils/paths.js';
import { StateError, type Location, type StateDiagnostic } from './syntax.js';

/** The documents of axioms that the `tonto.json` of a workspace lists for one of its ontologies. */
export interface AxiomSelection {
    /** The workspace root, as a URI like the files. */
    root: string;
    ontology: string;
    files: string[];
    /** Where the settings name the ontology. */
    at: Location;
}

export interface SettingsProblem extends StateDiagnostic {
    /** The ontology whose list has the problem, if it has only that one. */
    ontology?: string;
    /** Nothing in the settings can be read. The check of the ontologies says so too, so this matters only beside axioms or states. */
    unreadable?: true;
}

export interface AxiomSelections {
    roots: string[];
    selected: AxiomSelection[];
    /** What is wrong with the settings, at its place in them. */
    problems: SettingsProblem[];
}

/** The innermost workspace that a file is in. */
export function rootOf(roots: readonly string[], source: string): string | undefined {
    return roots.filter(root => source.startsWith(root + '/')).sort((a, b) => b.length - a.length)[0];
}

/** What a document of axioms is listed with, or the axioms for a state of an ontology. */
export function selectionFor({ roots, selected }: AxiomSelections, source: string, ontology?: string): AxiomSelection | undefined {
    if (!source.endsWith('.state')) return selected.find(s => s.files.includes(source));
    const root = rootOf(roots, source);
    return selected.find(s => s.root === root && s.ontology === ontology);
}

const settings = 'tonto.json';

/** Where each key and each element begins, by its path. The text is known to be JSON. */
function places(source: string, text: string): (...path: Array<string | number>) => Location {
    const tokens = [...text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/g)], found = new Map<string, number>();
    let i = 0;
    const value = (path: Array<string | number>): void => {
        const [open] = tokens[i++];
        if (!['{', '['].includes(open)) return;
        for (let n = 0; !['}', ']'].includes(tokens[i][0]); n++) {
            if (tokens[i][0] === ',') i++;
            const inner = [...path, open === '{' ? JSON.parse(tokens[i][0]) as string : n];
            found.set(JSON.stringify(inner), tokens[i].index);
            if (open === '{') i += 2;
            value(inner);
        }
        i++;
    };
    value([]);
    return (...path) => {
        const before = text.slice(0, found.get(JSON.stringify(path)) ?? 0).split('\n');
        return { source, line: before.length, column: before.at(-1)!.length + 1 };
    };
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Read which axioms each workspace checks together. The settings are read
 * each time, since a session outlives an edit of them. An editor supplies
 * those that it has not saved, by their URIs.
 */
export function readSelections(folders: readonly string[], unsaved: ReadonlyMap<string, string> = new Map()): AxiomSelections {
    const uri = (path: string) => URI.file(path).toString(), roots = folders.map(uri);
    const selected: AxiomSelection[] = [], problems: SettingsProblem[] = [];
    for (const [i, folder] of folders.entries()) {
        const path = join(folder, settings), source = uri(path), text = unsaved.get(source) ?? (existsSync(path) ? readFileSync(path, 'utf8') : undefined);
        if (text === undefined) continue;
        const report = (at: Location, message: string, ontology?: string) => {
            problems.push({ ...at, code: 'publication-configuration', message, ...ontology === undefined ? {} : { ontology } });
        };
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch {
            problems.push({ source, line: 1, column: 1, code: 'publication-configuration', unreadable: true,
                message: `The axioms listed in ${settings} cannot be read, so each document is checked on its own.` });
            continue;
        }
        const lists = isObject(parsed) ? parsed.axioms : undefined;
        if (lists === undefined) continue;
        const at = places(source, text);
        if (!isObject(lists)) {
            report(at('axioms'), '"axioms" gives the files of each ontology, as in { "axioms": { "shop": ["prices.axioms"] } }.');
            continue;
        }
        for (const [ontology, listed] of Object.entries(lists)) {
            if (!Array.isArray(listed)) {
                report(at('axioms', ontology), `List the .axioms files of ${ontology} in brackets, as in "${ontology}": ["prices.axioms"].`, ontology);
                continue;
            }
            const files: string[] = [];
            for (const [n, name] of listed.entries()) {
                const file = typeof name === 'string' ? join(folder, name) : '', from = relative(folder, file), here = at('axioms', ontology, n);
                const other = selected.find(s => s.files.includes(uri(file)));
                const real = relative(canonicalRealPath(folder), canonicalRealPath(file));
                if (typeof name !== 'string' || !name.endsWith('.axioms') || isAbsolute(name) || isAbsolute(from) || from.startsWith('..' + sep)) {
                    report(here, `Give the path of an .axioms file in this folder, relative to ${settings}.`, ontology);
                } else if (!unsaved.has(uri(file)) && !existsSync(file)) {
                    report(here, `There is no file ${name} in this folder.`, ontology);
                } else if (real !== from && real.toLowerCase() === from.toLowerCase()) {
                    report(here, `The file is called ${real.split(sep).join('/')}. Write it the same way, since other systems tell the two apart.`, ontology);
                } else if (rootOf(roots, uri(file)) !== roots[i]) {
                    report(here, `${name} belongs to a workspace of its own, since a folder above it has another ${settings}.`, ontology);
                } else if (other) {
                    report(here, `${name} is already listed for ${other.ontology}. A document of axioms is about one ontology.`, ontology);
                } else if (!files.includes(uri(file))) files.push(uri(file));
            }
            selected.push({ root: roots[i], ontology, files, at: at('axioms', ontology) });
        }
    }
    return { roots, selected, problems };
}

/** The text of the settings with other axioms for an ontology. Nothing else in them changes. */
export function withSelection(text: string | undefined, ontology: string, files: readonly string[]): string {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text ?? '{}');
    } catch (error) {
        throw new StateError({ source: settings, line: 1, column: 1, code: 'publication-configuration',
            message: `Repair ${settings} first. ${error instanceof Error ? error.message : String(error)}` });
    }
    const { axioms, ...others } = isObject(parsed) ? parsed : {};
    const lists = { ...isObject(axioms) ? axioms : {}, [ontology]: files };
    if (!files.length) delete lists[ontology];
    const indent = /\n([ \t]+)"/.exec(text ?? '')?.[1] ?? '  ';
    return JSON.stringify({ ...others, ...Object.keys(lists).length ? { axioms: lists } : {} }, undefined, indent) + '\n';
}
