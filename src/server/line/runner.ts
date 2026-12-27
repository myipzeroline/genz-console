/**
 * The LINE connection's state machine: reads what the owner asked for, logs in or out, and reports back.
 * Pure: the database and LINE are passed in.
 */
import { LINE_RETRY_MAX_MS, type LineError, type LineStatus, type SigninEvent } from "@/domain/line";
import { refusalOf } from "./describe";

export interface Connection {
  wanted: boolean;
  status: LineStatus;
  /** Why it stopped, while the status is "error". */
  error: LineError | null;
  /** When the owner last pressed connect or disconnect; reports about an older request are dropped. */
  requestedAt: number;
  /** When the owner last asked for the friend list (0: never). */
  contactsAskedAt: number;
}

export interface ConnectionPatch {
  status?: LineStatus;
  qrUrl?: string | null;
  pincode?: string | null;
  displayName?: string | null;
  error?: LineError | null;
}

export interface RunnerStore {
  read(): Promise<Connection>;
  /** Applies the patch only while `requestedAt` is still the latest request. */
  update(requestedAt: number, patch: ConnectionPatch): Promise<void>;
  heartbeat(): Promise<void>;
  clearSession(): Promise<void>;
  /** Counts a PIN asked for, LINE asking to wait, or a QR sign-in that worked (domain/line's signinWait). */
  noteSignin(event: SigninEvent): Promise<void>;
}

export interface LoginEvents {
  onQr(url: string): void;
  onPin(pin: string): void;
}

export interface Driver {
  hasToken(): Promise<boolean>;
  loginWithQr(events: LoginEvents): Promise<{ displayName: string }>;
  loginWithToken(): Promise<{ displayName: string }>;
  /** Drops the client and whatever login is running; nothing from it may be saved afterwards. */
  stop(): void;
  /** Starts receiving messages with the signed-in client; calls onLost once if receiving breaks. */
  listen(onLost: (error: unknown) => void): void;
  /** Throws when LINE cannot be reached with the signed-in client. */
  ping(): Promise<void>;
}

export const QR_TIMEOUT_MS = 180_000;
/** Failures in a row with the saved session before the owner is told ("lost"); the tries go on. */
export const TOKEN_ATTEMPTS = 5;
const RETRY_BASE_MS = 5_000;
export const PING_EVERY_MS = 60_000;
const PING_FAILURES = 3;

const NO_CODES = { qrUrl: null, pincode: null } as const;

export function createRunner({
  store,
  driver,
  syncContacts,
  now = Date.now,
  onFailure = () => {},
}: {
  store: RunnerStore;
  driver: Driver;
  /** Reads the account's friend list for the page that asked at `askedAt`, to choose whom to record. */
  syncContacts: (askedAt: number) => Promise<void>;
  now?: () => number;
  /** A sign-in, the connection or a refresh failed, at the step the page was showing; for the server log. */
  onFailure?: (step: LineStatus, error: unknown) => void;
}) {
  let attempt: { requestedAt: number; startedAt: number; useToken: boolean } | null = null;
  let live: number | null = null; // the request the logged-in client belongs to
  let failures = 0;
  let retryAt = 0;
  let request = -1;
  /** What the signed-in client has been doing; replaced with every new one. */
  let client = { listening: false, contactsServed: 0, pingedAt: 0, pingFailures: 0 };

  const abandon = () => {
    if (attempt || live !== null) driver.stop();
    attempt = null;
    live = null;
  };

  /**
   * After a sign-in with the saved session failed or the connection dropped. LINE refusing the session ends it
   * ("session": a new QR is needed). Anything else, such as LINE or the network being down, is tried again with
   * growing pauses until it works, because dropping the session would mean a new QR and PIN, and LINE counts those
   * against the account. After TOKEN_ATTEMPTS failures in a row the owner sees "lost" meanwhile.
   */
  async function retryLater(requestedAt: number, error: unknown) {
    if (refusalOf(error) === "rejected") return store.update(requestedAt, { status: "error", error: "session", ...NO_CODES });
    failures++;
    retryAt = now() + Math.min(RETRY_BASE_MS * 2 ** failures, LINE_RETRY_MAX_MS);
    await store.update(requestedAt, failures >= TOKEN_ATTEMPTS ? { status: "error", error: "lost", ...NO_CODES } : { status: "connecting" });
  }

  async function lost(of: typeof client, requestedAt: number, error: unknown) {
    if (of !== client || live !== requestedAt) return;
    abandon();
    onFailure("connected", error);
    await retryLater(requestedAt, error);
  }

  async function keepUp(requestedAt: number, contactsAskedAt: number) {
    const mine = client;
    if (!mine.listening) {
      mine.listening = true;
      driver.listen((error) => void lost(mine, requestedAt, error).catch(() => {}));
    }
    if (contactsAskedAt > mine.contactsServed) {
      // Marked first: a failed read waits for the owner to ask again.
      mine.contactsServed = contactsAskedAt;
      await syncContacts(contactsAskedAt).catch((error: unknown) => onFailure("connected", error));
    }
    if (now() - mine.pingedAt <= PING_EVERY_MS) return;
    mine.pingedAt = now();
    try {
      await driver.ping();
      mine.pingFailures = 0;
      failures = 0;
    } catch (error) {
      if (++mine.pingFailures >= PING_FAILURES) await lost(mine, requestedAt, error);
    }
  }

  async function start({ requestedAt, contactsAskedAt, status }: Connection, useToken: boolean) {
    const mine = { requestedAt, startedAt: now(), useToken };
    attempt = mine;
    // A try in the background after "lost" leaves that shown until one works.
    if (status !== "error") await store.update(requestedAt, { status: "connecting", error: null, ...NO_CODES });
    let step: LineStatus = "connecting";
    const report = (patch: ConnectionPatch) => {
      if (attempt !== mine) return;
      step = patch.status ?? step;
      void store.update(requestedAt, patch).catch(() => {});
    };
    const note = (event: SigninEvent) => store.noteSignin(event).catch(() => {});
    const login = useToken
      ? driver.loginWithToken()
      : driver.loginWithQr({
          onQr: (qrUrl) => report({ status: "waiting_scan", qrUrl, pincode: null }),
          onPin: (pincode) => {
            if (attempt !== mine) return;
            report({ status: "waiting_pin", pincode, qrUrl: null });
            void note("pin");
          },
        });
    // Not awaited: the poll goes on, so the owner can cancel while LINE is still waiting for the scan.
    void login.then(
      async ({ displayName }) => {
        if (attempt !== mine) return;
        attempt = null;
        live = requestedAt;
        client = { listening: false, contactsServed: contactsAskedAt, pingedAt: now(), pingFailures: 0 };
        if (!useToken) void note("signed_in");
        await store.update(requestedAt, { status: "connected", displayName, error: null, ...NO_CODES });
      },
      async (error: unknown) => {
        if (attempt !== mine) return;
        attempt = null;
        driver.stop();
        onFailure(step, error);
        if (useToken) return retryLater(requestedAt, error);
        // A QR sign-in is never retried by itself. The library's message may carry tokens, so the database keeps a code.
        const refusal = refusalOf(error);
        if (refusal === "throttled") await note("refused");
        await store.update(requestedAt, { status: "error", error: refusal === "throttled" || refusal === "not_allowed" ? refusal : "login", ...NO_CODES });
      },
    ).catch(() => {});
  }

  return {
    async tick() {
      await store.heartbeat();
      const row = await store.read();
      if (row.requestedAt !== request) {
        abandon();
        request = row.requestedAt;
        failures = 0;
        retryAt = 0;
      }
      if (!row.wanted) {
        abandon();
        await store.clearSession();
        return;
      }
      if (attempt) {
        if (now() - attempt.startedAt > QR_TIMEOUT_MS) {
          const { useToken } = attempt;
          abandon();
          if (!useToken) return store.update(row.requestedAt, { status: "error", error: "timeout", ...NO_CODES });
          // Signing in with the saved session that hangs is one more failure, not the end of the session.
          const error = new Error("signing in with the saved session took too long");
          onFailure("connecting", error);
          await retryLater(row.requestedAt, error);
        }
        return;
      }
      if (live === row.requestedAt) return keepUp(row.requestedAt, row.contactsAskedAt);
      if (now() < retryAt) return;
      // After "lost" the saved session is tried again by itself; any other error waits for the owner.
      if (row.status === "error" && row.error !== "lost") return;
      if (await driver.hasToken()) return start(row, true);
      if (row.status === "error") return;
      // A QR is only ever shown right after the owner asks, never as a retry.
      if (row.status === "connecting") return start(row, false);
      await store.update(row.requestedAt, { status: "error", error: "interrupted", ...NO_CODES });
    },
  };
}
