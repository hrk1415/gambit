import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  accountAgeDays,
  createPrimusServer,
  isValidUsername,
  peakFormat,
  ratingBarFraction,
  ratingRows,
  type PlayerCard,
  type PlayerPayload,
} from "../server/api";
import { PrimusService } from "../server/primus";

const FIXED_NOW = 1_767_268_800_000;
let clock = FIXED_NOW;
const now = () => clock;
const HITS = { count: 0 };

const PROFILE = {
  id: "thibault",
  username: "thibault",
  perfs: {
    bullet: { games: 7484, rating: 1807 },
    blitz: { games: 12036, rating: 1777 },
    rapid: { games: 1013, rating: 1834 },
    classical: { games: 25, rating: 1858 },
  },
  createdAt: 1290415680000,
  seenAt: 1798238339823,
  count: { all: 24140, rated: 21739, win: 11527, loss: 11534, draw: 1074 },
};

let fixture: Server;
let fixtureUrl: string;
let primus: PrimusService;
let api: Server;
let apiUrl: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function shutdown(server: Server): Promise<void> {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function get(pathname: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${apiUrl}${pathname}`, { headers: { accept: "application/json" } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  fixture = createServer((req, res) => {
    HITS.count += 1;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const match = url.pathname.match(/^\/user\/([^/]+)$/);
    const name = match ? decodeURIComponent(match[1]) : "";
    if (!match || name.toLowerCase() === "ghost") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ...PROFILE, id: name, username: name }));
  });
  fixtureUrl = await listen(fixture);
  primus = new PrimusService({ scope: "gambit-test", now });
  api = createPrimusServer({
    primus,
    userUrl: (username) => `${fixtureUrl}/user/${encodeURIComponent(username)}`,
    now,
  });
  apiUrl = await listen(api);
});

afterAll(async () => {
  await shutdown(api);
  await shutdown(fixture);
  await primus.close();
});

describe("gambit helpers", () => {
  it("validates Lichess usernames", () => {
    expect(isValidUsername("thibault")).toBe(true);
    expect(isValidUsername("DrNykterstein")).toBe(true);
    expect(isValidUsername("penguingim1")).toBe(true);
    expect(isValidUsername("a_b-9")).toBe(true);
    expect(isValidUsername("a")).toBe(false);
    expect(isValidUsername("has space")).toBe(false);
    expect(isValidUsername("bad!char")).toBe(false);
    expect(isValidUsername("x".repeat(31))).toBe(false);
  });

  it("builds rating rows, finds the peak format and computes account age", () => {
    const player: PlayerCard = {
      id: "thibault",
      bullet: 1807,
      blitz: 1777,
      rapid: 1834,
      classical: 1858,
      games: 24140,
      createdAt: 1290415680000,
      seenAt: 1798238339823,
    };
    const rows = ratingRows(player);
    expect(rows.map((row) => row.label)).toEqual(["Bullet", "Blitz", "Rapid", "Classical"]);
    expect(peakFormat(player)).toEqual({ id: "classical", label: "Classical", rating: 1858 });
    expect(accountAgeDays(1290415680000, 1290415680000 + 10 * 86_400_000)).toBe(10);
    expect(accountAgeDays(1290415680000, 1290415680000)).toBe(0);
    expect(accountAgeDays(1290415680000, 1290415680000 - 5)).toBe(0);
    expect(ratingBarFraction(600)).toBe(0);
    expect(ratingBarFraction(3000)).toBe(1);
    expect(ratingBarFraction(1800)).toBeCloseTo(0.5, 5);
    expect(ratingBarFraction(5000)).toBe(1);
  });
});

describe("GET /api/primus/player", () => {
  it("returns an attested rating card matching the fixture profile", async () => {
    HITS.count = 0;
    const res = await get("/api/primus/player?user=thibault");
    expect(res.status).toBe(200);
    const body = res.body as PlayerPayload & {
      attestation: { data: string; signatures: string[]; request: { url: string; method: string }; timestamp: number };
      verification: { valid: boolean; signer: string | null; signerKind: string };
    };
    expect(body.ok).toBe(true);
    expect(body.player).toEqual({
      id: "thibault",
      bullet: 1807,
      blitz: 1777,
      rapid: 1834,
      classical: 1858,
      games: 24140,
      createdAt: 1290415680000,
      seenAt: 1798238339823,
    });
    expect(body.derived.peak).toEqual({ id: "classical", label: "Classical", rating: 1858 });
    expect(body.derived.rows).toHaveLength(4);
    expect(body.derived.accountAgeDays).toBe(
      Math.floor((FIXED_NOW - 1290415680000) / 86_400_000),
    );
    expect(body.mode).toBe("local");
    expect(body.verification.valid).toBe(true);
    expect(body.verification.signerKind).toBe("local");
    expect(body.verification.signer).toBe(body.attestorAddress);
    expect(body.attestation.request.url).toBe(`${fixtureUrl}/user/thibault`);
    expect(body.attestation.signatures[0]).toMatch(/^0x[0-9a-f]{130}$/i);
    const signed = JSON.parse(body.attestation.data) as Record<string, unknown>;
    expect(signed).toMatchObject({ id: "thibault", bullet: 1807, blitz: 1777, classical: 1858, games: 24140 });
    expect(primus.verify(body.attestation as never).valid).toBe(true);
    expect(HITS.count).toBe(1);
  });

  it("caches usernames case-insensitively and refreshes with fresh=1", async () => {
    HITS.count = 0;
    const alias = (await get("/api/primus/player?user=Thibault")).body as PlayerPayload;
    expect(HITS.count).toBe(0);
    expect((alias.verification as { valid: boolean }).valid).toBe(true);

    clock += 1000;
    const fresh = (await get("/api/primus/player?user=thibault&fresh=1")).body as PlayerPayload;
    expect(HITS.count).toBe(1);
    expect(JSON.stringify(fresh.attestation)).not.toBe(JSON.stringify(alias.attestation));
  });

  it("rejects malformed usernames without calling the upstream", async () => {
    HITS.count = 0;
    const res = await get("/api/primus/player?user=bad!name");
    expect(res.status).toBe(400);
    expect((res.body as { error: { code: string } }).error.code).toBe("invalid_username");
    expect(HITS.count).toBe(0);
  });

  it("maps unknown Lichess players to 404 player_not_found", async () => {
    const res = await get("/api/primus/player?user=ghost");
    expect(res.status).toBe(404);
    expect((res.body as { error: { code: string } }).error.code).toBe("player_not_found");
  });

  it("rejects wrong methods and unknown endpoints", async () => {
    const post = await fetch(`${apiUrl}/api/primus/player?user=thibault`, { method: "POST" });
    expect(post.status).toBe(405);
    const unknown = await get("/api/nope");
    expect(unknown.status).toBe(404);
    expect((unknown.body as { error: { code: string } }).error.code).toBe("not_found");
  });
});
