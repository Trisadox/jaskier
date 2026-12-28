# Switching on real accounts, sync, the tavern and ravens

Until you do this, Jaskier runs in a **practice realm**: your hero, progress and posts are kept on one device, and the other people in the tavern are scripted characters, labelled as such.

A shared realm needs somewhere to keep everyone's data. Jaskier uses [Supabase](https://supabase.com), which has a free plan.

These steps were tested against Supabase running on a local computer, not yet against a hosted project. If one of them does not match what you see, please open an issue.

## 1. Create the project

1. Sign up at [supabase.com](https://supabase.com) and choose **New project**.
2. Pick the region nearest to you and save the database password somewhere safe.
3. When it is ready, note the **project ref**: the 20 letters in `https://<ref>.supabase.co`.

## 2. Send it the tables and the feed reader

You need [Node 24 or newer](https://nodejs.org) and a copy of this repository. In its folder:

```sh
npm ci
npx supabase login
npx supabase link --project-ref <ref>
npx supabase db push
npx supabase functions deploy feed --no-verify-jwt
```

`db push` creates every table with its access rules. `feed` lets the website read podcast feeds whose hosts block browsers. The Android app does not need it.

## 3. Set up sign-in

In the Supabase dashboard, under **Authentication**:

1. **URL Configuration**: set **Site URL** to `https://trisadox.github.io/jaskier/` and add `https://trisadox.github.io/jaskier/**` to **Redirect URLs**.
2. **Sign In / Providers → Email**: choose one of these.
   - **For testing:** turn off **Confirm email**. People can sign in straight away.
   - **For launch:** leave it on and add your own mail service under **Emails → SMTP Settings**. Supabase's built-in mailer only writes to members of your Supabase team, and at most twice an hour, so nobody else would receive their link. Password reset emails have the same limit.

## 4. Connect the website and the app

You need the project address and the **publishable** key (it starts with `sb_publishable_`), from **Project Settings → API Keys**.

> Never use the secret key (`sb_secret_…`) here. It bypasses every access rule.

**For everyone.** Set two repository variables. The website is rebuilt with them, and installed apps pick them up from the website the next time they open.

```sh
gh variable set REALM_URL --body "https://<ref>.supabase.co"
gh variable set REALM_KEY --body "sb_publishable_..."
gh workflow run website.yml
```

You can also add them on GitHub under **Settings → Secrets and variables → Actions → Variables**.

**Only for you.** In Jaskier, open **Workshop → Realm and sync** and paste both values. Do this on each device.

Then open **Account** and sign up. Whatever you did in the practice realm on that device comes with you.

## 5. Know where reports go

When somebody reports a post, a row appears in the `reports` table. There is no screen for this in the app yet, so use the dashboard's **Table Editor**:

1. In `reports`, look at `kind` and `target`. The target is the id of the row that was reported.
2. To take down a thread, reply or review, find that id in the table of the same name and set `removed` to `true`.
3. Set `settled` to `true` on the report.

## What the free plan allows

| | Free plan | In practice |
|---|---|---|
| Database | 500 MB | Audio and show notes are not stored here, only progress, posts and profiles |
| Monthly active users | 50,000 | |
| Live connections at once | 200 | One for each open app or browser tab |
| Transfer | 5 GB a month, plus 5 GB cached | Feeds read through `feed` count towards this |
| Pictures | 1 GB | Jaskier shrinks pictures before uploading |

- A free project that sees little use for a week **may be paused**. You can restore it from the dashboard. Paid projects are not paused.
- Limits change. Check [Supabase's pricing page](https://supabase.com/pricing).

## Before you launch

- **Move the website off GitHub Pages.** GitHub [asks people not to use Pages for sensitive exchanges such as passwords](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). It is fine for testing. Passwords go straight to Supabase over HTTPS, but use a host meant for this, on your own domain. The `dist` folder works on any static host.
- **Write a privacy policy that names you** as the responsible person. The one in the app describes what is stored, not who is running it.
- **Plan for moderation.** Google Play requires apps with public posts to act on reports. Blocking and reporting are there. Someone has to read the reports, and a screen for doing that in the app is still to be built.

## Trying it on your own computer

With Docker running, this starts a complete realm locally and tests the access rules:

```sh
npx supabase start
npm run test:realm
```

To run the browser journey with two people and two devices against it:

```sh
npm run build
REALM=1 npx playwright test realm        # PowerShell: $env:REALM=1; npx playwright test realm
```

`npx supabase stop` shuts it down.
