# Deployment Instructions

## 1. Prerequisites
- **Cloud Server:** Linux VPS / Cloud VM with Docker + Docker Compose, or managed PostgreSQL 16+ + Node.js >= 22 + S3-compatible object storage + Nginx/Caddy HTTPS reverse proxy.
- **Shop Billing PC:** Windows 10/11 (x64) with Microsoft Edge WebView2 Runtime (auto-bootstrapped by NSIS/MSI installer) and optional USB/Windows-spooled 58mm or 80mm thermal printer.

## 2. Cloud Stack Deployment (Docker Compose + HTTPS)
1. Copy `.env.example` to `.env` and replace ALL secrets:
   - `POSTGRES_PASSWORD`
   - `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (>= 64 random hex chars)
   - `INITIAL_ADMIN_PASSWORD` (change immediately after first login!)
   - `CORS_ORIGIN` (set to your Admin Portal HTTPS origin + `tauri://localhost,http://tauri.localhost`)
   - `VITE_API_BASE_URL` (e.g. `https://api.yourdomain.com/api/v1`)
2. Start PostgreSQL, MinIO, NestJS Backend, and Admin Web Portal:
   ```sh
   docker compose -f infra/docker-compose.yml up -d --build
   ```
3. Configure HTTPS reverse proxy using [bangin.conf](file:///c:/Users/prasa/bangin/infra/nginx/bangin.conf) with Let's Encrypt TLS certificates.
4. Schedule daily PostgreSQL backups using `infra/scripts/backup-postgres.sh` and replicate `/backups` to encrypted S3 storage.

## 3. Initial Shop & Menu Setup
1. Log into the Admin Web Portal (`https://admin.yourdomain.com`) with the initial admin credentials.
2. Go to **Settings -> Branch & Shop Configuration** and set shop address, state code, GSTIN (if registered), and receipt header/footer.
3. Go to **GST Reports -> Tax Categories** to confirm your tax classification (default pre-seeded as configurable 2.5% CGST + 2.5% SGST tax-inclusive).
4. Import your catalog under **Products -> Import**:
   - Verified items from the Bangin' reference menu are in [bangin-menu-verified.json](file:///c:/Users/prasa/bangin/infra/seeds/bangin-menu-verified.json).
   - Cropped/unconfirmed sections must be entered via Admin UI or [bangin-menu-unconfirmed-template.csv](file:///c:/Users/prasa/bangin/infra/seeds/bangin-menu-unconfirmed-template.csv).
5. Create Cashier account(s) under **Employees**.
6. Generate a one-time POS enrollment code under **Devices -> Generate Enrollment Code**.

## 4. Windows Desktop POS Installation
1. Install the built Windows installer (`.exe` NSIS or `.msi` from `apps/desktop/src-tauri/target/release/bundle/`).
2. Launch **Bangin' POS**.
3. Enter your Backend API URL (`https://api.yourdomain.com/api/v1`) and the one-time Enrollment Code.
4. POS securely stores its `deviceToken` via Windows DPAPI, pulls the active menu & staff credentials, and is immediately ready for **offline-first** billing (7+ days offline capable).
