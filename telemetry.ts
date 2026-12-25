/** Parse gateway-resolved OmniRoute telemetry. Never invent tok/s from latency. */

export const OMNIROUTE_TELEMETRY_HEADERS = {
  tokensPerSecond: "x-omniroute-tokens-per-second",
  model: "x-omniroute-model",
  provider: "x-omniroute-provider",
  responseCost: "x-omniroute-response-cost",
  tokensIn: "x-omniroute-tokens-in",
  tokensOut: "x-omniroute-tokens-out",
  cache: "x-omniroute-cache",
  fallbackAttempts: "x-omniroute-fallback-attempts",
} as const;

const INFERENCE_PATH = /\/v1\/(chat\/completions|responses|messages)(?:\?|$)/i;

export type GatewayTelemetry = {
  tokensPerSecond?: number;
  model?: string;
  provider?: string;
  cost?: number;
  tokensIn?: number;
  tokensOut?: number;
  cache?: string;
  fallbackAttempts?: number;
};

function positiveNumber(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

/** Preserve present zero costs (free/cached); reject negatives and non-finite. */
function nonNegativeNumber(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw === "string" && raw.trim() !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

function header(headers: Headers, name: string): string | undefined {
  const value = headers.get(name);
  return value && value.trim() !== "" ? value.trim() : undefined;
}

export function tokensPerSecondFromUsage(usage: unknown): number | undefined {
  if (!usage || typeof usage !== "object") return undefined;
  const record = usage as Record<string, unknown>;
  return positiveNumber(record.tokens_per_second ?? record.tokensPerSecond);
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/** True when requestUrl is under the configured OmniRoute serverUrl. */
function isOmniRouteUrl(requestUrl: string, serverUrl: string | undefined): boolean {
  if (!serverUrl || !serverUrl.trim()) return false;
  try {
    const req = new URL(requestUrl);
    const base = new URL(normalizeBaseUrl(serverUrl));
    if (req.origin !== base.origin) return false;
    const basePath = base.pathname === "/" ? "" : base.pathname.replace(/\/+$/, "");
    return req.pathname === basePath || req.pathname.startsWith(basePath + "/");
  } catch {
    return false;
  }
}

export function parseGatewayTelemetry(headers: Headers, body: unknown): GatewayTelemetry {
  const envelope = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  // Standard Responses SSE terminal events carry usage and model inside `response`.
  // Gateway top-level metrics (when present) and explicit headers retain priority.
  const terminalResponse = ["response.completed", "response.incomplete", "response.failed"].includes(String(envelope.type));
  const nested = terminalResponse && envelope.response && typeof envelope.response === "object"
    ? envelope.response as Record<string, unknown> : {};
  const record = { ...nested, ...envelope };
  const nestedUsage = nested.usage && typeof nested.usage === "object" ? nested.usage as Record<string, unknown> : {};
  const outerUsage = envelope.usage && typeof envelope.usage === "object" ? envelope.usage as Record<string, unknown> : {};
  const usage = { ...nestedUsage, ...outerUsage };
  const usageRecord = usage;
  const telemetry: GatewayTelemetry = {};
  const toks = positiveNumber(header(headers, OMNIROUTE_TELEMETRY_HEADERS.tokensPerSecond)) ?? tokensPerSecondFromUsage(usage);
  if (toks !== undefined) telemetry.tokensPerSecond = toks;
  const model = header(headers, OMNIROUTE_TELEMETRY_HEADERS.model) ?? (typeof record.model === "string" && record.model.trim() ? record.model.trim() : undefined);
  if (model) telemetry.model = model;
  const provider = header(headers, OMNIROUTE_TELEMETRY_HEADERS.provider);
  if (provider) telemetry.provider = provider;
  const costObj = usageRecord.cost;
  const costTotal = costObj && typeof costObj === "object" ? nonNegativeNumber((costObj as Record<string, unknown>).total) : undefined;
  const cost = nonNegativeNumber(header(headers, OMNIROUTE_TELEMETRY_HEADERS.responseCost)) ?? nonNegativeNumber(usageRecord.cost) ?? costTotal;
  if (cost !== undefined) telemetry.cost = cost;
  const tokensIn = positiveNumber(header(headers, OMNIROUTE_TELEMETRY_HEADERS.tokensIn)) ?? positiveNumber(usageRecord.prompt_tokens ?? usageRecord.input_tokens);
  if (tokensIn !== undefined) telemetry.tokensIn = tokensIn;
  const tokensOut = positiveNumber(header(headers, OMNIROUTE_TELEMETRY_HEADERS.tokensOut)) ?? positiveNumber(usageRecord.completion_tokens ?? usageRecord.output_tokens);
  if (tokensOut !== undefined) telemetry.tokensOut = tokensOut;
  const cache = header(headers, OMNIROUTE_TELEMETRY_HEADERS.cache);
  if (cache) telemetry.cache = cache;
  const fallbackAttempts = positiveNumber(header(headers, OMNIROUTE_TELEMETRY_HEADERS.fallbackAttempts));
  if (fallbackAttempts !== undefined) telemetry.fallbackAttempts = fallbackAttempts;
  return telemetry;
}

export function formatTelemetryStatus(t: GatewayTelemetry | undefined): string {
  if (!t || Object.keys(t).length === 0) return "tok/s unavailable";
  const parts = [t.tokensPerSecond !== undefined ? "tok/s " + t.tokensPerSecond.toFixed(1) : "tok/s unavailable"];
  if (t.cost !== undefined) parts.push("cost " + String(t.cost));
  if (t.tokensIn !== undefined) parts.push("in " + String(t.tokensIn));
  if (t.tokensOut !== undefined) parts.push("out " + String(t.tokensOut));
  if (t.cache) parts.push("cache " + t.cache);
  if (t.fallbackAttempts !== undefined) parts.push("fallbacks " + String(t.fallbackAttempts));
  if (t.model) parts.push(t.model);
  if (t.provider) parts.push(t.provider);
  return parts.join(" | ");
}

export type WrapFetchCaptureOptions = {
  serverUrl?: string | (() => string | undefined);
};

function mergeTelemetry(base: GatewayTelemetry, next: GatewayTelemetry): GatewayTelemetry {
  return { ...base, ...Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)) };
}

function parseSseCommentHeaders(line: string): Headers | undefined {
  const match = /^:\s*([^=:\s]+)=(.*)$/.exec(line);
  if (!match || !match[1].toLowerCase().startsWith("x-omniroute-")) return undefined;
  return new Headers({ [match[1]]: match[2].trim() });
}

function telemetryChanged(before: GatewayTelemetry, after: GatewayTelemetry): boolean {
  return Object.keys(after).some((key) => before[key as keyof GatewayTelemetry] !== after[key as keyof GatewayTelemetry]);
}

type StreamingTelemetryCapture = {
  push(text: string): void;
  finish(): void;
};

function createStreamingTelemetryCapture(headers: Headers, onCapture: (t: GatewayTelemetry) => void): StreamingTelemetryCapture {
  let telemetry = parseGatewayTelemetry(headers, {});
  let buffer = "";
  let dirty = Object.keys(telemetry).length > 0;

  const merge = (next: GatewayTelemetry) => {
    const merged = mergeTelemetry(telemetry, next);
    if (!telemetryChanged(telemetry, merged)) return;
    telemetry = merged;
    dirty = true;
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.trimEnd();
    const commentHeaders = parseSseCommentHeaders(line);
    if (commentHeaders) {
      merge(parseGatewayTelemetry(commentHeaders, {}));
      return;
    }
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    try {
      merge(parseGatewayTelemetry(headers, JSON.parse(data)));
    } catch {
      // Ignore partial or non-JSON SSE payloads. The stream must pass through untouched.
    }
  };

  const emit = () => {
    if (!dirty) return;
    dirty = false;
    try {
      onCapture(telemetry);
    } catch {
      // Telemetry must never interrupt the host's response stream.
    }
  };

  const drain = (final: boolean) => {
    let index = 0;
    while (index < buffer.length) {
      const cr = buffer.indexOf("\r", index);
      const lf = buffer.indexOf("\n", index);
      const newlineIndex = cr === -1 ? lf : lf === -1 ? cr : Math.min(cr, lf);
      if (newlineIndex === -1) break;
      if (buffer[newlineIndex] === "\r" && newlineIndex + 1 === buffer.length && !final) break;
      processLine(buffer.slice(index, newlineIndex));
      index = newlineIndex + (buffer[newlineIndex] === "\r" && buffer[newlineIndex + 1] === "\n" ? 2 : 1);
    }
    buffer = buffer.slice(index);
  };

  return {
    push(text: string) {
      buffer += text;
      drain(false);
      emit();
    },
    finish() {
      drain(true);
      if (buffer) processLine(buffer);
      buffer = "";
      emit();
    },
  };
}

function captureStreamingResponse(response: Response, onCapture: (t: GatewayTelemetry) => void): Response {
  if (!response.body) {
    onCapture(parseGatewayTelemetry(response.headers, {}));
    return response;
  }

  const decoder = new TextDecoder();
  const capture = createStreamingTelemetryCapture(response.headers, onCapture);
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      capture.push(decoder.decode(chunk, { stream: true }));
      controller.enqueue(chunk);
    },
    flush() {
      capture.push(decoder.decode());
      capture.finish();
    },
  }));

  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export function wrapFetchCaptureTelemetry(
  fetchImpl: typeof fetch,
  onCapture: (t: GatewayTelemetry) => void,
  options?: WrapFetchCaptureOptions,
): typeof fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const serverUrl = typeof options?.serverUrl === "function" ? options.serverUrl() : options?.serverUrl;
    if (INFERENCE_PATH.test(url) && isOmniRouteUrl(url, serverUrl)) {
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (contentType.includes("text/event-stream")) return captureStreamingResponse(response, onCapture);

      let body: unknown;
      try {
        body = await response.clone().json();
      } catch {
        body = undefined;
      }
      onCapture(parseGatewayTelemetry(response.headers, body));
    }
    return response;
  };
}

type PiLike = { on(event: string, handler: (event: any, ctx: any) => any): void };

export type RegisterGatewayTelemetryOptions = {
  getServerUrl?: () => string | undefined;
};

export function registerGatewayTelemetry(pi: PiLike, options?: RegisterGatewayTelemetryOptions): void {
  let captured: GatewayTelemetry | undefined;
  let restoreFetch: (() => void) | undefined;
  const install = () => {
    if (restoreFetch) return;
    const originalFetch = globalThis.fetch.bind(globalThis);
    const wrappedFetch = wrapFetchCaptureTelemetry(
      originalFetch,
      (t) => { captured = t; },
      { serverUrl: () => options?.getServerUrl?.() },
    );
    globalThis.fetch = wrappedFetch;
    restoreFetch = () => {
      if (globalThis.fetch === wrappedFetch) globalThis.fetch = originalFetch;
    };
  };
  pi.on("session_start", (() => { captured = undefined; install(); }));
  pi.on("session_shutdown", (() => { restoreFetch?.(); restoreFetch = undefined; captured = undefined; }));
  pi.on("agent_settled", ((event: unknown, ctx: unknown) => {
    const payload = event as { messages?: Array<{ usage?: unknown }> };
    const ui = ctx as { hasUI?: boolean; ui?: { notify?: (m: string, t?: string) => void; setStatus?: (k: string, v?: string) => void } };
    const fromUsage = (payload.messages ?? []).map((m) => tokensPerSecondFromUsage(m.usage)).find((v) => v !== undefined);
    if (captured && fromUsage !== undefined && captured.tokensPerSecond === undefined) captured = { ...captured, tokensPerSecond: fromUsage };
    const line = formatTelemetryStatus(captured);
    if (ui.hasUI) ui.ui?.notify?.(line, "info");
    ui.ui?.setStatus?.("omni-telemetry", captured && Object.keys(captured).length ? line : undefined);
    captured = undefined;
  }));
}
