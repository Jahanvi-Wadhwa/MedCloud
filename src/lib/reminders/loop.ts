// A small in-process scheduler for single-host deployments (for example one EC2 instance) that have no
// cron, EventBridge or Lambda. It only decides WHEN to call the worker; what a run does, and its
// deduplication, retries and caps, are the worker's. Pure of Next.js and of AWS so it can be tested.

export const DEFAULT_INTERVAL_SECONDS = 300;
export const MIN_INTERVAL_SECONDS = 60;
export const MAX_INTERVAL_SECONDS = 3600;

/** REMINDER_INTERVAL_SECONDS: a whole number of seconds, clamped to 60..3600; anything else is the default. */
export function parseIntervalSeconds(raw: string | undefined): number {
  const text = raw?.trim();
  if (!text || !/^\d{1,6}$/.test(text)) return DEFAULT_INTERVAL_SECONDS;
  return Math.min(MAX_INTERVAL_SECONDS, Math.max(MIN_INTERVAL_SECONDS, Number(text)));
}

export interface LoopOptions {
  intervalMs: number;
  /** One worker run. A thrown error is reported and the loop carries on with the next tick. */
  runOnce: () => Promise<void>;
  signal?: AbortSignal;
  /** Receives only the error's name, never its message (provider messages can contain addresses). */
  onError?: (errorName: string) => void;
  /** For tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  maxRuns?: number;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Runs once immediately, then once per interval, until aborted. Runs never overlap: the next wait
 * starts after the previous run has finished, so a slow run delays the next one instead of doubling up.
 * Returns how many runs were started.
 */
export async function runLoop(options: LoopOptions): Promise<number> {
  const sleep = options.sleep ?? defaultSleep;
  let runs = 0;
  while (!options.signal?.aborted && (options.maxRuns === undefined || runs < options.maxRuns)) {
    runs++;
    try {
      await options.runOnce();
    } catch (err) {
      options.onError?.((err as { name?: string })?.name ?? "Error");
    }
    if (options.maxRuns !== undefined && runs >= options.maxRuns) break;
    await sleep(options.intervalMs, options.signal);
  }
  return runs;
}
