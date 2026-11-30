/** The customer's screen (screen share): wording, the brand's factory warranty, which panel when */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getOrCreateCallState, processControllerTurn, resetCallState } from "./beat-controller";
import { DEFAULT_SCREEN, SCREEN_NOTE, screenCallsFor, screenFor, screenProblems, warrantyTermText } from "./customer-screen";
import { DEFAULT_DEAL_CONFIG } from "./deal-config";
import { buildNativeSystemPrompt } from "./native-engine";

describe("the screen's wording", () => {
  it("the brand's factory warranty, as numbers", () => {
    expect(warrantyTermText("three years thirty-six thousand mile")).toBe("3 years / 36,000 miles");
    expect(warrantyTermText("ten years one hundred thousand mile")).toBe("10 years / 100,000 miles");
    const mazda = screenFor(undefined, "Mazda");
    expect(mazda.warranty.items.map((i) => i.value)).toEqual(["3 years / 36,000 miles", "5 years / 60,000 miles"]);
    expect(screenFor(undefined, "Hyundai").warranty.items[1].value).toBe("10 years / 100,000 miles");
  });

  it("defaults: 10-year bumper-to-bumper, 5-year maintenance, labor $180-200, no blanket claims", () => {
    const s = screenFor(undefined, "Mazda");
    expect(s.cards.find((c) => c.key === "vsc")!.title).toMatch(/^10-Year/);
    expect(s.cards.find((c) => c.key === "maintenance")!.title).toMatch(/^5-Year/);
    expect(s.costs.items.find((i) => i.label === "Labor")!.value).toMatch(/\$180 – \$200/);
    expect(JSON.stringify(DEFAULT_SCREEN)).not.toMatch(/100%|covers everything/i);
    expect(screenProblems(DEFAULT_SCREEN)).toEqual([]);
  });

  it("a dealership's wording replaces only what it changed", () => {
    const s = screenFor({ cards: [{ key: "gap", title: "GAP", subtitle: "x", bullets: ["y"] }] }, "Mazda");
    expect(s.cards.find((c) => c.key === "gap")!.title).toBe("GAP");
    expect(s.cards.find((c) => c.key === "vsc")!.title).toBe(DEFAULT_SCREEN.cards[0].title);
    expect(screenProblems({ cards: [{ key: "vsc", title: "Your car is 100% protected", subtitle: "", bullets: [] }] })[0]).toMatch(/blanket claim/);
  });
});

describe("which panel Max's words open", () => {
  it("topic by topic, in the order he says them", () => {
    expect(screenCallsFor("Mazda's factory warranty covers defects only.")).toEqual([{ name: "show_content", args: { item: "warranty_terms" } }]);
    expect(screenCallsFor("Labor runs one hundred eighty to two hundred dollars an hour.")).toEqual([{ name: "show_content", args: { item: "cost_breakdown" } }]);
    expect(screenCallsFor("The tire and wheel cover, and then the maintenance package.").map((c) => c.args.product)).toEqual(["tire_wheel", "maintenance"]);
    expect(screenCallsFor("GAP covers what you still owe.")).toEqual([{ name: "show_pricing", args: { product: "gap" } }]);
    expect(screenCallsFor("How has your day been?")).toEqual([]);
  });

  it("Max is told the customer sees the screen", () => {
    const sys = buildNativeSystemPrompt({ vehicle: "2026 Mazda CX-5", talkingPoints: [], facts: "", disclosure: "D." });
    expect(sys).toContain(SCREEN_NOTE);
    expect(SCREEN_NOTE).toMatch(/Never say you can't show them something/);
  });
});

describe("in a call", () => {
  const ENV = { ...process.env };
  let replies: string[] = [];
  beforeEach(() => {
    process.env.MAX_MODE = "native";
    process.env.OPENAI_API_KEY = "k";
    let i = 0;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: replies[Math.min(i++, replies.length - 1)] } }] }), { status: 200 })));
  });
  afterEach(() => {
    process.env = { ...ENV };
    vi.unstubAllGlobals();
  });
  const call = () => {
    const sid = `screen_${Math.random().toString(36).slice(2)}`;
    resetCallState(sid);
    const st = getOrCreateCallState(sid);
    st.free_disclosure_given = true;
    st.step0_completed = true;
    st.current_beat = 1;
    st.native_replies = 3;
    return sid;
  };

  it("a coverage, then the price, then the deal summary on a yes", async () => {
    const sid = call();
    replies = [JSON.stringify({ say: "The tire and wheel cover handles road hazards and potholes. What do you drive on most?", outcome: "open" })];
    expect((await processControllerTurn(sid, "What about tires?", DEFAULT_DEAL_CONFIG)).toolCalls).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
    replies = [JSON.stringify({ say: "It's four dollars a day for the whole package.", outcome: "open" })];
    expect((await processControllerTurn(sid, "How much is it?", DEFAULT_DEAL_CONFIG)).toolCalls).toContainEqual({ name: "show_payment_breakdown", args: { daily_rate: 4 } });
    replies = [JSON.stringify({ say: "Wonderful. Can I get your full legal name and mailing address?", outcome: "accepted" })];
    expect((await processControllerTurn(sid, "Yes, let's do it.", DEFAULT_DEAL_CONFIG)).toolCalls).toContainEqual({ name: "show_content", args: { item: "deal_summary" } });
  });
});

describe("a request to see something opens its panel right away", () => {
  it("only when they ask to see", async () => {
    const { screenCallsForRequest, turnScreenCalls } = await import("./customer-screen");
    expect(screenCallsForRequest("Can you show me what the warranty covers?")).toEqual([{ name: "show_content", args: { item: "warranty_terms" } }]);
    expect(screenCallsForRequest("Can you show me what's in the package?").map((c) => c.args.product)).toEqual(["vsc", "tire_wheel", "maintenance"]);
    expect(screenCallsForRequest("Can I see the tire part?")).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
    expect(screenCallsForRequest("What does the warranty cover?")).toEqual([]);
    expect(turnScreenCalls("Can I see the tire part?", "The tire and wheel cover handles potholes.")).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
  });
});

describe("the AI picks the panel, code checks it", () => {
  it("parses the show field (array or string), keeps only short strings", async () => {
    const { parseNativeReply } = await import("./native-engine");
    expect(parseNativeReply('{"say":"Look at the tires.","show":["tire_wheel"]}')?.show).toEqual(["tire_wheel"]);
    expect(parseNativeReply('{"say":"Look at the tires.","show":"tire_wheel"}')?.show).toEqual(["tire_wheel"]);
    expect(parseNativeReply('{"say":"Hi there.","show":[]}')?.show).toBeUndefined();
    expect(parseNativeReply('{"say":"Hi there.","show":[1,null]}')?.show).toBeUndefined();
    expect(parseNativeReply('{"say":"Hi there.","show":["none"]}')?.show).toBeUndefined();
  });

  it("accepts a pick on topic, drops one nobody is talking about or that doesn't exist", async () => {
    const { checkedScreenPicks } = await import("./customer-screen");
    const r = checkedScreenPicks(["tire_wheel", "gap", "slides"], "what about potholes?", "Tires and wheels are covered for five years.");
    expect(r.accepted).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
    expect(r.rejected).toEqual(["gap", "slides"]);
    // the customer's words count too
    expect(checkedScreenPicks(["gap"], "what if it gets totaled?", "Good question.").accepted).toHaveLength(1);
  });

  it("the AI's accepted pick goes last, so it stays on screen; keywords stay as backup", async () => {
    const { turnScreenCalls } = await import("./customer-screen");
    const say = "The factory warranty only covers defects, and tires and wheels aren't part of it.";
    const calls = turnScreenCalls("ok", say, ["tire_wheel"]);
    expect(calls.at(-1)).toEqual({ name: "show_pricing", args: { product: "tire_wheel" } });
    expect(calls).toContainEqual({ name: "show_content", args: { item: "warranty_terms" } });
    expect(new Set(calls.map((c) => JSON.stringify(c))).size).toBe(calls.length);
    // a rejected pick changes nothing
    expect(turnScreenCalls("ok", say, ["gap"])).toEqual(turnScreenCalls("ok", say));
  });

  it("the AI is told the panel ids", () => {
    for (const id of ["warranty", "costs", "bumper_to_bumper", "tire_wheel", "maintenance", "gap"]) expect(SCREEN_NOTE).toContain(`- ${id}:`);
    expect(SCREEN_NOTE).toContain('"show"');
  });
});
