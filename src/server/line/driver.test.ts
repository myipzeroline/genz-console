import { BaseClient } from "@evex-dev/linejs/base";
import { MemoryStorage } from "@evex-dev/linejs/storage";
import { describe, expect, test } from "vitest";
import { clientOptions } from "./driver";

const jwt = "aaaa.bbbb.cccc";

describe("how the LINE client is set up", () => {
  // LINE's encrypted gateway answers 404 to these calls (evex-dev/linejs#280), so sign-in fails there.
  test.each(["/S4", "/SYNC4", "/PUSH/1", "/P4"])("%s goes straight to LINE over HTTPS, not through the encrypted gateway", (path) => {
    const base = new BaseClient(clientOptions("ANDROIDSECONDARY", new MemoryStorage()));
    // Private in the library's types, but it is what decides the route.
    const route = base.request as unknown as { shouldUseLegyEncryptedRequest(path: string, headers: Record<string, string>): boolean };
    expect(route.shouldUseLegyEncryptedRequest(path, { "x-line-access": jwt })).toBe(false);
  });

  // The library reads the QR sign-in's errors with the chat service's codes; describe.ts maps them back. When this
  // fails after an upgrade, the library reads them right: drop describe.ts's QR_CODES and this test.
  test("the library still misreads the QR sign-in's errors, which describe.ts puts right", () => {
    const base = new BaseClient(clientOptions("ANDROIDSECONDARY", new MemoryStorage()));
    const types = (base.request.constructor as unknown as { EXCEPTION_TYPES: Record<string, string | undefined> }).EXCEPTION_TYPES;
    expect(types["/acct/lgn/sq/v1"]).toBeUndefined();
    expect(types["/acct/lp/lgn/sq/v1"]).toBeUndefined();
  });
});
