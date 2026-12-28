import { useEffect, useRef } from 'react';
import type { Garland as GarlandKind, Particles as ParticleKind } from '../game/bounties';
import { settings } from '../lib/settings';
import { rng } from '../lib/util';
import { sfx } from './sfx';

/* --------------------------------------------------------------------- d20 */

type V3 = [number, number, number];
const PHI = (1 + Math.sqrt(5)) / 2;
const VERTS: V3[] = (
  [
    [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
    [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
    [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
  ] as V3[]
).map((v) => unit(v));
const FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

function unit([x, y, z]: V3): V3 {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
type Quat = [number, number, number, number];
const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const axis = (v: V3, t: number): Quat => {
  const s = Math.sin(t / 2);
  const [x, y, z] = unit(v);
  return [x * s, y * s, z * s, Math.cos(t / 2)];
};
function rotate(q: Quat, v: V3): V3 {
  const u: V3 = [q[0], q[1], q[2]];
  const t = cross(u, v).map((x) => 2 * x) as V3;
  const c = cross(u, t);
  return [v[0] + q[3] * t[0] + c[0], v[1] + q[3] * t[1] + c[1], v[2] + q[3] * t[2] + c[2]];
}
const middle = (f: number[]): V3 => f.reduce<V3>((m, i) => [m[0] + VERTS[i][0] / 3, m[1] + VERTS[i][1] / 3, m[2] + VERTS[i][2] / 3], [0, 0, 0]);

/** Opposite faces add up to 21, like a real die. */
export const NUMBERS = (() => {
  const upper = [20, 8, 14, 2, 10, 18, 12, 16, 6, 4];
  const out = Array<number>(20).fill(0);
  const normals = FACES.map((f) => unit(middle(f)));
  upper.forEach((n, i) => {
    out[i] = n;
    out[normals.findIndex((m) => dot(m, normals[i]) < -0.99)] = 21 - n;
  });
  return out;
})();

/** The orientation that shows a face to the viewer with its number upright. */
function facing(face: number): Quat {
  const n = unit(middle(FACES[face]));
  const z: V3 = [0, 0, 1];
  const ax = cross(n, z);
  const flat = Math.hypot(...ax) < 1e-6 ? (n[2] > 0 ? ([0, 0, 0, 1] as Quat) : axis([1, 0, 0], Math.PI)) : axis(ax, Math.acos(Math.max(-1, Math.min(1, dot(n, z)))));
  const top = rotate(flat, VERTS[FACES[face][0]]);
  return qmul(axis(z, Math.PI / 2 - Math.atan2(top[1], top[0])), flat);
}

export const DICE: Record<string, { hue: [string, string]; ink: string; edge: string }> = {
  'dice-bone': { hue: ['#f3e7cb', '#8d7448'], ink: '#43290f', edge: '#5e4521' },
  'dice-ember': { hue: ['#ffb35a', '#7a1606'], ink: '#fff2cc', edge: '#ffdf8e' },
  'dice-moss': { hue: ['#b7d08b', '#2c4a22'], ink: '#fbffe8', edge: '#e0f0b4' },
  'dice-void': { hue: ['#6d55b8', '#0c0718'], ink: '#dccbff', edge: '#9a7cf0' },
  'dice-rose': { hue: ['#ffd9e2', '#b05374'], ink: '#4f1226', edge: '#fff0f4' },
  'dice-sapphire': { hue: ['#9ccaff', '#12357e'], ink: '#ffffff', edge: '#d5e9ff' },
};

/** A real 3D icosahedron on a plain canvas. `value` null lets it drift while waiting. */
export function D20({ value, skin = 'dice-bone', size = 240, onLand }: { value: number | null; skin?: string; size?: number; onLand?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const land = useRef(onLand);
  land.current = onLand;
  const pose = useRef<Quat>(facing(0));

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext('2d');
    if (!el || !g) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    el.width = el.height = size * dpr;
    const colours = DICE[skin] ?? DICE['dice-bone'];
    const R = size * 0.43;
    const light = unit([-0.45, 0.7, 0.75]);

    const draw = (q: Quat, lift = 0) => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2 - lift;
      g.fillStyle = `rgba(0,0,0,${0.42 - lift / 400})`;
      g.beginPath();
      g.ellipse(size / 2, size * 0.93, R * (0.72 - lift / 500), R * 0.13, 0, 0, Math.PI * 2);
      g.fill();
      const pts = VERTS.map((v) => rotate(q, v));
      const px = (v: V3) => [cx + v[0] * R * (1 + v[2] * 0.09), cy - v[1] * R * (1 + v[2] * 0.09)] as const;
      FACES.forEach((f, i) => {
        const m = rotate(q, middle(f));
        const n = unit(m);
        if (n[2] <= 0.02) return;
        const lit = Math.max(0, dot(n, light));
        const p = f.map((k) => px(pts[k]));
        g.beginPath();
        g.moveTo(...p[0]);
        g.lineTo(...p[1]);
        g.lineTo(...p[2]);
        g.closePath();
        g.fillStyle = `color-mix(in srgb, ${colours.hue[0]} ${Math.round(12 + lit * 88)}%, ${colours.hue[1]})`;
        g.fill();
        g.lineWidth = 1.4;
        g.lineJoin = 'round';
        g.strokeStyle = colours.edge;
        g.globalAlpha = 0.55;
        g.stroke();
        g.globalAlpha = Math.min(1, n[2] * 1.5);
        // Lay the number onto the face using the face's own axes.
        const up = unit([pts[f[0]][0] - m[0], pts[f[0]][1] - m[1], pts[f[0]][2] - m[2]]);
        const right = cross(up, n);
        const c = px(m);
        g.save();
        g.transform(right[0], -right[1], -up[0], up[1], c[0], c[1]);
        g.fillStyle = colours.ink;
        g.font = `700 ${R * 0.36}px 'Grenze Gotisch Variable', serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const label = String(NUMBERS[i]);
        g.fillText(label, 0, R * 0.03);
        if (label === '6' || label === '9') g.fillRect(-R * 0.075, R * 0.17, R * 0.15, R * 0.022);
        g.restore();
        g.globalAlpha = 1;
      });
    };

    let raf = 0;
    if (value === null) {
      if (settings().motion === 'calm') {
        draw(pose.current);
        return;
      }
      let last = performance.now();
      const drift = (now: number) => {
        pose.current = qmul(axis([0.35, 1, 0.12], (now - last) * 0.00038), pose.current);
        last = now;
        draw(pose.current, Math.sin(now / 900) * 5 + 5);
        raf = requestAnimationFrame(drift);
      };
      raf = requestAnimationFrame(drift);
      return () => cancelAnimationFrame(raf);
    }

    const goal = facing(NUMBERS.indexOf(value));
    if (settings().motion === 'calm') {
      pose.current = goal;
      draw(goal);
      land.current?.();
      return;
    }
    sfx.die();
    const spin: V3 = unit([Math.random() - 0.5, 1, Math.random() * 0.6 - 0.3]);
    const turns = Math.PI * 2 * (4 + Math.random() * 2);
    const t0 = performance.now();
    const T = 1750;
    const roll = (now: number) => {
      const t = Math.min(1, (now - t0) / T);
      const left = (1 - t) ** 3;
      pose.current = qmul(goal, axis(spin, turns * left));
      draw(pose.current, Math.abs(Math.sin(t * Math.PI * 3.5)) * (1 - t) ** 1.6 * size * 0.12);
      if (t < 1) raf = requestAnimationFrame(roll);
      else land.current?.();
    };
    raf = requestAnimationFrame(roll);
    return () => cancelAnimationFrame(raf);
  }, [value, skin, size]);

  return <canvas ref={canvas} style={{ width: size, height: size }} role="img" aria-label={value ? `A twenty-sided die showing ${value}` : 'A twenty-sided die'} />;
}

/* --------------------------------------------------------------- particles */

interface Mote {
  x: number;
  y: number;
  z: number;
  a: number;
  s: number;
}

const COLOURS: Record<ParticleKind, string[]> = {
  snow: ['#ffffff', '#dcefff'],
  embers: ['#ff9a3d', '#ff5a1f', '#ffd36b'],
  hearts: ['#ff8fb1', '#e2446d', '#ffc1d3'],
  petals: ['#ffd3e4', '#fff0f6', '#f7b4cc'],
  leaves: ['#d8842a', '#b5512a', '#e0b13c', '#8c3f22'],
  fireflies: ['#eaff8a', '#ffe97a'],
  confetti: ['#f2c14e', '#8b5cc7', '#4fb0c6', '#e2586b', '#7dbb6a'],
  motes: ['#ffe1a6'],
};

function paint(g: CanvasRenderingContext2D, kind: ParticleKind, m: Mote, now: number, colour: string) {
  const r = 1.5 + m.z * 3.2;
  g.fillStyle = colour;
  g.save();
  g.translate(m.x, m.y);
  switch (kind) {
    case 'snow':
      g.globalAlpha = 0.3 + m.z * 0.6;
      g.beginPath();
      g.arc(0, 0, r * 0.8, 0, 7);
      g.fill();
      break;
    case 'embers':
    case 'fireflies':
    case 'motes':
      g.globalAlpha = (0.35 + m.z * 0.6) * (0.55 + 0.45 * Math.sin(now / 420 + m.a * 9));
      g.shadowColor = colour;
      g.shadowBlur = 9;
      g.beginPath();
      g.arc(0, 0, r * 0.55, 0, 7);
      g.fill();
      break;
    case 'hearts':
      g.globalAlpha = 0.35 + m.z * 0.45;
      g.rotate(Math.sin(now / 900 + m.a * 6) * 0.4);
      g.scale(r * 0.22, r * 0.22);
      g.beginPath();
      g.moveTo(0, 5);
      g.bezierCurveTo(-9, -1, -6, -8, -2.500, -8);
      g.quadraticCurveTo(0, -8, 0, -5);
      g.quadraticCurveTo(0, -8, 2.500, -8);
      g.bezierCurveTo(6, -8, 9, -1, 0, 5);
      g.fill();
      break;
    case 'confetti':
      g.globalAlpha = 0.75;
      g.rotate(now / 700 + m.a * 9);
      g.scale(1, Math.sin(now / 260 + m.a * 7));
      g.fillRect(-r * 0.8, -r * 0.45, r * 1.6, r * 0.9);
      break;
    default:
      g.globalAlpha = 0.5 + m.z * 0.4;
      g.rotate(now / 1300 + m.a * 6);
      g.scale(1, 0.45 + 0.55 * Math.abs(Math.sin(now / 700 + m.a * 5)));
      g.beginPath();
      g.ellipse(0, 0, r * 1.5, r * 0.75, 0, 0, 7);
      g.fill();
  }
  g.restore();
}

/** A light seasonal overlay. It stops while the page is hidden and never runs in calm mode. */
export function Particles({ kind, density = 1 }: { kind: ParticleKind; density?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext('2d');
    if (!el || !g) return;
    let w = 0;
    let h = 0;
    const fit = () => {
      w = el.width = innerWidth;
      h = el.height = innerHeight;
    };
    fit();
    const n = Math.round(Math.min(64, (w * h) / 21000) * density * (kind === 'snow' ? 1.3 : kind === 'embers' || kind === 'fireflies' ? 0.6 : 0.5));
    const motes: Mote[] = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, z: Math.random(), a: Math.random(), s: Math.random() }));
    const rising = kind === 'embers';
    const roaming = kind === 'fireflies' || kind === 'motes';
    const colours = COLOURS[kind];
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(50, now - last) / 16;
      last = now;
      g.clearRect(0, 0, w, h);
      motes.forEach((m, i) => {
        if (roaming) {
          m.x += Math.sin(now / 1900 + m.a * 20) * 0.35 * dt;
          m.y += Math.cos(now / 2300 + m.s * 20) * 0.3 * dt;
        } else {
          m.y += (rising ? -1 : 1) * (0.25 + m.z * 0.75) * dt;
          m.x += Math.sin(now / 1700 + m.a * 12) * 0.35 * dt;
        }
        if (m.y > h + 12 || m.y < -12) {
          m.y = m.y < 0 ? h + 12 : -12;
          m.x = Math.random() * w;
        }
        if (m.x > w + 12) m.x = -12;
        if (m.x < -12) m.x = w + 12;
        paint(g, kind, m, now, colours[i % colours.length]);
      });
      raf = requestAnimationFrame(frame);
    };
    const watch = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    watch();
    addEventListener('resize', fit);
    document.addEventListener('visibilitychange', watch);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', fit);
      document.removeEventListener('visibilitychange', watch);
    };
  }, [kind, density]);
  return <canvas ref={canvas} className="particles" aria-hidden="true" />;
}

/* ----------------------------------------------------------------- garland */

const SPAN = 150;

function ornament(kind: GarlandKind, i: number, x: number, y: number) {
  const c = COLOURS[kind === 'holly' ? 'snow' : kind === 'bats' ? 'embers' : kind === 'hearts' ? 'hearts' : kind === 'blossom' ? 'petals' : kind === 'leaves' ? 'leaves' : 'confetti'];
  switch (kind) {
    case 'holly':
      return i % 3 === 1 ? (
        <g transform={`translate(${x} ${y})`}>
          <path d="M0 0Q-5-7-13-5Q-9-2-13 2Q-6 4 0 0Q6 4 13 2Q9-2 13-5Q5-7 0 0Z" fill="#2f6b34" />
          <circle cx="-2" cy="1" r="2.600" fill="#d8302c" />
          <circle cx="2.600" cy="0" r="2.600" fill="#b8221f" />
        </g>
      ) : (
        <circle cx={x} cy={y + 5} r="3.200" fill={['#ffd76a', '#ff7a5c', '#8fd0ff'][i % 3]} style={{ filter: 'drop-shadow(0 0 5px currentColor)', color: '#ffd76a' }} />
      );
    case 'bats':
      return i % 2 ? (
        <path d="M0 0Q-7-8-18-6Q-13-3-13 2Q-8-1-4 5Q-1 2 0 6Q1 2 4 5Q8-1 13 2Q13-3 18-6Q7-8 0 0Z" fill="#1a0f22" stroke="#6d4a86" strokeWidth=".6" transform={`translate(${x} ${y + 6}) scale(.8)`} />
      ) : (
        <g transform={`translate(${x} ${y + 7})`}>
          <ellipse rx="7" ry="5.600" fill="#e8761c" />
          <path d="M0-5V-9" stroke="#5c7d33" strokeWidth="2" />
          <path d="M-4-1h2l-1-2zM2-1h2l-1-2zM-4 1.500Q0 5 4 1.500Z" fill="#ffe27a" />
        </g>
      );
    case 'hearts':
      return <path d="M0 6C-10-1-7-9-3-9Q0-9 0-5.500Q0-9 3-9C7-9 10-1 0 6Z" fill={c[i % c.length]} transform={`translate(${x} ${y + 6}) scale(.85)`} />;
    case 'blossom':
      return (
        <g transform={`translate(${x} ${y + 3})`}>
          {[0, 72, 144, 216, 288].map((a) => (
            <circle key={a} cx={Math.sin((a * Math.PI) / 180) * 4} cy={-Math.cos((a * Math.PI) / 180) * 4} r="3.300" fill={c[i % c.length]} />
          ))}
          <circle r="2.200" fill="#f0c02e" />
        </g>
      );
    case 'leaves':
      return <path d="M0-3Q7 0 6 9Q3 15 0 18Q-3 15-6 9Q-7 0 0-3ZM0-3V16" fill={c[i % c.length]} stroke="#5a2d12" strokeWidth=".7" transform={`translate(${x} ${y}) rotate(${(i % 3) * 22 - 22})`} />;
    case 'lanterns':
      return (
        <g transform={`translate(${x} ${y})`}>
          <path d="M0 0V4" stroke="#6b4a20" />
          <rect x="-6" y="4" width="12" height="15" rx="5" fill={['#ffcf6b', '#ff9d5c', '#ffe59a'][i % 3]} style={{ filter: 'drop-shadow(0 0 7px #ffc45c)' }} />
          <path d="M-5 4H5M-5 19H5" stroke="#7a4a16" strokeWidth="2" />
        </g>
      );
    default:
      return <path d="M-9 0H9L0 21Z" fill={c[i % c.length]} transform={`translate(${x} ${y - 1})`} />;
  }
}

export function Garland({ kind, high }: { kind: GarlandKind; high?: boolean }) {
  const spans = Math.ceil((typeof innerWidth === 'number' ? Math.max(innerWidth, 1280) : 1280) / SPAN);
  const r = rng(kind);
  return (
    <svg className={high ? 'garland high' : 'garland'} width={spans * SPAN} height="44" viewBox={`0 0 ${spans * SPAN} 44`} aria-hidden="true">
      {Array.from({ length: spans }, (_, s) => {
        const dip = 20 + r() * 7;
        return (
          <g key={s} transform={`translate(${s * SPAN} 0)`}>
            <path d={`M0 0Q${SPAN / 2} ${dip * 2} ${SPAN} 0`} fill="none" stroke={kind === 'holly' ? '#2c5a2e' : kind === 'bats' ? '#3a2646' : '#6b4a20'} strokeWidth={kind === 'holly' ? 5 : 2} />
            {[0.1, 0.24, 0.38, 0.5, 0.62, 0.76, 0.9].map((t, i) => (
              <g key={t}>{ornament(kind, i + s, SPAN * t, 4 * dip * t * (1 - t))}</g>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
