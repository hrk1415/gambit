# Gambit

A verified chess rating card. Type any Lichess handle and Gambit's server-side **Primus zkTLS** attestor fetches the public profile and signs the exact bullet, blitz, rapid and classical ratings it saw, plus total games, account creation date and last-seen time. The card visualises each format as a bar, crowns the player's strongest format and shows the proof so the numbers can be re-verified later.

Local demo attestor works out of the box (no keys). Real Primus Network mode activates when `PRIMUS_APP_ID` + `PRIMUS_APP_SECRET` are configured.

## Run it

```bash
npm install
npm run dev        # http://localhost:5187 (Vite + /api mounted)
```

```bash
npm test           # 7 unit tests (username validation/rating helpers + API handler)
npm run build      # tsc --noEmit && vite build -> dist/
npm start          # tsx server/serve.ts: built dist + API on :5187 (override with PORT)
npm run preview    # Vite preview of dist on :5187
```

## How it works

- **Username input**: a leading `@` is stripped, then the name must match `^[A-Za-z0-9_-]{2,30}$`. Invalid names return `400 invalid_username` without contacting the attestor. Default handle: `thibault`; quick picks: `thibault`, `DrNykterstein`, `penguingim1`, `EricRosen`.
- **Upstream request**: `GET https://lichess.org/api/user/<username>` (JSON).
- **Cache**: attested cards are cached per username (case-insensitive key) for 5 minutes. **Fresh card** / `?fresh=1` re-attests with a new timestamp and signature.
- **Derived values** (`server/api.ts` + `src/App.tsx`):
  - rating rows for Bullet, Blitz, Rapid and Classical;
  - the peak format (highest rating, crowned in the UI and shown as a chip);
  - account age in days from `createdAt`;
  - bar width from a 600–3000 rating scale (clamped to 0–100%).
- **Card layout**: avatar initial, handle + member-since line, peak chip, four rating bars, stat tiles for total games / account age / last seen, and the proof panel (attestor, attested-at time, source, snapshot time, mode) with a collapsible decoded signed-field view.
- **Errors**: `400 invalid_username`, `404 player_not_found` (Lichess 404 surfaced as `upstream_not_found`), `502` with the attestor error code for other failures, `405` for non-GET, `404 not_found` for unknown endpoints.

## Primus zkTLS

| Endpoint | Purpose |
| --- | --- |
| `GET /api/primus/status` | Attestor scope, configured mode, strict flag, PADO addresses, fallback reason. |
| `GET /api/primus/player?user=<name>&fresh=1` | Attested Lichess rating card (`user` defaults to `thibault`). |

**Signed fields** (JSONPath resolves against the Lichess user object): `id` ← `$.id`, `bullet` ← `$.perfs.bullet.rating`, `blitz` ← `$.perfs.blitz.rating`, `rapid` ← `$.perfs.rapid.rating`, `classical` ← `$.perfs.classical.rating`, `games` ← `$.count.all`, `createdAt` ← `$.createdAt`, `seenAt` ← `$.seenAt`. Condition: `blitz > 0`. `additionParams`: `{ app: "gambit", purpose: "lichess-rating-card" }`.

**Response shape**: `{ ok, player: { id, bullet, blitz, rapid, classical, games, createdAt, seenAt }, derived: { rows: [{ id, label, rating }], peak, accountAgeDays }, attestation, verification, mode, modeLabel, attestorAddress, fallbackReason, cachedAt }`.

### Attestor modes

| Mode | When | Signer |
| --- | --- | --- |
| `local` | Default — no Primus credentials | Deterministic demo key derived from `keccak256("primus-local-demo-attestor:v1:gambit")`; performs the real HTTPS fetch, JSONPath extraction and verification. |
| `primus-network` | `PRIMUS_APP_ID` + `PRIMUS_APP_SECRET` set | Real `@primuslabs/zktls-core-sdk`; signed by the PADO attestor address. |

Environment variables read by `createPrimusServiceFromEnv("gambit")`:

| Variable | Meaning |
| --- | --- |
| `PRIMUS_APP_ID`, `PRIMUS_APP_SECRET` | Primus Network credentials; both required for network mode. |
| `PRIMUS_STRICT=1` | Disable fallback to the local attestor (network errors become HTTP 502). |
| `PRIMUS_ALGO_MODE` | `wasm` (default), `native` or `auto` for the SDK prover. |
| `PRIMUS_TIMEOUT_MS` | Attestation timeout in milliseconds (SDK default otherwise). |
| `PRIMUS_LOCAL_PRIVATE_KEY` | Optional EVM key for the local demo attestor (hex, with or without `0x`). |

Both modes use the same verification path (`verification.valid`, `signer`, `signerKind`); the top pill and proof panel label the signer as **Local demo attestor** or **Primus Network**.

## Project layout

```
server/
  primus.ts      Primus-format core: local + network attestors, ECDSA signing, verification
  api.ts         /api/primus/* handler (Lichess attestation, validation, rating helpers, cache)
  serve.ts       production server: dist/ + API on PORT (default 5187)
src/
  lib/primus.ts  typed client for /api/primus/status and /api/primus/player, quick picks
  App.tsx        search form, rating bars, stat tiles, proof panel
  styles.css     ink-black / warm gold aesthetic
tests/
  api.test.ts    username/rating helper tests + handler tests against a loopback Lichess fixture
```

Profile source: [Lichess public API](https://lichess.org/api) (no key required). No client-side persistence.
