# [HISTORICAL / OBSOLETE] CHENAB Media — Legacy Google Cloud Run Deployment Guide

> **STATUS: HISTORICAL / OBSOLETE — DO NOT USE FOR PRODUCTION DEPLOYMENT**
>
> This document describes a superseded billing-enabled Google Cloud Run deployment targeting the legacy `chenab-media-in` project and named Enterprise database (`ai-studio-chenabmediaoffic-ff0fb717-4f44-4977-8543-e88eaebed49d`).
>
> **Active architecture:** CHENAB Media now targets **`chenab-media-production`** with the standard **`(default)`** Firestore database under a zero-budget split deployment:
> - **Frontend:** Static SPA on **Firebase Hosting (Spark plan)**
> - **Backend:** Separately hosted **Express API service** (Node/Docker, compatible with free-tier providers such as Render) connected via `VITE_API_BASE_URL` and explicit origin-allowlisted CORS
>
> Follow **`docs/IMAGEKIT_BACKEND_SETUP.md`** and **`README.md`** for all active setup, Docker build, environment variable, and deployment instructions.

---

Legacy Target Project (Deprecated): `chenab-media-in`
Legacy Named Firestore Database (Deprecated): `ai-studio-chenabmediaoffic-ff0fb717-4f44-4977-8543-e88eaebed49d`
Primary Super Admin Email: `shahtohid722@gmail.com`

---

## 1. Separated IAM Roles by Identity (Least Privilege — Legacy Reference Only)

Never grant `roles/owner`, `roles/editor`, `roles/firebase.admin`, or `roles/secretmanager.admin` to the Cloud Run runtime or Cloud Build service accounts.

### A. Deployment Identity (Operator / CI running `gcloud run deploy --source .` & `firebase deploy`)

| Role | Scope | Purpose | Auto-Granted or Explicit |
| :--- | :--- | :--- | :--- |
| `roles/run.sourceDeveloper` | Project `chenab-media-in` | Upload source & trigger Cloud Run source builds (`gcloud run deploy --source .`) | Explicit (unless Project Owner) |
| `roles/run.admin` | Project `chenab-media-in` *(or Service)* | Configure Cloud Run service settings and set public `--allow-unauthenticated` (`run.services.setIamPolicy`) | Explicit (unless Project Owner) |
| `roles/serviceusage.serviceUsageConsumer` | Project `chenab-media-in` | Enable/invoke Google Cloud Run, Cloud Build, Artifact Registry, and Secret Manager APIs | Explicit (unless Project Owner) |
| `roles/iam.serviceAccountUser` | **Scoped to** `chenab-media-api-sa` *(and custom build SA if used)* | Attach runtime SA (`iam.serviceAccounts.actAs`) during deploy | Explicit |
| `roles/secretmanager.admin` | Project `chenab-media-in` | Create the 3 ImageKit secrets and upload initial versions | Explicit (setup only) |
| `roles/resourcemanager.projectIamAdmin` & `roles/iam.serviceAccountAdmin` | Project `chenab-media-in` | Create SAs & apply initial IAM bindings | Explicit (setup only) |
| `roles/firebasehosting.admin` & `roles/firebaserules.admin` | Project `chenab-media-in` | Deploy Hosting assets/rewrites and `firestore.rules` | Explicit (unless Project Owner) |

### B. Cloud Build Identity (Executes Docker build & pushes image to Artifact Registry)

Depending on project creation era/settings, Cloud Build uses one of three identities when running `gcloud run deploy --source .`:
1. **Newer GCP project default:** `[PROJECT_NUMBER]-compute@developer.gserviceaccount.com`
2. **Legacy Cloud Build default:** `[PROJECT_NUMBER]@cloudbuild.gserviceaccount.com`
3. **Recommended custom build SA (optional `--build-service-account`):** `chenab-media-build-sa@chenab-media-in.iam.gserviceaccount.com`

Verify which default build SA your project uses before deploying:
```bash
gcloud projects describe chenab-media-in --format="value(projectNumber)"
gcloud builds get-default-service-account --project="chenab-media-in"
```

| Role | Scope | Purpose | Auto-Granted or Explicit |
| :--- | :--- | :--- | :--- |
| `roles/run.builder` | Project `chenab-media-in` | Official predefined Cloud Run source-build role: grants Artifact Registry push/pull (`artifactregistry.repositories.*`), Cloud Build logging (`logging.logEntries.create`), source repo read, and Cloud Storage source object read (`storage.objects.get`) | **Explicit** on `[PROJECT_NUMBER]-compute@developer.gserviceaccount.com` or custom build SA; legacy `@cloudbuild.gserviceaccount.com` receives `roles/cloudbuild.builds.builder` automatically when Cloud Build API is enabled (grant `roles/run.builder` if not present) |
| Google-managed Service Agents (`service-[PROJECT_NUMBER]@serverless-robot-prod.iam.gserviceaccount.com`, `service-[PROJECT_NUMBER]@gcp-sa-cloudbuild.iam.gserviceaccount.com`) | Project `chenab-media-in` | Internal Cloud Run & Cloud Build orchestration | **Automatically granted by GCP** when `run.googleapis.com` and `cloudbuild.googleapis.com` are enabled |

### C. Cloud Run Runtime Identity (`chenab-media-api-sa@chenab-media-in.iam.gserviceaccount.com`)

| Role | Scope | Purpose | Auto-Granted or Explicit |
| :--- | :--- | :--- | :--- |
| `roles/datastore.user` | Project `chenab-media-in` **with IAM condition**: `resource.name == "projects/chenab-media-in/databases/ai-studio-chenabmediaoffic-ff0fb717-4f44-4977-8543-e88eaebed49d"` | Firestore data-plane reads/writes/transactions strictly on the named CHENAB Media database (excludes `(default)`) | Explicit |
| `roles/secretmanager.secretAccessor` | **Individually on each secret** (`IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`) | Read ImageKit credentials at container startup | Explicit |
| `roles/firebaseauth.viewer` *(Optional)* | Project `chenab-media-in` | **Only** needed if `FIREBASE_CHECK_REVOKED=true`; `verifyIdToken(token)` with `false` verifies signatures via public JWKS and needs zero IAM | Explicit (optional) |

---

## 2. Deterministic Builds & Upload Memory Sizing

- **Reproducible Package Manager:** Cloud Build & `Dockerfile` standardize on **`npm ci --legacy-peer-deps`** with committed `package-lock.json`. Build/lint/type tools (`vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `eslint`, `@firebase/eslint-plugin-security-rules`, `@types/multer`) live in `devDependencies` and are excluded from the runtime container via `npm ci --omit=dev`. `bun.lock` remains untouched/ignored by `.dockerignore` for AI Studio compatibility.
- **ImageKit Fail-Closed Production Behavior:** When `NODE_ENV=production` or `STRICT_ADMIN_SDK=true`, `POST /api/admin/media/upload` and `POST /api/admin/media/:id/replace` validate `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, and HTTPS `IMAGEKIT_URL_ENDPOINT` **before** buffering upload binaries, failing with HTTP `503` JSON (`IMAGEKIT_NOT_CONFIGURED`). Local `.media-uploads/` preview storage is permitted only in development.
- **Upload Memory Limits & Cloud Run Sizing Math:**
  - Per-file limit: **`10 MiB`** (`MAX_IMAGE_FILE_SIZE_BYTES`, preserved)
  - Per-request aggregate file cap: **`25 MiB`** (`MAX_UPLOAD_REQUEST_BYTES`, enforced both via `Content-Length` pre-check and mid-stream in `createBoundedMemoryStorage`)
  - In-process upload concurrency semaphore: **`2` simultaneous upload requests** per container (`MAX_CONCURRENT_UPLOADS`, returning HTTP `429 UPLOAD_CONCURRENCY_LIMIT` JSON when saturated)
  - **Worst-case per-instance RAM:**
    - Node.js 22 + Express + Firebase Admin SDK baseline: ~150–200 MiB
    - Active uploads (`2 × 25 MiB` buffered files + `2 × 10 MiB` serial ImageKit `Blob`/`FormData` copy): 70 MiB
    - Remaining concurrent lightweight API/static requests (`18` non-upload slots out of `--concurrency=20`, JSON capped at `2 MiB`): ~40 MiB
    - Total peak RSS/Heap: **~260–310 MiB**
  - **Recommended Cloud Run settings:** `--memory=1Gi`, `--cpu=1`, `--concurrency=20`, `--min-instances=0`, `--max-instances=3`, `--timeout=60`, providing ~3.3× headroom above peak concurrent upload memory.

---

## 3. Idempotent Android Cloud Shell Deployment Sequence

Open `https://shell.cloud.google.com` from the project root and run:

```bash
# 1. Target project and verify authoritative Firestore region (do not guess)
gcloud config set project chenab-media-in

FIRESTORE_LOC="$(gcloud firestore databases describe \
  --database="ai-studio-chenabmediaoffic-ff0fb717-4f44-4977-8543-e88eaebed49d" \
  --project="chenab-media-in" \
  --format="value(locationId)")"
echo "Verified Firestore locationId: ${FIRESTORE_LOC}"

# Set CLOUD_RUN_REGION to FIRESTORE_LOC if regional & supported by Firebase Hosting rewrites,
# or nearest supported region (e.g., nam5 -> us-central1, eur3 -> europe-west1).
export CLOUD_RUN_REGION="<VERIFIED_CLOUD_RUN_REGION>"
export SERVICE_NAME="chenab-media-api"
export SA_NAME="chenab-media-api-sa"
export SA_EMAIL="${SA_NAME}@chenab-media-in.iam.gserviceaccount.com"

# 2. Enable required APIs (idempotent)
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  --project="chenab-media-in"

# 3. Verify and grant Cloud Build identity roles/run.builder
BUILD_SA="$(gcloud builds get-default-service-account --project="chenab-media-in" --format="value(serviceAccount)" 2>/dev/null || true)"
if [ -z "$BUILD_SA" ]; then
  PROJECT_NUM="$(gcloud projects describe chenab-media-in --format="value(projectNumber)")"
  BUILD_SA="projects/chenab-media-in/serviceAccounts/${PROJECT_NUM}-compute@developer.gserviceaccount.com"
fi
BUILD_SA_EMAIL="${BUILD_SA##*/}"
echo "Using Cloud Build SA: ${BUILD_SA_EMAIL}"

gcloud projects add-iam-policy-binding chenab-media-in \
  --member="serviceAccount:${BUILD_SA_EMAIL}" \
  --role="roles/run.builder"

# 4. Create dedicated runtime service account (idempotent)
if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="chenab-media-in" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" \
    --display-name="CHENAB Media Express API Runtime" \
    --project="chenab-media-in"
  sleep 15
fi

# 5. Grant database-scoped Firestore role to runtime SA
gcloud projects add-iam-policy-binding chenab-media-in \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/datastore.user" \
  --condition='expression=resource.name=="projects/chenab-media-in/databases/ai-studio-chenabmediaoffic-ff0fb717-4f44-4977-8543-e88eaebed49d",title=chenab-media-named-db-only,description=Restrict Cloud Run runtime Firestore access to the named CHENAB Media database'

# Grant deployer permission to attach runtime SA
DEPLOYER_EMAIL="$(gcloud config get-value account)"
gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
  --member="user:${DEPLOYER_EMAIL}" \
  --role="roles/iam.serviceAccountUser" \
  --project="chenab-media-in"

# 6. Create secrets & add initial versions idempotently (no secrets written to disk/history)
for SECRET_NAME in IMAGEKIT_PUBLIC_KEY IMAGEKIT_PRIVATE_KEY IMAGEKIT_URL_ENDPOINT; do
  if ! gcloud secrets describe "$SECRET_NAME" --project="chenab-media-in" >/dev/null 2>&1; then
    gcloud secrets create "$SECRET_NAME" \
      --replication-policy="automatic" \
      --project="chenab-media-in"
  fi

  EXISTING_VERSIONS="$(gcloud secrets versions list "$SECRET_NAME" --project="chenab-media-in" --filter="state=ENABLED" --format="value(name)")"
  if [ -z "$EXISTING_VERSIONS" ]; then
    IFS= read -r -s -p "Paste value for ${SECRET_NAME}: " SECRET_VAL
    echo
    printf '%s' "$SECRET_VAL" | gcloud secrets versions add "$SECRET_NAME" \
      --data-file=- \
      --project="chenab-media-in"
    unset SECRET_VAL
  fi

  gcloud secrets add-iam-policy-binding "$SECRET_NAME" \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/secretmanager.secretAccessor" \
    --project="chenab-media-in"
done

# 7. Deploy to Cloud Run from source Dockerfile
gcloud run deploy "$SERVICE_NAME" \
  --source . \
  --region="$CLOUD_RUN_REGION" \
  --project="chenab-media-in" \
  --service-account="$SA_EMAIL" \
  --ingress=all \
  --allow-unauthenticated \
  --port=8080 \
  --cpu=1 \
  --memory=1Gi \
  --concurrency=20 \
  --min-instances=0 \
  --max-instances=3 \
  --timeout=60 \
  --set-env-vars="NODE_ENV=production,STRICT_ADMIN_SDK=true,BOOTSTRAP_ADMIN_EMAIL=shahtohid722@gmail.com,FIREBASE_CHECK_REVOKED=false" \
  --set-secrets="IMAGEKIT_PUBLIC_KEY=IMAGEKIT_PUBLIC_KEY:latest,IMAGEKIT_PRIVATE_KEY=IMAGEKIT_PRIVATE_KEY:latest,IMAGEKIT_URL_ENDPOINT=IMAGEKIT_URL_ENDPOINT:latest"

# 8. Obtain real Cloud Run URL & verify endpoints
CLOUD_RUN_URL="$(gcloud run services describe "$SERVICE_NAME" \
  --region="$CLOUD_RUN_REGION" \
  --project="chenab-media-in" \
  --format="value(status.url)")"
echo "Deployed Cloud Run URL: ${CLOUD_RUN_URL}"

curl -fsS "${CLOUD_RUN_URL}/api/admin/auth/status"
curl -fsS "${CLOUD_RUN_URL}/api/cms/published"
curl -i -sS "${CLOUD_RUN_URL}/api/admin/workspace" | head -n 5
curl -i -sS "${CLOUD_RUN_URL}/api/nonexistent-check" | head -n 10
```
