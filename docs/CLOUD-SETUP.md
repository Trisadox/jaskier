# The shared realm: accounts, sync, the tavern and ravens

[trisadox.github.io/jaskier](https://trisadox.github.io/jaskier/) and the Android app share one online realm on [Supabase](https://supabase.com), project `fndetolgrryenvijjkkw` in Frankfurt. Making an account on one and signing in on the other is all anybody has to do.

This page is for whoever looks after that realm, and for people who want one of their own.

## Looking after it

### Who has signed up

In the dashboard, **Authentication → Users** lists everybody with an account. *Waiting for verification* means that the address has not been confirmed yet. Until then there is no hero, and the name they chose is still free.

### The emails

Jaskier sends two: a code that confirms a new address, and a code with a link for a new password. They go out through a Gmail account made for this.

- **Limits.** Gmail sends 500 emails a day. The realm sends at most 30 an hour, set by `email_sent` in `supabase/config.jsonc`, and one a minute to each address.
- **If the emails stop,** look at the app password first. Google cancels it when the password of the account itself is changed.
- **To use a new app password or another Gmail account,** run `npm run mail`, then `npx supabase config push`. The app password is kept in `supabase/.env` on that computer and by Supabase, never in this repository.
- **To change what the emails say,** edit `supabase/templates`, then run `npx supabase config push`.

### When somebody reports a post

A row appears in the `reports` table. There is no screen for this in the app yet, so use the dashboard's **Table Editor**:

1. In `reports`, look at `kind` and `target`. The target is the id of the row that was reported.
2. To take down a thread, reply or review, find that id in the table of the same name and set `removed` to `true`.
3. Set `settled` to `true` on the report.

### What the free plan allows

| | Free plan | In practice |
|---|---|---|
| Database | 500 MB | Audio and show notes are not stored here, only progress, posts and profiles |
| Monthly active users | 50,000 | |
| Live connections at once | 200 | One for each open app or browser tab |
| Transfer | 5 GB a month, plus 5 GB cached | Feeds read through `feed` count towards this |
| Pictures | 1 GB | Jaskier shrinks pictures before uploading |

- A free project that sees little use for a week **may be paused**. Nothing is lost: restore it from the dashboard. Until then the app keeps working on each device and catches up afterwards.
- There are no automatic backups on the free plan. `npx supabase db dump --remote --data-only -f backup.sql` makes one.
- Limits change. Check [Supabase's pricing page](https://supabase.com/pricing).

### Before a public launch

- **Move the website off GitHub Pages.** GitHub [asks people not to use Pages for sensitive exchanges such as passwords](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits). Passwords go straight to Supabase over HTTPS, but use a host meant for this, on your own domain. The `dist` folder works on any static host.
- **Send the emails from your own domain.** A mail service such as Resend, Brevo or Postmark sends more of them, and they are less likely to land among the spam. Put its server in the `smtp` part of `supabase/config.jsonc`, then run `npm run mail` and `npx supabase config push`.
- **Write a privacy policy that names a responsible person.** The one in the app says what is stored and where.
- **Plan for moderation.** Google Play requires apps with public posts to act on reports.

## Setting up a realm of your own

You need [Node 24 or newer](https://nodejs.org) and a copy of this repository.

1. Create a project at [supabase.com](https://supabase.com) in the region nearest to you, and keep the database password somewhere safe. Its **ref** is the 20 letters in `https://<ref>.supabase.co`.
2. In `supabase/config.jsonc`, under `remotes.production`, put your own ref in `project_id` and your own website in `site_url` and `additional_redirect_urls`.
3. In the project's folder:

   ```sh
   npm ci
   npx supabase login
   npx supabase link --project-ref <ref>
   npx supabase db push --remote                          # tables and access rules
   npm run mail                                           # asks for the Gmail account that sends the emails
   npx supabase config push                               # sign-in settings
   npx supabase functions deploy feed --use-api --no-verify-jwt
   ```

   `feed` lets the website read podcast feeds whose hosts block browsers. The Android app does not need it.
4. Copy the **publishable** key (`sb_publishable_…`) from **Project Settings → API Keys**.

   > Never use the secret key (`sb_secret_…`) here. It bypasses every access rule.
5. Connect it, for everybody who uses your website or for yourself:
   - **Everybody:** set two repository variables and rebuild the website. Installed apps pick the realm up from the website the next time they open.

     ```sh
     gh variable set REALM_URL --body "https://<ref>.supabase.co"
     gh variable set REALM_KEY --body "sb_publishable_..."
     gh workflow run website.yml
     ```
   - **Only you:** in Jaskier, open **Workshop → Realm and sync → Use a realm of your own** on each device.

## Testing

With Docker running, this starts a complete realm on your own computer and tests its access rules:

```sh
npx supabase start
npm run test:realm
npm run build
REALM=1 npx playwright test realm        # PowerShell: $env:REALM=1; npx playwright test realm
```

`npx supabase stop` shuts it down.

The emails of this realm go nowhere. Read them at [127.0.0.1:54324](http://127.0.0.1:54324).

Set `REALM_URL`, `REALM_KEY` and `REALM_SECRET` to run both against an online project. No emails are sent then, but test accounts at `@example.com` are left behind, so delete those under **Authentication → Users** afterwards.