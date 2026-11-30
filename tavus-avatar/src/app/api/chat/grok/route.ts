import { NextResponse, after } from "next/server";
import { processClientTurn, commitTurn, repromptText, greetingOf, primeNativeFor, type ControllerDecision } from "@/lib/beat-controller";
import { clientDealConfig } from "@/lib/deal-config";
import { liveOverrides } from "@/lib/live-config";
import { loadSession, saveSession } from "@/lib/session-store";
import { streamingEnabled } from "@/lib/llm-stream";
import { screenFor } from "@/lib/customer-screen";

function replyBody(decision: ControllerDecision, clientBeatId: unknown, routeStart: number) {
  return {
    text: decision.textToSpeak,
    toolCalls: decision.toolCalls,
    role: "assistant",
    currentBeatId: decision.beatId,
    beatType: decision.beatType,
    intent: decision.intent,
    isScriptComplete: decision.isScriptComplete,
    clientBeatId,
    // Streaming: the part already sent as {"type":"early"}; `text` starts with it
    earlyText: decision.earlyText ?? "",
    // classifierMs, controllerMs, usedLLM, classifierTimedOut, intent, beatBefore, beatAfter
    metrics: decision.metrics,
    timing: { routeStart, routeEnd: Date.now() },
  };
}

const SAFE_FALLBACK = {
  text: "Sorry, I didn't catch that.",
  toolCalls: [],
  role: "assistant",
  currentBeatId: 1,
  beatType: "wait",
  intent: "garbled",
  isScriptComplete: false,
  earlyText: "",
};

export async function POST(request: Request) {
  // Server-clock stage timing; the client measures network and HeyGen on its own clock
  const routeStart = Date.now();
  try {
    const body = await request.json();

    // Called once at session start so the first real turn does not pay for a cold route/module load
    if (body.action === "warmup") {
      // Max's first line: the approved agent greeting (portal Agent page), else the built-in one
      const warmConfig = { ...clientDealConfig(undefined), ...((await liveOverrides()) ?? {}) };
      const greeting = greetingOf(warmConfig);
      // While the customer answers the greeting: the AI provider reads Max's instructions once
      after(() => primeNativeFor(warmConfig).catch(() => false));
      // The customer's screen wording: the dealership's (portal), else the approved defaults
      const screen = screenFor((warmConfig.agent as { screen?: unknown } | undefined)?.screen, warmConfig.vehicle_make);
      return NextResponse.json({ ok: true, routeMs: Date.now() - routeStart, streaming: streamingEnabled(), greeting, screen });
    }
    const { messages = [], sessionId = "live_session", clientBeatId, turnId = 0 } = body;
    // Prices never come from the browser: only the vehicle and dealership name may be overridden.
    // (A request could otherwise set price_ladder or per_day_price and have Max quote any price.)
    const dealConfig = clientDealConfig(body.dealConfig);
    // The dealership's approved content from the portal (live script with free mode's prompt, price
    // ladder, knowledge base), else the built-in content. Never from the browser. A call keeps what it
    // started with: its state copies dealConfig once, on its first turn.
    Object.assign(dealConfig, (await liveOverrides()) ?? {});

    // Serverless hosts: this call's state comes from the shared store and goes back after the turn
    // (a no-op on one long-running server, see session-store.ts)
    await loadSession(sessionId);

    // Two-phase turns: the client reports whether Max's reply for turnId was actually heard
    if (body.action === "commit") {
      const result = commitTurn(sessionId, Number(body.turnId), Boolean(body.delivered), Number(body.spokenFraction) || 0);
      await saveSession(sessionId);
      return NextResponse.json(result);
    }

    // Dead-man switch / silence watchdog: something to say when the line has gone quiet
    if (body.action === "reprompt") {
      const kind = ["resume", "still_with_me", "clarify"].includes(body.kind) ? body.kind : "resume";
      const text = repromptText(sessionId, kind);
      await saveSession(sessionId);
      return NextResponse.json({ text, kind });
    }

    const latestUserMessage =
      [...messages].reverse().find((m: any) => m.role === "user")?.content || "";

    console.log(`[api/chat/grok] Processing turn for session "${sessionId}", user: "${latestUserMessage}", clientBeatId: ${clientBeatId}`);

    // Streaming: one JSON object per line. {"type":"early","text":...} as soon as Max's first sentences
    // are written and checked, then {"type":"final", ...the usual reply}. The turn's state is saved
    // before "final", so the client's commit for this turn always finds it.
    if (body.stream && streamingEnabled()) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (o: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(o)}\n`));
          try {
            const decision = await processClientTurn(sessionId, latestUserMessage, Number(turnId), dealConfig, {
              onEarly: (text) => send({ type: "early", text, at: Date.now() - routeStart }),
            });
            await saveSession(sessionId);
            console.log(`[api/chat/grok] Decision -> Beat ${decision.beatId} (${decision.beatType}), Intent: ${decision.intent}${decision.earlyText ? " (streamed)" : ""}`);
            send({ type: "final", ...replyBody(decision, clientBeatId, routeStart) });
          } catch (error) {
            console.error("[api/chat/grok stream error, returning safe fallback]:", error);
            send({ type: "final", ...SAFE_FALLBACK });
          } finally {
            controller.close();
          }
        },
      });
      return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
    }

    // Execute verbatim Beat Controller (LLM only classifies intent, words come strictly from script & max-lines)
    const decision = await processClientTurn(sessionId, latestUserMessage, Number(turnId), dealConfig);
    await saveSession(sessionId);

    console.log(
      `[api/chat/grok] Decision -> Beat ${decision.beatId} (${decision.beatType}), Intent: ${decision.intent}`
    );

    return NextResponse.json(replyBody(decision, clientBeatId, routeStart));
  } catch (error: any) {
    console.error("[api/chat/grok error, returning safe fallback]:", error);
    return NextResponse.json(SAFE_FALLBACK);
  }
}
