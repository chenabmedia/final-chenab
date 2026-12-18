# CHENAB Media — Official Website (`chenabmedia.in`)

Official web platform for **CHENAB Media**, an independent music company and record label based in the Chenab Valley, Jammu & Kashmir, India (`chenabmedia.in`).

Design principle: **Less noise. Strong identity. Music first.**

---

## Architecture Overview (Zero-Budget Split Production)

- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS v4 deployed as a static SPA on **Firebase Hosting (Spark plan)** under project **`chenab-media-in`**.
- **Public Data Layer:** Public routes read published content directly from **Cloud Firestore `(default)`** (Standard Edition, Native mode, `asia-south1`) via `src/lib/cmsContext.tsx` with zero reliance on the Express backend and zero sample/placeholder data rendered publicly.
- **Admin & Media Backend:** Standalone **Express API service** (`server.ts` -> `dist-server/server.js`) compatible with free-tier Node/Docker hosts (e.g., Render), handling Firebase Auth ID-token verification, RBAC (`super_admin` / `admin` / `editor`), ImageKit uploads, CMS publishing, and migration workflows.
- **API Routing & CORS:**
  - In development, frontend API calls use relative `"/api/..."` routed by Vite/Express on port `3000`.
  - In production builds, `src/lib/apiUrl.ts` requires `VITE_API_BASE_URL` (e.g., `https://api.chenabmedia.in`) and never silently sends API traffic to Firebase Hosting's relative `/api` path.
  - `src/server/corsConfig.ts` enforces strict origin allowlisting for `https://chenabmedia.in`, `https://www.chenabmedia.in`, `https://admin.chenabmedia.in` (plus explicit HTTPS origins in `CORS_ALLOWED_ORIGINS`), returning `403` for unknown origins and never using `*`.

---

## Routes Included

| Route | Purpose |
| --- | --- |
| `/` | Homepage (Hero, Featured Releases, Artists, About, Upcoming Events, Demo Submission) |
| `/music` | Filterable & searchable music catalogue + archival index + release detail modal |
| `/artists` | Artists directory + editorial profile modal |
| `/about` | About CHENAB Media & label focus pillars |
| `/events` | Upcoming showcases & live schedule |
| `/submit-demo` | Validated demo submission workflow (writes to Firestore with server-side/rules validation) |
| `/contact` | Label department directory & inquiry submission |
| `/ticket` | Razorpay-ready event ticketing portal |
| `/privacy` | Privacy Policy |
| `/terms` | Terms & Conditions |
| `/refund-policy` | Refund & Cancellation Policy |
| `/admin` | Protected CHENAB Admin Portal, CMS Publisher & ImageKit Media Library |

---

## Project Structure

```text
├── index.html                        # Entry HTML, SEO defaults, JSON-LD, Google Fonts
├── firebase.json                     # Firebase Hosting (static dist/ SPA) + Firestore rules/indexes
├── .firebaserc                       # Default Firebase project: chenab-media-in
├── firebase-applet-config.json       # Non-secret client config for chenab-media-in
├── firestore.rules                   # Public read (published only) & strict admin RBAC rules
├── server.ts                         # Express API server (dev Vite middleware + production API/static)
├── Dockerfile                        # Multi-stage Node 22 container for standalone Express host
├── scripts/
│   └── validate-docker-env.mjs       # Build-time guard requiring non-placeholder VITE_FIREBASE_API_KEY
├── docs/
│   ├── IMAGEKIT_BACKEND_SETUP.md     # Active Firebase Hosting (Spark) + Express + ImageKit guide
│   └── CLOUD_RUN_DEPLOYMENT.md       # [HISTORICAL / OBSOLETE] Legacy Cloud Run reference
├── tests/                            # Architecture, CORS, API URL, prod smoke, upload & config tests
└── src/
    ├── components/                   # Reusable UI (Navbar, Footer, MediaFrame, Modals, PageHeader)
    ├── data/
    │   ├── siteConfig.ts             # Brand identity, navigation & legal/contact config
    │   └── sampleCatalog.ts          # Admin-only migration baseline (strictly filtered from public UI)
    ├── lib/
    │   ├── apiUrl.ts                 # Central API URL resolver (dev relative vs prod VITE_API_BASE_URL)
    │   ├── adminApi.ts               # Authenticated Express API client
    │   ├── cmsContext.tsx            # Direct Firestore public CMS reader (optional dev/API fallback)
    │   ├── firebase.ts               # Firebase client SDK init (chenab-media-in, (default) Standard DB)
    │   └── adminRbac.ts              # Shared RBAC & anti-lockout validation rules
    ├── server/
    │   ├── corsConfig.ts             # Strict origin-allowlisted CORS middleware
    │   ├── firebaseAdmin.ts          # Firebase Admin SDK + token/role verification
    │   ├── imagekitClient.ts         # Fail-closed ImageKit server uploader
    │   └── mediaSecurity.ts          # Bounded memory upload, MIME/header validation & concurrency lock
    └── pages/                        # Public routes + AdminPortalPage
```

---

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Create `.env.local` from `.env.example` and set your Firebase Web API key (plus any local ImageKit credentials for admin uploads):

```bash
cp .env.example .env.local
```

Required client variable in `.env.local`:

```bash
VITE_FIREBASE_API_KEY="<your-chenab-media-in-web-api-key>"
```

3. Start the local dev server on port `3000`:

```bash
npm run dev
```

4. Run TypeScript checks, unit/architecture tests, production build, and smoke tests:

```bash
npm run lint
npm run build
npx tsx --test src/lib/adminRbac.test.ts src/lib/mediaUtils.test.ts src/lib/validation.test.ts src/lib/migrationFilter.test.ts tests/public.no-sample.test.ts tests/media.upload-unit.test.ts tests/firebase.config.test.ts tests/architecture.api-cors-docker.test.ts tests/backend.prod-smoke.test.ts
```

---

## Building & Deploying

See **`docs/IMAGEKIT_BACKEND_SETUP.md`** for the complete production checklist covering:

1. Building the Firebase Hosting SPA (`VITE_FIREBASE_API_KEY` + `VITE_API_BASE_URL` + `npm run build:client`).
2. Deploying `hosting` and `firestore:rules` to `chenab-media-in` via Firebase CLI.
3. Building and running the standalone Express backend (`Dockerfile` with `--build-arg VITE_FIREBASE_API_KEY=...` or `npm run build:server && npm start`), configuring ImageKit secrets, and connecting `CORS_ALLOWED_ORIGINS`.
