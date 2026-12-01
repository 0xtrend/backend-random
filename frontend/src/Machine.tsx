import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/**
 * Real 3D lottery machine (three.js): glass globe, glossy wallet balls mixed by an air jet,
 * chrome ring, pedestal and a glass chute. Every few seconds one ball rides the chute out
 * and lands in the tray.
 */
const COLORS = ["#ff4f7b", "#ffc21a", "#2fd47f", "#3b9cff", "#9a6bff", "#ff8a2a", "#f5f5fa", "#22d3ee"];
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-3)}`;

function ballTexture(color: string, label: string) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = color; g.fillRect(0, 0, 512, 256);
  g.fillStyle = "#ffffff";
  g.beginPath(); g.ellipse(384, 128, 118, 96, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = "#1b1440"; g.font = "800 40px ui-monospace, Consolas, monospace";
  g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(label, 384, 130);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export default function Machine({ wallets, size = 460 }: { wallets: string[]; size?: number }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = ref.current!;
    const W = host.clientWidth || size, H = W * 1.05;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(W, H);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 50);
    camera.position.set(0.2, 1.4, 7.6);
    camera.lookAt(0.35, 0.55, 0);

    scene.add(new THREE.AmbientLight(0x8877ff, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(-3, 5, 4); scene.add(key);
    const rim = new THREE.PointLight(0xa78bff, 30, 12); rim.position.set(2.5, 1, -2); scene.add(rim);
    const glow = new THREE.PointLight(0xffc21a, 6, 4); glow.position.set(0, -1.3, 1.2); scene.add(glow);

    const R = 1.15;
    const GC = new THREE.Vector3(0, 0.75, 0);
    const machine = new THREE.Group(); scene.add(machine);

    // glass globe
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xd8d4ff, roughness: 0.04, transmission: 1, thickness: 0.05, ior: 1.25, transparent: true, clearcoat: 1, envMapIntensity: 1.4 });
    const globe = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), glass);
    globe.position.copy(GC); globe.renderOrder = 2; machine.add(globe);

    // chrome ring + cage arcs
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe9e6ff, metalness: 1, roughness: 0.15 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R * 1.02, 0.035, 16, 96), chrome);
    ring.rotation.x = Math.PI / 2; ring.position.copy(GC).add(new THREE.Vector3(0, -0.15, 0)); machine.add(ring);
    for (let i = 0; i < 3; i++) {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(R * 0.995, 0.012, 8, 96, Math.PI), chrome);
      arc.position.copy(GC); arc.rotation.set(Math.PI, (i * Math.PI) / 3, 0); machine.add(arc);
    }

    // pedestal
    const dark = new THREE.MeshStandardMaterial({ color: 0x2b2470, metalness: 0.7, roughness: 0.3 });
    const neck = new THREE.Mesh(new THREE.LatheGeometry([
      new THREE.Vector2(0.42, 0), new THREE.Vector2(0.18, 0.12), new THREE.Vector2(0.14, 0.55), new THREE.Vector2(0.32, 0.72), new THREE.Vector2(0.0, 0.74),
    ], 48), dark);
    neck.position.set(0, -0.74, 0); machine.add(neck);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.32, 0.12, 48), chrome);
    cup.position.set(0, GC.y - R + 0.02, 0); machine.add(cup);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.14, 64), dark);
    base.position.set(0, -0.82, 0); machine.add(base);
    const baseRim = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.025, 12, 96), new THREE.MeshStandardMaterial({ color: 0xffc21a, metalness: 1, roughness: 0.25, emissive: 0x553300 }));
    baseRim.rotation.x = Math.PI / 2; baseRim.position.set(0, -0.75, 0); machine.add(baseRim);

    // chute
    const tray = new THREE.Vector3(1.6, -0.6, 0.6);
    const path = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, GC.y + R * 0.85, 0), new THREE.Vector3(0.05, GC.y + R + 0.22, 0), new THREE.Vector3(0.5, GC.y + R + 0.48, 0),
      new THREE.Vector3(1.35, GC.y + R + 0.36, 0.15), new THREE.Vector3(1.75, GC.y, 0.35), new THREE.Vector3(1.68, -0.3, 0.5), tray,
    ]);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(path, 160, 0.19, 24, false), new THREE.MeshPhysicalMaterial({ color: 0xd8d4ff, roughness: 0.05, transmission: 1, thickness: 0.03, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    tube.renderOrder = 3; machine.add(tube);
    for (const t of [0.12, 0.45, 0.8]) {
      const p = path.getPointAt(t), d = path.getTangentAt(t);
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.02, 8, 32), chrome);
      band.position.copy(p); band.lookAt(p.clone().add(d)); machine.add(band);
    }
    const trayMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.66, 0.06, 48), dark);
    trayMesh.position.set(tray.x - 0.3, -0.79, tray.z); machine.add(trayMesh);
    const trayRim = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.025, 12, 64), chrome);
    trayRim.rotation.x = Math.PI / 2; trayRim.position.set(tray.x - 0.3, -0.75, tray.z); machine.add(trayRim);

    // floor glow
    const fc = document.createElement("canvas"); fc.width = fc.height = 128;
    const fg = fc.getContext("2d")!; const grd = fg.createRadialGradient(64, 64, 4, 64, 64, 64);
    grd.addColorStop(0, "rgba(90,70,200,0.5)"); grd.addColorStop(0.7, "rgba(40,30,110,0.08)"); grd.addColorStop(1, "rgba(0,0,0,0)"); fg.fillStyle = grd; fg.fillRect(0, 0, 128, 128);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(fc), transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.9; scene.add(floor);

    // balls
    const r = 0.19;
    const geo = new THREE.SphereGeometry(r, 32, 24);
    let wi = 0;
    const nextWallet = () => (wallets.length ? wallets[wi++ % wallets.length] : "0x0000000");
    type Ball = { mesh: THREE.Mesh; v: THREE.Vector3 };
    const makeBall = (): Ball => {
      const color = COLORS[Math.floor(Math.random() * COLORS.length)];
      const mat = new THREE.MeshPhysicalMaterial({ map: ballTexture(color, short(nextWallet())), roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(GC).add(new THREE.Vector3((Math.random() - 0.5) * 1.2, -0.4 + Math.random() * 0.5, (Math.random() - 0.5) * 1.2));
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, 0);
      machine.add(mesh);
      return { mesh, v: new THREE.Vector3() };
    };
    const balls: Ball[] = Array.from({ length: 40 }, makeBall);
    const drawn: THREE.Mesh[] = [];
    let riding: { mesh: THREE.Mesh; t: number } | null = null;
    let nextDraw = 2.5;

    const inner = R - r - 0.02;
    const tmp = new THREE.Vector3();
    const clock = new THREE.Clock();
    let raf = 0;

    const step = (dt: number) => {
      for (const b of balls) {
        const p = b.mesh.position;
        b.v.y -= 5.5 * dt;
        const rel = tmp.copy(p).sub(GC);
        if (rel.y < -0.35 && Math.random() < 0.18) { b.v.y += 2.2 + Math.random() * 3.2; b.v.x += (Math.random() - 0.5) * 2.4; b.v.z += (Math.random() - 0.5) * 2.4; }
        b.v.multiplyScalar(0.992);
        p.addScaledVector(b.v, dt);
        const d = rel.copy(p).sub(GC).length();
        if (d > inner) {
          const n = rel.normalize();
          p.copy(GC).addScaledVector(n, inner);
          const vn = b.v.dot(n);
          if (vn > 0) b.v.addScaledVector(n, -1.6 * vn);
        }
        b.mesh.rotation.x += b.v.z * dt * 3;
        b.mesh.rotation.z -= b.v.x * dt * 3;
      }
      for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i], b = balls[j];
        tmp.copy(b.mesh.position).sub(a.mesh.position);
        const d = tmp.length();
        if (d > 0 && d < 2 * r) {
          tmp.divideScalar(d);
          const push = (2 * r - d) / 2;
          a.mesh.position.addScaledVector(tmp, -push); b.mesh.position.addScaledVector(tmp, push);
          const rv = tmp.dot(b.v) - tmp.dot(a.v);
          if (rv < 0) { a.v.addScaledVector(tmp, rv * 0.9); b.v.addScaledVector(tmp, -rv * 0.9); }
        }
      }

      nextDraw -= dt;
      if (!riding && nextDraw <= 0) {
        const i = Math.floor(Math.random() * balls.length);
        riding = { mesh: balls[i].mesh, t: 0 };
        balls[i] = makeBall();
      }
      if (riding) {
        riding.t += dt / 2.2;
        const k = Math.min(1, riding.t);
        riding.mesh.position.copy(path.getPointAt(k * k * (3 - 2 * k)));
        riding.mesh.rotation.z -= dt * 8;
        if (k >= 1) {
          drawn.unshift(riding.mesh); riding = null; nextDraw = 3;
          while (drawn.length > 3) { const m = drawn.pop()!; machine.remove(m); const mm = m.material as THREE.MeshPhysicalMaterial; mm.map?.dispose(); mm.dispose(); }
        }
      }
      drawn.forEach((m, i) => {
        const target = new THREE.Vector3(tray.x - 0.3 + (0.36 - i * 0.36), -0.6, tray.z + 0.05);
        m.position.lerp(target, Math.min(1, dt * 6));
        m.rotation.set(0, -Math.PI / 2, 0); // label faces the camera
      });
    };

    const frame = () => {
      const dt = Math.min(clock.getDelta(), 1 / 30);
      step(dt);
      machine.rotation.y = Math.sin(clock.elapsedTime * 0.25) * 0.1;
      renderer.render(scene, camera);
      raf = requestAnimationFrame(frame);
    };
    frame();

    return () => {
      cancelAnimationFrame(raf);
      scene.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); const m = o.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose(); } });
      renderer.dispose(); pmrem.dispose();
      host.removeChild(renderer.domElement);
    };
  }, [wallets, size]);

  return <div ref={ref} className="machine3d" style={{ width: size, maxWidth: "100%", aspectRatio: "1 / 1.05" }} aria-label="3D lottery machine with wallet balls" />;
}
