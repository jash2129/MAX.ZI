import Link from "next/link";

import { createDealershipAction } from "@/app/actions";
import { Notices, Shell } from "@/components/chrome";
import { portalDb } from "@/server/db";
import { creatableAgencies, listDealerships, type DealershipRow } from "@/server/portal";
import { requirePerson } from "@/server/session";

export const dynamic = "force-dynamic";

const ROLE: Record<string, string> = {
  platform_owner: "Owner",
  agency_admin: "Agency admin",
  approver: "Approver",
  manager: "Manager",
  viewer: "Viewer",
};

/** Where a dealership stands, in one phrase */
function standing(d: DealershipRow): { cls: string; text: string } {
  const live = Boolean(d.live.script && d.live.price && d.live.kb);
  if (!live) return { cls: "off", text: "Setting up · takes no calls yet" };
  return { cls: "on", text: "Live · taking calls" };
}

/**
 * The first page: every dealership as a card (like a voice-agent builder's agent list). What's live,
 * what's waiting, and one click into it. Version numbers stay inside the dealership.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const person = await requirePerson();
  const search = await searchParams;
  const [dealerships, creatable] = await Promise.all([listDealerships(portalDb(), person.id), creatableAgencies(portalDb(), person.id)]);
  const canCreate = creatable.owner || creatable.agencies.length > 0;
  const liveCount = dealerships.filter((d) => standing(d).cls === "on").length;
  const waiting = dealerships.reduce((n, d) => n + d.inReview, 0);

  return (
    <Shell person={person}>
      <div className="page-head">
        <div>
          <h1>Your agents</h1>
          <p className="muted">
            {dealerships.length} dealership{dealerships.length === 1 ? "" : "s"} · {liveCount} live
            {waiting ? ` · ${waiting} change${waiting === 1 ? "" : "s"} waiting for review` : ""}
          </p>
        </div>
        {canCreate && dealerships.length > 0 && (
          <a className="button primary" href="#new">
            + New dealership
          </a>
        )}
      </div>
      <Notices search={search} ok={{ twofactor: "Two-factor sign-in is on." }} />

      {dealerships.length === 0 ? (
        <p className="panel">You don&apos;t have access to any dealership yet. Ask your dealership or agency admin.</p>
      ) : (
        <div className="agent-grid">
          {dealerships.map((d) => {
            const st = standing(d);
            const v = d.vehicle;
            const car = v && (v.make || v.model) ? [v.year, v.make, v.model].filter(Boolean).join(" ") : null;
            const drafts = d.pending - d.inReview;
            return (
              <Link key={d.id} href={`/d/${d.id}`} className="agent-card">
                <div className="agent-card-top">
                  <span className="agent-avatar" aria-hidden="true">
                    {d.name.slice(0, 1)}
                  </span>
                  <span className={`live-flag ${st.cls}`}>
                    <span className="dot" aria-hidden="true" />
                    {st.text}
                  </span>
                </div>
                <div>
                  <h2>{d.name}</h2>
                  <span className="muted">
                    {d.agentName}, F&amp;I voice agent{car ? ` · ${car}` : ""}
                  </span>
                </div>
                <dl>
                  <div>
                    <dt>Calls, 30 days</dt>
                    <dd>{d.calls30}</dd>
                  </div>
                  <div>
                    <dt>Waiting for review</dt>
                    <dd className={d.inReview ? "warn" : undefined}>{d.inReview || "None"}</dd>
                  </div>
                  <div>
                    <dt>Drafts</dt>
                    <dd>{drafts > 0 ? drafts : "None"}</dd>
                  </div>
                </dl>
                <div className="agent-card-foot">
                  <span className="muted">
                    You: {d.roles.map((r) => ROLE[r] ?? r.replace("_", " ")).join(", ")}
                    {d.agency_id ? ` · ${d.agency_id}` : ""}
                  </span>
                  <span className="open">Open →</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {canCreate && dealerships.length > 0 && (
        <details className="new-dealer" id="new">
          <summary>
            <b>+ New dealership</b>
            <span className="muted">Starts as a copy of another dealership; takes no calls until each part is approved.</span>
          </summary>
          <form action={createDealershipAction} className="new-form">
            <fieldset>
              <legend>1 · The dealership</legend>
              <div className="grid2">
                <div>
                  <label htmlFor="name">Name</label>
                  <input id="name" name="name" required placeholder="Kia of Austin" />
                </div>
                <div>
                  <label htmlFor="id">Short id, used in call links (lower-case letters, numbers, - and _)</label>
                  <input id="id" name="id" required pattern="[a-z0-9][a-z0-9_\-]{1,63}" placeholder="kia-austin" />
                </div>
              </div>
            </fieldset>
            <fieldset>
              <legend>2 · Start from</legend>
              <div className="grid2">
                <div>
                  <label htmlFor="template">Copy the agent, pricing and facts of</label>
                  <select id="template" name="template">
                    {dealerships.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="agency">Agency</label>
                  <select id="agency" name="agency" defaultValue={creatable.owner ? "" : creatable.agencies[0]?.id}>
                    {creatable.owner && <option value="">None (directly under the platform)</option>}
                    {creatable.agencies.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </fieldset>
            <fieldset>
              <legend>3 · What customers buy (optional)</legend>
              <div className="grid2">
                <div>
                  <label htmlFor="vehicle_make">Usual vehicle: year, make, model</label>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <input name="vehicle_year" placeholder="2026" aria-label="Year" style={{ width: 90, flex: "none" }} />
                    <input id="vehicle_make" name="vehicle_make" placeholder="Kia" aria-label="Make" />
                    <input name="vehicle_model" placeholder="Sportage" aria-label="Model" />
                  </div>
                </div>
                <div>
                  <label htmlFor="keyterms">Words to help speech recognition (brands, models, place names; comma-separated)</label>
                  <input id="keyterms" name="keyterms" placeholder="Kia, Sportage, Telluride, Austin" />
                </div>
              </div>
            </fieldset>
            <div className="row">
              <button className="primary" type="submit">
                Create dealership
              </button>
              <span className="muted" style={{ fontSize: 14 }}>
                Next: edit and test its agent, then submit each part for review.
              </span>
            </div>
          </form>
        </details>
      )}
    </Shell>
  );
}
