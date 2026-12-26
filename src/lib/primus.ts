/** Client-side access to Gambit's Primus zkTLS API. */

export interface PrimusStatus {
  scope: string;
  networkConfigured: boolean;
  strict: boolean;
  algoMode: "auto" | "native" | "wasm";
  localAttestorAddress: string;
  padoAddress: string;
  padoTestAddress: string;
  fallbackReason: string | null;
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

export interface PlayerAttestation {
  ok: true;
  player: PlayerCard;
  derived: {
    rows: RatingRow[];
    peak: RatingRow;
    accountAgeDays: number;
  };
  attestation: {
    data: string;
    timestamp: number;
    signatures: string[];
    request: { url: string; method: string };
    additionParams: string;
  };
  verification: { valid: boolean; signer?: string | null };
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  cachedAt: string;
}

export const QUICK_PICKS = ["thibault", "DrNykterstein", "penguingim1", "EricRosen"];

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(pathname: string): Promise<T> {
  const response = await fetch(pathname, { headers: { Accept: "application/json" } });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // handled below
  }
  if (!response.ok) {
    const record = (body && typeof body === "object" ? body : {}) as {
      error?: { code?: string; message?: string };
    };
    throw new ApiError(
      response.status,
      record.error?.code ?? "request_failed",
      record.error?.message ?? `Request failed with HTTP ${response.status}`,
    );
  }
  return body as T;
}

export function fetchPrimusStatus(): Promise<PrimusStatus> {
  return requestJson<PrimusStatus>("/api/primus/status");
}

export function fetchPlayer(user: string, fresh = false): Promise<PlayerAttestation> {
  const query = new URLSearchParams({ user });
  if (fresh) query.set("fresh", "1");
  return requestJson<PlayerAttestation>(`/api/primus/player?${query.toString()}`);
}
