# Bid desk

A phone-friendly web app for reviewing and changing Amazon Sponsored Products bids, based on ACOS and product margin.

- Reads ad results and live bids through agentcentral, for one Amazon Ads profile only (the Persik cloth and pads account).
- Suggests a bid for each keyword and product target from your margin, your target ACOS and your rules.
- Changes live bids only after you review the list on a review screen and tap Apply. The server refuses any list you didn't review.
- Password login. Every page and API route checks it.

## How a suggested bid is worked out

Margin before ads is your break-even ACOS. Target ACOS is what you set per product, or break-even if blank.
For each keyword: sales per click × target ACOS = the most you can pay per click. The suggestion moves the current bid toward that number, capped by your biggest raise and cut per change, and kept between your lowest and highest bid. Keywords with clicks and no orders come down by your biggest cut. Keywords with fewer clicks than your minimum are left alone.

## Set up on Vercel

1. Import this repo in Vercel (New Project > Import Git Repository). Framework: Next.js. No build settings to change.
2. In Project > Settings > Environment Variables, add the names in `.env.example`:
   - `APP_PASSWORD`: the password you'll type on the login screen.
   - `SESSION_SECRET`: a long random string. One way to make it: `openssl rand -base64 48`.
   - `AGENT_CENTRAL_API_KEY`: your `ac_live_` key from the agentcentral dashboard Keys tab.
   - `ALLOWED_ADS_PROFILE_ID`: `1324321828767311`. The app refuses to read or change anything if the key points at another ad account.
3. Storage for margins, rules and change history (optional, but needed for history):
   - **Supabase:** run `supabase/schema.sql` in your Supabase project, set the secret's hash as the file says, then add `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `BIDDESK_DB_SECRET` to Vercel. The tables stay locked; Bid desk reaches them only through the secret-checked functions.
   - **Or Upstash Redis** from the Vercel Marketplace, which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
   - With neither, margins and rules stay on each phone and there's no history.
4. Deploy, open the site on your phone, sign in, and use Share > Add to Home Screen.

Keys go into Vercel only. Never commit them.

## Develop

```
npm install
cp .env.example .env.local   # fill in values
npm run dev
npm test                     # bid rule tests
```

## Product margins

`lib/products.ts` holds starting margins:
- Window & Glass Cloth (B075Y2LG8V): 49%, from an older cost sheet. Offered as a button, not used until you pick it.
- Swiffer pads (B0GCBJNSPQ): −15.4%, from Sellerboard. Used until you type your own.

Anything you type on the Margins tab replaces these.
