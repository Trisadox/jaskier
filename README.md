# Where the stories end

Written by [the scribe](https://github.com/trisadox/jaskier/tree/main/scripts/scribe), a job that runs every night. The website and the app use these notes to stop before the credits.

There is one file per show, named after its podcast id:

```json
{ "usual": ["join us again monday"], "marks": { "<episode id>": [66.5, 263107890], "<another>": 0 } }
```

- `usual`: the words with which this show usually begins its credits
- `marks`: seconds from there to the end of the recording, and the fingerprint of the sound at that moment. `0` means that there is nothing to skip

To correct a note, set it to `0` or delete it. A deleted one is written again the next night.