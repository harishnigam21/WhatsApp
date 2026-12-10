import Link from "next/link";
import type { ReactNode } from "react";

export default function LegalLayout({ children }: { children: ReactNode }) {
  const appName = process.env.NEXT_PUBLIC_PROJECT_NAME || "WhatsApp";

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-5 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-borderhl/40 py-5">
        <Link href="/login" className="font-semibold text-txpri hover:text-pri">{appName}</Link>
        <nav aria-label="Legal pages" className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-txsec">
          <Link href="/privacy" className="hover:text-pri">Privacy Policy</Link>
          <Link href="/terms" className="hover:text-pri">Terms of Service</Link>
        </nav>
      </header>
      <main className="space-y-6 py-8 text-base leading-relaxed text-txsec sm:py-12 [&_h1]:text-3xl [&_h1]:font-semibold [&_h1]:text-txpri [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-txpri [&_section>p+p]:mt-3">
        {children}
      </main>
    </div>
  );
}
