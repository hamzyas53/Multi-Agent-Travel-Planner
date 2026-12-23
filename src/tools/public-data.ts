import type { z } from "zod";
import type { publicDataFailureSchema } from "../schemas/evidence";

type PublicDataFailure = z.infer<typeof publicDataFailureSchema>;
type ResponseData =
  | { ok: true; data: unknown }
  | { ok: false; code: PublicDataFailure | "no_data"; retry?: boolean };

export interface PublicDataOptions {
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

const bodyLimit = 16_384;
export const hourMs = 3_600_000;

export function dateAt(timestamp: number, timeZone: string) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(timestamp);
}

function retryAt(header: string | null, now: number) {
  const seconds = header && /^\d+$/.test(header) ? Number(header) : null;
  const deadline =
    seconds !== null ? now + seconds * 1000 : Date.parse(header ?? "");
  return Number.isNaN(deadline) ? now + 60_000 : Math.max(now, deadline);
}

async function readJson(
  response: Response,
  signal: AbortSignal,
): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing response body.");
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > bodyLimit) {
        cancel();
        throw new Error("Response exceeds byte limit.");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export function createPublicDataRequest({
  fetch: fetcher = globalThis.fetch,
  now = Date.now,
  timeoutMs = 3000,
}: PublicDataOptions) {
  let blockedUntil = 0;
  let blockedCode: PublicDataFailure = "rate_limited";

  async function requestOnce(url: URL): Promise<ResponseData> {
    if (now() < blockedUntil) return { ok: false, code: blockedCode };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ResponseData>((resolve) => {
      timer = setTimeout(() => {
        resolve({ ok: false, code: "timeout", retry: true });
        controller.abort();
      }, timeoutMs);
    });
    const request = (async (): Promise<ResponseData> => {
      let response: Response;
      try {
        response = await fetcher(url, {
          signal: controller.signal,
          redirect: "error",
          credentials: "omit",
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
      } catch {
        return { ok: false, code: "unavailable_data", retry: true };
      }
      if (controller.signal.aborted) return { ok: false, code: "timeout" };
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const retryAfter = response.headers.get("Retry-After");
        if (
          response.status === 429 ||
          (response.status === 503 && retryAfter !== null)
        ) {
          blockedUntil = retryAt(retryAfter, now());
          blockedCode =
            response.status === 429 ? "rate_limited" : "unavailable_data";
          return { ok: false, code: blockedCode };
        }
        if (response.status === 404) return { ok: false, code: "no_data" };
        return {
          ok: false,
          code: "unavailable_data",
          retry: [408, 500, 502, 503, 504].includes(response.status),
        };
      }
      try {
        return { ok: true, data: await readJson(response, controller.signal) };
      } catch {
        return { ok: false, code: "invalid_response" };
      }
    })();
    try {
      return await Promise.race([request, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  return async (url: URL, retryTransient = false) => {
    const response = await requestOnce(url);
    return !response.ok && response.retry && retryTransient
      ? requestOnce(url)
      : response;
  };
}
