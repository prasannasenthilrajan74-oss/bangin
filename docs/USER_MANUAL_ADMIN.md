# Administrator User Manual — Bangin' Admin Web Portal

## 1. Logging In & Monitoring Sync Freshness
- Sign in at the Admin Web Portal using your `ADMIN` credentials.
- Check the **Device Synchronization Freshness** banner on the Dashboard and **Devices** tab:
  - **Synced (Green):** Shop terminal synced recently with zero stalled uploads.
  - **Pending / Stale (Amber/Rose):** Shop has been offline or has pending uploads. Sales figures reflect only synchronized transactions up to `lastSyncAt`.

## 2. Managing Menu, Categories, Products & Prices
- **Categories:** Add, rename, reorder (`displayOrder`), or deactivate menu categories.
- **Products:** Add/edit products, upload product images, define portion variants (`Medium`, `Large`), add-ons/dips, meal combos, availability toggles, HSN/SAC codes, and import/export catalogs.
- **Pricing & Sync Confirmation:**
  - Under **Pricing**, apply immediate or scheduled (`scheduledFor`) price changes with a required reason.
  - Every change increments `menu_versions` and creates an entry in **Price History**.
  - Wait until the sync badge transitions from **`PENDING_SHOP_SYNC`** to **`ACKNOWLEDGED_ALL`** before assuming the shop POS is billing at the new price. Past invoices retain their historical price snapshots forever.

## 3. Sales, Refunds & GST Reporting
- **Sales:** Search invoices by number/cashier/date/status, inspect line-item snapshots, approve authorized refunds (auto-generating GST credit notes), and download **CSV**, **XLSX**, or **PDF** reports.
- **GST Reports:** Configure tax categories/rates dynamically (`CGST`, `SGST`, `IGST`, `HSN/SAC`, inclusive/exclusive). Review monthly HSN summaries, invoice registers, credit notes, and **GSTR-1 / GSTR-3B preparation sheets** (for verification and CA filing; software does not file directly on GSTN).

## 4. Inventory, Expenses & Profitability
- **Inventory:** Track raw ingredients, low-stock alerts, suppliers, purchases (auto-updating weighted average cost), wastage, and product recipes (auto-deducting ingredients as synced bills arrive).
- **Expenses & P&L:** Log expenses (`Rent`, `Electricity`, `Salaries`, `Raw Materials`, `Packaging`, etc.) and inspect **Estimated Gross & Net Profit**.

## 5. Employees, Audits, Devices & Security
- **Employees:** Add cashiers/admins, set discount caps (`maxDiscountBps`), view cashier-wise sales/discounts/refunds, or deactivate accounts (propagates remotely to POS).
- **Financial Audits:** Inspect the append-only audit trail (`LOGIN_FAILED`, price changes, discounts, reprints, refunds, cancellations, closings, sync events) with before/after JSON diffs.
- **Devices:** Generate one-time enrollment codes for new counters, dispatch remote commands (`MENU_SYNC`, `CONFIG_UPDATE`, `APP_UPDATE_NOTIFY`), or immediately **Deactivate/Revoke** a lost device.
