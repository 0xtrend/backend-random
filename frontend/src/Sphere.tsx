import { useEffect, useRef } from "react";

/** Rotating particle sphere with orbiting glow nodes. Pure canvas, no deps. */
export default function Sphere({ size = 340 }: { size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    const R = size * 0.42;
    const N = 1400;
    // Fibonacci sphere
    const pts: [number, number, number][] = [];
    const g = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      pts.push([Math.cos(g * i) * r, y, Math.sin(g * i) * r]);
    }
    const nodes = [
      { color: "94,224,176", speed: 0.6, tilt: 0.4, phase: 0 },
      { color: "120,110,255", speed: -0.45, tilt: -0.9, phase: 2 },
      { color: "200,60,255", speed: 0.35, tilt: 1.3, phase: 4 },
    ];

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const start = performance.now();

    const draw = (now: number) => {
      const t = reduce ? 0 : (now - start) / 1000;
      const c = size / 2;
      ctx.clearRect(0, 0, size, size);

      const a = t * 0.25, b = 0.35;
      const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);

      // particles
      for (const [x, y, z] of pts) {
        const x1 = x * ca - z * sa, z1 = x * sa + z * ca;
        const y2 = y * cb - z1 * sb, z2 = y * sb + z1 * cb;
        const depth = (z2 + 1) / 2; // 0 back .. 1 front
        ctx.fillStyle = `rgba(210,235,230,${0.12 + depth * 0.7})`;
        const s = 0.6 + depth * 0.9;
        ctx.fillRect(c + x1 * R, c + y2 * R, s, s);
      }

      // core glow
      const pulse = 0.85 + Math.sin(t * 2) * 0.15;
      const core = ctx.createRadialGradient(c, c, 0, c, c, R * 0.45);
      core.addColorStop(0, `rgba(94,224,176,${0.35 * pulse})`);
      core.addColorStop(1, "rgba(94,224,176,0)");
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, size, size);

      // orbiting nodes + link to core
      for (const n of nodes) {
        const th = t * n.speed + n.phase;
        let x = Math.cos(th), y = 0, z = Math.sin(th);
        const ct = Math.cos(n.tilt), st = Math.sin(n.tilt);
        [y, z] = [y * ct - z * st, y * st + z * ct];
        const px = c + x * R * 0.95, py = c + y * R * 0.95;
        const alpha = 0.35 + ((z + 1) / 2) * 0.65;
        ctx.strokeStyle = `rgba(${n.color},${alpha * 0.35})`;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(px, py); ctx.stroke();
        const glow = ctx.createRadialGradient(px, py, 0, px, py, 14);
        glow.addColorStop(0, `rgba(${n.color},${alpha})`);
        glow.addColorStop(1, `rgba(${n.color},0)`);
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(px, py, 14, 0, Math.PI * 2); ctx.fill();
      }

      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return <canvas ref={ref} style={{ width: size, maxWidth: "100%", height: "auto", aspectRatio: "1", display: "block", margin: "0 auto" }} aria-hidden />;
}
