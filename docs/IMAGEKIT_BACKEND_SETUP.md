# CHENAB Media — Firebase Hosting (Spark) + Standalone Express + ImageKit Production Guide

This guide documents the active zero-budget production architecture for **CHENAB Media** (`chenabmedia.in`), targeting Firebase project **`chenab-media-in`** and the **`(default)`** Cloud Firestore **Standard Edition** database (Firestore Native mode, region `asia-south1`, Firebase Spark plan).

---

## 1. Split Deployment Architecture

| Layer | Host / Service | Purpose |
| :--- | :--- | :--- |
| **Public & Admin SPA Frontend** | **Firebase Hosting (Spark Plan)** | Serves the static Vite bundle (`dist/`) on `chenabmedia.in`, `www.chenabmedia.in`, and `admin.chenabmedia.in`. |
| **Public CMS Reads** | **Cloud Firestore `(default)` (Standard Edition)** | Public pages read published catalog, artists, events, and editorial copy directly from Firestore without requiring Express. |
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
  - `https://chenab-media-in.web.app`
  - `https://chenab-media-in.firebaseapp.com`
- **Optional additional origins:** Comma-separated exact `https://` origins in `CORS_ALLOWED_ORIGINS` (wildcards `*`, paths, queries, and credentials are rejected).
- **Development origins:** `http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:5173`, `http://127.0.0.1:5173` are allowed only when `NODE_ENV !== 'production'` and `STRICT_ADMIN_SDK !== 'true'`.
- **Rejection policy:** Any disallowed `Origin` header receives HTTP `403` JSON (`Origin not allowed by CORS policy.`) with **no** `Access-Control-Allow-Origin` header and `Vary: Origin`. Wildcard `*` is never emitted.
- **Auth & RBAC preserved:** Protected `/api/admin/*` routes still require a verified Firebase ID token (`Authorization: Bearer <idToken>`) and Firestore `admins/{uid}` role validation (`super_admin`, `admin`, `editor`).

---

## 4. Sole Super Admin Ownership & Anti-Lockout Protections

- **No public registration:** There is no public signup or claim endpoint.
- **Sole Permitted `super_admin` (`shahtohid722@gmail.com`):** Only the verified Google account `shahtohid722@gmail.com` (with `email_verified === true`) may hold or receive the `super_admin` role. `BOOTSTRAP_ADMIN_EMAIL` overrides for non-owner addresses are ignored server-side, any unexpected non-owner `super_admin` Firestore records are distrusted (`403 SUPER_ADMIN_OWNERSHIP_REQUIRED`), and only the primary owner can bootstrap via `POST /api/admin/bootstrap-super-admin` or manage admin accounts/roles (`POST /api/admin/admins`, `DELETE /api/admin/admins/:uid`).
- **Least-Privilege Editor & Admin Enforcement (3 Layers):** `firestore.rules`, `src/server/firebaseAdmin.ts`, and `src/lib/adminRbac.ts` all enforce:
  1. Non-owner accounts can receive only `admin` or `editor` roles — never `super_admin`.
  2. No account can demote, suspend, replace, or delete `shahtohid722@gmail.com`.
  3. `editor` accounts cannot publish live CMS changes, manage admins, replace media URLs/binaries, delete assets, or read `auditLogs`.

---

## 5. Standalone Express Backend Environment Variables & Credentials (Render)

Configure these strictly in your external backend host's secret environment (never `VITE_` prefixed, never committed to Git):

```bash
NODE_ENV="production"
STRICT_ADMIN_SDK="true"
FIREBASE_SERVICE_ACCOUNT_JSON='{"type":"service_account","project_id":"chenab-media-in",...}'
BOOTSTRAP_ADMIN_EMAIL="shahtohid722@gmail.com"
IMAGEKIT_PUBLIC_KEY="public_..."
IMAGEKIT_PRIVATE_KEY="private_..."
IMAGEKIT_URL_ENDPOINT="https://ik.imagekit.io/<your_imagekit_id>"
# Optional: extra exact HTTPS origins beyond built-in production defaults
CORS_ALLOWED_ORIGINS=""
```

- **Firebase Admin SDK credentials on Render:**
  - Set `FIREBASE_SERVICE_ACCOUNT_JSON` (minified JSON string of a service account key scoped exclusively to `chenab-media-in`) OR mount a Secret File at `/etc/secrets/firebase-service-account.json` with `GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/firebase-service-account.json`.
  - On startup, `src/server/firebaseAdmin.ts` validates the JSON structure, normalizes escaped newlines in `private_key`, verifies `project_id === "chenab-media-in"`, never logs secrets, and exposes safe credential readiness booleans on `GET /api/admin/auth/status`.
  - If credentials or IAM permissions are missing on Render, protected `/api/admin/*` routes fail closed with HTTP `503` (`ADMIN_SDK_CREDENTIALS_INVALID` or `ADMIN_SDK_AUTH_UNAVAILABLE`) instead of misreporting valid Google sign-ins as `401` or `403`.
- **Firebase Auth ID-token revocation checking:**
  - When `NODE_ENV=production` or `STRICT_ADMIN_SDK=true`, `verifyIdToken(token, true)` is enforced unconditionally on every protected `/api/admin/*` call (even if `FIREBASE_CHECK_REVOKED="false"` is set). Revoked sessions are rejected immediately with HTTP `401`.
  - **IAM requirement:** Ensure the backend service account holds **Cloud Datastore User (`roles/datastore.user`)** and **Firebase Authentication Viewer (`roles/firebaseauth.viewer`)** on `chenab-media-in`.
- **Production fail-closed rules:** When `NODE_ENV=production` or `STRICT_ADMIN_SDK=true`:
  - Client-side admin Firestore fallback is disabled (`clientFallbackAllowed: false`).
  - Missing or invalid ImageKit credentials reject uploads with HTTP `503` (`IMAGEKIT_NOT_CONFIGURED`) before buffering binaries; local `.media-uploads/` preview storage is disabled.
- **Health check endpoint:** `GET /api/health` returns `{ ok: true, projectId: "chenab-media-in", firestoreDatabaseId: "(default)", runtimeMode: "production" }`.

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

## 7. Firebase Google Authentication & Authorized Domains Checklist

In Firebase Console (`chenab-media-in` -> **Authentication -> Settings -> Authorized domains**), ensure these exact domains are present:
- `chenabmedia.in`
- `www.chenabmedia.in`
- `admin.chenabmedia.in`
- `chenab-media-in.web.app`
- `chenab-media-in.firebaseapp.com`

Also verify in **Google Cloud Console -> APIs & Services -> Credentials**:
1. The Browser OAuth 2.0 Web Client includes `https://chenabmedia.in`, `https://www.chenabmedia.in`, `https://admin.chenabmedia.in`, `https://chenab-media-in.web.app`, and `https://chenab-media-in.firebaseapp.com` under **Authorized JavaScript origins**, and `https://chenab-media-in.firebaseapp.com/__/auth/handler` under **Authorized redirect URIs**.
2. The `VITE_FIREBASE_API_KEY` HTTP referrer restriction allows `https://chenabmedia.in/*`, `https://www.chenabmedia.in/*`, `https://admin.chenabmedia.in/*`, and `https://chenab-media-in.web.app/*` (and `chenab.onrender.com` if Render serves `/admin`).
3. If `auth/invalid-continue-uri` or `auth/unauthorized-domain` ever occurs during Google sign-in, confirm the origin matches an authorized domain and the client browser supports popup auth (third-party popup blockers or strict WebViews fall back cleanly with clear diagnostics).

---

## 8. Firebase Hosting & Firestore Configuration (`firebase.json`)

`firebase.json` is intentionally configured for static Hosting on the Spark plan and the `(default)` Firestore database:
- `"firestore": { "rules": "firestore.rules", "indexes": "firestore.indexes.json" }`
- Deploy Firestore rules & indexes to `(default)`: `firebase deploy --only firestore --project chenab-media-in`
- `"hosting.public": "dist"` with only the SPA fallback rewrite `"**" -> "/index.html"` (no `/api/**` rewrite to Cloud Run).
