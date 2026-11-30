import Link from "next/link";

import { DealershipNav, Shell } from "@/components/chrome";
import { portalDb } from "@/server/db";
import { getDealership, listCalls } from "@/server/portal";
import { requirePerson } from "@/server/session";

export const dynamic = "force-dynamic";

const when = (t: string) => new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const length = (a: string, b: string | null) => {
  if (!b) return "Live now";
  const s = Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

type CallRow = Awaited<ReturnType<typeof listCalls>>[number];
type Filter = "all" | "accepted" | "declined" | "open" | "failed";

function outcomeOf(c: CallRow): { key: Exclude<Filter, "all" | "failed">; text: string } {
  if (c.declined) return { key: "declined", text: "Declined" };
  if (c.final_rate !== null) return { key: "accepted", text: `Took it · $${Number(c.final_rate).toFixed(2)}/day` };
  return { key: "open", text: c.ended_at ? "No decision" : "In progress" };
}

/** Call history, like a voice-agent builder's: a summary, quick filters, one row per call */
export default async function Calls({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const person = await requirePerson();
  const { id } = await params;
  const search = await searchParams;
  const db = portalDb();
  const [dealership, calls] = await Promise.all([getDealership(db, person.id, id), listCalls(db, person.id, id, 100)]);
  const filter: Filter = (["accepted", "declined", "open", "failed"] as const).find((f) => f === search.show) ?? "all";
  const count = (f: Filter) => (f === "all" ? calls.length : f === "failed" ? calls.filter((c) => c.compliance_ok === false).length : calls.filter((c) => outcomeOf(c).key === f).length);
  const shown = filter === "all" ? calls : filter === "failed" ? calls.filter((c) => c.compliance_ok === false) : calls.filter((c) => outcomeOf(c).key === filter);
  const accepted = calls.filter((c) => c.final_rate !== null && !c.declined);
  const avg = accepted.length ? accepted.reduce((n, c) => n + Number(c.final_rate), 0) / accepted.length : null;
  const scored = calls.filter((c) => c.score !== null);
  const avgScore = scored.length ? scored.reduce((n, c) => n + Number(c.score), 0) / scored.length : null;
  const tabs: Array<[Filter, string]> = [
    ["all", "All"],
    ["accepted", "Took it"],
    ["declined", "Declined"],
    ["open", "No decision"],
    ["failed", "Safety failed"],
  ];

  return (
    <Shell person={person} sub={<DealershipNav id={id} name={dealership.name} current="calls" />}>
      <div className="page-head">
        <div>
          <h1>Call history</h1>
          <p className="muted">The latest 100 calls. Open one for the recording, the conversation and the after-call review.</p>
        </div>
      </div>

      <div className="kpis">
        <div>
          <span>Calls</span>
          <b>{calls.length}</b>
        </div>
        <div>
          <span>Took the package</span>
          <b>{calls.length ? `${Math.round((accepted.length / calls.length) * 100)}%` : "—"}</b>
        </div>
        <div>
          <span>Average daily price</span>
          <b>{avg === null ? "—" : `$${avg.toFixed(2)}`}</b>
        </div>
        <div>
          <span>Average review score</span>
          <b>{avgScore === null ? "—" : `${avgScore.toFixed(1)}/10`}</b>
        </div>
        <div className={count("failed") ? "bad" : undefined}>
          <span>Broke a safety rule</span>
          <b>{count("failed")}</b>
        </div>
      </div>

      <nav className="filters" aria-label="Show calls">
        {tabs.map(([f, label]) => (
          <Link key={f} href={f === "all" ? `/d/${id}/calls` : `/d/${id}/calls?show=${f}`} aria-current={filter === f ? "page" : undefined}>
            {label}
            <span>{count(f)}</span>
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <div className="empty">
          <b>{calls.length ? "No calls match this filter." : "No calls yet."}</b>
          <span className="muted">{calls.length ? "Try another filter." : "Calls appear here as soon as customers talk to Max. Try him first from the Agent page."}</span>
          {!calls.length && (
            <Link className="button primary" href={`/d/${id}/agent`}>
              Test Max
            </Link>
          )}
        </div>
      ) : (
        <div className="call-list" role="list">
          {shown.map((c) => {
            const o = outcomeOf(c);
            return (
              <Link key={c.id} role="listitem" href={`/d/${id}/calls/${encodeURIComponent(c.id)}`} className="call-row">
                <span className="call-when">
                  <b>{when(c.started_at)}</b>
                  <small>{length(c.started_at, c.ended_at)}</small>
                </span>
                <span className={`outcome ${o.key}`}>{o.text}</span>
                <span className="call-end muted">{c.end_reason ? c.end_reason.replace(/_/g, " ") : ""}</span>
                <span className="call-checks">
                  {c.compliance_ok === null ? <span className="muted">Not reviewed</span> : c.compliance_ok ? <span className="ok">✓ Safe</span> : <span className="bad">! Safety failed</span>}
                </span>
                <span className="call-score">
                  {c.score === null ? (
                    <span className="muted">—</span>
                  ) : (
                    <>
                      <span className="meter" aria-hidden="true">
                        <i style={{ width: `${Math.min(100, Number(c.score) * 10)}%` }} />
                      </span>
                      {Number(c.score).toFixed(1)}
                    </>
                  )}
                </span>
                <span className="setup-go" aria-hidden="true">
                  →
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </Shell>
  );
}
