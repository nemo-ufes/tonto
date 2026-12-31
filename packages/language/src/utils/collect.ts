import { lstatSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalPath } from './paths.js';

export const collectFiles = (paths: string[]): string[] => collect(paths, /\.tonto$/);

/** Every document of axioms and every state under the given paths. */
export const collectStandaloneFiles = (paths: string[]): string[] => collect(paths, /\.(axioms|state)$/);

/** Saved inputs that can change the meaning of an exploration between requests. */
export const collectExplorationFiles = (paths: string[]): string[] => collect(paths, /(?:\.(?:tonto|axioms)|[\\/]tonto\.json)$/);

function collect(paths: string[], wanted: RegExp): string[] {
    const found: string[] = [];
    const walk = (path: string, named: boolean): void => {
        let stats;
        try {
            // Follow paths the caller named, but never follow links discovered
            // while walking a directory: they may leave it or lead back into it.
            stats = named ? statSync(path) : lstatSync(path);
        } catch (error) {
            // A path given on the command line has to be readable, and the
            // caller hears about it. One found while walking need not be:
            // a directory with no permission, or a link to nothing, is not a
            // reason to answer nothing about the files that are there.
            if (named) {
                throw error;
            }
            return;
        }
        if (stats.isSymbolicLink()) return;
        if (stats.isDirectory()) {
            let entries: string[];
            try {
                entries = readdirSync(path);
            } catch (error) {
                if (named) {
                    throw error;
                }
                return;
            }
            for (const entry of entries) {
                if (entry !== 'node_modules' && !entry.startsWith('.')) {
                    walk(join(path, entry), false);
                }
            }
        } else if (wanted.test(path)) {
            found.push(canonicalPath(path));
        }
    };
    paths.forEach(path => walk(path, true));
    return [...new Set(found)].sort();
}
