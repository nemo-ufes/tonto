/**
 * Coloring for tonto on the site, and for its axioms and states.
 *
 * The same lexing as packages/language/tools/highlight.mjs, which colors the
 * published rules and patterns pages, and deliberately not a parser either.
 * The stereotype words come from the tables tonto-language checks against, so
 * a stereotype added there is colored here by rebuilding.
 */
import type { Element, ElementContent, Root, Text } from "hast"
import { visit } from "unist-util-visit"
import { reference } from "@/lib/reference"

export type TokenKind = "c-note" | "c-ster" | "c-mult" | "c-decl" | "c-mod" | "c-str"
export type Token = { text: string; kind?: TokenKind }

const DECLARING = new Set([
  ...reference.keywords.stereotypes,
  "class", "datatype", "enum", "genset", "relation", "package", "import", "use", "ontology",
])
const QUALIFYING = new Set([
  "of", "specializes", "where", "isPowerType", "instanceOf", "disjoint", "complete", "general", "categorizer",
  "specifics", "const", "ordered", "derived", "unique", "addOnly", "subsets", "redefines", "inverseOf", "derivedFrom",
  "as", "bundles", "from", "in",
])

// Words of axioms and states alone. In a model each of them can be a name.
const STANDALONE = new Set([
  "axioms", "state", "context", "individual", "definition", "invariant", "conjecture", "independence", "let", "iff", "unique", "acyclic", "some", "no", "all", "one", "not", "and",
  "or", "implies", "else", "self", "expect", "violation", "like", "without", "former",
])
// They are names unless a variable follows, as in `sum i: items | i.price`.
const AGGREGATE = /^(sum|min|max)\s+[A-Za-z_]\w*\s*(:|,|in\b)/
const isStandalone = (source: string) => /^(axioms|state) [^\s{]+ (of|like) [^\s{]+/m.test(source)

export function tokenize(source: string, standalone = isStandalone(source)): Token[] {
  const tokens: Token[] = []
  source.split("\n").forEach((line, index) => {
    if (index > 0) tokens.push({ text: "\n" })
    const comment = line.indexOf("//")
    const code = comment >= 0 && !/<[^>]*$/.test(line.slice(0, comment)) ? line.slice(0, comment) : line
    let at = 0
    for (const match of code.matchAll(/"[^"]*"|<[^>\s]+>|@[A-Za-z][\w:-]*|\[[^\]]*\]|[A-Za-z_]\w*/g)) {
      const token = match[0]
      const start = match.index ?? 0
      if (start > at) tokens.push({ text: code.slice(at, start) })
      const kind: TokenKind | undefined = token.startsWith('"') || token.startsWith("<")
        ? "c-str"
        : token.startsWith("@")
          ? "c-ster"
          : token.startsWith("[")
            ? "c-mult"
            : DECLARING.has(token) || (standalone && (STANDALONE.has(token) || AGGREGATE.test(code.slice(start))))
              ? "c-decl"
              : QUALIFYING.has(token)
                ? "c-mod"
                : undefined
      tokens.push({ text: token, kind })
      at = start + token.length
    }
    if (at < code.length) tokens.push({ text: code.slice(at) })
    if (code.length < line.length) tokens.push({ text: line.slice(code.length), kind: "c-note" })
  })
  return tokens
}

function escape(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function unescape(text: string) {
  return text.replace(/&#x3C;/gi, "<").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&")
}

export function highlightHtml(source: string) {
  return tokenize(source).map((token) => (token.kind ? `<span class="${token.kind}">${escape(token.text)}</span>` : escape(token.text))).join("")
}

/** Colors the tonto blocks of HTML already rendered, such as the guide's. */
export function highlightBlocks(html: string) {
  return html.replace(/<code class="language-tonto">([\s\S]*?)<\/code>/g, (_, body: string) => `<code class="language-tonto">${highlightHtml(unescape(body))}</code>`)
}

function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value
  if (node.type === "element") return node.children.map(textOf).join("")
  return ""
}

/** The rehype plugin: colors the ```tonto, ```axioms and ```state blocks of MDX pages. */
export function rehypeTonto() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      if (node.tagName !== "code") return
      const classes = node.properties?.className
      if (!Array.isArray(classes)) return
      const standalone = classes.includes("language-axioms") || classes.includes("language-state")
      if (!standalone && !classes.includes("language-tonto")) return
      const source = node.children.map(textOf).join("").replace(/\n$/, "")
      node.children = tokenize(source, standalone).map((token): Element | Text =>
        token.kind
          ? { type: "element", tagName: "span", properties: { className: [token.kind] }, children: [{ type: "text", value: token.text }] }
          : { type: "text", value: token.text },
      )
    })
  }
}
