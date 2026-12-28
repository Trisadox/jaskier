import { type ReactNode, useId, useMemo } from 'react';
import type { Avatar as AvatarData, Banner } from '../lib/types';
import { rng } from '../lib/util';
import { Art, Crest } from './bits';

/* ------------------------------------------------------------------ frames */

const around = (n: number, fn: (i: number, angle: number) => ReactNode, offset = 0) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 360 + offset;
    return (
      <g key={i} transform={`rotate(${a} 50 50)`}>
        {fn(i, a)}
      </g>
    );
  });
const Ring = ({ c, w = 6, r = 44, ...rest }: { c: string; w?: number; r?: number; dash?: string; o?: number }) => (
  <circle cx="50" cy="50" r={r} fill="none" stroke={c} strokeWidth={w} strokeDasharray={rest.dash} opacity={rest.o} />
);
const leaf = (x: number, y: number, s: number, c: string, turn: number) => (
  <path d="M0 0C-4-3-4-9 0-13C4-9 4-3 0 0Z" fill={c} transform={`translate(${x} ${y}) rotate(${turn}) scale(${s})`} />
);
const heart = (c: string, s = 1) => <path d="M0 4C-7-1-5-7-2-7Q0-7 0-4.500Q0-7 2-7C5-7 7-1 0 4Z" fill={c} transform={`translate(50 6) scale(${s})`} />;

const FRAMES: Record<string, (id: string) => ReactNode> = {
  'frame-oak': () => (
    <>
      <Ring c="#3a200d" w={9} />
      <Ring c="#80522a" w={6} />
      <Ring c="#a87340" w={1.2} r={46} dash="14 5 7 9" />
      <Ring c="#5b3517" w={1} r={42.500} dash="9 6 18 4" />
    </>
  ),
  'frame-iron': () => (
    <>
      <Ring c="#20262b" w={9} />
      <Ring c="#79858f" w={6} />
      <Ring c="#b9c5ce" w={1} r={46.200} />
      {around(8, () => (
        <>
          <circle cx="50" cy="6" r="2.300" fill="#2c343a" />
          <circle cx="49.500" cy="5.500" r="1.500" fill="#d5dfe6" />
        </>
      ))}
    </>
  ),
  'frame-rope': () => (
    <>
      <Ring c="#5a3d1c" w={9} />
      <Ring c="#c99d5b" w={7} />
      {around(36, () => (
        <path d="M47 2.500Q50 6 53 9.500" stroke="#7b5526" strokeWidth="1.300" fill="none" />
      ))}
    </>
  ),
  'frame-ivy': () => (
    <>
      <Ring c="#2c4a25" w={5} />
      <Ring c="#5d7f3d" w={1.600} />
      {around(18, (i) => leaf(50, i % 2 ? 9 : 5, i % 3 ? 0.72 : 0.95, i % 2 ? '#4f8a3e' : '#7cb45a', i % 2 ? 142 : 38))}
    </>
  ),
  'frame-thorns': () => (
    <>
      <Ring c="#2b1a18" w={5} />
      <Ring c="#6d4038" w={2} dash="9 4" />
      {around(20, (i) => (
        <path d={i % 2 ? 'M48.500 5L52-3L52.500 6Z' : 'M47.500 8L50 15L52.500 8Z'} fill={i % 5 ? '#4a2b27' : '#9d2f2f'} />
      ))}
    </>
  ),
  'frame-moon': () => (
    <>
      <Ring c="#141a33" w={9} />
      <Ring c="#5e6fb1" w={0.900} r={48} />
      <Ring c="#5e6fb1" w={0.900} r={40} />
      {around(8, (i) => (
        <>
          <circle cx="50" cy="6" r="3.800" fill="#2a3259" />
          <path d={['M50 2.200A3.800 3.800 0 0 1 50 9.800A3.800 3.800 0 0 1 50 2.200', 'M50 2.200A3.800 3.800 0 0 1 50 9.800A5.500 5.500 0 0 0 50 2.200', 'M50 2.200A3.800 3.800 0 0 1 50 9.800Z', 'M50 2.200A3.800 3.800 0 0 1 50 9.800A5.500 5.500 0 0 1 50 2.200', 'M50 2.200A3.800 3.800 0 1 1 49.900 2.200Z', 'M50 2.200A3.800 3.800 0 0 0 50 9.800A5.500 5.500 0 0 0 50 2.200', 'M50 2.200A3.800 3.800 0 0 0 50 9.800Z', 'M50 2.200A3.800 3.800 0 0 0 50 9.800A5.500 5.500 0 0 1 50 2.200'][i]} fill="#f3efd8" />
        </>
      ))}
    </>
  ),
  'frame-runes': () => (
    <>
      <Ring c="#1b1526" w={11} />
      <Ring c="#8d6ad6" w={0.900} r={49} />
      <Ring c="#8d6ad6" w={0.900} r={39} />
      {around(16, (i) => (
        <text x="50" y="9" textAnchor="middle" fontSize="8" fill="#d7c2ff" fontFamily="serif">
          {'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊ'[i]}
        </text>
      ))}
    </>
  ),
  'frame-gold': (id) => (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff3b8" />
          <stop offset=".5" stopColor="#d49b2a" />
          <stop offset="1" stopColor="#7d5210" />
        </linearGradient>
      </defs>
      <Ring c="#5b3a08" w={9} />
      <Ring c={`url(#${id})`} w={6.500} />
      {around(12, (i) => (
        <path d={i % 3 ? 'M44 5Q50-2 56 5M50 3V-1' : 'M41 6Q50-9 59 6M50 2V-7M46 0Q50-4 54 0'} stroke={`url(#${id})`} strokeWidth="1.700" fill="none" strokeLinecap="round" />
      ))}
    </>
  ),
  'frame-ember': () => (
    <>
      <Ring c="#3b0d06" w={8} />
      <Ring c="#ff7a1c" w={4} />
      <Ring c="#ffd36b" w={1.300} r={42.500} />
      {around(22, (i) => (
        <path d={i % 2 ? 'M46.500 6C47 1 50 0 49.500-5C54-1 54 3 53 6Z' : 'M47.500 6C48 3 50 2 50-1C52 1 53 4 52.500 6Z'} fill={i % 3 ? '#ff8f2a' : '#ffc14d'} />
      ))}
    </>
  ),
  'frame-laurel': () => (
    <>
      <Ring c="#5b6670" w={3} />
      {around(30, (i, a) => (Math.abs(a - 180) < 16 ? null : leaf(50, i % 2 ? 8.500 : 5.500, 0.85, i % 2 ? '#c6d0da' : '#f4f8fb', a < 180 ? (i % 2 ? -140 : -48) : i % 2 ? 140 : 48)))}
      <circle cx="50" cy="94" r="3.600" fill="#e9eff4" stroke="#7a8590" />
    </>
  ),
  'frame-halo': () => (
    <>
      <Ring c="#e8f6fa" w={3.400} />
      <Ring c="#8fb6c1" w={1} r={41.500} />
      {around(36, (i) => (
        <path d={`M50 4V${i % 3 ? -2 : -9}`} stroke={i % 3 ? '#c6dfe6' : '#ffffff'} strokeWidth={i % 3 ? 0.900 : 1.700} strokeLinecap="round" />
      ))}
      {around(4, () => (
        <path d="M50-3L52.500 5L50 13L47.500 5Z" fill="#fff" stroke="#8fb6c1" strokeWidth=".6" />
      ))}
    </>
  ),
  'frame-frost': () => (
    <>
      <Ring c="#23465c" w={7} />
      <Ring c="#bfeaff" w={3} />
      {around(12, (i) => (
        <path d={i % 2 ? 'M50 6V-2M47.500 0L50 2.500L52.500 0' : 'M50 8V-8M46-5L50-1L54-5M46.500 0L50 3.500L53.500 0'} stroke="#e9faff" strokeWidth="1.500" fill="none" strokeLinecap="round" />
      ))}
    </>
  ),
  'frame-hearts': () => (
    <>
      <Ring c="#5e1b32" w={6} />
      <Ring c="#e58aa6" w={2} />
      {around(12, (i) => (i % 2 ? leaf(50, 9, 0.7, '#5a8f4c', 40) : heart(i % 4 ? '#ff9db8' : '#e2446d', 1.050)))}
    </>
  ),
  'frame-bloom': () => (
    <>
      <Ring c="#48702f" w={4} />
      {around(12, (i) =>
        i % 2 ? (
          <>
            {leaf(50, 8, 0.8, '#7fb757', 58)}
            {leaf(50, 8, 0.8, '#5f9b41', -58)}
          </>
        ) : (
          <g transform="translate(50 5)">
            {[0, 72, 144, 216, 288].map((a) => (
              <circle key={a} cx={Math.sin((a * Math.PI) / 180) * 3.200} cy={-Math.cos((a * Math.PI) / 180) * 3.200} r="2.700" fill={i % 4 ? '#ffd3e4' : '#fff3f8'} />
            ))}
            <circle r="1.900" fill="#f2c02e" />
          </g>
        ),
      )}
    </>
  ),
  'frame-sun': () => (
    <>
      <Ring c="#8a4b06" w={7} />
      <Ring c="#ffce45" w={4.400} />
      {around(24, (i) => (
        <path d={i % 2 ? 'M47.500 5L50-2L52.500 5Z' : 'M46.500 5Q49-4 50-10Q51-4 53.500 5Z'} fill={i % 2 ? '#ffdf7d' : '#f3a51f'} />
      ))}
    </>
  ),
  'frame-hallow': () => (
    <>
      <Ring c="#26142f" w={7} />
      <Ring c="#d9681d" w={1.500} r={47} />
      <Ring c="#d9681d" w={1.500} r={41} />
      {around(8, (i) =>
        i % 2 ? (
          <path d="M50 5Q46 0 41 3Q43 4 43 7Q46 5 48 8Q50 6 52 8Q54 5 57 7Q57 4 59 3Q54 0 50 5Z" fill="#7a4d94" />
        ) : (
          <g transform="translate(50 5)">
            <ellipse rx="6.200" ry="5" fill="#ef7d1f" />
            <path d="M0-5V-8" stroke="#5c7d33" strokeWidth="1.800" />
            <path d="M-3.500-1L-1.500-1L-2.500-3ZM1.500-1L3.500-1L2.500-3ZM-3.500 1.500Q0 4.500 3.500 1.500L2 1.800L1 .9L0 2L-1 .9L-2 1.800Z" fill="#ffe27a" />
          </g>
        ),
      )}
    </>
  ),
  'frame-harvest': () => (
    <>
      <Ring c="#6b4210" w={5} />
      <Ring c="#dda53a" w={1.800} />
      {around(12, (i) => (
        <g>
          {[0, 1, 2].map((k) => (
            <g key={k}>
              {leaf(50, 7 - k * 3.200, 0.42, i % 2 ? '#f0c662' : '#d99a2c', 48)}
              {leaf(50, 7 - k * 3.200, 0.42, i % 2 ? '#f0c662' : '#d99a2c', -48)}
            </g>
          ))}
        </g>
      ))}
    </>
  ),
};

export function Avatar({ avatar, frame, size = 48 }: { avatar?: AvatarData; frame?: string; size?: number }) {
  const id = useId();
  return (
    <span className="avatar" style={{ '--s': `${size}px` } as React.CSSProperties}>
      <span className="face">{avatar?.kind === 'image' ? <Art src={avatar.url} /> : avatar ? <Crest crest={avatar.crest} round /> : null}</span>
      <svg className="ring" viewBox="0 0 100 100" aria-hidden="true">
        {(FRAMES[frame ?? 'frame-oak'] ?? FRAMES['frame-oak'])(id)}
      </svg>
    </span>
  );
}

/* ------------------------------------------------------------------ scenes */

const W = 1200;
const H = 500;

function ridge(seed: string, base: number, rough: number, step = 24): string {
  const r = rng(seed);
  let pts: number[] = [base + (r() - 0.5) * rough, base + (r() - 0.5) * rough];
  let amp = rough;
  while (W / (pts.length - 1) > step) {
    amp *= 0.54;
    pts = pts.flatMap((y, i) => (i === pts.length - 1 ? [y] : [y, (y + pts[i + 1]) / 2 + (r() - 0.5) * amp]));
  }
  const dx = W / (pts.length - 1);
  return `M0 ${H}L${pts.map((y, i) => `${(i * dx).toFixed(0)} ${y.toFixed(0)}`).join('L')}L${W} ${H}Z`;
}

function dunes(seed: string, base: number, amp: number): string {
  const r = rng(seed);
  let d = `M0 ${H}V${base}`;
  for (let x = 0; x < W; ) {
    const w = 180 + r() * 240;
    d += `Q${x + w * 0.55} ${base - amp * (0.5 + r())} ${x + w} ${base + r() * 14}`;
    x += w;
  }
  return `${d}V${H}Z`;
}

function pines(seed: string, base: number, tall: number, gap: number): string {
  const r = rng(seed);
  let d = `M0 ${H}V${base}`;
  for (let x = -10; x < W + 20; x += gap * (0.6 + r() * 0.8)) {
    const h = tall * (0.55 + r() * 0.6);
    const w = h * 0.34;
    const y = base + (r() - 0.5) * 16;
    d += `L${x} ${y}`;
    for (let k = 1; k <= 4; k++) d += `L${(x + (w * k) / 4 - w * 0.12).toFixed(0)} ${(y - (h * (k - 0.35)) / 4).toFixed(0)}L${(x + (w * k) / 4.600).toFixed(0)} ${(y - (h * k) / 4).toFixed(0)}`;
    for (let k = 3; k >= 0; k--) d += `L${(x + w * 2 - (w * k) / 4 - w * 0.7).toFixed(0)} ${(y - (h * k) / 4).toFixed(0)}`;
  }
  return `${d}L${W} ${H}Z`;
}

function village(seed: string, base: number) {
  const r = rng(seed);
  const houses: ReactNode[] = [];
  const lights: ReactNode[] = [];
  for (let x = 330; x < 900; ) {
    const w = 38 + r() * 40;
    const h = 30 + r() * 34;
    const y = base + Math.sin(x / 130) * 16;
    const roof = 24 + r() * 26;
    houses.push(<path key={x} d={`M${x - 5} ${y - h}L${x + w / 2} ${y - h - roof}L${x + w + 5} ${y - h}V${y + 60}H${x - 5}ZM${x + w * 0.7} ${y - h - roof * 0.9}h8v26h-8z`} />);
    for (let k = 0; k < 3; k++) if (r() > 0.3) lights.push(<rect key={`${x}${k}`} x={x + 6 + k * (w / 3.400)} y={y - h + 9 + (k % 2) * 13} width="6" height="8" fill="#ffc65a" />);
    x += w + 3 + r() * 22;
  }
  return (
    <>
      <g fill="#150c0c">{houses}</g>
      {lights}
    </>
  );
}

const keep = (x: number, base: number, k: number, fill: string, lit = '#ffb84f') => (
  <g transform={`translate(${x} ${base}) scale(${k})`} fill={fill}>
    <path d="M-120 40V-60h12v-10h10v10h12v-10h10v10h12v-60l24-44 24 44v60h10v-14h10v14h16V-190l34-62 34 62v130h14v-12h10v12h12v-70l22-38 22 38v70h10V40Z" />
    <g fill={lit}>
      <rect x="2" y="-160" width="9" height="15" />
      <rect x="22" y="-120" width="8" height="13" />
      <rect x="-54" y="-98" width="7" height="12" />
      <rect x="104" y="-100" width="7" height="12" />
      <rect x="-90" y="-34" width="7" height="10" />
      <rect x="60" y="-32" width="7" height="10" />
    </g>
  </g>
);

interface SceneSpec {
  sky: string[];
  orb?: { x: number; y: number; r: number; c: string; glow: string };
  stars?: number;
  layers: ReactNode;
  over?: ReactNode;
}

const layer = (d: string, fill: string, o = 1) => <path d={d} fill={fill} opacity={o} />;
const mist = (y: number, c: string, o = 0.35) => <ellipse cx={W / 2} cy={y} rx={W * 0.7} ry="46" fill={c} opacity={o} filter="url(#mist)" />;

const SCENES: Record<string, SceneSpec> = {
  'scene-tavern': {
    sky: ['#1c1838', '#5b3358', '#c96a4a', '#f3b566'],
    orb: { x: 940, y: 170, r: 26, c: '#fff0cc', glow: '#ffcf8a' },
    stars: 60,
    layers: (
      <>
        {layer(ridge('ta', 270, 130), '#6b3b55')}
        {layer(ridge('tb', 330, 80), '#472a44')}
        {mist(350, '#f3a868', 0.25)}
        {layer(pines('tc', 392, 70, 26), '#261a2c')}
        {village('td', 420)}
        {layer(dunes('te', 440, 22), '#120a0c')}
      </>
    ),
  },
  'scene-dawn': {
    sky: ['#3a5a86', '#8fa9bd', '#f4cfa0', '#ffe9bf'],
    orb: { x: 610, y: 250, r: 54, c: '#fff6d8', glow: '#ffe3a0' },
    layers: (
      <>
        {layer(ridge('da', 250, 190), '#8a9db3')}
        {layer(ridge('db', 310, 150), '#667c97')}
        {mist(360, '#ffe9c8', 0.5)}
        {layer(ridge('dc', 380, 90), '#3f5673')}
        {layer(pines('dd', 440, 74, 30), '#1f3145')}
        {layer(dunes('de', 470, 16), '#132130')}
      </>
    ),
  },
  'scene-forest': {
    sky: ['#04100f', '#0b2522', '#174039'],
    orb: { x: 300, y: 120, r: 38, c: '#e8f7e6', glow: '#a9e2c4' },
    stars: 90,
    layers: (
      <>
        {layer(pines('fa', 380, 230, 44), '#12332d')}
        {mist(380, '#8fd8b8', 0.22)}
        {layer(pines('fb', 440, 280, 66), '#0a211e')}
        {layer(pines('fc', 500, 330, 104), '#04100f')}
      </>
    ),
    over: (
      <>
        {Array.from({ length: 22 }, (_, i) => {
          const r = rng(`fly${i}`);
          return <circle key={i} cx={r() * W} cy={260 + r() * 210} r={1.400 + r() * 1.800} fill="#e8ff9a" opacity={0.4 + r() * 0.6} />;
        })}
      </>
    ),
  },
  'scene-sea': {
    sky: ['#0d1b34', '#2b4a72', '#7fa3b8'],
    orb: { x: 760, y: 130, r: 46, c: '#f7fbff', glow: '#cfe6ff' },
    stars: 80,
    layers: (
      <>
        <rect y="310" width={W} height="190" fill="#24476a" />
        {Array.from({ length: 40 }, (_, i) => {
          const r = rng(`sea${i}`);
          const y = 316 + r() * 170;
          const near = (y - 310) / 180;
          return <rect key={i} x={760 + (r() - 0.5) * (90 + near * 560)} y={y} width={18 + near * 80} height={1.400 + near * 2.600} rx="1.500" fill="#dff0ff" opacity={0.2 + r() * 0.45} />;
        })}
        <g transform="translate(410 322)" fill="#0b1626">
          <path d="M-70-6H74L56 22H-48ZM-4-8V-120h5V-8ZM6-112Q62-70 52-16H6ZM-8-96Q-52-62-46-16H-8Z" />
        </g>
        {layer(ridge('se', 505, 60), '#081220')}
      </>
    ),
  },
  'scene-keep': {
    sky: ['#191327', '#47304e', '#a5586a', '#e59a72'],
    orb: { x: 260, y: 150, r: 34, c: '#ffe9d2', glow: '#ffb58a' },
    stars: 50,
    layers: (
      <>
        {layer(ridge('ka', 300, 170), '#5a3a59')}
        {layer(ridge('kb', 370, 100), '#3a2741')}
        {keep(790, 384, 0.98, '#170f1d')}
        {layer(ridge('kc', 402, 70), '#1f1526')}
        {mist(410, '#d98672', 0.22)}
        {layer(pines('kd', 470, 86, 30), '#0d0811')}
      </>
    ),
  },
  'scene-aurora': {
    sky: ['#050b1c', '#0c2138', '#17404d'],
    stars: 160,
    layers: (
      <>
        {[
          ['#5dffb0', 40, 0.42],
          ['#57d0ff', 92, 0.32],
          ['#b07bff', 6, 0.3],
        ].map(([c, y, o]) => (
          <path key={String(c)} d={`M-40 ${190 + Number(y)}C200 ${20 + Number(y)} 420 ${270 + Number(y)} 640 ${90 + Number(y)}S1040 ${190 + Number(y)} 1260 ${30 + Number(y)}V${-90}H-40Z`} fill={String(c)} opacity={Number(o)} filter="url(#mist)" />
        ))}
        {layer(ridge('aa', 330, 180), '#1d3a4c')}
        {layer(ridge('ab', 400, 100), '#dcecf4', 0.9)}
        {layer(pines('ac', 460, 92, 40), '#0a1a26')}
        {layer(dunes('ad', 474, 20), '#c4dae6')}
      </>
    ),
  },
  'scene-swamp': {
    sky: ['#0a0f08', '#242d14', '#5b6328'],
    orb: { x: 880, y: 140, r: 44, c: '#eef0b8', glow: '#c9cf6b' },
    layers: (
      <>
        {layer(pines('wa', 340, 120, 52), '#2f381a')}
        {mist(350, '#c8d07a', 0.35)}
        <rect y="400" width={W} height="100" fill="#1a2110" />
        {[150, 420, 700, 1010].map((x, i) => (
          <path key={x} d={`M${x} 430C${x - 6} ${330 - i * 8} ${x + 18} ${290 - i * 14} ${x + 4} ${200 - i * 10}M${x + 6} ${300 - i * 6}Q${x + 44} ${270 - i * 6} ${x + 58} ${226 - i * 8}M${x + 2} ${330 - i * 4}Q${x - 44} ${300 - i * 6} ${x - 60} ${246 - i * 6}M${x + 34} ${276 - i * 6}Q${x + 66} ${272 - i * 6} ${x + 84} ${250 - i * 6}`} stroke="#0c1008" strokeWidth={13 - i} fill="none" strokeLinecap="round" />
        ))}
        {mist(430, '#b9c46a', 0.3)}
        {layer(dunes('wb', 470, 18), '#070a05')}
      </>
    ),
  },
  'scene-dunes': {
    sky: ['#21244e', '#80496b', '#e98a5b', '#ffd596'],
    orb: { x: 420, y: 230, r: 62, c: '#fff0c4', glow: '#ffcf7a' },
    stars: 40,
    layers: (
      <>
        {layer(dunes('ua', 330, 70), '#d57f4f')}
        {layer(dunes('ub', 380, 62), '#a9593f')}
        <g fill="#3a1d20" transform="translate(640 366)">
          {[0, 62, 124, 186].map((x) => (
            <path key={x} d="M0 0C2-16 8-24 16-18C20-28 28-28 31-18C38-20 42-14 44-22C46-28 52-26 53-22L48-19C47-10 44-6 42 0L43 18H40L38 4H14L12 18H9L8 2Z" transform={`translate(${x} ${x / 14}) scale(.86)`} />
          ))}
        </g>
        {layer(dunes('uc', 430, 54), '#6c3230')}
        {layer(dunes('ud', 480, 34), '#391a1f')}
      </>
    ),
  },
  'scene-hollow': {
    sky: ['#0a0616', '#1c0f38', '#3a1d5f'],
    layers: (
      <>
        {Array.from({ length: 16 }, (_, i) => {
          const r = rng(`st${i}`);
          const x = r() * W;
          const w = 30 + r() * 60;
          return <path key={i} d={`M${x} 0L${x + w} 0L${x + w * 0.55} ${70 + r() * 150}Z`} fill={i % 2 ? '#140a26' : '#1f1138'} />;
        })}
        {layer(ridge('ha', 390, 90), '#24123f')}
        {mist(380, '#7b4bff', 0.4)}
        {Array.from({ length: 13 }, (_, i) => {
          const r = rng(`mu${i}`);
          const x = 40 + i * 92 + r() * 40;
          const h = 46 + r() * 110;
          const c = ['#46f0d2', '#c86bff', '#5fa8ff'][i % 3];
          return (
            <g key={i} transform={`translate(${x} ${450 + r() * 20})`}>
              <path d={`M-5 0Q-2 ${-h / 2} -4 ${-h}H5Q3 ${-h / 2} 7 0Z`} fill="#d9c7f2" opacity=".75" />
              <path d={`M${-h * 0.36} ${-h + 5}Q0 ${-h * 1.620} ${h * 0.36} ${-h + 5}Q0 ${-h * 0.86} ${-h * 0.36} ${-h + 5}Z`} fill={c} />
              <ellipse cy={-h} rx={h * 0.62} ry={h * 0.46} fill={c} opacity=".18" filter="url(#mist)" />
            </g>
          );
        })}
        {layer(ridge('hb', 476, 44), '#08040f')}
      </>
    ),
  },
  'scene-blood': {
    sky: ['#120306', '#42090f', '#8f1d1c'],
    orb: { x: 600, y: 190, r: 104, c: '#e2492f', glow: '#ff6a3d' },
    stars: 30,
    layers: (
      <>
        {layer(ridge('ba', 340, 150), '#4c0d13')}
        {keep(600, 404, 0.8, '#1c0407', '#ffd36b')}
        {mist(390, '#ff5a3a', 0.24)}
        {layer(ridge('bb', 412, 80), '#26060a')}
        {layer(pines('bc', 480, 110, 44), '#0e0204')}
      </>
    ),
    over: (
      <g fill="#120306">
        {[
          [380, 130, 1],
          [470, 90, 0.7],
          [800, 110, 0.9],
          [880, 170, 0.6],
        ].map(([x, y, s]) => (
          <path key={x} transform={`translate(${x} ${y}) scale(${s})`} d="M0 0Q-14-16-40-12Q-30-6-30 4Q-18-2-10 10Q-4 4 0 12Q4 4 10 10Q18-2 30 4Q30-6 40-12Q14-16 0 0Z" />
        ))}
      </g>
    ),
  },
  'scene-dragon': {
    sky: ['#1d1030', '#6e2f3d', '#e08a3b', '#ffd97d'],
    orb: { x: 820, y: 230, r: 74, c: '#fff1b8', glow: '#ffc24f' },
    stars: 40,
    layers: (
      <>
        {layer(ridge('ga', 300, 220), '#7d3b3a')}
        {layer(ridge('gb', 370, 150), '#4c2330')}
        <g fill="#1b0b16" transform="translate(560 170) scale(1.250)">
          <path d="M0 0C-26-44-84-72-168-62C-134-48-122-30-120-10C-98-24-84-20-74 2C-58-12-44-8-34 12C-60 26-88 26-122 14C-94 40-44 48-6 34C30 46 58 40 84 26L108 34L100 20L116 14L96 10C78 16 62 18 44 14C54-6 68-10 82 2C94-18 110-20 128-6C132-28 148-44 182-54C98-70 36-46 14-2Z" />
        </g>
        {mist(400, '#ffb257', 0.28)}
        {layer(ridge('gc', 440, 80), '#160a12')}
      </>
    ),
  },
};

export function Scene({ banner, className = 'scene' }: { banner?: Banner; className?: string }) {
  const uid = useId().replace(/[^\w]/g, '');
  const spec = SCENES[banner?.kind === 'scene' ? banner.id : 'scene-tavern'] ?? SCENES['scene-tavern'];
  const stars = useMemo(() => {
    const r = rng(`stars-${spec.stars}`);
    return Array.from({ length: spec.stars ?? 0 }, (_, i) => <circle key={i} cx={r() * W} cy={r() * 260} r={0.6 + r() * 1.300} fill="#fff" opacity={0.25 + r() * 0.7} />);
  }, [spec]);
  if (banner?.kind === 'image') return <img className={`cover-img ${className}`} src={banner.url} alt="" />;
  return (
    <svg className={className} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id={`${uid}s`} x1="0" y1="0" x2="0" y2="1">
          {spec.sky.map((c, i) => (
            <stop key={c} offset={(i / (spec.sky.length - 1)) * 0.82} stopColor={c} />
          ))}
        </linearGradient>
        {spec.orb && (
          <radialGradient id={`${uid}g`}>
            <stop offset="0" stopColor={spec.orb.glow} stopOpacity=".75" />
            <stop offset="1" stopColor={spec.orb.glow} stopOpacity="0" />
          </radialGradient>
        )}
        <filter id="mist" x="-30%" y="-100%" width="160%" height="300%">
          <feGaussianBlur stdDeviation="22" />
        </filter>
      </defs>
      <rect width={W} height={H} fill={`url(#${uid}s)`} />
      {stars}
      {spec.orb && (
        <>
          <circle cx={spec.orb.x} cy={spec.orb.y} r={spec.orb.r * 4.200} fill={`url(#${uid}g)`} />
          <circle cx={spec.orb.x} cy={spec.orb.y} r={spec.orb.r} fill={spec.orb.c} />
        </>
      )}
      {spec.layers}
      {spec.over}
    </svg>
  );
}
