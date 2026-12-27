import { beforeEach, describe, expect, test } from "vitest";
import { q, run } from "@/server/db";
import { getConnection, heartbeat, askContacts, connectWait, noteSignin, requestConnect, requestDisconnect, sessionClear, sessionGet, sessionSet, updateConnection } from "./store";

const key = Buffer.alloc(32, 7);

describe.skipIf(!process.env.DATABASE_URL)("LINE connection in the database", () => {
  beforeEach(async () => {
    await run("DELETE FROM line_connection");
    await run("DELETE FROM line_session");
    await run("DELETE FROM system_status WHERE name = 'line_signins'");
  });

  test("is disconnected before anyone asked", async () => {
    expect(await getConnection()).toMatchObject({ wanted: false, status: "disconnected", requestedAt: 0, workerSeenAt: null });
  });

  test("a worker heartbeat does not ask for a connection", async () => {
    await heartbeat(500);
    expect(await getConnection()).toMatchObject({ wanted: false, status: "disconnected", workerSeenAt: 500 });
  });

  test("connect starts a request once", async () => {
    expect(await requestConnect(1000)).toEqual({ started: true });
    expect(await getConnection()).toMatchObject({ wanted: true, status: "connecting", requestedAt: 1000 });
    expect(await requestConnect(2000)).toEqual({ started: false, wait: null });
    expect((await getConnection()).requestedAt).toBe(1000);
  });

  test("connecting again after an error forgets the old session", async () => {
    await requestConnect(1000);
    await sessionSet(key, "token", "old");
    await updateConnection(1000, { status: "error", error: "session" });
    expect(await requestConnect(2000)).toEqual({ started: true });
    expect(await sessionGet(key, "token")).toBeUndefined();
    expect(await getConnection()).toMatchObject({ status: "connecting", error: null });
  });

  test("connecting again after a failed sign-in keeps what was saved, so no new scan is needed", async () => {
    await requestConnect(1000);
    await sessionSet(key, "authToken", "fresh");
    await updateConnection(1000, { status: "error", error: "login" });
    expect(await requestConnect(2000)).toEqual({ started: true });
    expect(await sessionGet(key, "authToken")).toBe("fresh");
  });

  test("the friend list can be asked for while connected only, and the request is forgotten on disconnect", async () => {
    expect(await askContacts(500)).toBe(false);
    await requestConnect(1000);
    expect(await askContacts(1500)).toBe(false);
    await updateConnection(1000, { status: "connected" });
    expect(await askContacts(2000)).toBe(true);
    expect((await getConnection()).contactsAskedAt).toBe(2000);
    await requestDisconnect(3000);
    expect((await getConnection()).contactsAskedAt).toBe(0);
  });

  test("a report about an older request is dropped", async () => {
    await requestConnect(1000);
    await requestDisconnect(2000);
    await updateConnection(1000, { status: "connected", displayName: "late" });
    expect(await getConnection()).toMatchObject({ status: "disconnected", displayName: null });
  });

  test("disconnect removes the codes, the name and the session at once", async () => {
    await requestConnect(1000);
    await updateConnection(1000, { status: "waiting_pin", pincode: "123456", displayName: "x" });
    await sessionSet(key, "token", "abc");
    await requestDisconnect(2000);
    expect(await getConnection()).toMatchObject({ wanted: false, status: "disconnected", pincode: null, qrUrl: null, displayName: null });
    expect(await q("SELECT 1 FROM line_session")).toHaveLength(0);
  });

  test("clearing the session keeps this device's certificate, so the same account signs in again without a PIN", async () => {
    await sessionSet(key, "authToken", "t");
    await sessionSet(key, "qrCert", "pem");
    await requestConnect(1000);
    await requestDisconnect(2000);
    expect(await sessionGet(key, "authToken")).toBeUndefined();
    expect(await sessionGet(key, "qrCert")).toBe("pem");
  });

  test("while LINE asks to wait a new QR is refused, but the saved session may be tried", async () => {
    const H = 3_600_000;
    await noteSignin("refused", 10 * H);
    expect(await connectWait(11 * H)).toEqual({ until: 34 * H, why: "refused" });
    expect(await requestConnect(11 * H)).toEqual({ started: false, wait: { until: 34 * H, why: "refused" } });
    expect(await getConnection()).toMatchObject({ wanted: false, status: "disconnected" });
    // Connected before, then lost: the saved session is kept and tried first, so no QR and no wait.
    await requestConnect(34 * H);
    await sessionSet(key, "authToken", "kept");
    await updateConnection(34 * H, { status: "error", error: "lost" });
    await noteSignin("refused", 35 * H);
    expect(await connectWait(36 * H)).toBeNull();
    expect(await requestConnect(36 * H)).toEqual({ started: true });
    // LINE refusing that session means a new QR, which waits.
    await updateConnection(36 * H, { status: "error", error: "session" });
    expect((await requestConnect(37 * H)).started).toBe(false);
    expect(await sessionGet(key, "authToken")).toBe("kept");
  });

  test("three PINs within six hours make the next QR wait", async () => {
    for (const at of [1000, 2000, 3000]) await noteSignin("pin", at);
    expect(await connectWait(4000)).toEqual({ until: 1000 + 6 * 3_600_000, why: "pins" });
    await noteSignin("signed_in", 5000);
    expect((await connectWait(6000))?.why).toBe("pins");
  });

  test("session values are stored encrypted and keep their types", async () => {
    await sessionSet(key, "e2ee:u1", { privKey: "secret", keyId: 5 });
    await sessionSet(key, "e2ee:u1", { privKey: "secret2", keyId: 6 });
    await sessionSet(key, "expire", 123);
    expect(await sessionGet(key, "e2ee:u1")).toEqual({ privKey: "secret2", keyId: 6 });
    expect(await sessionGet(key, "expire")).toBe(123);
    expect(JSON.stringify(await q("SELECT * FROM line_session"))).not.toContain("secret");
    await sessionClear();
    expect(await sessionGet(key, "expire")).toBeUndefined();
  });
});
