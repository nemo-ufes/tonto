import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, normalize, parse, relative, resolve, sep } from 'node:path';
import { URI } from 'langium';

/**
 * A file path in the one form this package compares paths in: the form a
 * document's URI gives back. On Windows that has a lower-case drive letter --
 * `c:\Users\...` -- where Node's own paths keep `C:`, so a file collected from
 * disk and the same file loaded as a document were two paths, the document
 * was not found among those loaded, and loading it a second time failed:
 * "A document with the URI ... is already present." Elsewhere it is the path
 * resolved, unchanged.
 *
 * An absolute path is normalized, not resolved: on Windows, resolving one with
 * no drive -- `\project`, as a URI with no authority gives it -- adds the
 * current drive, and the path no longer matches the documents under it.
 * Normalizing keeps a separator at the end, which the same folder has not when
 * it is found as the parent of a file.
 */
export function canonicalPath(path: string): string {
    const full = isAbsolute(path) ? normalize(path) : resolve(path);
    return URI.file(full.endsWith(sep) && full !== parse(full).root ? full.slice(0, -1) : full).fsPath;
}

/** The file that a URI names. What was retrieved from elsewhere keeps its location. */
export const pathOf = (source: string): string => source.startsWith('file:') ? URI.parse(source).fsPath : source;

/** Bundle and import locations are URL references. Only directory separators stay literal. */
export function relativeLocation(fromFile: string, target: string): string {
    return relative(dirname(fromFile), target).split(sep).map(encodeURIComponent).join('/');
}

/** A location under a root, joined rather than resolved for the same reason. */
export function underRoot(root: string, path: string): string {
    return isAbsolute(path) ? normalize(path) : canonicalPath(`${root}/${path}`);
}

/** The real path, in the same form; the path itself, canonical, when it cannot be resolved. */
export function canonicalRealPath(path: string): string {
    try { return canonicalPath(realpathSync.native(path)); } catch { return canonicalPath(path); }
}
