// src/server/db/migrate.test.ts
import { describe, expect, it } from "vitest";
import { hasTestDb } from "@/test/db";
import { q1 } from "@/server/db";
import { migrate, schemaVersion } from "@/server/db/migrate";

describe.skipIf(!hasTestDb)("admin migrations", () => {
  it("creates the employee tables and is safe to run twice", async () => {
    await migrate();
    expect(await migrate()).toBe(0);
    expect(await schemaVersion()).toBeGreaterThanOrEqual(1);
    for (const t of ["employees", "employee_roles", "employee_sessions", "employee_session_ends", "employee_login_challenges", "employee_login_attempts", "employee_auth_log"]) {
      expect(await q1("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", t), t).toBeTruthy();
    }
  });
});

describe.skipIf(!hasTestDb)("migration 42: a deposit made from a staff top-up given its promotion late", () => {
  it("adds deposits.topup_tx, unique, so a top-up turns into one deposit at most", async () => {
    await migrate();
    const c = await q1<{ IS_NULLABLE: string; COLUMN_KEY: string }>(
      "SELECT IS_NULLABLE, COLUMN_KEY FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'deposits' AND COLUMN_NAME = 'topup_tx'",
    );
    expect(c).toEqual({ IS_NULLABLE: "YES", COLUMN_KEY: "UNI" });
  });
});

describe.skipIf(!hasTestDb)("migration 41: a promotion's most deposit", () => {
  it("adds promotions.max_deposit, defaulting to none", async () => {
    await migrate();
    const c = await q1<{ COLUMN_DEFAULT: string | null }>(
      "SELECT COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'promotions' AND COLUMN_NAME = 'max_deposit'",
    );
    expect(c?.COLUMN_DEFAULT).toBe("0");
  });
});

describe.skipIf(!hasTestDb)("migration 40: withdrawal caps, first deposit only, deposits credited by hand", () => {
  it("adds the cap multiples and most, first deposit only, the condition's cap, what a withdrawal cut, and the deposit's asked amount and staff note", async () => {
    await migrate();
    const columns: [string, string][] = [
      ["promotions", "withdraw_cap_x"],
      ["promotions", "withdraw_cap_max"],
      ["promotions", "first_deposit_only"],
      ["vouchers", "withdraw_cap_x"],
      ["users", "condition_cap"],
      ["member_conditions", "cap"],
      ["withdrawals", "cap_cut"],
      ["deposits", "requested_amount"],
      ["deposits", "staff_note"],
    ];
    for (const [table, column] of columns) {
      const c = await q1<{ IS_NULLABLE: string; COLUMN_DEFAULT: string | null }>(
        "SELECT IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
        table,
        column,
      );
      expect(c, `${table}.${column}`).toBeTruthy();
      // A promotion's settings default to none (0); the amounts are empty until a cap, a cut or a note exists.
      if (table === "promotions" || table === "vouchers") expect(c!.COLUMN_DEFAULT, `${table}.${column}`).toBe("0");
      else expect(c!.IS_NULLABLE, `${table}.${column}`).toBe("YES");
    }
  });
});
