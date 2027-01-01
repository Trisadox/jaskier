import { describe, expect, it } from 'vitest';
import { decide, habits } from '../scripts/scribe/rules.mjs';

/** Lines of four seconds each, and what the judges said: the first line of the end matter, counted from one. */
const chapter = (text, ends, again = 0) => ({
  lines: text.split('|').map((t, i) => ({ from: i * 4, to: i * 4 + 3.5, text: t.trim() })),
  said: ends.map((end) => ({ end, again })),
});
const CREDITS = 'The Lamp was written by Ann Lee. | Starring Bo Fox as the keeper. | Music by Al Ray. | Find us at thelamp.com.';

describe('the scribe', () => {
  it('leaves the last words of the story in, although the judges did not', () => {
    const c = chapter(`The door closed behind him. | Nobody in the village ever spoke of it again. | The lamp still burns, they say, on moonless nights. | ${CREDITS}`, [2, 2]);
    expect(decide(c)).toBe(3);
  });

  it('believes the later of two opinions', () => {
    expect(decide(chapter(`Run! | This is the Lamp podcast. | You will find me on Twitter, he laughed. | ${CREDITS}`, [2, 4]))).toBe(3);
  });

  it('does not take a farewell in the story for the makers', () => {
    expect(decide(chapter('I know where you live. | I know who you are. | I will see you soon.', [3, 3]))).toBe(-1);
  });

  it('cuts nothing when a scene follows the credits', () => {
    const scene = 'Is it gone? | I cannot hear it any more. | Then we had better start walking. | It is a long way to the sea. | Take my hand. | Do not look back. | Whatever you do.';
    expect(decide(chapter(`Good night, then. | ${CREDITS} | ${scene}`, [2, 2], 6))).toBe(-1);
  });

  it('learns how a show usually begins its credits, and goes by that', () => {
    const usual = 'Join us again on Monday for the next chapter of The Lamp.';
    const chapters = Array.from({ length: 6 }, (_, i) => chapter(`And so it went, for the ${i}th time. | ${usual} | ${CREDITS}`, [2, 2]));
    expect(habits(chapters)).toEqual(['join us again on']);
    expect(decide(chapter(`She put out the light. | ${usual} | ${CREDITS}`, [3, 3]), habits(chapters))).toBe(1);
  });
});