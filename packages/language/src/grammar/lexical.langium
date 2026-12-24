// Lexical layer: identical token set to legacy tonto so that every existing
// .tonto document keeps parsing exactly as before. Documents of axioms and
// states name what an ontology declares, so they share these terminals.

hidden terminal WS: /\s+/;
terminal STRING: /"[^"]*"|'[^']*'/;

/**
 * Identifiers. Permissive after the first character ('-', '~', '$', '#', '@',
 * '/'), to match every identifier legacy tonto accepts, and widened beyond
 * it to letters outside ASCII: `\w` left `kind Ação` as three tokens and a
 * lexer error in a language whose documentation had `@pt-br` from the start.
 *
 * The ranges are XML's `NameStartChar` and `NameChar` rather than `\p{L}` with
 * the `u` flag, and that is not a stylistic choice. Under `u` the lexer stops
 * resolving a keyword against a longer identifier, so `@subQuantityOf` lexed
 * as the keyword `subQuantity` followed by `Of` -- every name beginning with a
 * keyword would have broken the same way.
 */
terminal ID: /[_a-zA-Z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][\w_\-~$#@/\d\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]*/;

hidden terminal ML_COMMENT: /\/\*[\s\S]*?\*\//;

/**
 * One rule covers both comment forms, because `///` *is* a line comment: what
 * separates them is not lexical.
 *
 * `//` is an aside to whoever reads the source. A run of `///` lines
 * immediately above a declaration is that declaration's documentation, which
 * the language server returns on hover and in completion proposals -- see
 * `documentation/tonto-documentation-provider.ts`, which reads the run off the
 * lines. Keeping them one token is what lets the run be assembled by
 * adjacency; it also means an editor colors `///` as the comment it is.
 */
hidden terminal SL_COMMENT: /\/\/[^\n\r]*/;
