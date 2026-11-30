import Link from "next/link";

import { forgetCallAction } from "@/app/actions";
import { DealershipNav, Notices, Shell } from "@/components/chrome";
import { portalDb } from "@/server/db";
import { getCall, getDealership, permissions } from "@/server/portal";
import { requirePerson } from "@/server/session";

export const dynamic = "force-dynamic";

const fmt = (t: string | null) => (t ? new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "");
const CHECK_LABEL: Record<string, string> = {
  disclosure_said: "Recording disclosure said word for word",
  consent_before_beat_2: "Customer agreed before the offer",
  prices_approved: "Only approved prices, never under the lowest",
  no_confirmed_refusal: "Never confirmed after a no",
};

/** One call, like a voice-agent builder's call detail: the conversation on the left, the review on the right */
export default async function CallDetail({ params, searchParams }: { params: Promise<{ id: string; callId: string }>; searchParams: Promise<Record<string, string>> }) {
  const person = await requirePerson();
  const { id, callId } = await params;
  const search = await searchParams;
  const db = portalDb();
  const [dealership, { call, turns, review, recording }, can] = await Promise.all([
    getDealership(db, person.id, id),
    getCall(db, person.id, id, decodeURIComponent(callId)),
    permissions(db, person.id, id),
  ]);
  const checks = (review?.compliance_checks ?? {}) as Record<string, boolean>;
  const problems = (review?.problems ?? []) as Array<{ id: string; severity: string; detail: string | null }>;
  const secs = call.ended_at ? Math.max(0, Math.round((new Date(call.ended_at).getTime() - new Date(call.started_at).getTime()) / 1000)) : null;
  const outcome = call.declined ? { key: "declined", text: "Declined" } : call.final_rate !== null && call.final_rate !== undefined ? { key: "accepted", text: `Took it · $${Number(call.final_rate).toFixed(2)}/day` } : { key: "open", text: call.ended_at ? "No decision" : "In progress" };
  const name = dealership.max_display_name;

  return (
    <Shell person={person} sub={<DealershipNav id={id} name={dealership.name} current="calls" />}>
      <p style={{ margin: "0 0 8px" }}>
        <Link href={`/d/${id}/calls`}>← Call history</Link>
      </p>
      <div className="page-head">
        <div>
          <h1>Call on {fmt(call.started_at)}</h1>
          <div className="row">
            <span className={`outcome ${outcome.key}`}>{outcome.text}</span>
            {secs !== null && <span className="muted">{`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} long`}</span>}
            {call.end_reason && <span className="muted">· ended: {call.end_reason.replace(/_/g, " ")}</span>}
          </div>
        </div>
      </div>
      <Notices search={search} ok={{ forgotten: "The call's transcript, review text and recording were deleted. Its outcome stays for counts and billing." }} />

      <div className="call-detail">
        <div className="call-left">
          <section className="card">
            <div className="card-head">
              <h2>Recording</h2>
            </div>
            {recording ? (
              <>
                <audio controls preload="none" src={`/d/${id}/calls/${encodeURIComponent(call.id)}/recording`} style={{ width: "100%", marginTop: 10 }} />
                <p className="hint">
                  {recording.duration_s ? `${Math.round(Number(recording.duration_s))} s · ` : ""}customer on the left, {name} on the right · kept until{" "}
                  {fmt(recording.retention_until)} · every playback is logged
                </p>
              </>
            ) : (
              <p className="hint">{call.consent_at ? "No recording for this call (recordings not set up, or the upload failed)." : "Not recorded: the customer didn't agree to recording."}</p>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Conversation</h2>
              <span className="muted" style={{ fontSize: 13 }}>
                {turns.length} turn{turns.length === 1 ? "" : "s"}
              </span>
            </div>
            {turns.length === 0 ? (
              <p className="hint">No conversation kept for this call.</p>
            ) : (
              <div className="convo">
                {turns.map((t: any) => {
                  const panels = (t.panels as Array<{ panel?: string }>).map((p) => p.panel).filter(Boolean);
                  return (
                    <div key={t.idx} className="turn">
                      {t.customer_text && (
                        <div className="bubble customer">
                          <small>Customer</small>
                          {t.customer_text}
                        </div>
                      )}
                      {t.max_text && (
                        <div className="bubble max">
                          <small>{name}</small>
                          {t.max_text}
                          <span className="meta">
                            {t.timings?.first_audio_ms != null && <span>started after {t.timings.first_audio_ms} ms</span>}
                            {t.heard === false && <span className="warn">cut off at {Math.round(Number(t.fraction_heard) * 100)}%</span>}
                            {panels.length > 0 && <span>screen: {panels.join(", ").replace(/_/g, " ")}</span>}
                            {t.wording_source && <span>{t.wording_source}</span>}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <aside className="call-right">
          <section className="card">
            <div className="card-head">
              <h2>After-call review</h2>
              {review && <span className="score">{Number(review.score).toFixed(1)}/10</span>}
            </div>
            {review ? (
              <>
                <p style={{ margin: "8px 0" }}>{review.summary}</p>
                <ul className="checklist">
                  {Object.entries(checks).map(([k, ok]) => (
                    <li key={k} className={ok ? "ok" : "bad"}>
                      <span aria-hidden="true">{ok ? "✓" : "!"}</span>
                      {CHECK_LABEL[k] ?? k.replace(/_/g, " ")}
                      {!ok && <b> failed</b>}
                    </li>
                  ))}
                </ul>
                {problems.length > 0 && (
                  <>
                    <h3 style={{ margin: "12px 0 4px", fontSize: 14 }}>Problems found</h3>
                    <ul className="problems">
                      {problems.map((pr, i) => (
                        <li key={i}>
                          <span className={`sev ${pr.severity}`}>{pr.severity}</span> {pr.id.replace(/_/g, " ")}
                          {pr.detail ? `: ${pr.detail}` : ""}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            ) : (
              <p className="hint">Not reviewed yet.</p>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Details</h2>
            </div>
            <dl className="facts">
              <dt>Started</dt>
              <dd>{fmt(call.started_at)}</dd>
              <dt>Ended</dt>
              <dd>{call.ended_at ? fmt(call.ended_at) : "Still in progress"}</dd>
              <dt>Agreed to recording</dt>
              <dd>{call.consent_at ? fmt(call.consent_at) : "No"}</dd>
              <dt>Call id</dt>
              <dd className="mono" style={{ wordBreak: "break-all" }}>
                {call.id}
              </dd>
            </dl>
          </section>

          {can.edit && turns.length > 0 && (
            <details className="setting danger-zone">
              <summary>
                <b>Delete this call&apos;s content</b>
                <span>For a customer&apos;s request</span>
              </summary>
              <form action={forgetCallAction} className="setting-body">
                <input type="hidden" name="dealership" value={id} />
                <input type="hidden" name="call" value={call.id} />
                <p className="lead">
                  The transcript, review text and any recording are deleted for good. The outcome (date, length, decision, price) stays for counts and
                  billing. This is recorded in the change history.
                </p>
                <label htmlFor="confirm">Type DELETE to confirm</label>
                <input id="confirm" name="confirm" autoComplete="off" />
                <p>
                  <button className="danger" type="submit">
                    Delete the content
                  </button>
                </p>
              </form>
            </details>
          )}
        </aside>
      </div>
    </Shell>
  );
}
