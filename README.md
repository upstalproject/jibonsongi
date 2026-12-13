# জীবনসঙ্গী (JibonSongi)

Telegram Mini App marriage matchmaking for Bangladeshi and probashi (expatriate) users.
Bangla-first UI, mobile-first, works inside Telegram and in a normal browser.

## Stack

- Node.js (version 22.5 or newer, tested on 24), zero external dependencies
- Database adapter in `db.js`: Turso (libSQL, SQLite-compatible) over its
  HTTP API in production, local SQLite file (`node:sqlite`) in development.
  Profile photos are stored as data URLs in the database, so nothing depends
  on the host's disk (free hosting disks are ephemeral)
- Single-page frontend in `public/index.html`, Telegram WebApp JS API included

No `npm install` needed. That keeps free hosting simple.

## Run locally

```bash
cd ~/workspace/jibonsongi
ADMIN_PASSWORD=choose-a-long-password node server.js
# open http://localhost:7860
```

Optional demo data (clearly fake profiles, local testing only):

```bash
npm run seed
# demo login: demo_rahim / demo1234
```

Run the tests (74 checks: Turso adapter unit tests with a mock HTTP API, plus integration tests on a temporary local database):

```bash
npm test
```

## Environment variables

See `.env.example`. Summary:

| Variable | Needed for | Notes |
|---|---|---|
| `PORT` | server | Hosting providers set this automatically |
| `NODE_ENV` | production safety | Set `production` on the host: admin password becomes required, demo seed refuses to run |
| `TURSO_DATABASE_URL` | production database | `libsql://...` URL from Turso. With the token below, data survives host restarts |
| `TURSO_AUTH_TOKEN` | production database | Database token from Turso. Paste only into the host, never commit |
| `BOT_TOKEN` | Telegram login, bot webhook, Stars | From BotFather. Never hardcode, never commit |
| `APP_URL` | Bot button, referral links | Public HTTPS URL of the deployed app |
| `ADMIN_PASSWORD` | Admin API | Long random value |
| `STARS_ENABLED` | Premium payment | Set to `1` only after a real Stars test purchase |
| `PREMIUM_PRICE_STARS` | Premium monthly price (30 days) | Default 250, Bangladesh pricing |
| `PREMIUM_WEEKLY_PRICE_STARS` | Premium weekly trial pack (7 days) | Default 75 |
| `VERIFIED_PRICE_STARS` | যাচাই করা প্রোফাইল badge (one-time) | Default 100, automated checks decide, no admin approval needed |
| `BOOST_PRICE_STARS` | Profile boost price (7 days) | Default 50 |
| `PREMIUM_DAYS` / `PREMIUM_WEEKLY_DAYS` / `BOOST_DAYS` | How long each purchase lasts | Defaults 30 / 7 / 7 |
| `WEBHOOK_SECRET` | Webhook security | Long random value; also set it when calling setWebhook (see Payment section) |
| `ADMIN_TELEGRAM_ID` | Daily report to owner | Optional, owner's numeric Telegram user ID |
| `DB_PATH` | Local database location | Development only, ignored when Turso variables are set |

## Features in this MVP

- Guided onboarding: one question per screen, progress bar, chips and big tap targets, photo step, partner preferences, profile completeness meter
- Profile: name, gender, date of birth (18+ enforced on the server), district, country and city, probashi flag, profession, education, marital status, religious practice, height, about, preferences, optional photo (JPG/PNG/WebP, max 1.5 MB)
- Browse: card stack with swipe or button like/pass, opposite gender, filtered by preferences, trust badges (probashi, premium, যাচাই করা প্রোফাইল badge only after paid automated verification)
- Free tier: 5 profile views per day, enforced on the server. Premium: unlimited views, see who liked you, chat
- Mutual interest unlocks chat. Phone numbers, WhatsApp/Telegram/Facebook mentions, handles and emails are blocked in chat with a safety warning
- Report and block. Admin API: list profiles, list reports, ban or unban, funnel stats
- Referral: invite link with code, both sides get 7 days premium free after the invitee completes a profile. Tracked in the database
- Funnel events in the database: signup started/completed, onboarding steps, profile completed, first like, first match, premium page viewed, share clicked. Admin stats at `GET /api/admin/stats`
- Telegram Stars payment, complete flow: invoice (`POST /api/payments/invoice`, products: premium monthly 250 Stars/30 days, premium_weekly trial 75 Stars/7 days, boost 50 Stars/7 days, verified badge 100 Stars one-time decided by automated profile checks (completeness, photo validity, scam/duplicate), automatic refund on rejection, prices from env), pending payment row in DB, webhook `pre_checkout_query` validation (payload, amount, buyer), `successful_payment` grants exactly once per charge id, confirmation message to buyer, admin refund (`refundStarPayment`) that revokes the entitlement, admin payments view with totals, daily report includes Stars earned. No fake payments: without `BOT_TOKEN` and `STARS_ENABLED=1`, invoice endpoints return 501, and nothing is ever granted without a confirmed `successful_payment`
- Daily new profiles notification hook: `POST /api/admin/notify-daily`, dry run by default, sends only with `BOT_TOKEN` set and `{"send": true}`
- Safety: 18+ gate, anti-scam banners, privacy policy page, terms page
- Auth: Telegram initData HMAC validation when `BOT_TOKEN` is set; username and password (scrypt hashed) for browser testing

## Design

- Mobile-first, maroon/rose/gold on cream, dark mode follows the phone setting
- Original UGC-style photos in `public/assets/` (AI-generated, fictional people, no text or logos): `hero-couple` (header hero), `chat-smile` (onboarding and empty states), `probashi-call` (probashi steps), `match-celebration` (match modal and premium page). Each ships as WebP (about 60 to 124 KB, 900px wide, lazy loaded, cached for a week) with a JPG fallback for the hero
- Lively touches: photo hero with floating trust chips and rising hearts, feature photo strip and 3-step how-it-works on the welcome screen, per-step onboarding banner photo, swipe stamps (আগ্রহী/বাদ) while dragging a card, pulsing like button, hearts confetti on a match, illustrated empty states, premium hero graphic with ribbon price cards, floating glass bottom tab bar, skeleton loading, reduced-motion support
- No external CDNs and no npm packages; the only outside script is Telegram's own WebApp script, and the app still works in a plain browser

## BotFather steps (needs the owner)

1. Open Telegram, talk to @BotFather, send `/newbot`.
2. Name: `জীবনসঙ্গী | JibonSongi পাত্র পাত্রী বিয়ে`. Username suggestion: `JibonSongiBot` (if taken, try `JibonSongiBD_bot` or similar).
3. Copy the bot token into the hosting environment as `BOT_TOKEN`. Do not paste it in chat or code.
4. In BotFather: `/mybots` then your bot then Bot Settings then Menu Button, set the Mini App URL to your deployed `APP_URL`.
5. Set the webhook once, replacing the placeholders:
   `https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=<APP_URL>/webhook`
6. Optional but good for search: `/setdescription` with keywords like প্রবাসী পাত্র, পাত্রী চাই, পাত্র চাই, বাংলাদেশি বিয়ে matchmaking, matrimony Bangladesh.
7. Test `/start` in the bot: it should reply with a button that opens the Mini App.

## Deploy free: Render + Turso (no server, no credit card)

The setup: Render runs the app on its free web service, Turso holds the
database on its free plan. Render's free disk is ephemeral (wiped on restart
and redeploy), which is exactly why the database lives in Turso and photos
are stored inside the database. Nothing important is kept on Render's disk.

### Step 1: Turso database (free, no card)

1. Go to turso.tech and sign up with GitHub or Google. No credit card.
2. In the Turso dashboard, create a database named `jibonsongi`
   (Create Database button). Pick a region near your users if asked.
3. Open the database page and copy its URL. It looks like
   `libsql://jibonsongi-yourname.turso.io`. This is `TURSO_DATABASE_URL`.
4. On the same database page, create an auth token (Tokens / Create Token).
   Copy it once and keep it private. This is `TURSO_AUTH_TOKEN`.
   If you lose it, create a new one; old ones can be revoked.

### Step 2: Put the code on GitHub (free, no card)

Render deploys from a git repository, so the code needs a GitHub repo.

1. If you have no GitHub account: go to github.com, Sign up with your email,
   verify the email. No credit card.
2. Click the + menu, New repository. Name: `jibonsongi`. Choose Private
   if you prefer; Render can deploy private repos after you connect GitHub.
   Do not add a README (this project already has one).
3. Upload the project files: in the empty repo, use "uploading an existing
   file" and drag in all files and the `public` folder from this project,
   then Commit changes. Never upload a real `.env` file or any token.
   (`.gitignore` already excludes `.env` and local database files.)

### Step 3: Render web service (free, no card)

1. Go to render.com and sign up with Google or GitHub. No credit card for
   the free plan. If it ever asks for a card, you picked a paid plan; go back
   and choose Free.
2. Easiest path, Blueprint: Dashboard, New, Blueprint, connect GitHub,
   select the `jibonsongi` repo. Render reads `render.yaml` in this project
   and creates the free web service with the right commands and health check.
   It will ask for the secret values; paste them there (table below).
3. Manual path instead: New, Web Service, connect the repo, then set
   Runtime: Node, Build Command: `echo ok`, Start Command: `node server.js`,
   Instance Type: Free, Health Check Path: `/health`.
4. Environment variables (service page, Environment tab). Paste secrets
   yourself; never send them in chat:

   | Variable | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `BOT_TOKEN` | the token BotFather gave you |
   | `ADMIN_PASSWORD` | a long password you invent and keep safe |
   | `TURSO_DATABASE_URL` | from Step 1 |
   | `TURSO_AUTH_TOKEN` | from Step 1 |
   | `STARS_ENABLED` | `0` for now |
   | `APP_URL` | fill after first deploy, see Step 4 |

5. Deploy. When it finishes, Render shows your URL, like
   `https://jibonsongi.onrender.com`. Open `https://your-url/health`:
   it should answer `{"ok":true,"app":"jibonsongi","database":"turso"}`.
   `"database":"turso"` proves data is going to Turso, not the local disk.

### Step 4: Connect the bot

1. In Render Environment, set `APP_URL` to your Render URL (no trailing
   slash) and save. Render redeploys automatically.
2. In Telegram, open @BotFather, `/mybots`, your bot, Bot Settings,
   Menu Button: set the button text and the URL to your Render URL.
3. Set the webhook once by opening this address in a browser, with your own
   token and URL filled in (do not share this link with anyone):
   `https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook?url=<YOUR_APP_URL>/webhook`
   It should answer `{"ok":true,...}`.
4. Open your bot in Telegram, send `/start`, tap the button. The Mini App
   should open and log you in through Telegram automatically.

### Free tier limits, honestly

- Render free web service: sleeps after about 15 minutes without traffic.
  The next visitor waits roughly a minute while it wakes up; inside Telegram
  that first open will feel slow. 750 free instance hours per month (one
  service running all month fits), 512 MB RAM, limited monthly bandwidth;
  with no card on file, going over a limit suspends the free service until
  next month instead of billing you. Render itself says free instances are
  for trying things out, so treat this as the launch test setup and move to
  a small paid instance when real users depend on it.
- Turso free plan: 100 databases, 5 GB total storage, 500 million rows read
  and 10 million rows written per month, no credit card. That is far more
  than this app needs at the start. Note photos live in the database, so
  storage grows with profile photos (max about 1.5 MB each, usually less).
  Free databases may be archived after long inactivity; regular user traffic
  keeps yours active.
- No custom domain is needed: the free `onrender.com` URL works as the
  Telegram Mini App address.

## Deploy free: Vercel Hobby (serverless) + Turso

Use this if Render or Hugging Face Docker ask for a payment card. Vercel's
free Hobby plan needs no card. The app runs as one serverless function
(`api/index.js`, which reuses the same request handler as `server.js`);
static files in `public/` are served by Vercel directly, and everything
else is rewritten to the function by `vercel.json`. Data lives in Turso
over HTTP, so the read-only serverless filesystem does not matter and
`node:sqlite` is never loaded in production. Local, Docker and Render
modes keep working exactly as before (`node server.js`).

### Steps

1. Push this project to GitHub (repo `upstalproject/jibonsongi`).
2. Go to vercel.com, sign up with GitHub (Hobby plan, no card), then
   Add New, Project, and import the `jibonsongi` repo.
3. Framework Preset: **Other**. Build Command: leave empty (or override
   with empty). Install Command: leave empty; there are no dependencies.
   Root Directory: `./`.
4. Add the environment variables below (Settings, Environment Variables,
   Production), then Deploy.
5. Open `https://your-project.vercel.app/health`. It should answer
   `{"ok":true,"app":"jibonsongi","database":"turso","serverless":true}`.
6. Set `APP_URL` to your Vercel URL (no trailing slash) and redeploy.
   Then set the BotFather Menu Button URL and the webhook to the same
   URL, as in Step 4 above. Add `BOT_TOKEN` when the rotated token is
   ready; until then the app runs in browser demo mode.

### Environment variables for Vercel

| Variable | Value |
|---|---|
| `TURSO_DATABASE_URL` | from Turso, `libsql://...` (required on Vercel) |
| `TURSO_AUTH_TOKEN` | from Turso (required on Vercel) |
| `ADMIN_PASSWORD` | a long random password |
| `WEBHOOK_SECRET` | long random secret, same as Telegram `secret_token` |
| `CRON_SECRET` | long random secret for the cron endpoints |
| `STARS_ENABLED` | `0` until a real Stars test purchase passes |
| `BOT_USERNAME` | `JibonSongiBot` |
| `GROUP_INVITE_URL` | `https://t.me/+25Z3ZHDghc03YWRl` |
| `NODE_ENV` | `production` |
| `APP_URL` | set after first deploy, your Vercel URL |
| `BOT_TOKEN` | add later, after token rotation in BotFather |

Never commit real values to git; paste them only into Vercel.

### Automation on serverless

Serverless functions have no long-running process, so the interval
scheduler cannot run. Three triggers replace it, all idempotent through
the existing DB lock and per-job last-run timestamps:

1. **Vercel Cron (daily):** `vercel.json` schedules `/api/cron/daily` at
   `0 14 * * *` UTC, which is 20:00 Asia/Dhaka, the evening group post
   slot. Hobby allows one cron run per day and Vercel may start it any
   time within that hour. Vercel automatically sends
   `Authorization: Bearer <CRON_SECRET>` when `CRON_SECRET` is set.
   The endpoint runs every due job (daily report, quality, engagement,
   plus the group marketing check).
2. **External hourly cron (free):** create a free job at cron-job.org
   hitting `https://your-project.vercel.app/api/cron/hourly` every hour
   with header `Authorization: Bearer <CRON_SECRET>` (or
   `x-cron-secret: <CRON_SECRET>`). This covers the hourly jobs
   (moderation, verification re-checks, cleanup, group slots including
   the 09:00 Dhaka morning highlight).
3. **Opportunistic:** on normal app requests, if the hourly jobs are
   overdue, the function kicks them off in the background without
   blocking the response. This is a bonus only; the platform may freeze
   the function after responding, so keep the cron triggers as the
   reliable path.

Cron endpoints reject requests without the secret with `401`.

### Hobby limits, honestly

- One cron run per day, function duration capped (60s configured here),
  monthly bandwidth and invocation limits on the free plan. Enough to
  launch and test with real users; move to a paid plan or a small server
  when traffic grows.
- Cold starts: the first request after idle can take a few seconds.
- The Mini App URL is the free `*.vercel.app` domain; no custom domain
  is required.

## Deploy free: Netlify (Functions) + Turso

Use this if Render/Hugging Face ask for a payment card and Vercel asks
for phone verification. Netlify's free plan needs neither for this app.
Static files in `public/` are published to Netlify's CDN; `netlify.toml`
rewrites everything else (`/api/*`, `/webhook`, `/health`, cron
endpoints) to one Netlify Function (`netlify/functions/api.js`, which
reuses the same request handler as `server.js` through
`netlify/lib/adapter.js`). Data lives in Turso over HTTP, so the
read-only function filesystem does not matter and `node:sqlite` is never
loaded in production: with `NODE_ENV=production` the app refuses to
start without the Turso variables instead of losing data on local disk.
Local, Docker, Render and Vercel modes keep working exactly as before.

### Steps

1. Push this project to GitHub (repo `upstalproject/jibonsongi`),
   including `netlify.toml` and the `netlify/` folder.
2. Go to netlify.com, sign up with GitHub (free plan, no card), then
   Add new site, Import an existing project, and pick the
   `jibonsongi` repo.
3. Build settings come from `netlify.toml` (publish `public`, functions
   `netlify/functions`, no build command, Node 22). Leave them as read.
4. Before or right after the first deploy, add the environment
   variables below: Site configuration, Environment variables. Give
   them the **Functions** scope (values in `netlify.toml` do not reach
   functions). Then trigger a deploy (Deploys, Trigger deploy) so the
   functions pick them up.
5. Open `https://your-site.netlify.app/health`. It should answer
   `{"ok":true,"app":"jibonsongi","database":"turso","serverless":true}`.
6. Set `APP_URL` to your Netlify URL (no trailing slash) and redeploy.
   Then set the BotFather Menu Button URL and the webhook to the same
   URL, as in Step 4 above. Add `BOT_TOKEN` when the rotated token is
   ready; until then the app runs in browser demo mode.

### Environment variables for Netlify

Same list as Vercel; paste values only into Netlify, never commit them.

| Variable | Value |
|---|---|
| `TURSO_DATABASE_URL` | from Turso, `libsql://...` (required in production) |
| `TURSO_AUTH_TOKEN` | from Turso (required in production) |
| `ADMIN_PASSWORD` | a long random password |
| `WEBHOOK_SECRET` | long random secret, same as Telegram `secret_token` |
| `CRON_SECRET` | long random secret for the cron endpoints |
| `STARS_ENABLED` | `0` until a real Stars test purchase passes |
| `BOT_USERNAME` | `JibonSongiBot` |
| `GROUP_INVITE_URL` | `https://t.me/+25Z3ZHDghc03YWRl` |
| `NODE_ENV` | `production` |
| `APP_URL` | set after first deploy, your Netlify URL |
| `BOT_TOKEN` | add later, after token rotation in BotFather |

### Automation on Netlify

Functions have no long-running process, so the interval scheduler
cannot run. Three triggers replace it, all idempotent through the
existing DB lock and per-job last-run timestamps:

1. **Netlify Scheduled Function (daily):** `netlify/functions/daily.js`
   is scheduled in `netlify.toml` at `0 14 * * *` UTC, which is 20:00
   Asia/Dhaka, the evening group post slot. It runs every due job
   (daily report, quality, engagement, plus the group marketing
   check). Scheduled functions only run on published deploys, cannot
   be invoked through a public URL, and have a 30-second limit; the
   platform invocation (JSON body with `next_run`) is the only case
   where the cron secret check is bypassed. You can also press
   **Run now** for the `daily` function in the Netlify UI Functions
   page to test it.
2. **External hourly cron (free):** create a free job at cron-job.org
   hitting `https://your-site.netlify.app/api/cron/hourly` every hour
   with header `Authorization: Bearer <CRON_SECRET>` (or
   `x-cron-secret: <CRON_SECRET>`). This covers the hourly jobs
   (moderation, verification re-checks, cleanup, group slots including
   the 09:00 Dhaka morning highlight).
3. **Opportunistic:** on normal app requests, if the hourly jobs are
   overdue, the function kicks them off in the background without
   blocking the response. This is a bonus only; the platform may freeze
   the function after responding, so keep the cron triggers as the
   reliable path.

The HTTP cron endpoints (`/api/cron/daily`, `/api/cron/hourly`) reject
requests without the secret with `401`.

### Free plan limits, honestly

- Monthly bandwidth, build minutes and function invocation limits on
  the free plan, and a 30-second cap on the scheduled function. Enough
  to launch and test with real users; move to a paid plan or a small
  server when traffic grows.
- Cold starts: the first request after idle can take a few seconds.
- The Mini App URL is the free `*.netlify.app` domain; no custom domain
  is required. You can rename the site in Site configuration to get a
  nicer subdomain if `jibonsongi` is available.

## বাংলা ধাপ (সহজ করে)

1. turso.tech এ যান, Google বা GitHub দিয়ে account খুলুন। কার্ড লাগবে না।
2. Turso তে `jibonsongi` নামে একটা database বানান।
3. Database এর URL টা কপি করুন, আর একটা token বানিয়ে কপি করুন।
   এই দুটো কাউকে পাঠাবেন না।
4. github.com এ account খুলুন (না থাকলে), `jibonsongi` নামে repository
   বানান, app এর সব file upload করুন। Token বা password upload করবেন না।
5. render.com এ Google দিয়ে account খুলুন। কার্ড চাইলে বুঝবেন ভুল plan
   বেছেছেন, Free plan নিন।
6. Render এ New, তারপর Blueprint, GitHub এর `jibonsongi` repo বেছে নিন।
7. Render যখন মান চাইবে, নিজে বসান: BotFather এর token, নিজের বানানো
   admin password, Turso এর URL আর token। `STARS_ENABLED` এ `0` দিন।
8. Deploy শেষ হলে Render একটা link দেবে। ওই link এর শেষে `/health`
   লিখে খুলুন। `database: turso` দেখালে সব ঠিক আছে।
9. Render এর Environment এ `APP_URL` এ ওই link টা বসান।
10. BotFather এ Menu Button এ ওই link টা দিন, আর README এর Step 4
    অনুযায়ী webhook set করুন।
11. নিজের bot খুলে /start দিন, button চেপে app খুললেই হয়ে গেছে।

মনে রাখুন: free hosting এ app টা কিছুক্ষণ কেউ না খুললে ঘুমিয়ে যায়,
পরের বার খুলতে প্রায় এক মিনিট লাগতে পারে। এটা free এর নিয়ম, ভাঙা নয়।

## Admin automation (কাজ নিজে নিজে হয়)

Admin panel এর কাজ automation করে, একই server process এর ভেতরে interval
এ চলে। Render free তে process ঘুমালে job পরের জাগরণে catch up করে।
DB lock আর per-job last-run timestamp থাকায় duplicate run হয় না।
Dashboard: `/admin.html` (ADMIN_PASSWORD দিয়ে ঢুকতে হয়)।

| Automation | কতক্ষণ পরপর | যা করে |
|---|---|---|
| প্রতারণা যাচাই (moderation) | প্রতি ঘণ্টা | নতুন profile আর chat scan করে: বিকাশ/নগদ নম্বর, টাকা চাওয়া, বাইরের link, নিষিদ্ধ শব্দ, একই message বারবার পাঠানো। স্পষ্ট প্রতারণা হলে auto-ban, সন্দেহজনক হলে flag queue তে কারণসহ। একটা দুর্বল চিহ্নে কখনো ban হয় না |
| Verified badge auto-যাচাই | payment এর সাথে সাথে, profile বদলালে, আর প্রতি ঘণ্টা | নিচে বিস্তারিত |
| Profile quality | প্রতিদিন | অসম্পূর্ণ profile এ nudge, 3 দিন ছবি না থাকলে reminder, 30+ দিন নিষ্ক্রিয় হলে dormant (browse থেকে লুকানো, ফিরে এলেই আবার দেখা যায়) |
| Daily admin report | প্রতিদিন | নতুন user, profile, match, chat, report, auto-ban, premium হিসাব। `ADMIN_TELEGRAM_ID` আর `BOT_TOKEN` থাকলে Telegram এ পাঠায়, না হলে DB তে রেখে admin panel এ দেখায় |
| User engagement | প্রতিদিন | পছন্দমতো নতুন profile এর digest (opt-out করা যায়), premium শেষের 2 দিন আগে reminder |
| Cleanup | প্রতি ঘণ্টা | মেয়াদ শেষ premium downgrade, 90 দিনের পুরনো notification মোছা, rate-limit ভাঙলে 1 ঘণ্টা throttle |

- প্রতিটা auto-ban/flag কারণসহ log হয়, admin panel থেকে ban তোলা যায়।
- প্রতিটা automation আলাদা করে on/off করা যায়, "এখনই চালান" button আছে।
- নিষিদ্ধ শব্দ admin panel থেকে বদলানো যায় (`BANNED_WORDS` env দিয়েও যোগ করা যায়)।
- Notification: `BOT_TOKEN` থাকলে Telegram bot দিয়ে যায়, না হলে app এর
  ভেতরে notification হিসেবে থাকে (`GET /api/notifications`)।
- Admin এর হাতে থাকে শুধু: মাঝে মাঝে flag queue দেখে approve/ban করা,
  আর daily report পড়া। Verified badge অনুমোদনও automation করে, admin
  শুধু ব্যতিক্রমে override (অনুমোদন/বাতিল/badge তোলা) করতে পারেন।
  বাকি সব নিজে নিজে হয়।

### যাচাই করা প্রোফাইল badge: সিদ্ধান্ত automation নেয়

Badge মানে profile যাচাই pass করেছে। এটি জাতীয় পরিচয়পত্র, পাসপোর্ট বা
সরকারি পরিচয় যাচাই নয়, app আর terms এ তা পরিষ্কার লেখা আছে।

| অবস্থা | যা হয় |
|---|---|
| সব ঠিক: profile 100% সম্পূর্ণ (নাম, 18+ বয়স, জেলা, পেশা, বৈবাহিক অবস্থা, কমপক্ষে 20 অক্ষরের পরিচিতি, কেমন সঙ্গী চান), আসল ছবি (JPG/PNG/WebP, কমপক্ষে 200x200), প্রতারণার চিহ্ন নেই, অন্যের ছবি নয়, account এ গুরুতর flag নেই | Payment এর সাথে সাথে badge চালু, bot থেকে অভিনন্দন message |
| স্পষ্ট খারাপ: profile এ প্রতারণার চিহ্ন (বিকাশ নম্বর, টাকা চাওয়া), বন্ধ করা বা যাচাই করা account এর ছবি, একই নাম+ছবির duplicate, 18 বছরের কম বয়স, banned account | আবেদন বাতিল, Stars নিজে নিজে ফেরত, কারণের ধরন জানিয়ে message |
| মাঝামাঝি: ছবি নেই বা ছোট, profile অসম্পূর্ণ, গুরুতর flag যাচাই বাকি | যাচাই বাকি থাকে, user বাংলায় ঠিক করার তালিকা পায়। Profile ঠিক করলেই সাথে সাথে আবার যাচাই, প্রতি ঘণ্টাও যাচাই হয়। 7 দিনে ঠিক না হলে বাতিল আর Stars ফেরত |

- প্রতিটা সিদ্ধান্ত score আর কারণসহ admin panel এর badge log এ থাকে,
  dashboard এ auto-অনুমোদন/auto-বাতিলের হিসাব দেখা যায়, daily report
  এও সেদিনের হিসাব আসে।
- নতুন account কে শাস্তি দেওয়া হয় না: onboarding সম্পূর্ণ হলে 1 ঘণ্টার
  কম বয়সী account ও badge পেতে পারে, score শুধু একটু কমে।
- Admin override: pending আবেদন অনুমোদন/বাতিল, চালু badge তোলা,
  বাতিল আবেদন অনুমোদন, সবই panel থেকে করা যায়।
- নতুন env: `ADMIN_TELEGRAM_ID` (ঐচ্ছিক), `BANNED_WORDS` (ঐচ্ছিক),
  `AUTOMATION_ENABLED=0` দিলে scheduler বন্ধ (test এর জন্য)।

## Payment (Telegram Stars): মালিকের জন্য সহজ নির্দেশনা

Payment পুরোপুরি লাগানো আছে। দাম বাংলাদেশের audience অনুযায়ী সাজানো, কারণ
দেশি matrimony premium মাসে প্রায় 500-1000 টাকা। User Telegram app এর ভেতরে
কিনলে Telegram নিজে payment নেয়, app এর webhook খবর পেয়ে সাথে সাথে সুবিধা
চালু করে দেয়, আর user কে bot থেকে ধন্যবাদ message যায়।
টাকা আপনার হাতে আসে না, Stars জমে bot এর balance এ।

### দামের তালিকা (বাংলাদেশের জন্য)

| প্যাকেজ | দাম | User এর খরচ প্রায় | আপনার আয় প্রায় |
|---|---|---|---|
| Premium সাপ্তাহিক (7 দিন, প্রথমবারের জন্য সেরা শুরু) | 75 Stars | প্রায় 180 টাকা | $0.98 |
| Premium মাসিক (30 দিন, সবচেয়ে লাভজনক) | 250 Stars | প্রায় 600 টাকা | $3.25 |
| Profile Boost (7 দিন) | 50 Stars | প্রায় 120 টাকা | $0.65 |
| যাচাই করা প্রোফাইল badge (একবার) | 100 Stars | প্রায় 240 টাকা | $1.30 |

টাকার হিসাব প্রায় ধারণা মাত্র: user প্রতি Star প্রায় $0.02 দিয়ে কেনে, আসল
দাম Telegram ঠিক করে, দেশ আর payment মাধ্যম অনুযায়ী কমবেশি হয়। আপনার আয়
প্রতি Star প্রায় $0.013। ফ্রি তে দিনে 5টা profile দেখা যায়, বন্ধু invite
করলে দুজনেই 7 দিন Premium ফ্রি, আগের মতোই।

যাচাই করা প্রোফাইল badge: user 100 Stars দিলে automation নিজে যাচাই করে।
সব ঠিক থাকলে badge সাথে সাথে চালু হয়, আপনাকে কিছু করতে হয় না।
প্রতারণা বা অন্যের ছবি পেলে আবেদন বাতিল হয়ে Stars নিজে ফেরত যায়।
Profile অসম্পূর্ণ থাকলে user ঠিক করার তালিকা পায়, 7 দিনে ঠিক না হলে
Stars ফেরত দিয়ে বাতিল হয়। Admin panel এ শুধু সিদ্ধান্তের log থাকে,
ব্যতিক্রমে override করা যায়। বিস্তারিত উপরে automation অংশে।

### আয় কোথায় দেখবেন (দুই জায়গায়)

1. **Admin panel:** app এর link এর শেষে `/admin.html` খুলুন, admin password দিন।
   সবার উপরে "💰 Payment ও Stars আয়" অংশে মোট আয়, আজকের আয়, কে কিনল,
   কার payment অপেক্ষমাণ বা refund হয়েছে, সব দেখা যাবে। ভুল payment হলে
   পাশের Refund button চাপলেই Stars user কে ফেরত যাবে আর সুবিধা বন্ধ হবে।
2. **BotFather:** Telegram এ @BotFather খুলুন, `/mybots` লিখুন, আপনার bot বেছে নিন,
   তারপর Payments অংশে bot এর আসল Stars balance দেখা যাবে।
   প্রতিদিনের report এও (admin panel বা আপনার Telegram এ) সেদিনের Stars আয় থাকবে।

### টাকা তুলবেন যেভাবে (payout)

1. Stars সরাসরি ব্যাংক বা বিকাশে আসে না। Telegram এর নিয়মে Stars এর টাকা
   তোলা যায় **fragment.com** দিয়ে।
2. fragment.com এ গিয়ে আপনার Telegram account দিয়ে login করুন, bot এর Stars
   rewards অংশে balance দেখুন।
3. একটা TON wallet (যেমন Telegram এর ভেতরের Wallet বা Tonkeeper app) connect
   করে withdraw করুন। টাকা TON crypto হিসেবে wallet এ আসবে, সেখান থেকে
   exchange এ বিক্রি করে টাকা তোলা যায়।
4. হিসাব: প্রতি Star প্রায় **$0.013**। মানে মাসিক Premium (250 Stars)
   বিক্রিতে প্রায় $3.25, সাপ্তাহিক (75 Stars) এ প্রায় $0.98, Boost
   (50 Stars) এ প্রায় $0.65, Verified যাচাই (100 Stars) এ প্রায় $1.30।
5. সতর্কতা: নতুন Stars সাধারণত **21 দিন পর্যন্ত আটকে থাকতে পারে** (hold),
   তারপর তোলা যায়। Fragment এর নিজস্ব minimum পরিমাণ থাকতে পারে, ছোট
   balance হলে জমিয়ে তারপর তুলুন।

### চালু করার আগে test purchase (একবার, নিজে কিনে দেখুন)

1. Render এ env বসান: `BOT_TOKEN` (BotFather থেকে), `WEBHOOK_SECRET`
   (নিজের বানানো লম্বা গোপন লেখা), `ADMIN_TELEGRAM_ID` (আপনার Telegram ID,
   চাইলে), দাম বদলাতে চাইলে `PREMIUM_PRICE_STARS`, `PREMIUM_WEEKLY_PRICE_STARS`,
   `BOOST_PRICE_STARS`, `VERIFIED_PRICE_STARS`।
2. Webhook চালু করুন (browser এ এই link একবার খুললেই হবে, নিজের মান বসিয়ে):
   `https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=<APP_URL>/webhook&secret_token=<WEBHOOK_SECRET>`
   উত্তরে `"ok":true` এলে ঠিক আছে। Token কারো সাথে share করবেন না।
3. Render এ `STARS_ENABLED=1` করে redeploy করুন।
4. নিজের Telegram থেকে bot খুলে app এ ঢুকুন, Premium কিনুন আসল Stars দিয়ে
   (আগে নিজের account এ কিছু Stars কিনে নিতে হতে পারে)।
5. দেখুন: Premium চালু হলো কিনা, bot থেকে ধন্যবাদ message এলো কিনা,
   admin panel এ payment টা "✅ সম্পূর্ণ" দেখাচ্ছে কিনা, BotFather এ balance
   বাড়লো কিনা।
6. চাইলে admin panel থেকে ওই test payment টা Refund করে দেখুন, Stars ফেরত
   আসবে আর Premium বন্ধ হবে। সব ঠিক থাকলে launch এর জন্য তৈরি।

কোনো সমস্যা হলে `STARS_ENABLED=0` করে দিলেই payment বন্ধ হয়ে যাবে,
app এর বাকি সব চলতে থাকবে।



## Telegram গ্রুপ: marketing এর মূল channel

গ্রুপ invite link: https://t.me/+25Z3ZHDghc03YWRl
এই গ্রুপই app এর প্রধান organic marketing channel। Bot গ্রুপে থাকলে
নিজে নিজে চালাবে: নতুন সদস্যকে স্বাগতম, `/start` `/app` `/premium`
`/rules` command এর উত্তর, spam (বাইরের link, বিকাশ/নগদ নম্বর, টাকা
চাওয়া, একই message বারবার) মুছে দেওয়া, বারবার নিয়ম ভাঙলে 1 ঘণ্টা
mute, আর প্রতিদিন marketing post। Admin এর message কখনো মোছা হয় না।
Bot এর উত্তর rate-limit করা, গ্রুপে spam করবে না।

সৎ কথা: **bot নিজে নিজে গ্রুপে ঢুকতে পারে না।** মালিককে একবার
হাতে করে নিচের setup টা করতে হবে, তারপর সব automation চলবে।

### মালিকের setup (একবার, ৫ মিনিট)

1. Telegram গ্রুপ খুলুন, গ্রুপের নামের উপর চাপ দিন, **Add members** থেকে
   `@JibonSongiBot` যোগ করুন।
2. গ্রুপের **Administrators** এ গিয়ে bot কে admin করুন। Permission দিন:
   **Delete messages**, **Pin messages**, **Restrict members**
   (বাকিগুলো বন্ধ রাখলেও চলবে)।
3. BotFather এ bot এর **Group Privacy** বন্ধ করুন, নাহলে bot শুধু
   command দেখবে, spam দেখবে না: @BotFather, `/mybots`, bot বেছে নিন,
   **Bot Settings**, **Group Privacy**, **Turn off**।
4. গ্রুপে নিজে একটা message দিন। Bot chat ID ধরে ফেলবে। Admin panel
   (`/admin.html`) এর "Telegram গ্রুপ" অংশে chat ID দেখা যাবে।
5. Render এ env বসান: `BOT_USERNAME=JibonSongiBot`,
   `GROUP_INVITE_URL=https://t.me/+25Z3ZHDghc03YWRl`
   আর admin panel থেকে পাওয়া ID টা `GROUP_CHAT_ID` তে। ID না বসালেও
   bot ধরা ID দিয়েই চলবে, তবে বসিয়ে রাখা নিরাপদ।
6. নিচের pinned post টা গ্রুপে পাঠিয়ে **pin** করে দিন। গ্রুপের
   description এ নিচের লেখাটা বসান।

### Pinned post (copy করে গ্রুপে পাঠিয়ে pin করুন)

```
🌸 জীবনসঙ্গী গ্রুপে স্বাগতম 🌸

বাংলাদেশি আর প্রবাসী পাত্র পাত্রীর বিয়ের matchmaking।
এখানে প্রতিদিন নতুন profile এর খবর, বিয়ে নিয়ে আলোচনা আর টিপস পাবেন।

কীভাবে শুরু করবেন:
১. @JibonSongiBot খুলে app এ profile তৈরি করুন (ফ্রি)
২. পছন্দের profile দেখে আগ্রহ পাঠান
৩. দুজনের আগ্রহ মিললেই chat খুলবে, নম্বর গোপন থাকবে
৪. বন্ধুদের এই গ্রুপে invite করুন: https://t.me/+25Z3ZHDghc03YWRl
   বন্ধু profile তৈরি করলে দুজনেই 7 দিন Premium ফ্রি

নিয়ম: টাকা চাওয়া, বিকাশ/নগদ নম্বর, বাইরের link সম্পূর্ণ নিষেধ।
কেউ টাকা চাইলে দেবেন না, admin কে জানান। শুধু 18+ দের জন্য।

/app লিখলেই app এর button আসবে। /rules লিখলে নিয়ম দেখবেন।
```

### গ্রুপের description (copy করে বসান)

```
জীবনসঙ্গী: বাংলাদেশি আর প্রবাসী পাত্র পাত্রীর বিয়ের matchmaking।
প্রতিদিন profile highlight, আলোচনা আর টিপস। App: @JibonSongiBot
টাকা চাওয়া আর বাইরের link নিষেধ। শুধু 18+।
```

### গ্রুপের নিয়ম (bot /rules দিলে এটাই পাঠায়)

```
📜 গ্রুপের নিয়ম
১. শুধু 18+ দের জন্য। সম্মানজনক ভাষায় কথা বলুন।
২. টাকা চাওয়া, বিকাশ/নগদ নম্বর, registration fee সম্পূর্ণ নিষেধ। এমন post মুছে দেওয়া হবে।
৩. বাইরের link, বিজ্ঞাপন আর একই message বারবার পাঠানো যাবে না।
৪. ফোন নম্বর বা ব্যক্তিগত তথ্য গ্রুপে দেবেন না। পরিচয় হবে app এর ভেতরে নিরাপদে।
৫. ভুয়া profile বা প্রতারণা দেখলে admin কে জানান।
নিয়ম ভাঙলে message মুছে যাবে, বারবার ভাঙলে কিছুক্ষণ mute করা হবে।
```

### Group join থেকে app onboarding funnel

নতুন সদস্য গ্রুপে যোগ দিলেই bot তার Telegram ID, username, নাম আর
join এর সময় `group_joins` table এ রাখে, তারপর গ্রুপে welcome message
দেয়। Welcome এর বড় button **"🌸 ফ্রি প্রোফাইল তৈরি করুন"** app টা
`?src=group_onboard` সহ সরাসরি onboarding এ খোলে। দ্বিতীয় সারিতে bot এর
private chat আর বন্ধু invite করার button থাকে। Message এ বলা থাকে
প্রায় ২ মিনিট লাগবে, ফ্রি, আর ফোন নম্বর গোপন থাকবে।

সৎ সীমাবদ্ধতা: **যে user কখনো bot start করেনি, Telegram bot তাকে
private DM পাঠাতে পারে না।** তাই group welcome button টাই onboarding এর
প্রবেশপথ। User button চেপে app খুলে profile সম্পূর্ণ করলেই join টা
converted হয়, কতক্ষণে convert হলো তা রাখা হয়, source হিসেবে user ও
profile এ `group` বসে, আর তখন bot private welcome পাঠায়। Referral
থেকে এলে source `referral`, অন্য সব ক্ষেত্রে `direct`।

২৪ ঘণ্টা পরেও profile না হলে hourly automation গ্রুপে একটা নরম
reminder দিতে পারে। শর্তগুলো কড়া: দিনে সর্বোচ্চ এক batch, এক batch এ
সর্বোচ্চ ৫ জন, শুধু যাদের public `@username` আছে তাদের tag, একই
মানুষকে জীবনে একবারই, converted বা গ্রুপ ছেড়ে যাওয়া কাউকে নয়, আর
admin panel এ group marketing বন্ধ থাকলে reminder ও বন্ধ।

Admin panel এর Telegram গ্রুপ অংশে group join, profile সম্পূর্ণ,
conversion rate, বাকি সদস্যের তালিকা আর source অনুযায়ী user/profile
দেখা যায়। Daily report এও আজকের group join, onboarding, মোট
conversion, বাকি সংখ্যা আর group/referral/direct source আসে।

### প্রতিদিনের marketing rhythm (automation নিজে করে)

| সময় (ঢাকা) | Post | বিবরণ |
|---|---|---|
| সকাল ৯টার পর | Profile highlight | শুধু যারা app এ অনুমতি দিয়েছেন তাদের profile, নাম ছবি ছাড়া শুধু বয়স, জেলা, পেশা, কেমন সঙ্গী খুঁজছেন। অনুমতি দেওয়া কেউ না থাকলে সাধারণ আমন্ত্রণ post |
| রাত ৮টার পর | আলোচনার প্রশ্ন | ৩২টা ঘূর্ণায়মান বাংলা প্রশ্ন, বিয়ে আর প্রবাসী জীবন নিয়ে, উত্তর comment এ |
| সোমবার সকাল | সফল match এর টিপস | সপ্তাহে একটা করে ব্যবহারিক টিপস |
| মঙ্গল ও শুক্র রাত | Premium এর নরম উল্লেখ | সপ্তাহে সর্বোচ্চ দুইবার, এর বেশি নয় |
| নতুন সদস্য এলেই | Welcome message | Join track করে বড় "ফ্রি প্রোফাইল তৈরি করুন" onboarding button, private chat আর বন্ধু invite buttonসহ |
| Join এর ২৪ ঘণ্টা পর | Onboarding reminder | Profile বাকি থাকলে দিনে এক batch এ সর্বোচ্চ ৫ জনকে tag, একই মানুষকে একবারই |

সব post এ app খোলার button আর গ্রুপ invite button থাকে। একই profile
৩০ দিনের মধ্যে দুইবার highlight হয় না। Admin panel এ post এর log,
welcome সংখ্যা, spam মোছা আর mute এর হিসাব দেখা যায়, daily report এও
গ্রুপের কার্যকলাপ আসে।

### ৩০ দিনের organic বৃদ্ধির ছন্দ

| সপ্তাহ | লক্ষ্য | যা হবে |
|---|---|---|
| ১ | ভিত্তি | প্রতিদিন highlight আর আলোচনা, pinned post থেকে app এ profile, সদস্যরা বন্ধু invite করলে referral Premium |
| ২ | আলোচনা জমানো | প্রশ্নের উত্তরে bot এর welcome আর command সক্রিয়, spam পরিষ্কার থাকায় গ্রুপ নিরাপদ মনে হবে |
| ৩ | বিশ্বাস তৈরি | টিপস post, যাচাই করা profile এর highlight, সফল match হলে (অনুমতি নিয়ে) গ্রুপে জানানো |
| ৪ | অভ্যাস তৈরি | সকাল রাতের ছন্দে সদস্যরা নিজে থেকে আসবে, invite link share বাড়বে, Premium উল্লেখ থেকে আয় শুরু |

কোনো কেনা সদস্য, ভুয়া engagement বা spam invite নয়। বৃদ্ধি আসবে
প্রতিদিনের কাজের post, referral আর সদস্যদের নিজের invite থেকে।

## Before public launch checklist

1. Owner creates the bot in BotFather and sets `BOT_TOKEN` and `APP_URL` (steps above).
2. Deploy on Render free + Turso free (steps above). Verify `/health` says
   `"database":"turso"` so data survives restarts.
3. Test Telegram login inside the real bot (initData validation path).
4. Stars payment code is complete. Before launch: set `WEBHOOK_SECRET`, register the webhook with that secret, do one real small test purchase end to end (steps in the Payment section below), then set `STARS_ENABLED=1`.
5. Bangladesh pricing defaults: premium monthly 250 Stars, weekly trial 75 Stars, boost 50 Stars, verified application 100 Stars. Change them in env if needed.
6. Daily moderation routine: check `GET /api/admin/reports`, ban scammers fast, review new profiles. The admin API needs a small admin page or curl usage; a simple page can be added.
7. Seed data must never be loaded in production. Demo profiles are only from `npm run seed`, and the seed script now refuses to run in production or against Turso.
8. Back up the Turso database regularly once real users join (Turso dashboard export).
9. Verified badge (100 Stars) is decided by automated profile checks, not manual approval and not government ID verification. Admin only overrides exceptions from the decision log.

## Files

- `server.js` backend, API, webhook, static serving
- `db.js` database adapter: Turso HTTP API in production, local SQLite in dev
- `render.yaml` Render Blueprint for one-click free deploy
- `api/index.js` + `vercel.json` Vercel serverless entry and config
- `netlify.toml` + `netlify/functions/api.js` (whole app) +
  `netlify/functions/daily.js` (scheduled daily automation) +
  `netlify/lib/adapter.js` (Netlify event to Node handler conversion)
- `automation.js` admin automation engine (moderation, verification, quality, report, engagement, cleanup, group marketing)
- `group.js` Telegram group automation: join tracking, onboarding welcome/reminder funnel, commands, anti-spam, daily marketing posts
- `public/index.html` the whole Mini App frontend
- `public/admin.html` admin automation dashboard (Bangla labels)
- `public/privacy.html`, `public/terms.html`
- `seed.js` fake demo profiles for local testing
- `test.js` tests (Turso mock, integration, automation, Stars payment with mock Telegram API, BD pricing, weekly pack, verified auto-approval, auto-rejection refund, borderline checklist, 7-day expiry, manual override, Telegram group welcome/onboarding funnel/conversion/reminder/source attribution/commands/spam/mute/marketing)
- `.env.example` environment template
