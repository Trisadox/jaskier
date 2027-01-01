/** Characters say these too, sometimes as the last words of a story. */
const FAREWELL = /\b(join|see|catch) (us|you|y'all) (again |back |here )?(next|on|in|soon|for)\b|\b(we'll|we will|i'll) (be back|return|see you)\b|\bthank(s| you)( so much| all| very much| again)*,? for (listening|tuning in|joining|coming|being here)/i;

/**
 * Checks a verdict: end matter has to look like end matter. A verdict is only ever confirmed or moved later, so that a
 * mistake leaves a bit of the credits in rather than taking a bit of the story away.
 */
const STRONG = [
  /\b(written|created|directed|produced|published|edited|mixed|mastered|composed|narrated|performed|voiced|recorded|scored|hosted|engineered|engineering|adapted|designed|played|portrayed|read|told|developed|distributed|presented|sponsored|supported|funded|brought to you)(,| and [a-z ,]+?)? by\b/i,
  /\b(produced|written|created|directed),? (mixed|edited|produced|directed|narrated|performed),? (and|by)\b/i,
  /\b(executive|associate|assistant|co-?|line|supervising|senior)[- ]?(producer|director|editor)s?\b|\bproducers? (is|are|was|were)\b|\bour (producers?|editor|showrunner|sound designer|theme)\b/i,
  /\b(sound|audio) (design|engineer|mix|editing|production)|\bdialogue edit|\bscript edit|\b(original|theme|intro|outro|additional) (music|score|song|composition)|\bmusic (is |was |composed |for this |used |from )?(by|composed)\b|\btheme (music|song|tune)\b|\bartwork (is |was )?by\b/i,
  /\b(starring|co-starring|with performances (by|from)|vocal talents?|voice talents?|(featur\w+|with|by) the (voice|voices|talents)\b|the (voice|voices|role|part) of [A-Z]|voice (actors?|cast)|full cast|cast (list|and crew)|cast members?)\b/i,
  /\b(this )?(has been|is|was) an? ([\w'’&.-]+ ){0,6}(production|podcast|project|show|original)\b|\bproduction of\b|\ba co-?production\b|\boriginal (podcast|series|production)\b|\bthis has been [A-Z].*\bby\b/i,
  /\bpatreon|\bko-?fi\b|\bkickstarter|\bindiegogo|\bgofundme|\bmerch(andise)?\b|\btee?public|\bredbubble|\bpatrons?\b/i,
  /\b(twitter|facebook|instagram|tiktok|tumblr|bluesky|mastodon|discord|youtube|subreddit|reddit|social media|newsletter|linktree)\b/i,
  /\b[\w-]+\s?(\.|\bdot\b)\s?(com|org|net|co|uk|fm|tv|io|ca|show|info|gg)\b|\bwww\b/i,
  /\b(rate|review|subscribe|leave (us )?a (rating|review)|five[- ]star|5[- ]star|apple podcasts?|itunes|spotify|stitcher|google podcasts?|podcatcher|podcast app|wherever (it is )?you (get|find|listen|found)|wherever fine)\b/i,
  /\bthank(s| you)( so much| all| very much| again)*,? for (listening|tuning in|joining|supporting|coming|sidequesting|being here)|\bthanks? (to|for) (all )?(our|this week|this season|the following|everyone who)|\bspecial thanks\b/i,
  /\ball rights reserved|\bcopyright\b|\bcreative commons|\blicensed under|\bwritten consent/i,
  FAREWELL,
  /\bnext (episode|installment|chapter) of\b|\b(we'll|we will|i'll) (be back|return|see you)\b|\btune in\b|\bnext (week|time|month|season)('s)? (on|episode|we)\b|\bstay tuned\b|\bword from our sponsors?\b|\bthat's (it|all) for (this|today)/i,
  /\b(support|donat\w+|contribut\w+ to) (us|the show|this show|our show|the podcast|this podcast|our work|this project|on)\b|\bthis (episode|podcast|show|season|series) (was|is|features?|featured|starred|stars|of)\b|\btonight's episode|\btoday's (episode|story) (was|is)\b|\bshow notes\b|\btranscripts?\b|\bfor more information\b|\bto find out more\b|\bbonus (content|episodes?|scenes?|material)\b|\bbehind[- ]the[- ]scenes\b/i,
];
/** The makers speaking about their show, rather than the show itself. */
export const isMeta = (text) => STRONG.some((r) => r.test(text));

/** Mostly names, as in a cast list or a roll of supporters: "Ann Lee as Jo", "Bo Fox, Al Ray, Kim". */
export function isRoll(text) {
  const words = text.replace(/[^\p{L}\s,.'’-]/gu, ' ').split(/\s+/).filter(Boolean);
  if (words.length < 4) return /^[A-Z][\w'’-]+( [A-Z][\w'’.-]+){1,3},? as [A-Z]/.test(text);
  return words.length >= 5 && words.filter((w) => /^\p{Lu}/u.test(w)).length / words.length > 0.72;
}

/** Things makers say around their show. Too common in stories to prove anything alone. */
const SOFT = /\b(podcast|episodes?|listeners?|listening|season|this show|our show|the show|website|visit|check out|find (us|me|it|out)|follow|available|link|out now|anywhere|tickets|live shows?|novel|book|([Hh]ey|[Hh]i|[Hh]ello),? (everyone|friends)|[Mm]y name('s| is)|[Ii]'m your|we hope|we'd (love|like)|please|appreciate|exclusive|stickers|shirts|donors?|supporters?|crew|studios?|media|network|productions?|published|sequel|premiere|stars [A-Z]\w+|as always|good night|until next time|stay safe|[Ii] play|[Ii]'m [A-Z]\w+ [A-Z]\w+)\b/;
const finished = (text) => /[.!?…"”*)]\s*$/.test(text);

/** Tells for every line whether what follows it reads like end matter. */
function reader(lines) {
  const firm = lines.map((l) => isMeta(l.text) || isRoll(l.text));
  const some = lines.map((l, i) => firm[i] || SOFT.test(l.text));
  const holds = (from) => {
    const sum = { all: 0, some: 0, firm: 0 };
    let near = 0;
    for (let i = from; i < lines.length; i++) {
      const long = Math.max(0.6, lines[i].to - lines[i].from);
      sum.all += long;
      if (some[i]) sum.some += long;
      if (firm[i]) sum.firm += long;
      if (firm[i] && lines[i].from - lines[from].from < 30) near++;
    }
    return near >= 1 && (near >= 3 || sum.firm / sum.all >= 0.3 || sum.some / sum.all >= 0.45 || (near >= 2 && lines.length - from <= 6));
  };
  return { firm, some, holds };
}

/** Where to stop, as an index into the lines, or -1. `end` is the verdict, counted from 1. */
export function settle(lines, end) {
  if (!(end > 0) || end > lines.length) return -1;
  const { firm, some, holds } = reader(lines);
  let at = end - 1;
  if (!holds(at)) {
    do at++;
    while (at < lines.length && !(firm[at] && holds(at)));
    if (at >= lines.length) return -1;
  }
  // The last words of the story may still come before it sounds like the makers. Only the title is often said first.
  while (at + 1 < lines.length && !some[at] && !(some[at + 1] && lines[at].text.split(/\s+/).length <= 4)) at++;
  // Whole sentences: the recogniser breaks them into lines. Without any punctuation there is nothing to go by.
  const punctuated = lines.filter((l) => finished(l.text)).length > lines.length * 0.3;
  while (punctuated && at > 0 && !finished(lines[at - 1].text) && lines[at].from - lines[at - 1].to < 0.8 && lines[end - 1].from - lines[at - 1].from < 9) at--;
  // "This is Tanis." belongs to what follows.
  const before = lines[at - 1];
  if (
    before &&
    /^(it's|this is|this has been|i'm|i am|you've been|you have been)\b/i.test(before.text) &&
    before.text.split(/\s+/).length <= 6 &&
    lines[at].from - before.to < 1.5 &&
    (at < 2 || before.from - lines[at - 2].to > 1.2)
  )
    at--;
  return at;
}

/** Where the makers begin to speak according to several judges: the latest of their opinions, or -1. */
export function agreed(lines, said) {
  const at = Math.max(...said.map((v) => settle(lines, v.end)));
  // A single line is no roll of credits.
  return at === lines.length - 1 && FAREWELL.test(lines[at].text) ? -1 : at;
}

const opening = (text) => {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);
  return words.length >= 3 ? words.slice(0, 4).join(' ') : undefined;
};

/** The words with which a show usually begins its end matter, learned from many of its chapters. */
export function habits(chapters) {
  const count = new Map();
  let ends = 0;
  for (const { lines, said } of chapters) {
    const at = agreed(lines, said);
    if (at < 0) continue;
    ends++;
    const words = opening(lines[at].text);
    if (words) count.set(words, (count.get(words) ?? 0) + 1);
  }
  return [...count].filter(([, n]) => n >= 3 && n >= ends * 0.08).map(([words]) => words);
}

/** The final decision for one chapter: an index into the lines, or -1. */
export function decide({ lines, said }, usual = []) {
  const at = agreed(lines, said);
  let end = at;
  if (usual.length && !(at >= 0 && usual.includes(opening(lines[at].text)) && !lines.slice(Math.max(0, at - 30), at).some((l) => usual.includes(opening(l.text))))) {
    const { holds } = reader(lines);
    const near = lines.map((l, i) => i).filter((i) => usual.includes(opening(lines[i].text)) && holds(i) && (at < 0 ? lines.at(-1).to - lines[i].from < 300 : Math.abs(lines[i].from - lines[at].from) < 100));
    // The usual words settle it, also when that means to stop a little later than the judges wanted.
    if (near.length) end = near[0];
  }
  if (end < 0) return -1;
  // More of the story after the credits. Rather leave it all in than lose a scene.
  const again = Math.max(...said.map((v) => v.again)) - 1;
  const more = again > end && again < lines.length && !lines.slice(again).some((l) => isMeta(l.text)) ? lines.at(-1).to - lines[again].from : 0;
  return more > 20 ? -1 : end;
}