import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatEther } from "viem";
import Machine from "./Machine";
import Logo from "./Logo";
import Background from "./Background";
import Flywheel from "./Flywheel";
import { load, ago, type Data, type Activity, TREASURY, POOL_ID, HOOK, EXPLORER, PRIZE_POOL, FEE_SPLITTER } from "./data";

const num = (v?: bigint, dp = 2) =>
  v === undefined ? "—" : Number(formatEther(v)).toLocaleString(undefined, { maximumFractionDigits: dp });
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Fade-up when scrolled into view. */
function Reveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => e.isIntersecting && (setOn(true), io.disconnect()), { threshold: 0.15 });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className={`reveal ${on ? "in" : ""}`} style={{ transitionDelay: `${delay}ms` }}>{children}</div>;
}

function Stat({ label, value, unit, hint }: { label: string; value: string; unit?: string; hint?: string }) {
  return (
    <div className="card">
      <div className="caps">{label}</div>
      <div className="value">{value}{unit && <span className="unit">{unit}</span>}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

function Feed({ items, head, empty }: { items: Activity[]; head: bigint; empty: string }) {
  if (!items.length) return <p className="empty">{empty}</p>;
  return (
    <ul className="feed">
      {items.map((a) => (
        <li key={a.tx + a.kind}>
          <span className="pulse" />
          <span className="kind">{a.kind}</span>
          {a.amount !== undefined && <span className="amt">{num(a.amount, 4)} HYPE</span>}
          <a href={`${EXPLORER}/tx/${a.tx}`} target="_blank" rel="noreferrer"><code>{short(a.tx)}</code></a>
          <span className="time">{ago(head, a.block)}</span>
        </li>
      ))}
    </ul>
  );
}

const X_URL = import.meta.env.VITE_X_URL || "https://x.com/";
const GITHUB_URL = import.meta.env.VITE_GITHUB_URL || "https://github.com/";

function Socials() {
  return (
    <div className="socials">
      <a className="icon-btn" href={X_URL} target="_blank" rel="noreferrer" aria-label="X (Twitter)">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" /></svg>
      </a>
      <a className="icon-btn" href={GITHUB_URL} target="_blank" rel="noreferrer" aria-label="GitHub">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-2c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.18 1.84 1.18 3.1 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.68.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" /></svg>
      </a>
    </div>
  );
}

const STEPS = [
  { n: "I", t: "Trade", d: "Every buy and sell of the token on Montra pays a creator fee." },
  { n: "II", t: "Collect", d: "Fees are claimed straight into the protocol-owned treasury. No deposits, no shares." },
  { n: "III", t: "Liquidity", d: "Half builds a treasury-owned LP position in the token’s Montra pool." },
  { n: "IV", t: "Draw every 15 min", d: "Half funds the prize pot. Every 15 minutes three holders win 50%, 30% and 20%." },
];

// Shown in the machine until real holder balances are wired in after launch.
const DEMO_WALLETS = Array.from({ length: 40 }, (_, i) => "0x" + ((i + 7) * 2654435761 % 4294967296).toString(16).padStart(8, "0") + "c0ffee" + (i * 977 % 4096).toString(16).padStart(3, "0"));

const RULES = [
  { t: "Weight", d: "Your time-weighted average balance over the 15-minute round, capped at 3.00% of supply. Bigger, longer holds get better odds." },
  { t: "Everyone counts", d: "Any wallet with a positive average in the round is in. Exact balances, so small holders never round to zero." },
  { t: "3.10% rule", d: "Go above 3.10% of supply at any point in the round and that wallet sits out that draw." },
  { t: "Verifiable", d: "Randomness is the first public drand value after the round closes. Nobody knows it early, and anyone can re-run the draw." },
];

export default function App() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const run = () => load().then((x) => { setD(x); setErr(null); }).catch((e) => setErr(e.shortMessage || e.message));
    run();
    const id = setInterval(run, 12_000);
    return () => clearInterval(id);
  }, []);

  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const left = Math.ceil((15 * 60_000 - (now % (15 * 60_000))) / 1000);
  const countdown = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;

  const t = d?.treasury;
  const pct = t?.daily ? Math.min(100, Number((t.spent * 10_000n) / t.daily) / 100) : 0;
  const live = !!d && !err;

  return (
    <>
      <Background />
      <main>
        <nav>
          <div className="brand"><Logo size={30} /> Treasury <span className={`dot ${t?.paused || err ? "off" : ""}`} /></div>
          <div className="links">
            <a href="#flywheel">Flywheel</a>
            <a href="#draw">Draw</a>
            <a href="#treasury">Treasury</a>
            <a href="#network">Network</a>
          </div>
          <div className="nav-right">
            <div className="caps block">{live ? <>Block {d.block.toLocaleString()}</> : "Connecting…"}</div>
            <Socials />
          </div>
        </nav>

        <section className="hero">
          <div className="hero-text">
            <div className="caps eyebrow">Holder draw every 15 minutes · Elysium</div>
            <h1><i>Hold.</i><b>Get drawn.</b></h1>
            <p>Every trade pays a fee. Half deepens our liquidity, half fills the prize pot.<br />Every 15 minutes three holders win it, picked by public randomness.</p>
            <div className="pills"><span className="pill gold">Draw every 15 min</span><span className="pill">50 / 30 / 20 payouts</span><span className="pill">Verifiable draw</span><span className="pill">No deposits</span><span className="pill">Every holder counts</span></div>
            <div className="cta">
              <a className="btn primary" href="#draw">See the draw <span>→</span></a>
              <a className="btn" href="#flywheel">How it works <span>→</span></a>
            </div>
          </div>
          <div className="hero-art">
            <div className="jackpot"><div className="caps">Next draw in</div><div className="cd">{countdown}</div><div className="caps">Prize fund · all time</div><div className="jv">{t ? num(t.received / 2n, 2) : "—"} <span>HYPE</span></div></div>
            <Machine wallets={DEMO_WALLETS} size={480} />
            <div className="caps demo">Demo wallets until the token launches</div>
          </div>
        </section>

        <Reveal>
          <div className="strip">
            <div><div className="caps">Network</div><div className="sv">Elysium <span className="unit">99901</span></div></div>
            <div><div className="caps">Fees held by Montra hook</div><div className="sv">{num(d?.network.hookHype)} <span className="unit">HYPE</span></div></div>
            <div><div className="caps">Montra txs · last {d?.network.windowMin ?? 15}m</div><div className="sv">{d ? d.network.txCount.toLocaleString() : "—"}</div></div>
            <div><div className="caps">Active pools · last {d?.network.windowMin ?? 15}m</div><div className="sv">{d ? d.network.poolCount : "—"}</div></div>
          </div>
        </Reveal>

        {err && <p className="warn">RPC error: {err}</p>}

        <section id="flywheel">
          <Reveal><div className="caps eyebrow">The flywheel</div><h2><i>Every trade</i> makes the market deeper.</h2></Reveal>
          <Reveal>
            <div className="fw-wrap">
              <Flywheel />
              <div className="fw-copy">
                <p>Most liquidity is rented. It arrives for emissions and leaves when they stop.</p>
                <p>This treasury <em>owns</em> its liquidity. It’s funded only by the token’s own trading fees, and every cycle feeds the next.</p>
                <div className="caps">Fees<span className="sep">∘</span>Treasury<span className="sep">∘</span>Deploy<span className="sep">∘</span>Reinvest</div>
              </div>
            </div>
          </Reveal>
          <div className="steps">
            {STEPS.map((s, i) => (
              <Reveal key={s.n} delay={i * 90}>
                <div className="step">
                  <div className="roman">{s.n}</div>
                  <h3>{s.t}</h3>
                  <p>{s.d}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        <section id="draw">
          <Reveal><div className="caps eyebrow">Draw every 15 minutes</div><h2><i>Hold</i> through the round.</h2></Reveal>
          <Reveal>
            <div className="grid">
              <Stat label="In prize pool" value={d?.prize ? num(d.prize.available, 4) : "—"} unit="HYPE" hint="No cap: the whole pot goes out every round" />
              <Stat label="Paid to winners" value={d?.prize ? num(d.prize.paid, 4) : "—"} unit="HYPE" hint={d?.prize ? `${d.prize.rounds} rounds paid` : undefined} />
              <Stat label="Payout split" value="50 / 30 / 20" unit="%" hint="Only winners can ever receive it" />
            </div>
          </Reveal>
          <div className="steps">
            {RULES.map((r, i) => (
              <Reveal key={r.t} delay={i * 90}>
                <div className="step"><h3>{r.t}</h3><p>{r.d}</p></div>
              </Reveal>
            ))}
          </div>
          <Reveal>
            <h3 className="sub-h">Latest rounds</h3>
            {d?.prize?.recent.length ? (
              <div className="rounds">
                {d.prize.recent.map((r) => (
                  <div className="card round" key={r.tx}>
                    <div className="caps">{new Date(Number(r.roundId) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · pot {num(r.pot, 4)} HYPE</div>
                    {r.winners.map((w, i) => (
                      <div className="win" key={w}><span className="place">#{i + 1}</span><a href={`${EXPLORER}/address/${w}`} target="_blank" rel="noreferrer"><code>{short(w)}</code></a><span>{num(r.amounts[i], 4)} HYPE</span></div>
                    ))}
                    <a className="hint" href={`${EXPLORER}/tx/${r.tx}`} target="_blank" rel="noreferrer">Payout transaction →</a>
                  </div>
                ))}
              </div>
            ) : (
              <div className="card pending">
                <p>No rounds paid yet. Each round's winners and payout transaction appear here, paid straight from the prize contract. Nobody, including the team, can withdraw from it.</p>
              </div>
            )}
          </Reveal>
        </section>

        <section id="treasury">
          <Reveal><div className="caps eyebrow">Treasury</div><h2><i>Owned</i> by the protocol.</h2></Reveal>
          {t ? (
            <Reveal>
              <div className="grid">
                <Stat label="Balance" value={num(t.hype, 4)} unit="HYPE" />
                <Stat label="Lifetime fees" value={num(t.received, 4)} unit="HYPE" />
                <Stat label="Tokens burned" value={num(t.burned)} />
                <div className="card">
                  <div className="caps">Deployed today</div>
                  <div className="value">{num(t.spent)}<span className="unit">/ {num(t.daily)} HYPE</span></div>
                  <div className="bar"><div style={{ width: `${pct}%` }} /></div>
                  <div className="hint">Max {num(t.perCall)} HYPE per action</div>
                </div>
              </div>
              <h3 className="sub-h">Treasury activity</h3>
              <Feed items={t.activity} head={d!.block} empty="No treasury activity in the last 15 minutes." />
            </Reveal>
          ) : (
            <Reveal>
              <div className="card pending">
                <div className="caps">Status</div>
                <p>The treasury contract isn’t deployed yet. Once it is, balance, lifetime fees, burns and daily limits appear here live.</p>
                <code>Set VITE_TREASURY_ADDRESS in frontend/.env</code>
              </div>
            </Reveal>
          )}

          {POOL_ID && d?.pool && (
            <Reveal>
              <h3 className="sub-h">Token pool</h3>
              <div className="grid">
                <Stat label="Unclaimed creator fees" value={num(d.pool.pending, 4)} hint="Claimed by the keeper into the treasury" />
                <Stat label="Current buy fee" value={(d.pool.feePips / 10_000).toFixed(2)} unit="%" />
              </div>
            </Reveal>
          )}
        </section>

        <section id="network">
          <Reveal><div className="caps eyebrow">Montra network</div><h2><i>Live</i> on Elysium.</h2></Reveal>
          <Reveal>
            <Feed items={d?.network.recent ?? []} head={d?.block ?? 0n} empty={d ? "No Montra activity in the last 15 minutes." : "Loading…"} />
          </Reveal>
        </section>

        <footer>
          <div className="caps">Contracts</div>
          <div className="addrs">
            <span>Treasury {TREASURY ? <a href={`${EXPLORER}/address/${TREASURY}`} target="_blank" rel="noreferrer"><code>{short(TREASURY)}</code></a> : <code>not deployed</code>}</span>
            <span>Fee splitter <a href={`${EXPLORER}/address/${FEE_SPLITTER}`} target="_blank" rel="noreferrer"><code>{short(FEE_SPLITTER)}</code></a></span>
            <span>Prize pool <a href={`${EXPLORER}/address/${PRIZE_POOL}`} target="_blank" rel="noreferrer"><code>{short(PRIZE_POOL)}</code></a></span>
            <span>Montra hook <a href={`${EXPLORER}/address/${HOOK}`} target="_blank" rel="noreferrer"><code>{short(HOOK)}</code></a></span>
          </div>
          <Socials />
          <div className="caps fine">Fees<span className="sep">∘</span>Liquidity<span className="sep">∘</span>Prizes</div>
        </footer>
      </main>
    </>
  );
}
