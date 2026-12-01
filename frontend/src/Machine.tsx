import { useEffect, useRef } from "react";

/**
 * Lottery machine: a glass globe of tumbling balls, one per wallet.
 * Pure canvas with fake 3D (perspective + depth sorting + shaded spheres). No deps.
 * Every few seconds a ball is "drawn" and drops into the tray below.
 */
const COLORS = ["#ff5c8a", "#ffc83d", "#4ad991", "#4aa8ff", "#a77bff", "#ff8a3d", "#f4f4f8"];

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-3)}`;

export default function Machine({ wallets, size = 420 }: { wallets: string[]; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const walletsRef = useRef(wallets);
  walletsRef.current = wallets;

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const W = size, H = size * 1.22;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    const cx = W / 2, cy = W * 0.54, R = W * 0.36; // globe
    const ballR = R * 0.13;
    type Ball = { x: number; y: number; z: number; vx: number; vy: number; vz: number; c: string; w: string };
    const make = (i: number): Ball => {
      const list = walletsRef.current;
      return {
        x: (Math.random() - 0.5) * R, y: Math.random() * R * 0.6, z: (Math.random() - 0.5) * R,
        vx: 0, vy: 0, vz: 0, c: COLORS[i % COLORS.length], w: list[i % Math.max(1, list.length)] ?? "",
      };
    };
    const balls: Ball[] = Array.from({ length: 34 }, (_, i) => make(i));
    const tray: { c: string; w: string; t: number }[] = [];
    let drawing: Ball | null = null, drawT = 0, next = 2.5, last = performance.now(), raf = 0, t = 0;

    const sphere = (x: number, y: number, r: number, c: string, alpha = 1) => {
      const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
      g.addColorStop(0, "#ffffff"); g.addColorStop(0.25, c); g.addColorStop(1, shade(c));
      ctx.globalAlpha = alpha; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
      ctx.clearRect(0, 0, W, H);

      // stand
      ctx.fillStyle = "#1a1640";
      ctx.beginPath(); ctx.ellipse(cx, H - 22, W * 0.3, 14, 0, 0, Math.PI * 2); ctx.fill();
      const sg = ctx.createLinearGradient(cx - 40, 0, cx + 40, 0);
      sg.addColorStop(0, "#2a2560"); sg.addColorStop(0.5, "#6a63c8"); sg.addColorStop(1, "#2a2560");
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.moveTo(cx - 26, cy + R * 0.95); ctx.lineTo(cx + 26, cy + R * 0.95); ctx.lineTo(cx + 60, H - 26); ctx.lineTo(cx - 60, H - 26); ctx.closePath(); ctx.fill();

      // back of globe
      const bg = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
      bg.addColorStop(0, "rgba(120,110,255,0.10)"); bg.addColorStop(1, "rgba(120,110,255,0.28)");
      ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

      // physics: air jet from the bottom, gravity, bounce inside sphere
      const inner = R - ballR;
      for (const b of balls) {
        // tumble: random kicks, then hold speed steady so balls fill the whole globe
        b.vx += (Math.random() - 0.5) * 2400 * dt; b.vy += (Math.random() - 0.5) * 2400 * dt + 120 * dt; b.vz += (Math.random() - 0.5) * 2400 * dt;
        const sp = Math.hypot(b.vx, b.vy, b.vz) || 1, target = R * 1.6;
        b.vx *= target / sp; b.vy *= target / sp; b.vz *= target / sp;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        const d = Math.hypot(b.x, b.y, b.z);
        if (d > inner) {
          const nx = b.x / d, ny = b.y / d, nz = b.z / d;
          b.x = nx * inner; b.y = ny * inner; b.z = nz * inner;
          const dot = b.vx * nx + b.vy * ny + b.vz * nz;
          if (dot > 0) { b.vx -= 1.7 * dot * nx; b.vy -= 1.7 * dot * ny; b.vz -= 1.7 * dot * nz; }
        }
      }

      // balls, back to front
      const sorted = [...balls].sort((a, b) => a.z - b.z);
      for (const b of sorted) {
        const p = 1 / (1 - b.z / (R * 4));
        const x = cx + b.x * p, y = cy + b.y * p, r = ballR * p;
        sphere(x, y, r, b.c, 0.55 + 0.45 * ((b.z / inner + 1) / 2));
        if (b.z > inner * 0.35 && b.w) {
          ctx.fillStyle = "rgba(20,16,50,0.85)"; ctx.font = `600 ${Math.round(r * 0.5)}px ui-monospace, monospace`;
          ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(short(b.w), x, y + 1);
        }
      }

      // front glass, rim
      const fg = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.45, 2, cx, cy, R);
      fg.addColorStop(0, "rgba(255,255,255,0.35)"); fg.addColorStop(0.18, "rgba(255,255,255,0.04)"); fg.addColorStop(1, "rgba(255,255,255,0.10)");
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(200,195,255,0.55)"; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = "rgba(200,195,255,0.35)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(cx, cy + R * 0.1, R * 1.04, R * 0.16, 0, 0, Math.PI * 2); ctx.stroke();

      // draw a ball every few seconds: it rises out of the top, then lands in the tray
      next -= dt;
      if (!drawing && next <= 0 && walletsRef.current.length) {
        const i = Math.floor(Math.random() * balls.length);
        drawing = balls[i]; drawT = 0;
        balls[i] = make(Math.floor(Math.random() * 1000));
      }
      if (drawing) {
        drawT += dt;
        const k = Math.min(1, drawT / 1.4);
        const x = cx + Math.sin(k * Math.PI) * R * 0.15, y = cy - R - ballR * 2 * Math.sin(k * Math.PI * 0.5);
        sphere(x, y, ballR * 1.5, drawing.c);
        ctx.fillStyle = "rgba(20,16,50,0.9)"; ctx.font = `700 ${Math.round(ballR * 0.6)}px ui-monospace, monospace`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(short(drawing.w), x, y + 1);
        if (k >= 1) { tray.unshift({ c: drawing.c, w: drawing.w, t }); tray.length = Math.min(tray.length, 3); drawing = null; next = 3.5; }
      }

      // tray
      tray.forEach((b, i) => {
        const x = cx + (i - 1) * ballR * 3.2, y = H - 48;
        sphere(x, y, ballR * 1.25, b.c, Math.min(1, (t - b.t) * 3));
        ctx.fillStyle = "rgba(20,16,50,0.9)"; ctx.font = `700 ${Math.round(ballR * 0.5)}px ui-monospace, monospace`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(short(b.w), x, y + 1);
      });

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return <canvas ref={ref} style={{ width: size, maxWidth: "100%", aspectRatio: "1 / 1.22", height: "auto" }} aria-label="Lottery machine with wallet balls" />;
}

function shade(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(v * 0.45);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
