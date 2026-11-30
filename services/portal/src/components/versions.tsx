import Link from "next/link";

import type { VersionSummary } from "@/server/portal";

/**
 * Versions in plain words. Everyone sees "Draft", "In review", "Live" and "Earlier" first; the number
 * ("Version 4") is only a name for telling them apart.
 */
export const STATE: Record<VersionSummary["status"], { word: string; says: string }> = {
  draft: { word: "Draft", says: "Your changes. Customers don't hear this yet." },
  in_test: { word: "In review", says: "Locked, waiting for the automatic test and an approver." },
  approved: { word: "Approved", says: "Approved, about to go live." },
  live: { word: "Live", says: "What customers hear right now." },
  retired: { word: "Earlier", says: "Replaced by a newer version. It can be made live again." },
};

const day = (t: string | null) => (t ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

export function StateChip({ status, version }: { status: VersionSummary["status"]; version?: number }) {
  return (
    <span className={`state ${status}`}>
      <span className="dot" aria-hidden="true" />
      {STATE[status].word}
      {version !== undefined && <span className="vnum">Version {version}</span>}
    </span>
  );
}

/** When a version got where it is, in a few words */
export function whenLine(v: VersionSummary): string {
  if (v.status === "live") return `Live since ${day(v.approved_at ?? v.created_at)}${v.approved_by ? ` · approved by ${v.approved_by}` : ""}`;
  if (v.status === "retired") return `Was live until replaced${v.approved_at ? ` · approved ${day(v.approved_at)}` : ""}`;
  return `Started ${day(v.created_at)}${v.created_by ? ` by ${v.created_by}` : ""}`;
}

/**
 * The version picker (like a voice-agent builder's version menu): which version you're looking at, and
 * every other one in plain words. Works without JavaScript (<details>).
 */
export function VersionSwitcher({ versions, current, href }: { versions: VersionSummary[]; current: string; href: (id: string) => string }) {
  const cur = versions.find((v) => v.id === current);
  if (!cur) return null;
  return (
    <details className="vswitch">
      <summary>
        <StateChip status={cur.status} version={cur.version} />
        <span className="caret" aria-hidden="true">
          ▾
        </span>
      </summary>
      <div className="vmenu" role="list">
        <div className="vmenu-head">Versions, newest first</div>
        {versions.map((v) => (
          <Link key={v.id} href={href(v.id)} role="listitem" aria-current={v.id === current ? "true" : undefined} className="vitem">
            <StateChip status={v.status} version={v.version} />
            <span className="vwhen">{whenLine(v)}</span>
            {v.notes && <span className="vnote">&ldquo;{v.notes}&rdquo;</span>}
          </Link>
        ))}
      </div>
    </details>
  );
}

/** Where this version is on the way to customers: Edit → Check → Approve → Live */
export function PublishPath({ status, testPassed }: { status: VersionSummary["status"]; testPassed?: boolean | null }) {
  const at = status === "draft" ? 0 : status === "in_test" ? (testPassed ? 2 : 1) : status === "retired" ? -1 : 3;
  const steps = [
    ["Edit", "Change it and test it yourself"],
    ["Automatic test", "Simulated customers check every safety rule"],
    ["Approve", "An approver reads the changes"],
    ["Live", "New calls use it"],
  ];
  if (at < 0) return <p className="path-note">This is an earlier version. Customers don&apos;t hear it.</p>;
  return (
    <ol className="path" aria-label="Way to customers">
      {steps.map(([t, s], i) => (
        <li key={t} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          <span className="n" aria-hidden="true">
            {i < at ? "✓" : i + 1}
          </span>
          <span>
            <b>{t}</b>
            <small>{s}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}
