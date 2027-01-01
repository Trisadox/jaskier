import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';
import { RARITY } from '../game/badges';
import { announce } from '../realm';
import { fmtNum, plural } from '../lib/util';
import { Art, Icon, RankTag, Sheet } from './bits';
import { sfx } from './sfx';
import { type Ceremony as CeremonyData, ui, useUi } from './store';

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const last = toasts.at(-1);
  useEffect(() => {
    if (last?.tone === 'gold') sfx.coin();
  }, [last?.id]);
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.button
            layout
            key={t.id}
            className={`toast ${t.tone ?? ''}`}
            initial={{ opacity: 0, x: 60 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 60 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            onClick={() => {
              if (t.to) location.hash = `#${t.to}`;
              t.act?.run();
              ui().dismiss(t.id);
            }}
          >
            <Icon name={t.icon} />
            <span>
              <b>{t.title}</b>
              {t.text && <p className="clamp3">{t.text}</p>}
            </span>
            <span className="gain">
              {t.xp ? <div>+{fmtNum(t.xp)} XP</div> : null}
              {t.coins ? <div>+{fmtNum(t.coins)} crowns</div> : null}
              {t.act && <div>{t.act.label}</div>}
            </span>
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  );
}

function Body({ c }: { c: CeremonyData }) {
  switch (c.kind) {
    case 'rank':
      return (
        <>
          <span className="dim">The guild has spoken</span>
          <motion.div initial={{ rotate: -24, y: -90, opacity: 0 }} animate={{ rotate: [-24, 14, -7, 3, 0], y: 0, opacity: 1 }} transition={{ duration: 1.5 }} style={{ originY: 0 }}>
            <RankTag rank={c.rank} index={c.index} size={136} />
          </motion.div>
          <h2>{c.rank.name}</h2>
          <p style={{ fontStyle: 'italic' }}>{c.rank.epithet}.</p>
          <div className="callout" style={{ textAlign: 'left' }}>
            <Icon name="open-treasure-chest" />
            <div>
              {c.rank.perk}.<br />
              <span className="dim">
                {60 * c.index} crowns and {c.rank.showcases} profile showcases.
              </span>
            </div>
          </div>
        </>
      );
    case 'badge': {
      const r = RARITY[c.badge.rarity];
      return (
        <>
          <span style={{ color: r.glow }}>{r.name} badge</span>
          <motion.div className="medal" style={{ '--rc': r.colour, marginTop: 30 } as React.CSSProperties} initial={{ scale: 0, rotate: -120 }} animate={{ scale: 1.6, rotate: 0 }} transition={{ type: 'spring', stiffness: 160, damping: 13 }}>
            <span className="disc">
              <Icon name={c.badge.icon} />
            </span>
          </motion.div>
          <h2 style={{ marginTop: 26 }}>{c.badge.name}</h2>
          <p style={{ fontStyle: 'italic' }}>{c.badge.flavour}</p>
          <p className="small dim">
            {c.badge.how}. +{fmtNum(r.xp)} XP, +{r.coins} crowns.
          </p>
        </>
      );
    }
    case 'show':
      return (
        <>
          <span className="dim">{c.tier > 1 ? `Told ${c.tier} times over` : c.podcast.complete ? 'The tale is told' : 'You have caught up with the storyteller'}</span>
          <motion.div initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 170, damping: 14 }} style={{ position: 'relative', width: 200, height: 200 }}>
            <Icon name="laurel-crown" className="gold" style={{ position: 'absolute', inset: -34, width: 268, height: 268, opacity: 0.9 }} />
            <span style={{ position: 'absolute', inset: 26, borderRadius: '50%', overflow: 'hidden', border: '5px solid var(--gold)' }}>
              <Art src={c.podcast.artwork} size={300} />
            </span>
          </motion.div>
          <h2 style={{ marginTop: 18 }}>Completionist</h2>
          <p>
            You heard all {plural(c.chapters, 'chapter')} of <b>{c.podcast.title}</b>.
          </p>
          <p className="gold">
            +{fmtNum(c.xp)} XP, +{c.coins} crowns
          </p>
        </>
      );
    case 'festival':
      return (
        <>
          <span className="dim">Every festival quest complete</span>
          <Icon name={c.icon} className="gold" style={{ width: 130, height: 130 }} />
          <h2>{c.name}</h2>
          {c.item && (
            <p>
              You carry home a keepsake: <b className="gold">{c.item.name}</b>.
            </p>
          )}
          <p className="gold">+1,000 XP, +150 crowns</p>
        </>
      );
  }
}

const titleOf = (c: CeremonyData) => (c.kind === 'rank' ? `Promoted to ${c.rank.name}` : c.kind === 'badge' ? `Badge earned: ${c.badge.name}` : c.kind === 'show' ? `Finished ${c.podcast.title}` : `${c.name} complete`);

export function Ceremonies() {
  const list = useUi((s) => s.ceremonies);
  const c = list[0];
  useEffect(() => {
    if (!c) return;
    if (c.kind === 'badge') sfx.strum();
    else sfx.fanfare();
    if (c.kind === 'rank') void announce(`rank:${c.rank.id}`, { kind: 'rank', text: `was promoted to ${c.rank.name}` });
    else if (c.kind === 'show') void announce(`show:${c.podcast.id}:${c.tier}`, { kind: 'show', text: c.tier > 1 ? 'finished it all over again' : 'finished every chapter' });
    else if (c.kind === 'festival') void announce(`festival:${c.name}:${new Date().getFullYear()}`, { kind: 'festival', text: `finished every quest of ${c.name}` });
    else if (c.badge.rarity !== 'common') void announce(`badge:${c.badge.id}`, { kind: 'badge', text: `earned the badge ${c.badge.name}` });
  }, [c]);
  if (!c) return null;
  return (
    <Sheet bare title={titleOf(c)} close={() => ui().nextCeremony()}>
      <div className="ceremony" style={{ margin: '0 auto' }} key={titleOf(c)}>
        <i className="rays" />
        <Body c={c} />
        <button className="btn primary" data-autofocus onClick={() => ui().nextCeremony()}>
          {list.length > 1 ? `Onward (${list.length - 1} more)` : 'Onward'}
        </button>
      </div>
    </Sheet>
  );
}
