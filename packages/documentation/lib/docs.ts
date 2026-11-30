import fs from "node:fs"
import path from "node:path"
import { slug } from "github-slugger"
import config from "@/docs.json"
import { defaultLocale, strings, type Locale } from "@/lib/i18n"
import { reference } from "@/lib/reference"

/** English is content/ itself; another language mirrors it in content/<locale>/. */
function contentRoot(locale: Locale) {
  return path.join(process.cwd(), "content", locale === defaultLocale ? "" : locale)
}

export type Heading = { title: string; id: string; level: number }

export type DocMeta = {
  slug: string
  locale: Locale
  title: string
  description: string
  icon?: string
  headings: Heading[]
}

export type NavGroup = {
  group: string
  icon: string
  pages: DocMeta[]
}

/** The ids rehype-slug gives headings, so the table of contents reaches them. */
export function slugify(value: string) {
  return slug(value.replace(/[`*_~]/g, ""))
}

function readFrontmatter(source: string) {
  const match = source.match(/^---\n([\s\S]*?)\n---\n/)
  const values: Record<string, string> = {}
  if (match) {
    for (const line of match[1].split("\n")) {
      const separator = line.indexOf(":")
      if (separator < 0) continue
      values[line.slice(0, separator).trim()] = line
        .slice(separator + 1)
        .trim()
        .replace(/^['"]|['"]$/g, "")
    }
  }
  return values
}

/** The path of a page's source, from the package root. */
export function docPath(locale: Locale, slug: string) {
  return path.relative(process.cwd(), path.join(contentRoot(locale), `${slug}.mdx`))
}

export function getDocSource(locale: Locale, slug: string) {
  return fs.readFileSync(path.join(contentRoot(locale), `${slug}.mdx`), "utf8")
}

/**
 * The headings a page shows in its table of contents. A page that embeds a
 * generated catalog gets that catalog's headings too, since they are not in
 * the MDX source.
 */
function headingsOf(source: string): Heading[] {
  const written = [...source.replace(/```[\s\S]*?```/g, "").matchAll(/^(#{2,3})\s+(.+)$/gm)].map((match) => ({
    level: match[1].length,
    title: match[2].replace(/[`*_~]/g, ""),
    id: slugify(match[2]),
  }))
  const generated: Heading[] = []
  if (/<LanguageGuide\b/.test(source)) {
    generated.push(...reference.guide.headings.map((heading) => ({ ...heading, title: heading.title.replace(/[`*_~]/g, ""), id: slugify(heading.title) })))
  }
  if (/<RuleCatalog\b/.test(source)) {
    generated.push(...[...new Set(reference.rules.map((rule) => rule.group))].map((group) => ({ title: group, id: slugify(group), level: 2 })))
  }
  if (/<PatternCatalog\b/.test(source)) {
    generated.push(...[...new Set(reference.patterns.map((pattern) => pattern.group))].map((group) => ({ title: group, id: slugify(group), level: 2 })))
  }
  return [...written, ...generated]
}

export function getDocMeta(locale: Locale, slug: string): DocMeta {
  const source = getDocSource(locale, slug)
  const frontmatter = readFrontmatter(source)
  return {
    slug,
    locale,
    title: frontmatter.title ?? slug,
    description: frontmatter.description ?? "",
    icon: frontmatter.icon,
    headings: headingsOf(source),
  }
}

const pageSlugs = config.navigation.groups.flatMap((group) => group.pages)

/** The slugs of docs.json: every language has every page. */
export function getSlugs() {
  return pageSlugs
}

export function getAllDocs(locale: Locale) {
  return pageSlugs.map((slug) => getDocMeta(locale, slug))
}

export function getNavigation(locale: Locale): NavGroup[] {
  return config.navigation.groups.map((group) => ({
    ...group,
    group: strings[locale].groups[group.group] ?? group.group,
    pages: group.pages.map((slug) => getDocMeta(locale, slug)),
  }))
}

export function getAdjacentDocs(locale: Locale, slug: string) {
  const docs = getAllDocs(locale)
  const index = docs.findIndex((doc) => doc.slug === slug)
  return {
    previous: index > 0 ? docs[index - 1] : null,
    next: index < docs.length - 1 ? docs[index + 1] : null,
  }
}
