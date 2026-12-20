# Known Limitations, Menu Notes & Future Roadmap

## 1. Initial Bangin' Menu Reference Notes
- From the supplied Bangin' menu image, items and prices that were unambiguously legible (`Fried Chicken` Medium ₹180 / Large ₹250 across Popcorn, Strips, Wings, Lollipop, Leg; `Chicken Buckets` ₹300 and ₹350 combos; 8 `Mojitos` at ₹80 each; and `"Prices include 5% GST"`) are included in [bangin-menu-verified.json](file:///c:/Users/prasa/bangin/infra/seeds/bangin-menu-verified.json) for Admin import.
- Partially cropped or low-resolution menu sections (left-edge **Rolls** and **Burgers** item names, small-print **Dips**, and right-edge **Loaded Fries/Nachos**, **Loaded Popcorn**, **Chicken 'n' ...**, and **Milkshakes** prices) were intentionally NOT guessed or hardcoded. Use [bangin-menu-unconfirmed-template.csv](file:///c:/Users/prasa/bangin/infra/seeds/bangin-menu-unconfirmed-template.csv) or the Admin Portal **Products** screen to add those items with exact prices.

## 2. Explicit Scope Boundaries & Limitations
- **No External Payment Gateways / APIs:** Static UPI QR payments rely strictly on human operator verification of the existing shop payment box. No automatic UPI verification, bank API, Razorpay/PhonePe/Pine Labs integration, or dynamic QR generation is included.
- **GST Return Preparation Only:** GSTR-1 and GSTR-3B modules prepare compliant summaries and exportable registers; they do not automatically file returns to the GSTN portal.
- **Estimated Operational Profitability:** Revenue vs Expense & Gross/Net profit reports are operational estimates (`isEstimated: true`) rather than audited statutory accounting statements.
- **Thermal Printer Hardware Driver Testing:** Windows Raw Spooler (`winspool.drv`) ESC/POS 58mm/80mm byte streams are generated and verified via unit tests and `PREVIEW`/`FILE` modes; testing on the physical shop thermal printer model should be performed during shop onboarding (`Settings -> Printer Mode = WINDOWS_SPOOLER`).
- **Signed Auto-Updater Keys:** Update release manifests (`application_updates`) support SHA-256 + Ed25519 signature metadata; production signing keys must be generated and configured in `tauri.conf.json` before shipping remote self-updates.
- **Local Docker PostgreSQL:** Backend tests execute full PostgreSQL SQL migrations and triggers via PGlite; production deployment should run against dedicated PostgreSQL 16+ with automated `backup-postgres.sh` scheduling.

## 3. Future Roadmap (Architecture Already Prepared)
1. **Customer Loyalty Module Activation:** `customers`, `loyalty_accounts`, and `loyalty_transactions` tables and base endpoints are already provisioned; flip `FEATURE_CUSTOMER_LOYALTY=true` when launching points earn/redeem rules.
2. **Multi-Branch & Multi-Terminal Expansion:** `branch_id` and `device_id` scoping plus per-terminal GST Rule-46 serial prefixes (`S1`, `S2`, `B1`) are already built into all schemas and sync envelopes.
3. **Kitchen Display System (KDS):** Extend the existing `orders.kot_status` (`PENDING -> PREPARING -> READY -> SERVED`) state machine onto a dedicated kitchen tablet screen.
