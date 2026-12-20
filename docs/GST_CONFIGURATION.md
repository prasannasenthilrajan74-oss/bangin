# GST Configuration & Reporting Guide

## 1. Design Principles
- **No Hardcoded Rates:** All tax slabs (`CGST`, `SGST`, `IGST`) and `HSN/SAC` codes are stored dynamically in `tax_categories` and effective-dated `tax_rates`.
- **Initial Configured Default:** Per Bangin' shop confirmation (`Prices include 5% GST`), bootstrap creates a configurable tax category **`Restaurant Service 5% (2.5% CGST + 2.5% SGST)`** (`hsnSacCode: 996331`, `isTaxInclusive: true`, `cgstBps: 250`, `sgstBps: 250`, `igstBps: 500`).
- **Configurable Tax-Inclusive vs Tax-Exclusive:** Both modes are supported in Rust (`calculate_line_tax`) and TypeScript (`calculateLineTax`) using exact integer paise (`i128` / `BigInt`) half-up rounding:
  - *Tax-Inclusive (e.g. ₹180.00 @ 5%):* `taxable = roundHalfUp(18000 * 10000 / 10500) = 17143 paise` (`₹171.43`), `totalTax = 857 paise`, `CGST = 429 paise`, `SGST = 428 paise`, preserving `taxable + CGST + SGST === ₹180.00`.
  - *Tax-Exclusive:* Computes `CGST`, `SGST`, `IGST` on taxable amount and adds to line total.

## 2. GST Rule-46 Compliant Numbering
- Invoice numbers use `{BRANCH_CODE}{DEVICE_CODE}/{FY4}/{SEQ:06d}` (e.g. `S1/2627/000001`, 14 characters <= 16-character Rule 46 limit, using Indian Financial Year Apr–Mar in IST).
- Credit notes issued on refunds use `CN{B}{D}/{FY4}/{SEQ:06d}` (15 characters <= 16-character limit) and record negative tax ledger offsets in `tax_records`.

## 3. Return Preparation Scope (GSTR-1 & GSTR-3B)
- Admin Portal -> **GST Reports** aggregates monthly `tax_records`, `invoices`, and `credit_notes` into:
  - Taxable value, CGST, SGST, IGST totals
  - HSN/SAC-wise summary (with CSV export)
  - GSTR-1 preparation summary (B2C Small, Credit Notes, HSN Summary)
  - GSTR-3B Table 3.1(a) outward taxable supply summary
- **Important Compliance Boundary:** This module prepares accurate tax summaries and exportable registers for review and manual/CA filing. **It does not automatically file GST returns with the GSTN portal.**
