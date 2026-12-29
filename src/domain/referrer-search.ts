import { userIdOf } from "@/domain/game-products";

/** What staff typed to find a referrer, as the parts of a member it may be. */
export interface ReferrerSearch {
  /** a whole phone number, as members' phones are kept (0812345678) */
  phone?: string;
  /** part of a phone number: four digits or more */
  phoneDigits?: string;
  /** the member number (#12 or 12), or the member a game username belongs to */
  id?: number;
  /** an invite code */
  code?: string;
  /** part of the member's name or their bank account's */
  name?: string;
}

/**
 * Members a customer may mean by who referred them, as staff type it (the member list's "filter by referrer"): the
 * phone in any writing (081-234-5678, +66 81 234 5678, or part of it), the member number, the game username, the
 * invite code, or part of the name. null when there is nothing to look for.
 */
export function referrerSearch(typed: string, prefix: string): ReferrerSearch | null {
  const q = typed.trim().replace(/\s+/g, " ").slice(0, 40);
  if (!q) return null;
  const out: ReferrerSearch = {};
  const digits = q.replace(/[\s\-+().]/g, "");
  if (/^\d+$/.test(digits)) {
    // +66 81 234 5678 is 0812345678, as members' phones are kept.
    const phone = digits.length === 11 && digits.startsWith("66") ? `0${digits.slice(2)}` : digits;
    if (/^0\d{8,9}$/.test(phone)) out.phone = phone;
    else if (digits.length >= 4) out.phoneDigits = digits;
  }
  const hash = /^#(\d{1,9})$/.exec(q);
  if (hash) out.id = Number(hash[1]);
  else if (/^[1-9]\d{0,8}$/.test(digits)) out.id = Number(digits);
  // The game username the member plays under (only the exact form the games know).
  const player = prefix ? userIdOf(prefix, q.replace(/\s/g, "")) : null;
  if (player !== null) out.id = player;
  if (/^[A-Za-z0-9]{4,12}$/.test(q) && /[A-Za-z]/.test(q)) out.code = q.toUpperCase();
  if (!/^[\d\s\-+().#]+$/.test(q) && q.length >= 2) out.name = q;
  return Object.keys(out).length ? out : null;
}
