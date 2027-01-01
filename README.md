# Jaskier

**A podcast app where every show is a quest.** Listen to audio drama, earn XP, climb from Porcelain to Platinum, and tell the tavern about it.

[**Open the website**](https://trisadox.github.io/jaskier/) · [**Get the Android app**](https://trisadox.github.io/jaskier/#/download) (Android 8 or newer)

![The quest board, with podcasts pinned up as notices](docs/images/board.webp)

![Five phone screens: home, a show, the player, the Long Road map and the tavern](docs/images/phones.webp)

> This is a test release. It works without an account, and then everything stays on your device. A free account carries your hero between the website and the app, and opens the tavern.

## What is in it

**Listening**
- Any podcast with an RSS feed, found by search, charts, guild hall or mood, or added by address
- Story order by default, with trailers and promos kept apart
- The next chapter begins by itself. So does the one after it
- Skips the adverts that a host put into a recording, and the credits once the story is over. Two switches, both off at first
- Where nobody knows yet how a story ends, one tap ends its chapters there, and another one takes that back
- Speed, loudness up to 400%, silence trimming and intro skipping, for each show
- Up Next, playlists, bookmarks with notes, chapters, transcripts and a sleep timer that fades out
- Downloads one chapter, everything you have not heard, or the whole show, and deletes each one after listening if you like
- New-chapter alerts, a home-screen widget and headset controls on Android
- Moves in from other apps with OPML, and out again whenever you like

**The game**
- Ten ranks with ten levels each, twelve classes, daily and weekly bounties
- A medallion with the show's cover when you finish a whole story
- Seven festivals a year that redecorate the app and bring their own quests, suggestions and keepsakes
- A d20 that picks your next show, a map you walk by listening, and a merchant who takes only crowns you earned
- Streaks that forgive a missed day

**The tavern**
- Profiles with a coat of arms, frames, backdrops, titles, badges and twelve kinds of showcase
- Questlines: shows gathered under one heading, as a folder for yourself or a list that others can follow
- Discussion boards, reviews, private messages, companions and a leaderboard
- Listen together at the same moment
- Talk about chapters you have not heard stays hidden
- Share links that open on the website, for people who do not have the app

**About you**
- When, what and how much you listen to, and a ballad about your year to share

Prefer plain words? Turn on **Speak the common tongue** in the Workshop, and "Quest Log" becomes "Library". Animations can be calmed there too.

## Website or app?

| | Website | Android |
|---|---|---|
| Quests, XP, profile, tavern | Yes | Yes |
| Plays with the screen off | Usually | Yes |
| Downloads, louder than recorded, skipping adverts and credits | If the show's host allows it | Yes |
| Shows outside the built-in catalogue | Yes | Yes |
| New-chapter alerts, widget, silence trimming | No | Yes |

## Run it yourself

You need [Node 24 or newer](https://nodejs.org).

```sh
npm ci
npm run catalog   # fetches the feeds of 176 audio dramas
npm run dev       # http://localhost:5173
```

For Android you also need JDK 21 or newer and the Android SDK:

```sh
npm run android
cd android
./gradlew assembleDebug   # app/build/outputs/apk/debug/app-debug.apk
```

| Command | What it does |
|---|---|
| `npm test` | Tests the rules: feeds, XP, badges, streaks, suggestions |
| `npm run build` then `npm run test:e2e` | Walks through the website in Chrome, at desktop and phone size |
| `npm run test:realm` | Tests accounts and access rules against a local realm |
| `cd android && ./gradlew testDebugUnitTest` | Tests the Android player |

**To add a show to the catalogue,** add a line to `data/shows.txt`, then run `npm run catalog:resolve`.

**To publish a new version of the app,** push a tag such as `v0.2.0`. GitHub builds, signs and releases it. The website updates on every push to `main`, and refreshes its catalogue every night.

## Where things are

| Folder | |
|---|---|
| `src/game` | XP, ranks, badges, bounties, festivals, the shop |
| `src/lib` | Feeds, search, suggestions, storage |
| `src/player` | Playback in the browser, and the link to the Android player |
| `src/realm` | The practice realm, the shared realm and sync |
| `src/pages`, `src/ui`, `src/styles` | What you see |
| `android/app/src/main/java` | The Android player, downloads, alerts and widget |
| `supabase` | Tables, access rules and the feed reader for a shared realm |
| `scripts/scribe` | Listens to endings at night and notes where each story is over. The notes are on the branch `marks` |

[Research](docs/RESEARCH.md) explains what was borrowed from which app, how adverts and endings are found, and what to settle before a public launch.

## Not there yet

- Casting to a TV or speaker
- A screen for moderators. Reports are handled in the Supabase dashboard for now
- Tested on Android 16 and 17 emulators, but not yet on a real phone, with Bluetooth or in a car
- An iPhone app. The website works on iPhones

## Credits

- Icons by [Lorc, Delapouite and the other game-icons.net artists](https://game-icons.net), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)
- Typefaces: Grenze Gotisch, IM Fell English, Alegreya and Alegreya Sans, all under the SIL Open Font License
- Shows, covers and descriptions belong to the people who make them. Jaskier plays them from their own servers, so their downloads count

Code under the [MIT License](LICENSE). Jaskier is a fan-made project and is not connected with *The Witcher*, *Goblin Slayer* or any other work that inspired it.