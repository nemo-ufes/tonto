import type { Metadata } from "next"
import { DocumentationPage, getDocumentationMetadata } from "@/components/documentation-page"
import { getSlugs } from "@/lib/docs"

type PageProps = { params: Promise<{ slug: string[] }> }

export const dynamicParams = false

export function generateStaticParams() {
  return getSlugs()
    .filter((slug) => slug !== "index")
    .map((slug) => ({ slug: slug.split("/") }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  return getDocumentationMetadata("pt-br", (await params).slug.join("/"))
}

export default async function Page({ params }: PageProps) {
  return <DocumentationPage locale="pt-br" slug={(await params).slug.join("/")} />
}
