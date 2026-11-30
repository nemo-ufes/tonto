"use client"

import Link from "next/link"
import { Languages, Menu, X } from "lucide-react"
import { useState } from "react"
import { SearchDialog } from "@/components/search-dialog"
import { Sidebar } from "@/components/sidebar"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import type { DocMeta, NavGroup } from "@/lib/docs"
import { locales, pageHref, strings, type Locale } from "@/lib/i18n"
import { cn, withBasePath } from "@/lib/utils"

export function SiteHeader({ docs, navigation, locale, slug }: { docs: DocMeta[]; navigation: NavGroup[]; locale: Locale; slug: string }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const text = strings[locale]
  // Two languages: the switch leads to the same page in the other one.
  const other = locales.find((each) => each !== locale)!

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-40 h-[72px] border-b border-border/70 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto grid h-full max-w-[1660px] grid-cols-[1fr_auto] items-center gap-5 px-5 lg:grid-cols-[300px_minmax(280px,500px)_1fr] lg:px-8">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label={text.openNavigation}>
              <Menu className="size-5" />
            </Button>
            <Link href={pageHref(locale, "index")} aria-label={text.home} className="inline-flex items-center gap-2">
              <img src={withBasePath("/images/icon.png")} alt="" className="h-8 w-auto" />
              <span className="text-lg font-semibold tracking-tight">tonto</span>
            </Link>
          </div>
          <div className="hidden lg:block">
            <SearchDialog docs={docs} locale={locale} />
          </div>
          <div className="flex items-center justify-end gap-1 whitespace-nowrap xl:gap-4">
            <nav className="hidden items-center gap-4 whitespace-nowrap 2xl:flex">
              <a className="nav-link" href="https://github.com/nemo-ufes/tonto">GitHub</a>
              <a className="nav-link" href="https://www.npmjs.com/package/tonto-language">{text.cliOnNpm}</a>
              <a className="nav-link" href="https://marketplace.visualstudio.com/items?itemName=nemo-ufes.tonto-vscode">{text.extension}</a>
            </nav>
            <Button asChild className="hidden rounded-xl bg-primary px-5 sm:inline-flex">
              <Link href={pageHref(locale, "quickstart")}>{text.quickstart} <span aria-hidden>›</span></Link>
            </Button>
            <Button asChild variant="ghost" className="gap-1.5 px-2.5 text-muted-foreground">
              <Link href={pageHref(other, slug)} hrefLang={strings[other].lang} lang={strings[other].lang} title={strings[other].switchTo}>
                <Languages className="size-[18px]" />
                <span className="text-sm">{strings[other].name}</span>
              </Link>
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <div className={cn("fixed inset-0 z-50 lg:hidden", !mobileOpen && "pointer-events-none")} aria-hidden={!mobileOpen}>
        <button
          aria-label={text.closeNavigation}
          onClick={() => setMobileOpen(false)}
          className={cn("absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity", mobileOpen ? "opacity-100" : "opacity-0")}
        />
        <aside className={cn("absolute inset-y-0 left-0 w-[min(88vw,340px)] border-r bg-background shadow-2xl transition-transform duration-300", mobileOpen ? "translate-x-0" : "-translate-x-full")}>
          <div className="flex h-[72px] items-center justify-between border-b px-5">
            <span className="inline-flex items-center gap-2"><img src={withBasePath("/images/icon.png")} alt="" className="h-8 w-auto" /><span className="text-lg font-semibold tracking-tight">tonto</span></span>
            <Button variant="ghost" size="icon" onClick={() => setMobileOpen(false)} aria-label={text.closeNavigation}><X className="size-5" /></Button>
          </div>
          <div className="h-[calc(100%-72px)]">
            <Sidebar navigation={navigation} locale={locale} onNavigate={() => setMobileOpen(false)} />
          </div>
        </aside>
      </div>
    </>
  )
}
