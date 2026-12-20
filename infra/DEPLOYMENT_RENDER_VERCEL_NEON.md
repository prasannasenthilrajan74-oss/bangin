# Deploying Bangin' Demo (Neon + Render + Vercel)

This guide deploys the Bangin' Admin Portal and API for a shop demo with zero local servers required, while the Windows Desktop POS installs locally and syncs automatically over HTTPS.

## Step 1 — Create PostgreSQL Database on Neon
1. Sign in to [Neon](https://neon.tech) and create a new project in **Singapore (`ap-southeast-1`)** (lowest latency for India).
2. Copy the **Direct (unpooled)** connection string ending in `?sslmode=require`.
   - Do **not** commit this URL to Git.

## Step 2 — Deploy Backend API on Render
1. Push this repository to GitHub (make sure `.env` and `apps/backend/data/` remain gitignored).
2. In [Render](https://render.com), click **New → Blueprint** and select this repository. Render automatically reads [render.yaml](../render.yaml).
3. Fill in the prompted environment variables:
   - `DATABASE_URL`: your Neon direct connection string (`?sslmode=require`).
   - `INITIAL_ADMIN_PASSWORD`: a strong password for the initial `admin` login.
   - `CORS_ORIGIN`: temporarily set `https://placeholder.vercel.app,tauri://localhost,http://tauri.localhost` (you will update this in Step 4).
4. Deploy and wait until `GET https://<your-render-service>.onrender.com/api/v1/health` returns `{"status":"ok",...}`.
   - On startup, the container automatically runs `0001_initial_schema.sql`, `0002_billing_workflow.sql`, and bootstraps roles (`ADMIN`, `CASHIER` with `invoice:cancel`), permissions, and the initial admin account.
   - *Note:* Render Free sleeps after ~15 min of inactivity; cold start takes ~30–60s. The Desktop POS keeps billing offline and auto-syncs as soon as Render wakes up. (For zero sleep and persistent product image uploads, switch Render to Starter with a disk mounted at `/app/uploads`.)

## Step 3 — Deploy Admin Portal on Vercel
1. In [Vercel](https://vercel.com), click **Add New → Project** and import this repository.
2. Vercel automatically picks up [vercel.json](../vercel.json) (`pnpm build:shared && pnpm build:admin` → `apps/admin-web/dist` with SPA route rewrites).
3. Add environment variable:
   - `VITE_API_BASE_URL` = `https://<your-render-service>.onrender.com/api/v1`
4. Click **Deploy** and copy your Vercel URL (e.g. `https://bangin-admin.vercel.app`).

## Step 4 — Finish CORS & Initial Shop Setup
1. In Render → **Environment**, update `CORS_ORIGIN`:
   ```text
   https://<your-admin>.vercel.app,tauri://localhost,http://tauri.localhost
   ```
   Save (Render restarts automatically).
2. Open `https://<your-admin>.vercel.app/login` and sign in as `admin` with your `INITIAL_ADMIN_PASSWORD`.
3. Import menu JSON (`infra/seeds/bangin-menu-verified.json`) in **Products** (and add any remaining items/prices).
4. Create a cashier account in **Employees** (e.g. `cashier1`).
5. Go to **Devices → Generate Enrollment Code** for `Counter POS 1`.

## Step 5 — Connect Windows Desktop POS
1. Install `Bangin POS_1.0.0_x64-setup.exe` (or `.msi`) on the shop Windows PC.
2. Enter:
   - **API Base URL:** `https://<your-render-service>.onrender.com/api/v1`
   - **Enrollment Code:** code from Step 4.5
3. Click **Enroll Terminal**. It pulls the menu, users, and settings automatically and auto-reconnects whenever internet returns.

## Step 6 — Publishing PC Auto-Updates
1. Bump `"version"` in `apps/desktop/src-tauri/tauri.conf.json` and `apps/desktop/src-tauri/Cargo.toml` (e.g., `1.0.1`).
2. Run `pnpm build:desktop` to build the new installer (`Bangin POS_1.0.1_x64-setup.exe`).
3. Upload the `.exe` to an HTTPS URL (e.g. GitHub Releases).
4. Compute its SHA-256 hash on Windows PowerShell:
   ```powershell
   Get-FileHash "Bangin POS_1.0.1_x64-setup.exe" -Algorithm SHA256
   ```
5. In the Admin Portal → **Settings → Desktop Updates → Publish Release**, enter the version, HTTPS download URL, SHA-256 hash, release notes, and whether it is mandatory.
6. The Windows POS automatically detects the new version on startup/sync, shows an update banner (or via **Settings → App Updates**), verifies the exact SHA-256 checksum after downloading, and launches the installer cleanly.
