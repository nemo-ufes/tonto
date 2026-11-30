import type { Metadata } from "next"
import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { withBasePath } from "@/lib/utils"

export const metadata: Metadata = {
  title: { default: "tonto documentation", template: "%s · tonto" },
  description: "Documentation for tonto, a textual language for UFO-based ontology modeling, and its tools.",
  icons: { icon: withBasePath("/images/favicon.ico") },
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  )
}
