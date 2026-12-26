import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Calendar,
  Crown,
  Gamepad2,
  History,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import {
  ApiError,
  QUICK_PICKS,
  fetchPlayer,
  fetchPrimusStatus,
  type PlayerAttestation,
  type PrimusStatus,
} from "./lib/primus";

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

function barFraction(rating: number): number {
  return Math.min(1, Math.max(0, (rating - 600) / 2400));
}

function formatDate(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatAge(days: number): string {
  if (days <= 0) return "brand new";
  const years = Math.floor(days / 365);
  if (years >= 1) return `${years} yr${years > 1 ? "s" : ""} on Lichess`;
  return `${days} day${days === 1 ? "" : "s"} on Lichess`;
}

export default function App() {
  const [query, setQuery] = useState("thibault");
  const [activeUser, setActiveUser] = useState<string | null>("thibault");
  const [data, setData] = useState<PlayerAttestation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<PrimusStatus | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    fetchPrimusStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const load = useCallback(async (user: string, fresh: boolean) => {
    const ticket = ++requestId.current;
    setActiveUser(user);
    setLoading(true);
    setError(null);
    try {
      const next = await fetchPlayer(user, fresh);
      if (ticket === requestId.current) setData(next);
    } catch (err) {
      if (ticket === requestId.current) {
        setError(err instanceof ApiError ? err.message : "Could not reach the attestor.");
      }
    } finally {
      if (ticket === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load("thibault", false);
  }, [load]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = query.trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(cleaned)) {
      setError("Lichess usernames are 2–30 letters, digits, underscores or hyphens.");
      return;
    }
    void load(cleaned, false);
  }

  const attested = data?.verification?.valid === true;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Crown size={19} />
          </span>
          <div>
            <h1>Gambit</h1>
            <p>Verified Lichess rating cards</p>
          </div>
        </div>
        <span className="primus-pill" title={status?.fallbackReason ?? "Primus zkTLS"}>
          <ShieldCheck size={14} aria-hidden="true" />
          {status?.networkConfigured && !status.fallbackReason
            ? "Primus Network"
            : "Primus zkTLS · demo attestor"}
        </span>
      </header>

      <main className="main">
        <section className="hero">
          <p className="eyebrow">Primus zkTLS · chess identity</p>
          <h2>Your rating, sealed at the source.</h2>
          <p className="lede">
            Type any Lichess handle. Gambit&rsquo;s attestor fetches the public profile and signs
            the exact bullet, blitz, rapid and classical ratings it saw — so a rating card can
            be shared without trusting whoever made it.
          </p>

          <form className="search" onSubmit={onSubmit}>
            <label className="search-field">
              <Search size={17} aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Lichess username"
                aria-label="Lichess username"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={loading}>
              Attest card
            </button>
          </form>

          <div className="quick-picks">
            <span className="quick-label">Try:</span>
            {QUICK_PICKS.map((name) => (
              <button
                key={name}
                type="button"
                className={`quick-chip${activeUser?.toLowerCase() === name.toLowerCase() ? " is-active" : ""}`}
                onClick={() => {
                  setQuery(name);
                  void load(name, false);
                }}
              >
                {name}
              </button>
            ))}
          </div>
        </section>

        <section className="panel" aria-live="polite">
          {loading && !data && (
            <div className="state">
              <span className="spinner" aria-hidden="true" />
              <p>Fetching and attesting the profile…</p>
            </div>
          )}

          {error && (
            <div className="state state-error" role="alert">
              <p className="state-title">Could not attest that player</p>
              <p className="state-detail">{error}</p>
              <button
                type="button"
                className="btn"
                onClick={() => void load(activeUser ?? "thibault", true)}
              >
                Try again
              </button>
            </div>
          )}

          {data && !error && (
            <>
              <div className="card-top">
                <div className="who">
                  <span className="avatar" aria-hidden="true">
                    {data.player.id.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <div className="who-name">{data.player.id}</div>
                    <div className="who-sub">
                      lichess.org/@{data.player.id} · member since {formatDate(data.player.createdAt)}
                    </div>
                  </div>
                </div>
                <div className="card-actions">
                  <span className={`peak-chip${attested ? " is-valid" : ""}`}>
                    <Crown size={13} aria-hidden="true" />
                    Peak · {data.derived.peak.label} {data.derived.peak.rating}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void load(data.player.id, true)}
                    disabled={loading}
                  >
                    <RefreshCw size={14} className={loading ? "spin" : ""} aria-hidden="true" />
                    Fresh card
                  </button>
                </div>
              </div>

              <div className="ratings">
                {data.derived.rows.map((row) => {
                  const peak = row.id === data.derived.peak.id;
                  return (
                    <div key={row.id} className={`rating-row${peak ? " is-peak" : ""}`}>
                      <span className="rating-label">
                        {peak && <Crown size={13} aria-hidden="true" />}
                        {row.label}
                      </span>
                      <div className="rating-track" role="presentation">
                        <span
                          className="rating-fill"
                          style={{ width: `${(barFraction(row.rating) * 100).toFixed(1)}%` }}
                        />
                      </div>
                      <span className="rating-value">{row.rating}</span>
                    </div>
                  );
                })}
              </div>

              <div className="stat-row">
                <div className="stat">
                  <Gamepad2 size={16} aria-hidden="true" />
                  <span className="stat-label">Total games</span>
                  <span className="stat-value">{data.player.games.toLocaleString("en-US")}</span>
                </div>
                <div className="stat">
                  <History size={16} aria-hidden="true" />
                  <span className="stat-label">Account age</span>
                  <span className="stat-value">{formatAge(data.derived.accountAgeDays)}</span>
                </div>
                <div className="stat">
                  <Calendar size={16} aria-hidden="true" />
                  <span className="stat-label">Last seen</span>
                  <span className="stat-value">{formatDate(data.player.seenAt)}</span>
                </div>
              </div>

              <div className="proof">
                <div className="proof-head">
                  <span className={`seal${attested ? " is-valid" : ""}`}>
                    <ShieldCheck size={15} aria-hidden="true" />
                    {attested ? "Verified by Primus zkTLS" : "Verification failed"}
                  </span>
                  <span className="mode-tag" title={data.modeLabel}>
                    {data.mode === "primus-network" ? "Primus Network" : "Local demo attestor"}
                  </span>
                </div>
                <dl className="proof-grid">
                  <div>
                    <dt>Attestor</dt>
                    <dd title={data.attestorAddress}>{shortAddress(data.attestorAddress)}</dd>
                  </div>
                  <div>
                    <dt>Attested at</dt>
                    <dd>{new Date(data.attestation.timestamp).toLocaleTimeString()}</dd>
                  </div>
                  <div>
                    <dt>Source</dt>
                    <dd title={data.attestation.request.url}>lichess.org</dd>
                  </div>
                  <div>
                    <dt>Snapshot</dt>
                    <dd>{new Date(data.cachedAt).toLocaleTimeString()}</dd>
                  </div>
                </dl>
                <details className="proof-details">
                  <summary>Inspect the signed ratings</summary>
                  <pre>{JSON.stringify(JSON.parse(data.attestation.data), null, 2)}</pre>
                </details>
              </div>
            </>
          )}
        </section>

        <footer className="footnote">
          <span>
            Profiles fetched from Lichess&rsquo;s public API and sealed server-side by the Primus
            zkTLS attestor.
          </span>
          <span>
            Developer: <strong>Hasinur</strong> · X:{" "}
            <a href="https://x.com/hasinur1995" target="_blank" rel="noreferrer noopener">
              @hasinur1995
            </a>{" "}
            · GitHub:{" "}
            <a href="https://github.com/hrk1415" target="_blank" rel="noreferrer noopener">
              github.com/hrk1415
            </a>
          </span>
        </footer>
      </main>
    </div>
  );
}
