# Cashier User Manual — Bangin' Desktop POS

## 1. Logging In & Opening Cash Float
1. Open **Bangin' POS** on the shop counter computer.
2. Enter your Cashier **Username** and **Password** (works with or without internet!).
3. If no shift is open, enter the **Opening Cash Float** present in the cash drawer (e.g., `₹1,000.00`) and click **Open Shift**.

## 2. Creating a Bill (Fast 3-Pane POS)
- **Order Type (Left Pane):** Choose `Dine-In`, `Takeaway`, `Parcel`, or `Delivery`.
- **Search / Categories (Left & Center):** Press **`F2`** anytime to focus product search, or tap a category tab.
- **Add Products (Center):** Tap any item card to add it. If the item has sizes/variants (e.g., `Medium` / `Large`) or dips/add-ons, select them in the quick popup and click **Add to Cart**.
- **Adjust Quantities / KOT (Right Pane):**
  - Use `+` / `-` to change quantities or remove items before billing.
  - Click **Send KOT** to generate/print a Kitchen Order Ticket if KOT printing is enabled.
  - Optional discounts beyond your permitted limit prompt for an **Admin Override** username and password.

## 3. Recording Payments (Cash, Manual UPI & Split)
Press **`F4`** or click **Pay & Generate Invoice**:
- **Cash Payment:** Enter the cash received from the customer (or tap quick buttons `₹100`, `₹200`, `₹500`, `₹2000`, `Exact`). Check the calculated **Change to Return**, then click **Confirm & Issue Invoice**.
- **UPI Payment (Existing Static QR & Payment Box):**
  1. Ask the customer to scan the physical static UPI QR code at the counter.
  2. Wait for confirmation on the shop's external UPI payment box / soundbox.
  3. Optionally enter the reference note.
  4. Tick **"I verified payment received on the external UPI payment box"** (mandatory) and click **Confirm & Issue Invoice**.
- **Split Payment:** Select **Split Payment** to combine Cash + confirmed UPI legs (e.g., `₹200` Cash + `₹300` UPI for a `₹500` bill). Remaining balance must reach `₹0.00`.

## 4. Receipts, Reprints, Refunds & Cancellations
- Print the **58mm** or **80mm** receipt right after billing, or reprint later from the **Invoices** tab (every reprint is audit-logged).
- Refunds and invoice cancellations require an **Administrator username & password** and a mandatory reason. Cashiers cannot modify product prices or admin settings.

## 5. Offline Operation & Bottom Status Bar
- Check the bottom bar for **Online / Offline** status, **Pending Sync count**, and **Last Successful Sync**.
- If internet drops, continue billing normally—every bill is safely stored locally and uploads automatically when internet returns.

## 6. Daily Cash Closing (End of Shift)
1. Open the **Daily Closing** tab.
2. Review total invoices, Cash collections, UPI collections, Split payments, Refunds, Discounts, and **Expected Cash**.
3. Count the physical cash in your drawer, enter **Actual Cash Counted**, review any difference, add remarks if needed, and click **Submit Permanent Daily Closing**.
