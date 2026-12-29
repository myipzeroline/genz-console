/**
 * A LINE failure as one safe log entry. The library's errors can carry tokens, ids and sign-in links,
 * so only the name, the message, LINE's code and reason, and the stack are kept, with anything
 * long or link-like masked.
 */
const mask = (text: string) =>
  text
    .replace(/\b[a-z]+:\/\/\S+/gi, "<link>")
    .replace(/[A-Za-z0-9+/=_.-]{24,}/g, "<hidden>")
    .slice(0, 300);

/** LINE's error codes are names in capitals; nothing secret looks like that, so they are shown whole. */
const CODE_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;

/**
 * Signing in by QR (/acct/lgn/sq/v1 and /acct/lp/lgn/sq/v1) answers with its own error (code, alertMessage), which the
 * library (linejs 3.6.13, still in 3.6.14) reads as the chat service's (code, reason), so the names come out wrong:
 * INVALID_CONTEXT arrives as E2EE_GROUP_TOO_MANY_MEMBERS, NOT_ALLOWED_QR_CODE_LOGIN as INVALID_STATE. Read that way
 * the error has a reason and no alertMessage, and only then is the code mapped back by its number; once the library
 * reads it right (driver.test.ts notices) names and alertMessage pass through as they are.
 */
const QR_PATH = /\(\/acct\/(?:lp\/)?lgn\/sq\/v1\)/;
const QR_CODES: Record<string, string> = {
  ILLEGAL_ARGUMENT: "INTERNAL_ERROR",
  AUTHENTICATION_FAILED: "ILLEGAL_ARGUMENT",
  DB_FAILED: "VERIFICATION_FAILED",
  INVALID_STATE: "NOT_ALLOWED_QR_CODE_LOGIN",
  EXCESSIVE_ACCESS: "VERIFICATION_NOTICE_FAILED",
  NOT_FOUND: "RETRY_LATER",
  E2EE_GROUP_TOO_MANY_MEMBERS: "INVALID_CONTEXT",
  SERVER_BUSY: "APP_UPGRADE_REQUIRED",
};

/** LINE's answer inside a library error: its code (with the QR sign-in's put right, `raw` as read) and the reason it gave. */
function lineAnswer(error: unknown): { code: string | null; raw: string | null; reason: string } {
  if (!(error instanceof Error)) return { code: null, raw: null, reason: "" };
  const data = ((error as { data?: unknown }).data ?? {}) as Record<string, unknown>;
  const raw = typeof data.code === "string" || typeof data.code === "number" ? String(data.code) : null;
  const misread = QR_PATH.test(error.message) && !("alertMessage" in data);
  const code = raw !== null && misread ? (QR_CODES[raw] ?? raw) : raw;
  const reason = [data.reason, data.alertMessage].find((v): v is string => typeof v === "string") ?? "";
  return { code, raw, reason };
}

export type Refusal = "throttled" | "not_allowed" | "rejected";

/** LINE asking to try again later: the library asks for Japanese answers ("x-lal: ja_JP"); other languages just in case. */
const LATER = /一時的|しばらく|時間をおいて|temporar|try again later|ชั่วคราว|ภายหลัง/i;
/** The chat service saying the saved sign-in no longer works. */
const REJECTED = new Set(["AUTHENTICATION_FAILED", "NOT_AUTHORIZED_DEVICE", "NOT_AUTHORIZED_SESSION", "NOT_AVAILABLE_SESSION", "NOT_AUTHENTICATED"]);

/**
 * What a failure means for signing in, when LINE said: "throttled" (asked to wait), "not_allowed" (the account does
 * not allow it), "rejected" (the saved sign-in no longer works). Null for anything else, such as LINE or the
 * network being down, which may pass by itself.
 */
export function refusalOf(error: unknown): Refusal | null {
  const { code, reason } = lineAnswer(error);
  if (LATER.test(reason) || code === "RETRY_LATER" || code === "EXCESSIVE_ACCESS") return "throttled";
  if (code === "NOT_ALLOWED_QR_CODE_LOGIN" || code === "NOT_ALLOWED_SECONDARY_DEVICE") return "not_allowed";
  if ((code !== null && REJECTED.has(code)) || (error instanceof Error && (error.name === "NotAuthorized" || error.name === "RefreshError"))) return "rejected";
  return null;
}

export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return mask(String(error));
  const { code, raw, reason } = lineAnswer(error);
  const shown = (c: string) => (CODE_NAME.test(c) ? c : mask(c));
  const detail = [
    ...(code !== null ? [` code=${shown(code)}${raw !== null && raw !== code ? ` (read as ${shown(raw)})` : ""}`] : []),
    ...(reason ? [` reason=${mask(reason)}`] : []),
  ].join("");
  // Stack lines are "at function (file:line:column)": where it happened, no values.
  const at = (error.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 6);
  return [`${error.name}: ${mask(error.message)}${detail}`, ...at].join("\n");
}

/**
 * The library reports trouble only through its "log" event, among all its ordinary traffic. Returns
 * the lines worth writing (trouble), null for everything else; request and response data never.
 */
export function describeLibraryLog(type: string, data: unknown): string | null {
  if (!/error|died|fail|can't/i.test(type)) return null;
  const error = (data as { error?: unknown } | null | undefined)?.error;
  return error === undefined ? mask(type) : `${mask(type)}: ${describeFailure(error)}`;
}
