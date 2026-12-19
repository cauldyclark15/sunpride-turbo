import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppLinkList } from "../app-links/app-links";
import { GuidesLink } from "../guides/guides-page";

const PAGES_TO_TEST: readonly (readonly [string, string])[] = [
  ["Today", "Sales, visits and follow-ups."],
  ["Orders", "Customer orders and approvals."],
  ["Inventory", "Stock, deliveries, transfers and counts."],
  ["Coverage", "Plans, visits and field reports."],
  ["Decide", "Items waiting for your decision."],
  ["Reports", "Sales and visits by area."],
  ["Admin", "People, areas and phones."],
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2 border-t border-separator pt-5">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <div className="grid gap-2 text-sm leading-6 text-muted">{children}</div>
    </section>
  );
}

/** Quick start; detailed steps stay in the linked guides. */
export function TesterGuide() {
  return (
    <main className="min-h-screen bg-background p-5">
      <article className="mx-auto grid w-full max-w-[720px] gap-5 rounded-2xl border border-border bg-surface p-6 sm:p-8">
        <header className="flex items-center gap-3">
          <Image
            src="/sunpride-logo.jpg"
            alt="Sunpride"
            width={40}
            height={40}
            className="rounded-[7px]"
          />
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
              Getting started
            </h1>
            <p className="text-[13px] text-muted">Sunpride Operations · Beta</p>
          </div>
        </header>
        <p className="text-sm leading-6 text-muted">
          Try your usual work. Tell us what needs fixing.
        </p>
        <Section title="1. Sign in">
          <p>
            New here? Choose <strong>Create account</strong> with your invited
            email.
          </p>
          <p>Use at least 8 characters for your password.</p>
          <p>Missing access or area? Ask the office.</p>
        </Section>
        <Section title="2. Try pages">
          <ul className="grid gap-1.5">
            {PAGES_TO_TEST.map(([page, detail]) => (
              <li key={page}>
                <strong className="text-foreground">{page}</strong> — {detail}
              </li>
            ))}
          </ul>
        </Section>
        <Section title="3. Report problems">
          <ol className="grid list-decimal gap-1.5 pl-5">
            <li>
              Choose <strong>Report an issue</strong> on the affected page.
            </li>
            <li>Say what happened and what you expected.</li>
            <li>Attach a screenshot.</li>
            <li>
              Choose <strong>Save</strong>. Follow replies under{" "}
              <strong>Issues</strong>.
            </li>
          </ol>
        </Section>
        <Section title="4. Field app">
          <p>Open Google Play on your Android phone.</p>
          <AppLinkList />
        </Section>
        <Section title="5. Guides">
          <GuidesLink className="font-medium text-accent" />
        </Section>
        <footer className="flex flex-wrap gap-4 border-t border-separator pt-5 text-sm">
          <Link href="/dashboard" className="font-medium text-accent">
            Open Sunpride
          </Link>
          <Link href="/issues/new" className="font-medium text-muted">
            Report an issue
          </Link>
          <Link href="/privacy" className="font-medium text-muted">
            Privacy policy
          </Link>
        </footer>
      </article>
    </main>
  );
}
