/** The LINE connection as both the service and the back office see it. Pure. */
import type { Locale } from "@/i18n/config";
import { fmt, formatClock, formatDate } from "@/i18n/format";

export const LINE_STATUSES = ["disconnected", "connecting", "waiting_scan", "waiting_pin", "connected", "error"] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];

/**
 * Why the connection stopped. "session": LINE refused the saved sign-in, a new QR is needed. "lost": LINE could not be
 * reached several times in a row; the saved sign-in is kept and tried again by itself. "throttled": LINE asked to wait
 * before signing in again (see signinWait). "not_allowed": the account does not allow signing in by QR.
 */
export const LINE_ERRORS = ["login", "timeout", "session", "interrupted", "lost", "throttled", "not_allowed"] as const;
export type LineError = (typeof LINE_ERRORS)[number];

/**
 * What the service signs in as (LINE_DEVICE). ANDROIDSECONDARY gets LINE's newer sign-in, which the library renews by
 * itself; IOSIPAD gets the older one, which cannot be renewed, so once LINE ends it a new QR is needed.
 */
export const LINE_DEVICES = ["ANDROIDSECONDARY", "IOSIPAD"] as const;
export type LineDevice = (typeof LINE_DEVICES)[number];
/** LINE_DEVICE: unset means ANDROIDSECONDARY, anything not offered is null. */
export const lineDevice = (value: string | undefined): LineDevice | null => (value ? (LINE_DEVICES.find((d) => d === value) ?? null) : "ANDROIDSECONDARY");

/** The service reports every few seconds; silence this long means it is not running. */
export const WORKER_STALE_MS = 15_000;

/** The longest pause between tries with the saved session after "lost". */
export const LINE_RETRY_MAX_MS = 900_000;

/** LINE's content types, in the order of their numbers. */
const LINE_TYPES = [
  "TEXT", "IMAGE", "VIDEO", "AUDIO", "HTML", "PDF", "CALL", "STICKER", "PRESENCE", "GIFT", "GROUPBOARD", "APPLINK",
  "LINK", "CONTACT", "FILE", "LOCATION", "POSTNOTIFICATION", "RICH", "CHATEVENT", "MUSIC", "PAYMENT", "EXTIMAGE", "FLEX",
] as const;

/** What is kept about a message. TEXT has its content and a card its summary; the rest say what was sent. */
export type MessageType = (typeof LINE_TYPES)[number] | "OTHER" | "UNREADABLE";
export const MESSAGE_MAX = 10_000;

/** LINE sends the content type as its number or its name; it calls plain text "NONE". */
export function contentTypeOf(value: string | number): MessageType {
  if (typeof value === "number") return LINE_TYPES[value] ?? "OTHER";
  if (value === "NONE") return "TEXT";
  return LINE_TYPES.find((t) => t === value) ?? "OTHER";
}

/** The label of a message type; a type without words of its own is shown with LINE's name for it. */
export const typeLabel = (labels: Partial<Record<MessageType, string>> & { OTHER: string }, type: MessageType) => labels[type] ?? `${labels.OTHER}: ${type}`;

/** A LINE user id. */
export const isMid = (v: unknown): v is string => typeof v === "string" && /^u[0-9a-f]{32}$/.test(v);

export const DEFAULT_RETENTION_DAYS = 180;
/** LINE_CHAT_RETENTION_DAYS, a whole number of days; anything else means the default. */
export const retentionDays = (value: string | undefined) => (/^[1-9]\d{0,3}$/.test(value ?? "") ? Number(value) : DEFAULT_RETENTION_DAYS);

/** How long the page waits for LINE's friend list; one nobody collected is removed after a minute. */
export const FRIENDS_WAIT_MS = 30_000;
export const FRIENDS_TTL_MS = 60_000;

/* ---------- signing in by QR without getting the account locked ---------- */

/**
 * LINE checks who signs in on a new device (the PIN typed on the phone) and, after too many checks in a short time,
 * refuses them for a while: "本人確認が一時的にできません。しばらくしてからもう一度お試しください。" Its advice is to wait a
 * day or two from the last refusal, longer each time, because trying within it keeps the account locked. So the
 * service counts the PINs it asked for and LINE's refusals, and a new QR sign-in waits meanwhile; signing in again with
 * the saved session is never held back (no PIN, no check).
 */
export interface SigninRecord {
  /** When a PIN was asked for: the last few. */
  pins: number[];
  /** When LINE last asked to wait, and how many times in a row (a sign-in that works ends the row). */
  refusedAt: number | null;
  refusals: number;
}

export const PIN_LIMIT = 3;
export const PIN_WINDOW_MS = 6 * 3_600_000;
/** The wait after LINE's first refusal; each further one doubles it, up to four times as long. */
export const REFUSAL_WAIT_MS = 24 * 3_600_000;
const REFUSAL_WAIT_MAX_MS = 4 * REFUSAL_WAIT_MS;

export type SigninEvent = "pin" | "refused" | "signed_in";

const stamp = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** The stored record; anything unreadable counts as nothing recorded. */
export function signinRecord(value: unknown): SigninRecord {
  const v = (value ?? {}) as Partial<Record<keyof SigninRecord, unknown>>;
  return {
    pins: Array.isArray(v.pins) ? v.pins.filter(stamp).slice(-PIN_LIMIT) : [],
    refusedAt: stamp(v.refusedAt) ? v.refusedAt : null,
    refusals: typeof v.refusals === "number" && Number.isSafeInteger(v.refusals) && v.refusals > 0 ? v.refusals : 0,
  };
}

export function addSigninEvent(record: SigninRecord, event: SigninEvent, now: number): SigninRecord {
  if (event === "pin") return { ...record, pins: [...record.pins.filter((at) => now - at < PIN_WINDOW_MS), now].slice(-PIN_LIMIT) };
  if (event === "refused") return { ...record, refusedAt: now, refusals: record.refusals + 1 };
  return { ...record, refusedAt: null, refusals: 0 };
}

export interface SigninWait {
  until: number;
  /** "refused": LINE asked to wait; "pins": PIN_LIMIT PINs within PIN_WINDOW_MS. */
  why: "refused" | "pins";
}

/** Until when a new QR sign-in has to wait; null when it may go ahead. */
export function signinWait(record: SigninRecord, now: number): SigninWait | null {
  const waits: SigninWait[] = [];
  if (record.refusedAt !== null) {
    const wait = Math.min(REFUSAL_WAIT_MS * 2 ** Math.max(0, record.refusals - 1), REFUSAL_WAIT_MAX_MS);
    waits.push({ until: record.refusedAt + wait, why: "refused" });
  }
  const recent = record.pins.filter((at) => now - at < PIN_WINDOW_MS);
  if (recent.length >= PIN_LIMIT) waits.push({ until: recent[recent.length - PIN_LIMIT] + PIN_WINDOW_MS, why: "pins" });
  return waits.filter((w) => w.until > now).sort((a, b) => b.until - a.until)[0] ?? null;
}

/** The wait in words (admin.line.waitRefused or waitPins), with when it ends. */
export function waitText(words: { waitRefused: string; waitPins: string }, wait: SigninWait, lang: Locale): string {
  const time = `${formatDate(wait.until, lang)} ${formatClock(wait.until).slice(0, 5)}`;
  return wait.why === "refused" ? fmt(words.waitRefused, { time }) : fmt(words.waitPins, { n: PIN_LIMIT, hours: PIN_WINDOW_MS / 3_600_000, time });
}

/* ---------- the chat list's address ---------- */

export const CHAT_PAGE_SIZES = [25, 50, 100] as const;

export interface ChatFilter {
  search: string;
  page: number;
  size: (typeof CHAT_PAGE_SIZES)[number];
}

export function parseChatFilter(params: Record<string, string | string[] | undefined>): ChatFilter {
  const text = (key: string) => {
    const v = params[key];
    return typeof v === "string" ? v.trim() : "";
  };
  return {
    search: text("q").slice(0, 100),
    page: /^[1-9]\d{0,8}$/.test(text("page")) ? Number(text("page")) : 1,
    size: CHAT_PAGE_SIZES.find((n) => String(n) === text("size")) ?? CHAT_PAGE_SIZES[0],
  };
}

export function chatsHref({ search, page, size }: ChatFilter): string {
  const p = new URLSearchParams();
  if (search) p.set("q", search);
  if (size !== CHAT_PAGE_SIZES[0]) p.set("size", String(size));
  if (page > 1) p.set("page", String(page));
  return p.size ? `/chats?${p}` : "/chats";
}

/** Page numbers to offer: the first, the last and those around the current one; `null` is a gap. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (pages <= 7) return range(1, pages);
  if (page <= 4) return [...range(1, 5), null, pages];
  if (page >= pages - 3) return [1, null, ...range(pages - 4, pages)];
  return [1, null, ...range(page - 1, page + 1), null, pages];
}
