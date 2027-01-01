import DOMPurify from 'dompurify';
import { type ChangeEvent, type CSSProperties, type InputHTMLAttributes, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import type { Rank, Standing } from '../game/ranks';
import { FIELDS, TINCTURES } from '../game/items';
import { clockToSec } from '../lib/formats';
import type { Crest as CrestData } from '../lib/types';
import { fmtNum, rng } from '../lib/util';

const SPRITE = new URL('icons/sprite.svg', document.baseURI).href;

/** Fantasy icon from the generated sprite. */
export const Icon = ({ name, className = '', style }: { name: string; className?: string; style?: CSSProperties }) => (
  <svg className={`ico ${className}`} style={style} aria-hidden="true">
    <use href={`${SPRITE}#${name}`} />
  </svg>
);

const UI_PATHS: Record<string, ReactNode> = {
  play: <path d="M7 4.5v15l12-7.5z" />,
  pause: <path d="M8 5v14M16 5v14" strokeWidth={3.4} />,
  next: <path d="M5 5l10 7-10 7zM19 5v14" />,
  back: <path d="M4 12a8 8 0 1 0 3-6.2M7 2v4h4" />,
  forward: <path d="M20 12a8 8 0 1 1-3-6.2M17 2v4h-4" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  right: <path d="M9 5l7 7-7 7" />,
  left: <path d="M15 5l-7 7 7 7" />,
  down: <path d="M5 9l7 7 7-7" />,
  up: <path d="M5 15l7-7 7 7" />,
  search: <path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  check: <path d="M5 13l5 5L20 7" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3.4} />,
  share: <path d="M12 15V3M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />,
  download: <path d="M12 4v11M8 11l4 4 4-4M5 20h14" />,
  trash: <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />,
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth={3} />,
  moon: <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" />,
  gauge: <path d="M4 17a8.5 8.5 0 1 1 16 0M12 14l4-5" />,
  star: <path d="M12 3.5l2.6 5.6 6 .7-4.4 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.4 9.800l6-.7z" />,
  mark: <path d="M7 4h10v16l-5-4-5 4z" />,
  link: <path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.600 1.600M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.600-1.600" />,
  sort: <path d="M7 4v15M4 16l3 3 3-3M13 6h7M13 11h5M13 16h3" />,
  edit: <path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" />,
  image: <path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01" />,
  send: <path d="M4 12L20 4l-6 16-3-7z" />,
  gear: <path d="M12 15.200a3.200 3.200 0 1 0 0-6.400 3.200 3.200 0 0 0 0 6.400zM12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M18.400 5.600l-1.800 1.800M7.400 16.600l-1.800 1.800" />,
  flag: <path d="M6 21V4h11l-2 4 2 4H6" />,
  cut: <path d="M8.500 8.500L20 18M8.500 15.500L20 6M6 9a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM6 20a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z" />,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  bolt: <path d="M13 3L5 14h6l-1 7 8-11h-6z" />,
  wave: <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4" />,
  quote: <path d="M5 17c3-1 4-3 4-6H5V6h6v5c0 4-2 6-5 7M14 17c3-1 4-3 4-6h-4V6h6v5c0 4-2 6-5 7" />,
  refresh: <path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5" />,
  out: <path d="M14 4h6v6M20 4l-9 9M18 13v6H5V6h6" />,
};
export type UiIconName = keyof typeof UI_PATHS;
export const Ui = ({ name, className = '' }: { name: string; className?: string }) => (
  <svg className={`uico ${className}`} viewBox="0 0 24 24" aria-hidden="true">
    {UI_PATHS[name]}
  </svg>
);

/** Artwork with a graceful fallback. Apple images are requested at the size they are shown. */
export function Art({ src, size = 300, alt = '', className = '' }: { src?: string; size?: number; alt?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed)
    return (
      <span className={className} style={{ display: 'grid', placeItems: 'center', background: 'linear-gradient(135deg,#5b3a1f,#2d1a0d)', color: '#d8a853', width: '100%', aspectRatio: 1 }}>
        <Icon name="lyre" style={{ width: '46%', height: '46%' }} />
      </span>
    );
  const url = /mzstatic\.com/.test(src) ? src.replace(/\/\d+x\d+(bb|cc)?(-\d+)?\.(jpg|png|webp)$/, `/${size}x${size}bb.webp`) : src;
  return <img className={className} src={url} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

/* ------------------------------------------------------------------- seals */

const shade = (hex: string, k: number) => `color-mix(in srgb, ${hex} ${Math.round((1 - Math.abs(k)) * 100)}%, ${k > 0 ? '#fff' : '#000'})`;

export function Seal({ icon, hue, className = '', title }: { icon: string; hue: string; className?: string; title?: string }) {
  const id = useId();
  const blob = useMemo(() => {
    const r = rng(icon + hue);
    const pts = Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2;
      const d = 42 + r() * 7;
      return [50 + Math.cos(a) * d, 50 + Math.sin(a) * d] as const;
    });
    const mid = (a: readonly [number, number], b: readonly [number, number]) => `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`;
    return `M${mid(pts.at(-1)!, pts[0])}${pts.map((p, i) => `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${mid(p, pts[(i + 1) % 14])}`).join('')}Z`;
  }, [icon, hue]);
  return (
    <svg className={`seal ${className}`} viewBox="0 0 100 100" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs>
        <radialGradient id={id} cx=".34" cy=".28" r=".9">
          <stop offset="0" stopColor={shade(hue, 0.42)} />
          <stop offset=".42" stopColor={hue} />
          <stop offset="1" stopColor={shade(hue, -0.5)} />
        </radialGradient>
      </defs>
      <path d={blob} fill={`url(#${id})`} />
      <circle cx="50" cy="50" r="32" fill={shade(hue, -0.16)} stroke={shade(hue, -0.42)} strokeWidth="2.4" />
      <circle cx="50.8" cy="51" r="32" fill="none" stroke={shade(hue, 0.35)} strokeWidth="1" opacity=".7" />
      <svg x="27" y="27" width="46" height="46" viewBox="0 0 512 512">
        <use href={`${SPRITE}#${icon}`} fill={shade(hue, 0.4)} transform="translate(9 11)" />
        <use href={`${SPRITE}#${icon}`} fill={shade(hue, -0.55)} />
      </svg>
    </svg>
  );
}

const ROMAN = ['X', 'IX', 'VIII', 'VII', 'VI', 'V', 'IV', 'III', 'II', 'I'];

/** The guild tag worn around an adventurer's neck. */
export function RankTag({ rank, index, size = 64 }: { rank: Rank; index: number; size?: number }) {
  const id = useId();
  const [hi, mid, lo] = rank.metal;
  return (
    <svg width={size} height={size * 1.4} viewBox="0 0 100 140" role="img" aria-label={`${rank.name} rank`} style={{ filter: 'drop-shadow(0 4px 5px rgba(0,0,0,.55))', flex: 'none' }}>
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={hi} />
          <stop offset=".38" stopColor={mid} />
          <stop offset=".62" stopColor={lo} />
          <stop offset=".8" stopColor={mid} />
          <stop offset="1" stopColor={hi} />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={mid} />
          <stop offset="1" stopColor={lo} />
        </linearGradient>
      </defs>
      <path d="M50 22C30 14 16 6 8-6M50 22C70 14 84 6 92-6" fill="none" stroke="#b49a6a" strokeWidth="3.4" strokeDasharray="5 3" strokeLinecap="round" />
      <path d="M28 20H72Q82 20 82 30V108Q82 116 74 120L54 131Q50 133 46 131L26 120Q18 116 18 108V30Q18 20 28 20Z" fill={`url(#${id}a)`} />
      <path d="M31 27H69Q75 27 75 33V105Q75 111 69 114L50 124L31 114Q25 111 25 105V33Q25 27 31 27Z" fill={`url(#${id}b)`} stroke={hi} strokeOpacity=".5" strokeWidth="1.2" />
      <circle cx="50" cy="36" r="5.4" fill="#120b06" stroke={hi} strokeWidth="1.6" />
      <text x="50" y="86" textAnchor="middle" fontFamily="var(--display)" fontWeight="700" fontSize={ROMAN[index].length > 3 ? 27 : 36} fill={rank.ink} stroke={hi} strokeOpacity=".28" strokeWidth=".7">
        {ROMAN[index]}
      </text>
      <path d="M36 97H64M41 103H59" stroke={rank.ink} strokeWidth="1.6" opacity=".6" />
      <path d="M25 33Q25 27 31 27H44L30 116L31 114Q25 111 25 105Z" fill="#fff" opacity=".13" />
    </svg>
  );
}

export function XpBar({ s, label = true }: { s: Standing; label?: boolean }) {
  return (
    <div>
      <div className="xpbar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.levelProgress * 100)} aria-label={`Level ${s.level} progress`}>
        <i style={{ width: `${Math.max(2, s.levelProgress * 100)}%` }} />
      </div>
      {label && (
        <div className="row tiny dim" style={{ justifyContent: 'space-between', marginTop: 5 }}>
          <span>
            {fmtNum(s.xp)} XP
          </span>
          <span>
            {fmtNum(s.toLevel)} to level {s.level + 1}
          </span>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- heraldry */

const SHIELD = 'M4 4H96V62Q96 100 50 118Q4 100 4 62Z';
const hex = (id: string) => TINCTURES.find((t) => t.id === id)?.hex ?? '#8a6a3a';

export function Crest({ crest, round = false }: { crest: CrestData; round?: boolean }) {
  const id = useId();
  const field = FIELDS.find((f) => f.id === crest.field) ?? FIELDS[0];
  return (
    <svg viewBox={round ? '0 6 100 100' : '0 0 100 122'} aria-hidden="true">
      <defs>
        <clipPath id={`${id}c`}>
          <path d={round ? 'M-20-20H120V140H-20Z' : SHIELD} />
        </clipPath>
        <radialGradient id={`${id}g`} cx=".3" cy=".2" r="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".34" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".42" />
        </radialGradient>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <rect width="100" height="122" fill={hex(crest.tinctureA)} />
        <path d={field.path} fill={hex(crest.tinctureB)} />
        <svg x="22" y={round ? 28 : 25} width="56" height="56" viewBox="0 0 512 512">
          <use href={`${SPRITE}#${crest.charge}`} fill="#000" opacity=".4" transform="translate(12 16)" />
          <use href={`${SPRITE}#${crest.charge}`} fill={hex(crest.tinctureC)} />
        </svg>
        <rect width="100" height="122" fill={`url(#${id}g)`} />
      </g>
      {!round && <path d={SHIELD} fill="none" stroke="#e2b65c" strokeWidth="4" />}
    </svg>
  );
}

/* ------------------------------------------------------------------- prose */

const LINK = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
const SHARE = /\/jaskier\/(?:p\/[a-z0-9-]*-(\d+)\/?$|#(\/[^\s]*))/;

function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span className={`spoiler${open ? ' open' : ''}`} role="button" tabIndex={0} aria-label={open ? undefined : 'Hidden spoiler. Activate to reveal.'} onClick={() => setOpen(true)} onKeyDown={(e) => e.key === 'Enter' && setOpen(true)}>
      <span style={{ opacity: open ? 1 : 0 }}>{children}</span>
    </span>
  );
}

/** Player-written text. Supports **bold**, *italic*, links and ||spoilers||, and never raw HTML. */
export function Prose({ text }: { text: string }) {
  const inline = (s: string, key: string): ReactNode[] =>
    s.split(/(\|\|[\s\S]+?\|\||\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).flatMap((part, i) => {
      const k = `${key}-${i}`;
      if (/^\|\|[\s\S]+\|\|$/.test(part)) return [<Spoiler key={k}>{inline(part.slice(2, -2), k)}</Spoiler>];
      if (/^\*\*.+\*\*$/.test(part)) return [<strong key={k}>{part.slice(2, -2)}</strong>];
      if (/^\*.+\*$/.test(part)) return [<em key={k}>{part.slice(1, -1)}</em>];
      return part.split(LINK).map((bit, j) => {
        if (j % 2 === 0) return bit;
        const shared = SHARE.exec(bit);
        const route = shared?.[1] ? `/podcast/a${shared[1]}` : shared?.[2];
        return route ? (
          <Link key={`${k}-${j}`} to={route}>
            {route.startsWith('/questline/') ? 'a questline' : 'a Jaskier quest'}
          </Link>
        ) : (
          <a key={`${k}-${j}`} href={bit} target="_blank" rel="noopener noreferrer nofollow ugc">
            {bit.replace(/^https?:\/\/(www\.)?/, '').slice(0, 46)}
          </a>
        );
      });
    });
  return <div className="prose">{inline(text, 'p')}</div>;
}

DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') {
    n.setAttribute('target', '_blank');
    n.setAttribute('rel', 'noopener noreferrer nofollow');
  }
  if (n.tagName === 'IMG') {
    n.setAttribute('loading', 'lazy');
    n.setAttribute('referrerpolicy', 'no-referrer');
  }
});

/** Show notes from a feed: sanitised, with timestamps you can tap. */
export function Notes({ html, onSeek }: { html: string; onSeek?: (sec: number) => void }) {
  const clean = useMemo(() => {
    const body = /<(p|br|div|ul|ol|li)\b/i.test(html) ? html : html.replace(/\n/g, '<br>');
    const safe = DOMPurify.sanitize(body, {
      ALLOWED_TAGS: ['p', 'br', 'a', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'div', 'span', 'hr', 'code', 'img'],
      ALLOWED_ATTR: ['href', 'title', 'alt', 'src'],
      ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    });
    if (!onSeek) return safe;
    return safe.replace(/(^|[\s>([])((?:\d{1,2}:)?\d{1,2}:\d{2})(?![\d:])(?![^<]*>)/g, '$1<a href="#" data-t="$2">$2</a>');
  }, [html, onSeek]);
  return (
    <div
      className="notes"
      onClick={(e) => {
        const t = (e.target as HTMLElement).closest<HTMLElement>('[data-t]')?.dataset.t;
        if (t) {
          e.preventDefault();
          onSeek?.(clockToSec(t));
        }
      }}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}

/* ------------------------------------------------------------------ pieces */

export function Stars({ value, onPick }: { value: number; onPick?: (n: number) => void }) {
  return (
    <span className="stars" role={onPick ? 'radiogroup' : 'img'} aria-label={onPick ? 'Rating' : `${value.toFixed(1)} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) =>
        onPick ? (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} of 5`} onClick={() => onPick(n)} style={{ padding: 3 }}>
            <Icon name="round-star" className={n <= value ? '' : 'off'} style={{ width: 28, height: 28 }} />
          </button>
        ) : (
          <Icon key={n} name="round-star" className={n <= Math.round(value) ? '' : 'off'} />
        ),
      )}
    </span>
  );
}

export const Section = ({ icon, title, action, children }: { icon?: string; title: string; action?: ReactNode; children: ReactNode }) => (
  <section>
    <div className="sectionhead">
      {icon && <Icon name={icon} />}
      <h2>{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

export const Empty = ({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) => (
  <div className="empty">
    <Icon name={icon} />
    <b>{title}</b>
    {children}
  </div>
);

/**
 * A field that saves what is jotted down in it: after a moment, when it is left for another one, and when the whole
 * page is left, which does not count as leaving the field. One that is `required` goes back to what it said when emptied.
 */
export function Jotting({
  value,
  save,
  rows,
  required,
  ...rest
}: { value: string; save: (text: string) => void; rows?: number; required?: boolean } & Pick<InputHTMLAttributes<HTMLElement>, 'className' | 'style' | 'placeholder' | 'aria-label'> & { maxLength: number }) {
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const text = useRef(value);
  const saved = useRef(value);
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const put = useRef(save);
  const keep = () => {
    clearTimeout(pause.current);
    const now = text.current.trim();
    if (now === saved.current || (required && !now)) return;
    saved.current = now;
    put.current(now);
  };
  useEffect(() => {
    put.current = save;
  });
  useEffect(() => keep, []);
  useEffect(() => {
    // It was changed elsewhere. Whoever is writing here has the last word.
    if (value === saved.current) return;
    saved.current = value;
    if (!field.current || document.activeElement === field.current) return;
    field.current.value = text.current = value;
  }, [value]);
  const props = {
    ...rest,
    ref: field,
    defaultValue: value,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      text.current = e.target.value;
      clearTimeout(pause.current);
      pause.current = setTimeout(keep, 900);
    },
    onBlur: () => {
      keep();
      if (required && !text.current.trim() && field.current) field.current.value = text.current = saved.current;
    },
  };
  // A heading may wrap, but it stays one line.
  return rows ? <textarea {...props} rows={rows} onKeyDown={(e) => rows === 1 && e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())} /> : <input {...props} />;
}

export const Switch = ({ on, set, title, hint, disabled }: { on: boolean; set: (v: boolean) => void; title: string; hint?: string; disabled?: boolean }) => (
  <label className="switch" style={disabled ? { opacity: 0.55 } : undefined}>
    <div>
      <b>{title}</b>
      {hint && <div className="small dim">{hint}</div>}
    </div>
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
  </label>
);

export function Slider({ value, min, max, step = 1, set, label }: { value: number; min: number; max: number; step?: number; set: (n: number) => void; label: string }) {
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ '--p': `${((value - min) / (max - min || 1)) * 100}%` } as CSSProperties}
      onChange={(e) => set(Number(e.target.value))}
    />
  );
}

export function Sheet({ title, close, children, wide, bare }: { title?: string; close: () => void; children: ReactNode; wide?: boolean; bare?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        shut.current();
      }
      if (e.key !== 'Tab') return;
      const items = box.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input,textarea,select,[tabindex="0"]');
      if (!items?.length) return;
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || !box.current?.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    box.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);
  return createPortal(
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} className={`sheet rise${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        {bare ? (
          children
        ) : (
          <div className="panel fancy stack">
            <button className="iconbtn close" onClick={close} aria-label="Close">
              <Ui name="close" />
            </button>
            {title && <h2>{title}</h2>}
            {children}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Two-step button for anything that cannot be undone. */
export function Danger({ children, onYes, ask = 'Really?', className = 'btn ghost small' }: { children: ReactNode; onYes: () => void; ask?: string; className?: string }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => setSure(false), 3500);
    return () => clearTimeout(t);
  }, [sure]);
  return (
    <button className={sure ? 'btn wax small' : className} onClick={() => (sure ? onYes() : setSure(true))}>
      {sure ? ask : children}
    </button>
  );
}

export const Tilt = (seed: string): CSSProperties => {
  const r = rng(seed);
  return { '--tilt': `${(r() * 3 - 1.5).toFixed(2)}deg` } as CSSProperties;
};
