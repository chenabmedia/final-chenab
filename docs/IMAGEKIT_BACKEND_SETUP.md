# CHENAB Media — Firebase Hosting (Spark) + Standalone Express + ImageKit Production Guide

This guide documents the active zero-budget production architecture for **CHENAB Media** (`chenabmedia.in`), targeting Firebase project **`chenab-media-production`** and the standard **`(default)`** Firestore database (region `asia-south1`).

---

## 1. Split Deployment Architecture

| Layer | Host / Service | Purpose |
| :--- | :--- | :--- |
| **Public & Admin SPA Frontend** | **Firebase Hosting (Spark Plan)** | Serves the static Vite bundle (`dist/`) on `chenabmedia.in`, `www.chenabmedia.in`, and `admin.chenabmedia.in`. |
| **Public CMS Reads** | **Cloud Firestore `(default)`** | Public pages read published catalog, artists, events, and editorial copy directly from Firestore without requiring Express. |
| **Admin Portal & Media API** | **Standalone Express Service** (e.g. Render free-tier Web Service via Node or `Dockerfile`) | Handles Firebase ID-token verification, RBAC (`super_admin` / `admin` / `editor`), ImageKit uploads, CMS publishing, and migration safeguards. |
| **Media CDN** | **ImageKit** | Stores and serves uploaded release covers, artist portraits, posters, and editorial photography. |

Because Firebase Hosting on the Spark plan serves static assets only and does **not** proxy `/api/**` to Cloud Run, `firebase.json` keeps only the SPA catch-all rewrite (`"**" -> "/index.html"`). Admin API calls from the browser go directly to the external Express API origin configured at frontend build time via `VITE_API_BASE_URL`.

---

## 2. Frontend API URL Resolution (`VITE_API_BASE_URL`)

Frontend API callers (`src/lib/adminApi.ts` and `src/lib/cmsContext.tsx`) resolve endpoints through `src/lib/apiUrl.ts`:

- **Development (`import.meta.env.DEV === true`):** Preserves relative `"/api/..."` requests handled by the local Express/Vite dev server on port `3000`.
- **Production (`import.meta.env.DEV === false`):**
  - Strictly requires `VITE_API_BASE_URL` to be an absolute `https://` origin (for example, `https://api.chenabmedia.in` or `https://<your-express-service>.onrender.com`).
  - Relative `"/api"` requests are **never** silently sent to Firebase Hosting (which would return `index.html`).
  - If `VITE_API_BASE_URL` is missing or invalid in production:
    - Public routes continue reading directly from Firestore `(default)` and skip optional `/api/cms/published` fallback cleanly.
    - `/admin` displays an explicit **Admin Backend Configuration Error** alerting operators to set `VITE_API_BASE_URL`, with client-side admin Firestore fallback strictly disabled.

Build the static frontend for Firebase Hosting with both public client build variables supplied in CI or `.env.local` (never committed to Git):

```bash
VITE_FIREBASE_API_KEY="<production-web-api-key>" \
VITE_API_BASE_URL="https://<your-express-api-origin>" \
npm run build:client
```

> Note: Firebase Web API keys are public project identifiers (restricted by HTTP referrers in Google Cloud Console), not backend secrets, yet must never be hardcoded in committed source files.

---

## 3. Express Backend CORS & Authentication (`src/server/corsConfig.ts`)

Because the Firebase Hosting frontend and Express API live on separate origins, `server.ts` mounts strict origin-allowlisted CORS on `/api`:

- **Default production allowlist:**
  - `https://chenabmedia.in`
  - `https://www.chenabmedia.in`
  - `https://admin.chenabmedia.in`
- **Optional additional origins:** Comma-separated exact `https://` origins in `CORS_ALLOWED_ORIGINS` (wildcards `*`, paths, queries, and credentials are rejected).
- **Development origins:** `http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:5173`, `http://127.0.0.1:5173` are allowed only when `NODE_ENV !== 'production'` and `STRICT_ADMIN_SDK !== 'true'`.
- **Rejection policy:** Any disallowed `Origin` header receives HTTP `403` JSON (`Origin not allowed by CORS policy.`) with **no** `Access-Control-Allow-Origin` header and `Vary: Origin`. Wildcard `*` is never emitted.
- **Auth & RBAC preserved:** Protected `/api/admin/*` routes still require a verified Firebase ID token (`Authorization: Bearer <idToken>`) and Firestore `admins/{uid}` role validation (`super_admin`, `admin`, `editor`).

---

## 4. Super Admin Bootstrap & Anti-Lockout Protections

- **No public registration:** There is no public signup or claim endpoint.
- **Primary Owner Bootstrap:** Only the verified Google account matching `BOOTSTRAP_ADMIN_EMAIL` (default `shahtohid722@gmail.com`, with `email_verified === true`) can call `POST /api/admin/bootstrap-super-admin` (or click **Bootstrap Super Admin Doc** under **Admins & Roles**) to create `admins/{uid}` (`role: "super_admin"`, `active: true`).
- **Anti-Lockout Enforcement (3 Layers):** `firestore.rules`, `src/server/firebaseAdmin.ts`, and `src/lib/adminRbac.ts` all reject:
  1. Non-`super_admin` attempts to modify or assign any role.
  2. Self-demotion, self-suspension, or self-deletion by any `super_admin`.
  3. Demotion, suspension, or deletion of the bootstrapped primary owner (`shahtohid722@gmail.com`).
  4. Demotion, suspension, or deletion of the last active `super_admin`.

---

## 5. Standalone Express Backend Environment Variables & Credentials

Configure these strictly in your external backend host's secret environment (never `VITE_` prefixed, never committed to Git):

```bash
NODE_ENV="production"
STRICT_ADMIN_SDK="true"
BOOTSTRAP_ADMIN_EMAIL="shahtohid722@gmail.com"
IMAGEKIT_PUBLIC_KEY="public_..."
IMAGEKIT_PRIVATE_KEY="private_..."
IMAGEKIT_URL_ENDPOINT="https://ik.imagekit.io/<your_imagekit_id>"
# Optional: comma-separated extra HTTPS frontend origins (e.g., https://chenab-media-production.web.app)
CORS_ALLOWED_ORIGINS="https://chenab-media-production.web.app,https://chenab-media-production.firebaseapp.com"
```

- **Firebase Auth ID-token revocation checking:**
  - When `NODE_ENV=production` or `STRICT_ADMIN_SDK=true`, `verifyIdToken(token, true)` is enforced unconditionally on every protected `/api/admin/*` call (even if `FIREBASE_CHECK_REVOKED="false"` is set). Revoked sessions are rejected immediately with HTTP `401`.
  - Outside production (`NODE_ENV !== 'production'` and `STRICT_ADMIN_SDK !== 'true'`), revocation checking also defaults to enabled and may only be disabled explicitly for local emulator/offline debugging via `FIREBASE_CHECK_REVOKED="false"`.
  - **IAM requirement & runtime trade-off:** Checking token revocation queries Firebase Auth token metadata per protected request. Ensure the backend runtime service account holds **Firebase Authentication Viewer (`roles/firebaseauth.viewer`)** alongside **Cloud Datastore User (`roles/datastore.user`)** on `chenab-media-production`, and account for the extra Firebase Auth lookup (~10–40 ms) on admin endpoints.
- **Firebase Admin SDK credentials on non-GCP hosts (e.g., Render):** Provide `GOOGLE_APPLICATION_CREDENTIALS` pointing to a secure mounted credential file or `FIREBASE_SERVICE_ACCOUNT_JSON` (injected exclusively via host secrets, never committed) scoped to `chenab-media-production`.
- **Production fail-closed rules:** When `NODE_ENV=production` or `STRICT_ADMIN_SDK=true`:
  - Client-side admin Firestore fallback is disabled (`clientFallbackAllowed: false`).
  - Missing or invalid ImageKit credentials reject uploads with HTTP `503` (`IMAGEKIT_NOT_CONFIGURED`) before buffering binaries; local `.media-uploads/` preview storage is disabled.
- **Health check endpoint:** `GET /api/health` returns `{ ok: true, projectId: "chenab-media-production", firestoreDatabaseId: "(default)", runtimeMode: "production" }`.

---

## 6. Docker Build (`Dockerfile`)

The container image validates client build arguments via `scripts/validate-docker-env.mjs` before compiling, never hardcodes or echoes keys, and does not persist `VITE_FIREBASE_API_KEY` into the final `runner` stage `ENV`:

```bash
docker build \
  --build-arg VITE_FIREBASE_API_KEY="<firebase-web-api-key>" \
  --build-arg VITE_API_BASE_URL="https://<your-express-api-origin>" \
  -t chenab-media-api .
```

- If `VITE_FIREBASE_API_KEY` is omitted, blank, contains whitespace, or uses a placeholder value, `scripts/validate-docker-env.mjs` aborts the Docker build cleanly with exit code `1`.
- The `runner` stage runs `npm ci --omit=dev` under the non-root `node` user and listens on `0.0.0.0:${PORT:-3000}`.

---

## 7. Authorized Domains (Firebase Authentication)

In Firebase Console (`chenab-media-production` -> **Authentication -> Settings -> Authorized domains**), ensure these domains are present:
- `chenabmedia.in`
- `www.chenabmedia.in`
- `admin.chenabmedia.in`
- `chenab-media-production.web.app` / `chenab-media-production.firebaseapp.com` (if previewed on default Hosting domains)

---

## 8. Firebase Hosting Configuration (`firebase.json`)

`firebase.json` is intentionally configured for static Hosting on the Spark plan:
- `"firestore": { "rules": "firestore.rules", "indexes": "firestore.indexes.json" }`
- `"hosting.public": "dist"` with only the SPA fallback rewrite `"**" -> "/index.html"` (no `/api/**` rewrite to Cloud Run).
