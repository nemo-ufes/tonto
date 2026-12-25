import type { Diagnostic } from 'vscode-languageserver';

/**
 * The code a diagnostic is reported under. Langium leaves `code` unset on what
 * it reports itself and says in `data` whether the parser, the lexer or the
 * linker found it; reading that keeps a syntax error from being reported as an
 * unresolved name.
 */
export function diagnosticCode(diagnostic: Diagnostic): string {
    return String(diagnostic.code ?? (diagnostic.data as { code?: string } | undefined)?.code ?? 'linking-error');
}
