"use client";

import { useRouter } from "next/navigation";
import { memberListHref, type MemberListView } from "@/domain/member-list";
import { useI18n } from "@/i18n/client";

/**
 * The member list's filter beside the search: the sign-up source members named (or none). Part of the address,
 * so a filtered list can be shared.
 */
export function MemberFilters({ view, sources }: { view: MemberListView; sources: { id: number; name: string }[] }) {
  const { t } = useI18n();
  const f = t.admin.people.members.filters;
  const router = useRouter();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 text-sm">
        <span className="text-ink-3">{f.source}</span>
        <select
          value={view.source === null ? "" : String(view.source)}
          onChange={(e) => router.push(memberListHref(view, { source: e.target.value === "" ? null : Number(e.target.value) }))}
          className="h-9 rounded-control border border-line-strong bg-surface px-2 text-sm"
        >
          <option value="">{f.allSources}</option>
          <option value="0">{f.noSource}</option>
          {sources.map((s) => (
            <option key={s.id} value={String(s.id)}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
