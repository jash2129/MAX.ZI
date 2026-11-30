import Link from "next/link";
import type { ReactNode } from "react";

import { signOutAction } from "@/app/actions";
import type { Person } from "@/server/session";

/** Page frame for signed-in pages */
export function Shell({ person, children, sub }: { person: Person; children: ReactNode; sub?: ReactNode }) {
  return (
    <>
      <header className="top">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            M
          </span>
          MAX.ZI
        </Link>
        <div className="row">
          <span className="muted">
            {person.email}
            {person.is_platform_owner ? " · platform owner" : ""}
          </span>
          <form action={signOutAction}>
            <button type="submit">Sign out</button>
          </form>
        </div>
      </header>
      {sub ? (
        <div className="with-side">
          {sub}
          <main>{children}</main>
        </div>
      ) : (
        <main>{children}</main>
      )}
    </>
  );
}

type Search = Record<string, string | string[] | undefined>;

/** ?error= and success flags from server actions */
export function Notices({ search, ok }: { search: Search; ok?: Record<string, string> }) {
  const error = typeof search.error === "string" ? search.error : undefined;
  const oks = Object.entries(ok ?? {}).filter(([k]) => search[k] !== undefined);
  return (
    <>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {oks.map(([k, text]) => (
        <p key={k} className="notice ok" role="status">
          {text.replace("{v}", String(search[k]))}
        </p>
      ))}
    </>
  );
}

export function Status({ status }: { status: string }) {
  const labels: Record<string, string> = { draft: "Draft", in_test: "In review", approved: "Approved", live: "Live", retired: "Retired" };
  return <span className={`badge ${status}`}>{labels[status] ?? status}</span>;
}

export const KIND_LABEL = { script: "Agent", price: "Pricing", kb: "Facts" } as const;

export type DealershipTab = "home" | "agent" | "calls" | "reviews" | "people";

const ICON: Record<DealershipTab, string> = {
  home: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  agent: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
  calls: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
  reviews: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  people: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0 .01M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
};

/** The side menu on every dealership page (like a voice-agent builder): where you are, and what waits for review */
export function DealershipNav({ id, name, current, reviews = 0 }: { id: string; name: string; current?: DealershipTab; reviews?: number }) {
  const tabs: Array<[DealershipTab, string, string]> = [
    ["home", "Overview", `/d/${id}`],
    ["agent", "Agent", `/d/${id}/agent`],
    ["calls", "Call history", `/d/${id}/calls`],
    ["reviews", "Reviews", `/d/${id}#reviews`],
    ["people", "Team & settings", `/d/${id}#people`],
  ];
  return (
    <aside className="sidenav" aria-label={`${name} menu`}>
      <div className="sidenav-name">
        <small>Dealership</small>
        {name}
      </div>
      <nav>
        {tabs.map(([key, label, href]) => (
          <Link key={key} href={href} aria-current={current === key ? "page" : undefined}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={ICON[key]} />
            </svg>
            <span>{label}</span>
            {key === "reviews" && reviews > 0 && <span className="count">{reviews}</span>}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
