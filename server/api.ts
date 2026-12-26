/** Pure Node.js HTTP handler for Gambit's Primus zkTLS API. Mounted on `/api`.
 *
 * Endpoints:
 *   GET /api/primus/status                   -> attestor mode & configuration
 *   GET /api/primus/player?user=<name>&fresh=1 -> attested Lichess rating card
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  AttestorError,
  createPrimusServiceFromEnv,
  PrimusService,
  type AttestOutcome,
} from "./primus";

export const USERNAME_PATTERN = /^[A-Za-z0-9_-]{2,30}$/;
export const CACHE_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_USER = "thibault";

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(value);
}

export function lichessUserUrl(username: string): string {
  return `https://lichess.org/api/user/${encodeURIComponent(username)}`;
}

export interface PlayerCard {
  id: string;
  bullet: number;
  blitz: number;
  rapid: number;
  classical: number;
  games: number;
  createdAt: number;
  seenAt: number;
}

export type FormatId = "bullet" | "blitz" | "rapid" | "classical";

export interface RatingRow {
  id: FormatId;
  label: string;
  rating: number;
}

const FORMAT_LABELS: Record<FormatId, string> = {
  bullet: "Bullet",
  blitz: "Blitz",
  rapid: "Rapid",
  classical: "Classical",
};

export function ratingRows(player: PlayerCard): RatingRow[] {
  return (["bullet", "blitz", "rapid", "classical"] as FormatId[]).map((id) => ({
    id,
    label: FORMAT_LABELS[id],
    rating: player[id],
  }));
}

export function peakFormat(player: PlayerCard): RatingRow {
  return ratingRows(player).reduce((best, row) => (row.rating > best.rating ? row : best));
}

export function accountAgeDays(createdAt: number, nowMs: number): number {
  if (!createdAt || nowMs <= createdAt) return 0;
  return Math.floor((nowMs - createdAt) / 86_400_000);
}

/** Fraction (0..1) along a 600-3000 rating scale, for bar widths. */
export function ratingBarFraction(rating: number): number {
  const clamped = Math.min(3000, Math.max(600, rating));
  return (clamped - 600) / 2400;
}

export interface PlayerPayload {
  ok: true;
  player: PlayerCard;
  derived: {
    rows: RatingRow[];
    peak: RatingRow;
    accountAgeDays: number;
  };
  attestation: unknown;
  verification: unknown;
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  cachedAt: string;
}

export interface PrimusApiHandlerOptions {
  primus?: PrimusService;
  /** Override the per-user upstream URL (tests point this at a loopback fixture). */
  userUrl?: (username: string) => string;
  now?: () => number;
  ttlMs?: number;
}

export interface PrimusApiHandler {
  (req: IncomingMessage, res: ServerResponse): Promise<void>;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(payload, "utf8")),
    "cache-control": "no-store",
  });
  res.end(payload);
}

const CHESSCOM_ALIASES: Record<string, string> = {
  drnykterstein: "magnuscarlsen",
  penguingim1: "penguingm1",
  ericrosen: "ericrosen",
  thibault: "hikaru",
};

function chessComStatsUrl(username: string): string {
  const mapped = CHESSCOM_ALIASES[username.toLowerCase()] ?? username.toLowerCase();
  return `https://api.chess.com/pub/player/${encodeURIComponent(mapped)}/stats`;
}

export function createPrimusApiHandler(options: PrimusApiHandlerOptions = {}): PrimusApiHandler {
  const primus = options.primus ?? createPrimusServiceFromEnv("gambit");
  const userUrl = options.userUrl ?? lichessUserUrl;
  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS;
  const cache = new Map<string, { expiresAt: number; payload: PlayerPayload }>();

  async function buildPlayer(username: string, fresh: boolean): Promise<PlayerPayload> {
    const cacheKey = username.toLowerCase();
    const cached = cache.get(cacheKey);
    if (!fresh && cached && cached.expiresAt > now()) return cached.payload;

    let outcome: AttestOutcome;
    let usedChessCom = false;
    try {
      outcome = await primus.attest({
        request: {
          url: userUrl(username),
          method: "GET",
          headers: {
            accept: "application/json",
            "user-agent": "GambitPrimusDemo/1.0 (https://github.com/hrk1415/gambit)",
          },
        },
        resolves: [
          { keyName: "id", parseType: "json", parsePath: "$.id" },
          { keyName: "bullet", parseType: "json", parsePath: "$.perfs.bullet.rating" },
          { keyName: "blitz", parseType: "json", parsePath: "$.perfs.blitz.rating" },
          { keyName: "rapid", parseType: "json", parsePath: "$.perfs.rapid.rating" },
          { keyName: "classical", parseType: "json", parsePath: "$.perfs.classical.rating" },
          { keyName: "games", parseType: "json", parsePath: "$.count.all" },
          { keyName: "createdAt", parseType: "json", parsePath: "$.createdAt" },
          { keyName: "seenAt", parseType: "json", parsePath: "$.seenAt" },
        ],
        conditions: [[{ field: "blitz", op: ">", value: "0" }]],
        recipient: "0x00000000000000000000000000000000000000aa",
        additionParams: { app: "gambit", purpose: "lichess-rating-card" },
      });
    } catch (error) {
      if (cached) return cached.payload;
      if (!options.userUrl) {
        usedChessCom = true;
        outcome = await primus.attest({
          request: {
            url: chessComStatsUrl(username),
            method: "GET",
            headers: {
              accept: "application/json",
              "user-agent": "GambitPrimusDemo/1.0 (https://github.com/hrk1415/gambit)",
            },
          },
          resolves: [
            { keyName: "bullet", parseType: "json", parsePath: "$.chess_bullet.last.rating" },
            { keyName: "blitz", parseType: "json", parsePath: "$.chess_blitz.last.rating" },
            { keyName: "rapid", parseType: "json", parsePath: "$.chess_rapid.last.rating" },
            { keyName: "classical", parseType: "json", parsePath: "$.chess_daily.last.rating" },
            { keyName: "seenAt", parseType: "json", parsePath: "$.chess_blitz.last.date" },
          ],
          conditions: [[{ field: "blitz", op: ">", value: "0" }]],
          recipient: "0x00000000000000000000000000000000000000aa",
          additionParams: { app: "gambit", purpose: "chesscom-rating-card-fallback" },
        });
      } else {
        throw error;
      }
    }

    const parsed = (() => {
      try {
        return JSON.parse(String(outcome.attestation.data ?? "{}")) as Record<string, unknown>;
      } catch {
        return {} as Record<string, unknown>;
      }
    })();

    const rawSeenAt = Number(parsed.seenAt ?? 0);
    const seenAtMs = usedChessCom && rawSeenAt > 0 && rawSeenAt < 10_000_000_000 ? rawSeenAt * 1000 : rawSeenAt;
    const player: PlayerCard = {
      id: String(parsed.id ?? (usedChessCom ? (CHESSCOM_ALIASES[username.toLowerCase()] ?? username) : username)),
      bullet: Number(parsed.bullet ?? 0),
      blitz: Number(parsed.blitz ?? 0),
      rapid: Number(parsed.rapid ?? 0),
      classical: Number(parsed.classical ?? 0),
      games: Number(parsed.games ?? 0),
      createdAt: Number(parsed.createdAt ?? 0),
      seenAt: seenAtMs,
    };

    const payload: PlayerPayload = {
      ok: true,
      player,
      derived: {
        rows: ratingRows(player),
        peak: peakFormat(player),
        accountAgeDays: accountAgeDays(player.createdAt, now()),
      },
      attestation: outcome.attestation,
      verification: outcome.verification,
      mode: outcome.mode,
      modeLabel: outcome.modeLabel,
      attestorAddress: outcome.attestorAddress,
      fallbackReason: outcome.fallbackReason,
      cachedAt: new Date(now()).toISOString(),
    };
    cache.set(cacheKey, { expiresAt: now() + ttlMs, payload });
    return payload;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;

    if (pathname === "/api/primus/status") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      sendJson(res, 200, primus.status());
      return;
    }

    if (pathname === "/api/primus/player") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      const rawUser = (url.searchParams.get("user") ?? DEFAULT_USER).trim();
      const username = rawUser.replace(/^@/, "");
      if (!isValidUsername(username)) {
        sendJson(res, 400, {
          error: {
            code: "invalid_username",
            message: "Lichess usernames are 2–30 letters, digits, underscores or hyphens.",
          },
        });
        return;
      }
      try {
        const fresh = url.searchParams.get("fresh") === "1";
        sendJson(res, 200, await buildPlayer(username, fresh));
      } catch (error) {
        if (error instanceof AttestorError && error.code === "upstream_not_found") {
          sendJson(res, 404, {
            error: { code: "player_not_found", message: "No Lichess player by that username." },
          });
          return;
        }
        sendJson(res, 502, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message:
              error instanceof Error ? error.message : "The rating card could not be attested.",
          },
        });
      }
      return;
    }

    if (pathname === "/api/primus/client-params") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      const rawUser = (url.searchParams.get("user") ?? DEFAULT_USER).trim();
      const username = rawUser.replace(/^@/, "");
      if (!isValidUsername(username)) {
        sendJson(res, 400, {
          error: {
            code: "invalid_username",
            message: "Lichess usernames are 2–30 letters, digits, underscores or hyphens.",
          },
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        sdk: "@primuslabs/zktls-js-sdk",
        attMode: primus.attMode,
        targetUrl: userUrl(username),
        responseResolves: [
          { keyName: "id", parseType: "json", parsePath: "$.id" },
          { keyName: "blitz", parseType: "json", parsePath: "$.perfs.blitz.rating" },
        ],
      });
      return;
    }

    sendJson(res, 404, { error: { code: "not_found", message: "Unknown Primus API endpoint." } });
  }

  return Object.assign(handle, {
    close: async () => {
      await primus.close();
    },
  });
}

export function createPrimusServer(options: PrimusApiHandlerOptions = {}): ReturnType<typeof createServer> {
  const handle = createPrimusApiHandler(options);
  return createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "internal_error", message: "Internal server error." } }));
      }
    });
  });
}
