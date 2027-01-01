/** Asks small language models, running on this machine, where the story ends. */

const TASK = `You mark where the story ends in podcast episodes, so that an app can stop there.

You get the last part of an episode as numbered lines from a speech recogniser. It makes mistakes, and it writes nonsense over music.

"Story" is the episode itself: drama, narration, dialogue, songs that belong to it, a host telling or discussing the subject, and the closing words of a character or narrator.
"End matter" is everything the makers add around it: credits and cast lists, "written by", "produced by", thanks to listeners, sponsors or patrons, lists of supporters' names, requests for reviews, ratings, follows, merch or donations, websites and social media, promotion of books, live shows or other podcasts, announcements about the schedule, "join us next week", copyright notices, and previews of coming episodes.

Beware: fictional advertisements, fictional radio programmes and characters who thank somebody are story. Many episodes have no end matter at all.

Answer with JSON: {"end_matter_starts": N, "story_again": M}
N is the number of the first line of the end matter that runs to the end of the episode, or 0 if the story goes on until the last line.
M is the number of the line where a further scene of the story begins after the credits, or 0 if there is none. A preview or bloopers do not count.`;

const FORM = {
  type: 'json_schema',
  json_schema: {
    name: 'end',
    strict: true,
    schema: {
      type: 'object',
      properties: { end_matter_starts: { type: 'integer' }, story_again: { type: 'integer' } },
      required: ['end_matter_starts', 'story_again'],
    },
  },
};

export async function awake(servers) {
  for (const server of servers) {
    for (let tries = 0; ; tries++) {
      const ok = await fetch(`${server}/health`).then((r) => r.ok, () => false);
      if (ok) break;
      if (tries > 180) throw new Error(`No answer from ${server}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/** The first line of the end matter and of a scene after it, counted from 1, or 0. */
export async function judge(server, show, title, lines) {
  const text = lines.map((l, i) => `[${i + 1}] ${l.text}`).join('\n').slice(-14000);
  const r = await fetch(`${server}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20 * 60e3),
    body: JSON.stringify({
      messages: [
        { role: 'system', content: TASK },
        { role: 'user', content: `Podcast: ${show}\nEpisode: ${title}\n\n${text}` },
      ],
      max_tokens: 60,
      temperature: 0,
      chat_template_kwargs: { enable_thinking: false },
      response_format: FORM,
    }),
  });
  if (!r.ok) throw new Error(`The judge answered ${r.status}`);
  const said = JSON.parse((await r.json()).choices[0].message.content);
  return { end: said.end_matter_starts, again: said.story_again };
}
