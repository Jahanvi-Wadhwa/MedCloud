/** Post-sign-in destination. Only same-site absolute paths are allowed (no open redirects). */
export function safeNext(raw: unknown, fallback = "/dashboard"): string {
  if (typeof raw !== "string" || raw.length > 300) return fallback;
  if (!/^\/(?!\/)[A-Za-z0-9\/_\-.~%?=&]*$/.test(raw)) return fallback;
  return raw;
}
