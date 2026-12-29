"use client";

import { Send, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useConfirm } from "@/components/admin/confirm";
import { useRun } from "@/components/admin/forms";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { useI18n } from "@/i18n/client";
import { fmt } from "@/i18n/format";
import { money } from "@/domain/confirm";
import { payWithdrawalByHandAction, reviewWithdrawalAction, sendWithdrawalToGatewayAction } from "@/server/actions/admin";

export type PayoutView = {
  status: string | null;
  paid: number | null;
  inFlight: boolean;
  canHand: boolean;
  canRefund: boolean;
  /** satang still owed (less than the amount after a partial payout) */
  owed: number;
  gateways: { id: number; name: string; sandbox: boolean; logo: string | null }[];
};

const box = "h-9 rounded-control border border-line-strong bg-surface px-2.5 text-sm";

/**
 * One pending withdrawal: send it through a payment gateway, record that staff paid it by hand (account,
 * and the bank's reference, both required), or reject it (the member gets the money back). The three sit on
 * one row, the gateway's button short ("ส่ง" beside its logo; its name in the tooltip, the screen reader's
 * label and the confirmation), and what went wrong with an earlier payout wraps above them, no wider.
 */
export function WithdrawalReview({
  id,
  summary,
  payFrom,
  payout,
}: {
  id: number;
  summary: { member: string; amount: number; account: string };
  payFrom: { id: number; label: string }[];
  payout: PayoutView;
}) {
  const { t } = useI18n();
  const rv = t.admin.content.review;
  const k = t.admin.shell.confirm;
  const ask = useConfirm();
  const { pending, run } = useRun();
  const [hand, setHand] = useState(false);
  const [gatewayId, setGatewayId] = useState<number | null>(payout.gateways[0]?.id ?? null);
  const [from, setFrom] = useState<number | null>(payFrom[0]?.id ?? null);
  const [ref, setRef] = useState("");
  const base: [string, string][] = [
    [k.member, summary.member],
    [k.amount, money(summary.amount)],
    [k.payTo, summary.account],
  ];
  const gateway = payout.gateways.find((g) => g.id === gatewayId) ?? null;
  const sendLabel = gateway ? fmt(rv.sendGateway, { name: gateway.name }) : "";

  if (payout.inFlight) {
    return <Badge tone="brand">{fmt(rv.inFlight, { status: payout.status ?? "-" })}</Badge>;
  }

  const notice =
    payout.status === "partial_success"
      ? fmt(rv.payoutPartial, { paid: money(payout.paid ?? 0), left: money(payout.owed) })
      : payout.status === "failed" || payout.status === "expired"
        ? fmt(rv.payoutFailed, { status: payout.status })
        : payout.status === "rejected" || payout.status === "refunded"
          ? rv.payoutReversed
          : null;

  return (
    // As wide as the row of buttons: the note above adds no width of its own (w-0) and wraps to theirs, though never
    // narrower than 14rem, so a lone "โอนเอง" doesn't squeeze it into a column of words.
    <div className="inline-flex flex-col items-end gap-1.5 align-middle">
      {notice && (
        <p className="w-0 min-w-[max(100%,14rem)] text-right text-xs leading-snug text-danger">
          <TriangleAlert className="mr-1 inline size-3.5 -translate-y-px align-middle" aria-hidden="true" />
          {notice}
        </p>
      )}
      {/* With more than one gateway, which one sends: on its own line, so the buttons keep to one row. */}
      {payout.gateways.length > 1 && (
        <select aria-label={rv.gateway} value={gatewayId ?? ""} onChange={(e) => setGatewayId(Number(e.target.value))} className={`${box} max-w-40 text-xs`}>
          {payout.gateways.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
              {g.sandbox ? ` (${rv.sandbox})` : ""}
            </option>
          ))}
        </select>
      )}
      <span className="flex items-center justify-end gap-1.5">
        {gateway && (
          <Button
            size="sm"
            loading={pending}
            title={sendLabel}
            aria-label={sendLabel}
            onClick={async () => {
              const answer = await ask({
                title: rv.confirmSend,
                tone: "danger",
                details: [...base, [rv.gateway, `${gateway.name}${gateway.sandbox ? ` (${rv.sandbox})` : ""}`]],
                note: payout.status === "failed" ? `${rv.confirmSendNote} ${rv.gatewayWarnFailed}` : rv.confirmSendNote,
                confirmLabel: sendLabel,
              });
              if (answer.ok) run(() => sendWithdrawalToGatewayAction(id, gateway.id));
            }}
          >
            {gateway.logo ? (
              // The gateway's mark on a white tile, so its own colours read on the brand button.
              <span className="-ml-1 grid size-5 place-items-center rounded-[5px] bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={gateway.logo} alt="" width={15} height={15} className="size-[15px] object-contain" />
              </span>
            ) : (
              <Send className="size-4" aria-hidden="true" />
            )}
            {rv.send}
          </Button>
        )}
        {payout.canHand && (
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => setHand(!hand)} aria-expanded={hand}>
            {rv.byHand}
          </Button>
        )}
        {payout.canRefund && (
          <Button
            size="sm"
            variant="dangerGhost"
            disabled={pending}
            onClick={async () => {
              const answer = await ask({
                title: k.rejectWithdrawal,
                tone: "danger",
                details: base,
                note: k.rejectWithdrawalNote,
                input: { label: k.rejectReason, placeholder: rv.rejectPrompt },
                confirmLabel: rv.reject,
              });
              if (answer.ok) run(() => reviewWithdrawalAction(id, false, answer.text));
            }}
          >
            {rv.reject}
          </Button>
        )}
      </span>
      {hand && (
        <form
          className="flex w-full max-w-80 flex-col gap-2 rounded-control border border-line bg-panel p-3 text-left"
          onSubmit={async (e) => {
            e.preventDefault();
            const fromLabel = payFrom.find((a) => a.id === from)?.label ?? "-";
            const answer = await ask({
              title: rv.confirmHand,
              tone: "danger",
              details: [...base, [rv.owed, money(payout.owed)], [rv.payFrom, fromLabel], [rv.transferRef, ref.trim() || "-"]],
              note: rv.handNote,
              confirmLabel: rv.saveByHand,
            });
            if (!answer.ok) return;
            const form = new FormData();
            if (from !== null) form.set("paidFrom", String(from));
            form.set("transferRef", ref);
            run(() => payWithdrawalByHandAction(id, form), () => setHand(false));
          }}
        >
          <p className="text-xs font-semibold">{fmt(rv.byHandTitle, { amount: money(payout.owed) })}</p>
          {payout.status === "failed" && <p className="text-xs text-danger">{rv.gatewayWarnFailed}</p>}
          {payFrom.length > 0 && (
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-ink-3">{rv.payFrom}</span>
              <select value={from ?? ""} onChange={(e) => setFrom(Number(e.target.value))} className={box}>
                {payFrom.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-ink-3">{rv.transferRef}</span>
            <input value={ref} onChange={(e) => setRef(e.target.value.slice(0, 64))} required minLength={4} className={`${box} tnum`} autoComplete="off" />
          </label>
          <p className="text-xs text-ink-3">{rv.handNote}</p>
          <Button type="submit" size="sm" loading={pending} disabled={ref.trim().length < 4} className="self-start">
            {rv.saveByHand}
          </Button>
        </form>
      )}
    </div>
  );
}
