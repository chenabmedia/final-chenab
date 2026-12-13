# CHENAB Media — Official Website (`final-chenab`)

Official web platform for **CHENAB Media**, an independent music company and record label based in the Chenab Valley, Jammu & Kashmir, India (`chenabmedia.in`).

Design principle: **Less noise. Strong identity. Music first.**

---

## Tech Stack

- **React 19 + TypeScript + Vite**
- **Tailwind CSS v4** (strict monochrome palette: `#0A0A0A`, `#F5F5F5`, `#999999`, subtle dark hairline borders)
- **Lucide Icons** (`lucide-react`)
- **Zero backend lock-in** — structured local sample catalogue data so the site deploys immediately on Cloudflare Pages or Vercel

---

## Routes Included

| Route | Purpose |
| --- | --- |
| `/` | Homepage (Hero, Featured Releases, Artists, About, Upcoming Events, Demo Submission) |
| `/music` | Filterable & searchable music catalogue + archival index + release detail modal |
| `/artists` | Artists directory + editorial profile modal |
| `/about` | About CHENAB Media & label focus pillars |
| `/events` | Upcoming showcases & live schedule |
| `/submit-demo` | Validated demo submission workflow |
| `/contact` | Label department directory (placeholder emails) & inquiry form |
| `/ticket` | Razorpay-ready event ticketing portal (no fake payment processing) |
| `/privacy` | Privacy Policy |
| `/terms` | Terms & Conditions |
| `/refund-policy` | Refund & Cancellation Policy (prepared for Razorpay merchant compliance) |

---

## Project Structure

```text
├── index.html                        # Entry HTML, SEO defaults, JSON-LD, Google Fonts
├── public/_redirects                 # Cloudflare Pages SPA fallback routing
├── vercel.json                       # Vercel SPA fallback routing
├── .env.example                      # Public environment variables for future integrations
└── src/
    ├── assets/images/                # Optimised monochrome editorial imagery
    ├── components/                   # Reusable UI (Navbar, Footer, MediaFrame, Modals, PageHeader)
    ├── data/
    │   ├── siteConfig.ts             # Brand identity, navigation, social & contact placeholders
    │   └── sampleCatalog.ts          # Clearly separated sample releases, artists, events & tickets
    ├── lib/
    │   ├── router.tsx                # Lightweight History API client router
    │   ├── seo.ts                    # Per-route <title>, OpenGraph, and canonical metadata
    │   ├── validation.ts             # Pure validation, filtering, and ticket math utilities
    │   ├── validation.test.ts        # Unit tests (node:test via tsx)
    │   └── payments/
    │       └── razorpayAdapter.ts    # Isolated Razorpay readiness layer
    ├── pages/                        # All 11 routes + 404 fallback
    └── types/
        └── domain.ts                 # Current & future expansion contracts (accounts, royalties, QR tickets)
```

---

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Create a local environment file from `.env.example`:

```bash
cp .env.example .env.local
```

3. Start the development server on port `3000`:

```bash
npm run dev
```

4. Run TypeScript checks, unit tests, and production build:

```bash
npm run lint
npx tsx --test src/lib/validation.test.ts
npm run build
```

---

## Replacing Placeholder Content

All sample releases, artists, events, and ticket categories are isolated inside:

- `src/data/sampleCatalog.ts`
- `src/data/siteConfig.ts`

Replace the entries in those two files with official CHENAB Media releases, streaming URLs, portraits, social handles, and contact emails when ready to go live.

---

## Future Razorpay Integration (`/ticket`)

Ticketing logic is intentionally separated into `src/lib/payments/razorpayAdapter.ts`:

1. Complete Razorpay merchant KYC using `/privacy`, `/terms`, and `/refund-policy`.
2. Add your public key `VITE_RAZORPAY_KEY_ID` to Cloudflare Pages or Vercel environment variables.
3. Keep `RAZORPAY_KEY_SECRET` strictly on a server-side endpoint (Cloudflare Workers or Vercel Functions) that creates orders, verifies webhook signatures, and issues QR passes.

---

## Connecting to GitHub (`final-chenab`)

From the project root:

```bash
git init
git add .
git commit -m "Initial CHENAB Media official website"
git branch -M main
git remote add origin https://github.com/<your-github-username>/final-chenab.git
git push -u origin main
```

---

## Deploying to Cloudflare Pages or Vercel (`chenabmedia.in`)

### Cloudflare Pages
1. Open **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Select the `final-chenab` repository.
3. Set **Build command** to `npm run build` and **Build output directory** to `dist`.
4. Add `VITE_SITE_URL=https://chenabmedia.in` under **Environment Variables**.
5. Under **Custom Domains**, connect `chenabmedia.in` and `www.chenabmedia.in`. (`public/_redirects` handles SPA routing automatically.)

### Vercel
1. Import `final-chenab` in the Vercel dashboard.
2. Keep the detected **Vite** preset (`npm run build`, output `dist`).
3. Add `VITE_SITE_URL=https://chenabmedia.in` in Project Settings → Environment Variables.
4. Connect `chenabmedia.in` under **Domains**. (`vercel.json` handles SPA routing automatically.)
