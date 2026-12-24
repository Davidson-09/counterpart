/**
 * Telling "the connection dropped" from "the agent's work was wrong". A dropped connection says nothing about the work, so it must not
 * use up one of the task's tries: the worker gives the task back, waits, and tries again.
 */
const NETWORK_WORDS = /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|ENETUNREACH|EHOSTUNREACH|socket hang up|fetch failed|Unable to connect to API|Connection error|network (?:error|is unreachable)|connection (?:was )?(?:reset|closed|terminated)/i;
/** Busy, overloaded, or a rate limit: the same request is expected to work a little later. */
const BUSY_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);

/** The last line of the tool's output, when it is the JSON result Claude Code prints. */
function lastResult(stdout: string): { is_error?: boolean; api_error_status?: number | null; result?: unknown } | null {
  const last = stdout.trim().split("\n").pop() ?? "";
  try { const j = JSON.parse(last); return j && typeof j === "object" ? j : null; } catch { return null; }
}

/** True when the run ended because of the network or a busy service, not because of anything a person or the agent should fix. */
export function isTransientFailure(stdout: string, exitCode: number): boolean {
  const j = lastResult(stdout);
  if (j) {
    if (!j.is_error) return false; // a good run that only talks about a network error is not a pause
    if (typeof j.api_error_status === "number") return BUSY_STATUS.has(j.api_error_status);
    return NETWORK_WORDS.test(String(j.result ?? ""));
  }
  if (exitCode === 0) return false;
  return NETWORK_WORDS.test(stdout.slice(-4000));
}

/** Seconds to wait after the nth pause in a row: 15, 30, 60, 120, then five minutes. */
export const pauseSeconds = (nth: number) => [15, 30, 60, 120, 300][Math.min(Math.max(nth, 1), 5) - 1]!;
/** After this many pauses in a row the run stops and says so: the network is probably down, and a person should look. */
export const MAX_PAUSES = 20;

/** Waits out the pause in one-second steps, so a Stop is noticed at once. */
export async function waitForConnection(nth: number, sleep: (ms: number) => Promise<void>, shouldStop: () => boolean): Promise<"waited" | "stopped"> {
  for (let i = 0; i < pauseSeconds(nth); i++) { if (shouldStop()) return "stopped"; await sleep(1000); }
  return shouldStop() ? "stopped" : "waited";
}
