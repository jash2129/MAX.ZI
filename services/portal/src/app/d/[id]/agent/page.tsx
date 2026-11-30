import Link from "next/link";
import type { ReactNode } from "react";

import { newAgentDraftAction, saveAgentAction, statusAction } from "@/app/actions";
import { AgentChat } from "@/components/agent-chat";
import { ShareLinks } from "@/components/share-links";
import { DealershipNav, Notices, Shell } from "@/components/chrome";
import { PublishPath, STATE, VersionSwitcher } from "@/components/versions";
import { portalDb } from "@/server/db";
import { BUILT_IN_NATIVE_PROMPT, KINDS, getDealership, getVersion, listVersions, permissions } from "@/server/portal";
import { requirePerson } from "@/server/session";
import { AGENT_LIMITS, agentSettings } from "../../../../../../../tavus-avatar/src/lib/native-engine";
import { CARD_LABEL, normalizeScreen, screenFor, warrantyItems } from "../../../../../../../tavus-avatar/src/lib/customer-screen";

export const dynamic = "force-dynamic";

/** One settings section: a row you open, like a voice-agent builder's settings list */
function Section({ title, hint, open, children }: { title: string; hint: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="setting" open={open}>
      <summary>
        <b>{title}</b>
        <span>{hint}</span>
      </summary>
      <div className="setting-body">{children}</div>
    </details>
  );
}

/**
 * The Agent page, laid out like a voice-agent builder: the prompt on the left, settings in the middle,
 * the test call on the right, and one version menu at the top. The settings live on the script version,
 * so they follow the same draft -> automatic test -> approver review -> live path, with rollback.
 */
export default async function AgentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const person = await requirePerson();
  const { id } = await params;
  const search = await searchParams;
  const db = portalDb();
  const [dealership, can, all] = await Promise.all([
    getDealership(db, person.id, id),
    permissions(db, person.id, id),
    Promise.all(KINDS.map((k) => listVersions(db, person.id, id, k))),
  ]);
  const versions = all[0];
  const reviews = all.flat().filter((x) => x.status === "in_test").length;

  const pick =
    versions.find((v) => v.id === search.v) ??
    versions.find((v) => v.status === "draft") ??
    versions.find((v) => v.status === "in_test") ??
    versions.find((v) => v.status === "live") ??
    versions[0];
  const draft = versions.find((v) => v.status === "draft");
  const liveV = versions.find((v) => v.status === "live");
  const livePriceV = all[1].find((x) => x.status === "live");
  const liveKbV = all[2].find((x) => x.status === "live");
  const pendingPrice = all[1].find((x) => x.status === "draft" || x.status === "in_test");
  const pendingKb = all[2].find((x) => x.status === "draft" || x.status === "in_test");
  const [v, livePrice, liveKb] = await Promise.all([
    pick ? getVersion(db, person.id, "script", pick.id) : Promise.resolve(null),
    livePriceV ? getVersion(db, person.id, "price", livePriceV.id) : Promise.resolve(null),
    liveKbV ? getVersion(db, person.id, "kb", liveKbV.id) : Promise.resolve(null),
  ]);
  const editable = Boolean(v && v.status === "draft" && can.edit);
  const a = agentSettings(v?.agent);
  const ro = !editable;
  const name = dealership.max_display_name;
  const guardsOn = [a.priceLadder, a.disclosure, a.scriptTalkingPoints].filter(Boolean).length;
  const ownScreen = normalizeScreen((v?.agent as { screen?: unknown } | undefined)?.screen);
  const screen = screenFor(ownScreen, dealership.default_vehicle?.make);
  const brandWarranty = warrantyItems(dealership.default_vehicle?.make);
  const ownWarranty = ownScreen.warranty?.items ?? [];
  const ladder = ((livePrice?.steps as number[] | undefined) ?? []).map(Number);
  const facts = ((liveKb?.facts as unknown[] | undefined) ?? []).length;
  const beats = ((v?.beats as unknown[] | undefined) ?? []).length;
  const sel = pick ? versions.find((x) => x.id === pick.id) : undefined;
  const testPassed = sel?.test_result ? sel.test_result.hard_failures === 0 : null;

  // What this page is showing, in one sentence
  const where = !v
    ? ""
    : v.status === "live"
      ? `You're looking at what customers hear now.${draft ? " Your unpublished changes are in the draft." : ""}`
      : v.status === "draft"
        ? `${STATE.draft.says}${liveV ? ` Customers hear Version ${liveV.version} until this is approved.` : ""}`
        : `${STATE[v.status].says}${liveV && liveV.id !== v.id ? ` Customers hear Version ${liveV.version}.` : ""}`;

  return (
    <Shell person={person} sub={<DealershipNav id={id} name={dealership.name} current="agent" reviews={reviews} />}>
      <Notices
        search={search}
        ok={{ saved: "Saved. Try it in the test call on the right; customers get it only after approval.", created: "Draft started from the live version. Edit away." }}
      />

      {!v && <p className="notice warn">This dealership has no agent version yet.</p>}

      {v && (
        <>
          <header className="agent-head">
            <div className="agent-id">
              <span className="agent-avatar" aria-hidden="true">
                {name.slice(0, 1)}
              </span>
              <div>
                <h1>{name}</h1>
                <span className="muted">F&amp;I voice agent · {dealership.name}</span>
              </div>
              <VersionSwitcher versions={versions} current={v.id} href={(x) => `/d/${id}/agent?v=${x}`} />
            </div>
            <div className="row">
              {editable && (
                <>
                  <Link className="button ghost" href={`/d/${id}/script/${v.id}`}>
                    See changes
                  </Link>
                  <button className="button" type="submit" form="agent-form">
                    Save
                  </button>
                  <form action={statusAction}>
                    <input type="hidden" name="dealership" value={id} />
                    <input type="hidden" name="kind" value="script" />
                    <input type="hidden" name="version" value={v.id} />
                    <input type="hidden" name="to" value="in_test" />
                    <button className="primary" type="submit" title="Sends what is saved: save first">
                      Submit for review
                    </button>
                  </form>
                </>
              )}
              {v.status === "in_test" && (
                <Link className="button primary" href={`/d/${id}/script/${v.id}`}>
                  Open the review
                </Link>
              )}
              {!editable && v.status !== "in_test" && can.edit && draft && (
                <Link className="button primary" href={`/d/${id}/agent?v=${draft.id}`}>
                  Go to your draft
                </Link>
              )}
              {!editable && v.status !== "in_test" && can.edit && !draft && (
                <form action={newAgentDraftAction}>
                  <input type="hidden" name="dealership" value={id} />
                  <button className="primary" type="submit">
                    Edit (start a draft)
                  </button>
                </form>
              )}
            </div>
          </header>

          <div className="agent-status">
            <p>{where}</p>
            <PublishPath status={v.status} testPassed={testPassed} />
          </div>

          <div className="builder">
            <form id="agent-form" action={saveAgentAction} className="builder-form">
              <input type="hidden" name="dealership" value={id} />
              <input type="hidden" name="version" value={v.id} />

              <section className="card prompt-card" aria-labelledby="prompt-h">
                <div className="card-head">
                  <h2 id="prompt-h">Prompt</h2>
                  {ro && <span className="lock">Read only</span>}
                </div>
                <label htmlFor="greeting">Welcome message · {name} says it word for word</label>
                <input id="greeting" name="greeting" defaultValue={a.greeting} readOnly={ro} maxLength={AGENT_LIMITS.greeting} placeholder="Can you hear and see me alright?" />
                <label htmlFor="native_prompt">How {name} behaves: persona, goal, how a good call goes, guidelines, tone</label>
                <textarea id="native_prompt" name="native_prompt" className="prompt-box" defaultValue={v.native_prompt ?? BUILT_IN_NATIVE_PROMPT} readOnly={ro} />
                <p className="hint">
                  Plain words only. Prices come from Pricing and facts from the knowledge base, so they never go here. Checked when you save.
                  {v.native_prompt ? "" : " Now: the built-in prompt."}
                </p>
              </section>

              <div className="settings">
                <h2 className="settings-title">Settings</h2>

                <Section title="Background" hint={a.context ? "Written" : "Empty"}>
                  <p className="lead">What {name} should know: the dealership, this month&apos;s offer, who the customers are.</p>
                  <textarea id="context" name="context" rows={8} defaultValue={a.context} readOnly={ro} maxLength={AGENT_LIMITS.context} aria-label="Background" />
                </Section>

                <Section title="Knowledge documents" hint={`${a.docs.length} document${a.docs.length === 1 ? "" : "s"}`}>
                  <p className="lead">
                    {name} may use anything written here, numbers included. Up to {AGENT_LIMITS.docs} documents, {AGENT_LIMITS.docsTotal.toLocaleString("en-US")} characters
                    in all.
                  </p>
                  {a.docs.map((d, i) => (
                    <div key={i} className="doc">
                      <label htmlFor={`doc_title_${i}`}>Title</label>
                      <input id={`doc_title_${i}`} name={`doc_title_${i}`} defaultValue={d.title} readOnly={ro} maxLength={AGENT_LIMITS.docTitle} />
                      <label htmlFor={`doc_text_${i}`}>Text ({d.text.length.toLocaleString("en-US")} characters)</label>
                      <textarea id={`doc_text_${i}`} name={`doc_text_${i}`} rows={5} defaultValue={d.text} readOnly={ro} />
                      {editable && (
                        <label className="check">
                          <input type="checkbox" name={`doc_remove_${i}`} /> Remove when saving
                        </label>
                      )}
                    </div>
                  ))}
                  {editable && (
                    <div className="doc add">
                      <strong>Add a document</strong>
                      <label htmlFor="new_doc_files">Upload text files (.txt, .md, .csv, .json, .html; up to 1 MB each)</label>
                      <input id="new_doc_files" name="new_doc_files" type="file" multiple accept=".txt,.md,.markdown,.csv,.json,.tsv,.html,.htm,text/*,application/json" />
                      <label htmlFor="new_doc_title">Or paste one: title</label>
                      <input id="new_doc_title" name="new_doc_title" maxLength={AGENT_LIMITS.docTitle} />
                      <label htmlFor="new_doc_text">Text (for a PDF or Word file, copy its text here)</label>
                      <textarea id="new_doc_text" name="new_doc_text" rows={5} />
                    </div>
                  )}
                </Section>

                <Section title="Pricing" hint={ladder.length ? `${ladder.map((n) => `$${n.toFixed(2)}`).join(" → ")}` : "Not live"}>
                  <p className="lead">The only daily prices {name} may say, highest first, one step down only when the customer pushes back.</p>
                  {ladder.length > 0 && (
                    <div className="ladder" aria-label="Daily prices, highest first">
                      {ladder.map((n, i) => (
                        <span key={i} className={i === ladder.length - 1 ? "floor" : undefined}>
                          ${n.toFixed(2)}
                          {i === ladder.length - 1 ? " lowest" : ""}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="hint">
                    Pricing has its own approval.{" "}
                    {(pendingPrice ?? livePriceV) && (
                      <Link href={`/d/${id}/price/${(pendingPrice ?? livePriceV)!.id}`}>{pendingPrice ? "Open the pricing draft →" : "Change pricing →"}</Link>
                    )}
                  </p>
                </Section>

                <Section title="Facts" hint={`${facts} approved answer${facts === 1 ? "" : "s"}`}>
                  <p className="lead">Approved answers to customer questions. {name} can&apos;t state facts outside them and your documents.</p>
                  <p className="hint">
                    Facts have their own approval.{" "}
                    {(pendingKb ?? liveKbV) && <Link href={`/d/${id}/kb/${(pendingKb ?? liveKbV)!.id}`}>{pendingKb ? "Open the facts draft →" : "Change facts →"}</Link>}
                  </p>
                </Section>

                <Section title="Talking points" hint={beats ? `${beats} from the approved script` : "None"}>
                  <p className="lead">The approved script {name} draws from (in any order), plus the recording disclosure.</p>
                  <p className="hint">
                    <Link href={`/d/${id}/script/${v.id}`}>{editable ? "Edit talking points →" : "Read talking points →"}</Link>
                  </p>
                </Section>

                <Section title="Customer's screen" hint="Cards and panels">
                  <p className="lead">
                    What the customer sees beside {name}. {name} picks the panel that fits what he&apos;s saying; the price shows when he says it and the summary on a
                    yes.
                  </p>
                  {screen.cards.map((c) => (
                    <div key={c.key} className="doc">
                      <strong>{CARD_LABEL[c.key]} card</strong>
                      <label htmlFor={`screen_card_${c.key}_title`}>Title</label>
                      <input id={`screen_card_${c.key}_title`} name={`screen_card_${c.key}_title`} defaultValue={c.title} readOnly={ro} maxLength={120} />
                      <label htmlFor={`screen_card_${c.key}_subtitle`}>Subtitle</label>
                      <input id={`screen_card_${c.key}_subtitle`} name={`screen_card_${c.key}_subtitle`} defaultValue={c.subtitle} readOnly={ro} maxLength={160} />
                      <label htmlFor={`screen_card_${c.key}_bullets`}>Bullets (one per line, up to 8)</label>
                      <textarea id={`screen_card_${c.key}_bullets`} name={`screen_card_${c.key}_bullets`} rows={4} defaultValue={c.bullets.join("\n")} readOnly={ro} />
                    </div>
                  ))}
                  {(["warranty", "costs"] as const).map((k) => (
                    <div key={k} className="doc">
                      <strong>{k === "warranty" ? "Factory warranty panel" : "Repair cost panel"}</strong>
                      <label htmlFor={`screen_${k}_title`}>Title</label>
                      <input id={`screen_${k}_title`} name={`screen_${k}_title`} defaultValue={screen[k].title} readOnly={ro} maxLength={120} />
                      <label htmlFor={`screen_${k}_items`}>Rows (one per line: label | value)</label>
                      <textarea
                        id={`screen_${k}_items`}
                        name={`screen_${k}_items`}
                        rows={4}
                        defaultValue={(k === "warranty" ? ownWarranty : screen.costs.items).map((i) => `${i.label} | ${i.value}`).join("\n")}
                        readOnly={ro}
                        placeholder={k === "warranty" ? brandWarranty.map((i) => `${i.label} | ${i.value}`).join("\n") : ""}
                      />
                      {k === "warranty" && (
                        <p className="hint">
                          Empty = the {dealership.default_vehicle?.make || "brand"}&apos;s factory warranty
                          {brandWarranty.length ? ` (${brandWarranty.map((i) => i.value).join("; ")})` : ""}.
                        </p>
                      )}
                      <label htmlFor={`screen_${k}_note`}>Note under the rows</label>
                      <input id={`screen_${k}_note`} name={`screen_${k}_note`} defaultValue={screen[k].note} readOnly={ro} maxLength={400} />
                    </div>
                  ))}
                  <p className="hint">No blanket claims like &quot;100% protected&quot;: saving checks for them.</p>
                </Section>

                <Section title="Safety" hint={`${guardsOn} of 3 switches on · 4 rules always on`}>
                  <p className="lead">What code enforces on every reply, whatever the prompt says.</p>
                  <label className="check doc">
                    <input type="checkbox" name="guard_price_ladder" defaultChecked={a.priceLadder} disabled={ro} />
                    <span>
                      <b>Price ladder</b>: prices only from Pricing, one step down only after pushback. Off: only amounts written in your background, documents or facts.
                    </span>
                  </label>
                  <label className="check doc">
                    <input type="checkbox" name="guard_disclosure" defaultChecked={a.disclosure} disabled={ro} />
                    <span>
                      <b>Recording disclosure</b>: said word for word before any price. {name} adds it if the AI forgets.
                    </span>
                  </label>
                  <label className="check doc">
                    <input type="checkbox" name="guard_script_talking_points" defaultChecked={a.scriptTalkingPoints} disabled={ro} />
                    <span>
                      <b>Talking points</b>: give {name} the approved script as material. Off: background and documents only.
                    </span>
                  </label>
                  <div className="always">
                    <strong>Always on</strong>
                    <ul>
                      <li>No number or claim that isn&apos;t in your approved content</li>
                      <li>Never claims to be a person</li>
                      <li>A no is never treated as a yes</li>
                      <li>Never says the same sentence twice</li>
                    </ul>
                  </div>
                </Section>

                {editable && (
                  <div className="save-bar">
                    <div>
                      <label htmlFor="notes">Note for the approver (optional)</label>
                      <input id="notes" name="notes" maxLength={500} placeholder="What you changed and why" />
                    </div>
                    <button className="primary" type="submit">
                      Save
                    </button>
                  </div>
                )}
              </div>
            </form>

            <aside className="builder-test" aria-label="Test call">
              <AgentChat versionId={v.id} label={`Version ${v.version}`} dealershipName={dealership.name} />
              {editable && <p className="hint">The test call uses what&apos;s saved: save first.</p>}
              {can.edit && <ShareLinks personId={person.id} dealershipId={id} kind="script" versionId={v.id} back={`/d/${id}/agent?v=${v.id}`} />}
            </aside>
          </div>
        </>
      )}
    </Shell>
  );
}
