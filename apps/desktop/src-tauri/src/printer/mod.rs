use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use crate::domain::money::{format_bps, format_paise_ascii, format_paise_inr};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PaperWidth {
    Mm58,
    Mm80,
}

impl PaperWidth {
    pub fn from_mm(mm: i32) -> AppResult<Self> {
        match mm {
            58 => Ok(Self::Mm58),
            80 => Ok(Self::Mm80),
            other => Err(AppError::Validation(format!(
                "Unsupported thermal paper width {other}mm; expected 58 or 80"
            ))),
        }
    }

    pub fn columns(self) -> usize {
        match self {
            Self::Mm58 => 32,
            Self::Mm80 => 48,
        }
    }

    pub fn mm(self) -> i32 {
        match self {
            Self::Mm58 => 58,
            Self::Mm80 => 80,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PrinterMode {
    Preview,
    File,
    WindowsSpooler,
}

impl PrinterMode {
    pub fn from_str_checked(s: &str) -> AppResult<Self> {
        match s.trim().to_uppercase().as_str() {
            "PREVIEW" => Ok(Self::Preview),
            "FILE" => Ok(Self::File),
            "WINDOWS_SPOOLER" => Ok(Self::WindowsSpooler),
            other => Err(AppError::Validation(format!(
                "Invalid printerMode '{other}'; expected PREVIEW, FILE, or WINDOWS_SPOOLER"
            ))),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Preview => "PREVIEW",
            Self::File => "FILE",
            Self::WindowsSpooler => "WINDOWS_SPOOLER",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ReceiptAddonLine {
    pub name: String,
    pub price_paise: i64,
}

#[derive(Debug, Clone)]
pub struct ReceiptItemData {
    pub product_name: String,
    pub variant_name: Option<String>,
    pub hsn_sac_code: String,
    pub quantity: i64,
    pub unit_price_paise: i64,
    pub addons_total_paise: i64,
    pub addons: Vec<ReceiptAddonLine>,
    pub discount_paise: i64,
    pub taxable_value_paise: i64,
    pub cgst_rate_bps: i64,
    pub cgst_amount_paise: i64,
    pub sgst_rate_bps: i64,
    pub sgst_amount_paise: i64,
    pub igst_rate_bps: i64,
    pub igst_amount_paise: i64,
    pub line_total_paise: i64,
    pub notes: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ReceiptPaymentData {
    pub payment_method: String,
    pub amount_paise: i64,
    pub tendered_paise: i64,
    pub change_paise: i64,
    pub manual_confirmation_status: String,
    pub reference_note: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ReceiptData {
    pub brand_name: String,
    pub shop_name: String,
    pub shop_address: String,
    pub shop_phone: String,
    pub shop_gstin: Option<String>,
    pub receipt_header: Option<String>,
    pub receipt_footer: Option<String>,
    pub invoice_number: String,
    pub invoice_status: String,
    pub order_number: String,
    pub order_type: String,
    pub issued_at_utc: String,
    pub cashier_id: String,
    pub cashier_name: String,
    pub supply_type: String,
    pub subtotal_paise: i64,
    pub discount_paise: i64,
    pub taxable_paise: i64,
    pub cgst_paise: i64,
    pub sgst_paise: i64,
    pub igst_paise: i64,
    pub round_off_paise: i64,
    pub grand_total_paise: i64,
    pub items: Vec<ReceiptItemData>,
    pub payments: Vec<ReceiptPaymentData>,
    pub is_reprint: bool,
}

#[derive(Debug, Clone)]
pub struct KotItemData {
    pub product_name: String,
    pub variant_name: Option<String>,
    pub quantity: i64,
    pub addons: Vec<String>,
    pub notes: Option<String>,
    pub is_parcel: bool,
}

#[derive(Debug, Clone)]
pub struct KotData {
    pub brand_name: String,
    pub kot_number: String,
    pub order_number: String,
    pub order_type: String,
    pub issued_at_utc: String,
    pub cashier_name: String,
    pub notes: Option<String>,
    pub items: Vec<KotItemData>,
    pub is_reprint: bool,
}

#[derive(Debug, Clone)]
pub struct GeneratedPrintJob {
    pub text: String,
    pub escpos_bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintDispatchResult {
    pub printed: bool,
    pub mode: String,
    pub output_path: Option<String>,
}

fn format_ist_datetime(utc_str: &str) -> String {
    let ist = FixedOffset::east_opt(5 * 3600 + 1800).expect("valid IST offset");
    if let Ok(dt) = DateTime::parse_from_rfc3339(utc_str) {
        return dt
            .with_timezone(&ist)
            .format("%d-%m-%Y %H:%M IST")
            .to_string();
    }
    utc_str.to_string()
}

fn center_line(text: &str, width: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() >= width {
        return chars.into_iter().take(width).collect();
    }
    let left_pad = (width - chars.len()) / 2;
    format!("{}{}", " ".repeat(left_pad), text)
}

fn lr_line(left: &str, right: &str, width: usize) -> String {
    let l_len = left.chars().count();
    let r_len = right.chars().count();
    if l_len + r_len + 1 <= width {
        let gap = width - l_len - r_len;
        format!("{left}{}{right}", " ".repeat(gap))
    } else if r_len < width {
        let max_left = width.saturating_sub(r_len + 1);
        let truncated: String = left.chars().take(max_left).collect();
        let gap = width - truncated.chars().count() - r_len;
        format!("{truncated}{}{right}", " ".repeat(gap))
    } else {
        left.chars().take(width).collect()
    }
}

fn wrap_text(text: &str, width: usize) -> Vec<String> {
    let mut lines = Vec::new();
    for raw_line in text.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut current = String::new();
        for word in trimmed.split_whitespace() {
            if current.is_empty() {
                if word.chars().count() > width {
                    let mut chunk = String::new();
                    for ch in word.chars() {
                        chunk.push(ch);
                        if chunk.chars().count() == width {
                            lines.push(chunk.clone());
                            chunk.clear();
                        }
                    }
                    current = chunk;
                } else {
                    current.push_str(word);
                }
            } else if current.chars().count() + 1 + word.chars().count() <= width {
                current.push(' ');
                current.push_str(word);
            } else {
                lines.push(current);
                current = word.to_string();
            }
        }
        if !current.is_empty() {
            lines.push(current);
        }
    }
    lines
}

fn build_escpos_from_lines(
    centered_header_lines: &[String],
    body_lines: &[String],
    bold_markers: &[&str],
) -> Vec<u8> {
    let mut bytes: Vec<u8> = Vec::with_capacity(2048);
    // ESC @ (Initialize printer)
    bytes.extend_from_slice(&[0x1B, 0x40]);

    // Centered bold header
    bytes.extend_from_slice(&[0x1B, 0x61, 0x01]); // ESC a 1 (center)
    for (idx, line) in centered_header_lines.iter().enumerate() {
        if idx == 0 {
            bytes.extend_from_slice(&[0x1D, 0x21, 0x11]); // GS ! 0x11 (2x width & height)
            bytes.extend_from_slice(&[0x1B, 0x45, 0x01]); // ESC E 1 (bold)
        } else {
            bytes.extend_from_slice(&[0x1D, 0x21, 0x00]); // GS ! 0x00 (normal size)
            bytes.extend_from_slice(&[0x1B, 0x45, 0x00]);
        }
        let ascii = line.replace('₹', "Rs.");
        bytes.extend_from_slice(ascii.as_bytes());
        bytes.push(b'\n');
    }

    // Left aligned body
    bytes.extend_from_slice(&[0x1B, 0x61, 0x00]); // ESC a 0 (left)
    bytes.extend_from_slice(&[0x1D, 0x21, 0x00]);

    for line in body_lines {
        let should_bold = bold_markers.iter().any(|m| line.contains(m));
        if should_bold {
            bytes.extend_from_slice(&[0x1B, 0x45, 0x01]);
        }
        let ascii = line.replace('₹', "Rs.");
        bytes.extend_from_slice(ascii.as_bytes());
        bytes.push(b'\n');
        if should_bold {
            bytes.extend_from_slice(&[0x1B, 0x45, 0x00]);
        }
    }

    // Feed 4 lines & partial cut
    bytes.extend_from_slice(&[0x1B, 0x64, 0x04]); // ESC d 4
    bytes.extend_from_slice(&[0x1D, 0x56, 0x42, 0x00]); // GS V 66 0
    bytes
}

/// Builds the shared shop header block centered on thermal paper.
fn build_shop_header(data: &ReceiptData, cols: usize, include_legal_gstin: bool) -> Vec<String> {
    let mut header_lines: Vec<String> = Vec::new();
    let title = if data.shop_name.is_empty() || data.shop_name == data.brand_name {
        data.brand_name.clone()
    } else if include_legal_gstin {
        format!("{} - {}", data.brand_name, data.shop_name)
    } else {
        data.brand_name.clone()
    };
    header_lines.push(title);
    for l in wrap_text(&data.shop_address, cols) {
        header_lines.push(l);
    }
    if !data.shop_phone.trim().is_empty() {
        header_lines.push(format!("Ph: {}", data.shop_phone.trim()));
    }
    if include_legal_gstin {
        if let Some(gstin) = &data.shop_gstin {
            if !gstin.trim().is_empty() {
                header_lines.push(format!("GSTIN: {}", gstin.trim()));
            }
        }
    }
    if let Some(hdr) = &data.receipt_header {
        for l in wrap_text(hdr, cols) {
            header_lines.push(l);
        }
    }
    header_lines
}

fn append_payment_lines(body_lines: &mut Vec<String>, data: &ReceiptData, cols: usize) {
    body_lines.push("PAYMENT:".to_string());
    for pay in &data.payments {
        if pay.payment_method == "CASH" {
            body_lines.push(lr_line("  Cash", &format_paise_inr(pay.amount_paise), cols));
            body_lines.push(lr_line(
                "    Tendered",
                &format_paise_inr(pay.tendered_paise),
                cols,
            ));
            if pay.change_paise > 0 {
                body_lines.push(lr_line(
                    "    Change",
                    &format_paise_inr(pay.change_paise),
                    cols,
                ));
            }
        } else {
            let status_label = match pay.manual_confirmation_status.as_str() {
                "CONFIRMED" => "UPI (Box Confirmed)",
                "VOIDED" => "UPI (Voided)",
                _ => "UPI (Pending)",
            };
            body_lines.push(lr_line(
                &format!("  {status_label}"),
                &format_paise_inr(pay.amount_paise),
                cols,
            ));
            if let Some(ref_note) = &pay.reference_note {
                if !ref_note.trim().is_empty() {
                    for l in wrap_text(&format!("    Ref: {}", ref_note.trim()), cols) {
                        body_lines.push(l);
                    }
                }
            }
        }
    }
}

/// Generates a clean, customer-friendly counter ORDER BILL (separate from formal GST Tax Invoice).
pub fn generate_customer_bill(data: &ReceiptData, width: PaperWidth) -> GeneratedPrintJob {
    let cols = width.columns();
    let sep = "-".repeat(cols);
    let eq_sep = "=".repeat(cols);

    let header_lines = build_shop_header(data, cols, false);
    let mut preview_lines: Vec<String> = header_lines
        .iter()
        .map(|l| center_line(l, cols))
        .collect();

    let mut body_lines: Vec<String> = Vec::new();
    body_lines.push(eq_sep.clone());
    body_lines.push(center_line("CUSTOMER BILL", cols));
    if data.is_reprint {
        body_lines.push(center_line("DUPLICATE COPY", cols));
    }
    if data.invoice_status == "CANCELLED" {
        body_lines.push(center_line("*** CANCELLED ***", cols));
    } else if data.invoice_status == "REFUNDED" {
        body_lines.push(center_line("*** REFUNDED ***", cols));
    }
    body_lines.push(eq_sep.clone());

    body_lines.push(lr_line("Order:", &data.order_number, cols));
    body_lines.push(lr_line("Bill Ref:", &data.invoice_number, cols));
    body_lines.push(lr_line(
        "Type:",
        &data.order_type.replace('_', "-"),
        cols,
    ));
    body_lines.push(lr_line("Status:", &data.invoice_status, cols));
    body_lines.push(lr_line(
        "Date:",
        &format_ist_datetime(&data.issued_at_utc),
        cols,
    ));
    body_lines.push(lr_line("Staff:", &data.cashier_name, cols));
    body_lines.push(sep.clone());

    body_lines.push(lr_line("QTY  ITEM", "AMOUNT", cols));
    body_lines.push(sep.clone());

    for item in &data.items {
        let base_title = match &item.variant_name {
            Some(v) if !v.trim().is_empty() => format!("{} ({})", item.product_name, v),
            _ => item.product_name.clone(),
        };
        let is_parcel = item
            .notes
            .as_deref()
            .map(|n| n.to_ascii_uppercase().contains("[PARCEL]"))
            .unwrap_or(false);
        let label = format!("{}x {}", item.quantity, base_title);
        let amt = format_paise_inr(item.line_total_paise);
        body_lines.push(lr_line(&label, &amt, cols));
        if is_parcel && data.order_type != "PARCEL" {
            body_lines.push("     [PARCEL]".to_string());
        }

        for addon in &item.addons {
            body_lines.push(format!(
                "     + {} ({})",
                addon.name,
                format_paise_inr(addon.price_paise)
            ));
        }
        if item.discount_paise > 0 {
            body_lines.push(lr_line(
                "     Discount",
                &format!("-{}", format_paise_inr(item.discount_paise)),
                cols,
            ));
        }
    }

    body_lines.push(sep.clone());
    body_lines.push(lr_line(
        "Subtotal",
        &format_paise_inr(data.subtotal_paise),
        cols,
    ));
    if data.discount_paise > 0 {
        body_lines.push(lr_line(
            "Discount",
            &format!("-{}", format_paise_inr(data.discount_paise)),
            cols,
        ));
    }
    if data.round_off_paise != 0 {
        body_lines.push(lr_line(
            "Round Off",
            &format_paise_inr(data.round_off_paise),
            cols,
        ));
    }

    body_lines.push(eq_sep.clone());
    body_lines.push(lr_line(
        "TOTAL (Incl. GST)",
        &format_paise_inr(data.grand_total_paise),
        cols,
    ));
    body_lines.push(eq_sep.clone());

    if !data.payments.is_empty() {
        append_payment_lines(&mut body_lines, data, cols);
        body_lines.push(sep.clone());
    }

    body_lines.push(center_line("Thank you! Visit again.", cols));
    if let Some(footer) = &data.receipt_footer {
        for l in wrap_text(footer, cols) {
            body_lines.push(center_line(&l, cols));
        }
    }

    preview_lines.extend(body_lines.iter().cloned());

    let esc_body: Vec<String> = body_lines
        .iter()
        .map(|line| {
            line.replace('₹', "Rs.").replace(
                &format_paise_inr(data.grand_total_paise),
                &format_paise_ascii(data.grand_total_paise),
            )
        })
        .collect();
    let escpos_bytes =
        build_escpos_from_lines(&header_lines, &esc_body, &["TOTAL (Incl. GST)", "CUSTOMER BILL"]);

    GeneratedPrintJob {
        text: preview_lines.join("\n"),
        escpos_bytes,
    }
}

/// Generates a formal GST Rule-46 TAX INVOICE in 58mm (32-col) or 80mm (48-col) thermal layout.
pub fn generate_tax_invoice(data: &ReceiptData, width: PaperWidth) -> GeneratedPrintJob {
    let cols = width.columns();
    let sep = "-".repeat(cols);
    let eq_sep = "=".repeat(cols);

    let header_lines = build_shop_header(data, cols, true);
    let mut preview_lines: Vec<String> = header_lines
        .iter()
        .map(|l| center_line(l, cols))
        .collect();

    let mut body_lines: Vec<String> = Vec::new();
    body_lines.push(eq_sep.clone());
    body_lines.push(center_line("TAX INVOICE", cols));
    if data.is_reprint {
        body_lines.push(center_line("*** DUPLICATE / REPRINT ***", cols));
    }
    if data.invoice_status == "CANCELLED" {
        body_lines.push(center_line("*** CANCELLED INVOICE ***", cols));
    } else if data.invoice_status == "REFUNDED" {
        body_lines.push(center_line("*** REFUNDED INVOICE ***", cols));
    }
    body_lines.push(eq_sep.clone());

    body_lines.push(lr_line("Inv No:", &data.invoice_number, cols));
    body_lines.push(lr_line(
        "Date:",
        &format_ist_datetime(&data.issued_at_utc),
        cols,
    ));
    body_lines.push(lr_line(
        "Order:",
        &format!("{} ({})", data.order_number, data.order_type.replace('_', "-")),
        cols,
    ));
    let supply_label = if data.supply_type == "INTER_STATE" {
        "Inter-State"
    } else {
        "Intra-State"
    };
    body_lines.push(lr_line("Supply:", supply_label, cols));
    let short_cashier_id: String = data.cashier_id.chars().take(8).collect();
    body_lines.push(lr_line(
        "Cashier:",
        &format!("{} [{}]", data.cashier_name, short_cashier_id),
        cols,
    ));
    body_lines.push(sep.clone());

    if width == PaperWidth::Mm80 {
        body_lines.push(lr_line("ITEM / HSN           QTY x RATE", "TOTAL", cols));
    } else {
        body_lines.push(lr_line("ITEM  QTYxRATE", "TOTAL", cols));
    }
    body_lines.push(sep.clone());

    // Group tax summary by GST rate (bps) for formal Tax Invoice breakdown
    use std::collections::BTreeMap;
    let mut tax_groups: BTreeMap<(i64, i64, i64), (i64, i64, i64, i64)> = BTreeMap::new();

    for item in &data.items {
        let item_title = match &item.variant_name {
            Some(v) if !v.trim().is_empty() => format!("{} ({})", item.product_name, v),
            _ => item.product_name.clone(),
        };
        for l in wrap_text(&item_title, cols) {
            body_lines.push(l);
        }
        for addon in &item.addons {
            body_lines.push(format!(
                "  + {} ({})",
                addon.name,
                format_paise_inr(addon.price_paise)
            ));
        }

        let unit_with_addons = item.unit_price_paise + item.addons_total_paise;
        let qty_price = format!(
            "  {} x {}",
            item.quantity,
            format_paise_inr(unit_with_addons)
        );
        let amt = format_paise_inr(item.line_total_paise);
        body_lines.push(lr_line(&qty_price, &amt, cols));

        if item.discount_paise > 0 {
            body_lines.push(lr_line(
                "  Less Disc:",
                &format!("-{}", format_paise_inr(item.discount_paise)),
                cols,
            ));
        }
        if width == PaperWidth::Mm80 {
            body_lines.push(format!(
                "  HSN:{}  Taxable:{}  GST:{}",
                item.hsn_sac_code,
                format_paise_inr(item.taxable_value_paise),
                format_bps(item.cgst_rate_bps + item.sgst_rate_bps + item.igst_rate_bps)
            ));
        } else {
            body_lines.push(format!(
                "  HSN:{} GST:{}",
                item.hsn_sac_code,
                format_bps(item.cgst_rate_bps + item.sgst_rate_bps + item.igst_rate_bps)
            ));
        }

        let key = (item.cgst_rate_bps, item.sgst_rate_bps, item.igst_rate_bps);
        let entry = tax_groups.entry(key).or_insert((0, 0, 0, 0));
        entry.0 += item.taxable_value_paise;
        entry.1 += item.cgst_amount_paise;
        entry.2 += item.sgst_amount_paise;
        entry.3 += item.igst_amount_paise;
    }

    body_lines.push(sep.clone());
    body_lines.push(lr_line(
        "Subtotal:",
        &format_paise_inr(data.subtotal_paise),
        cols,
    ));
    if data.discount_paise > 0 {
        body_lines.push(lr_line(
            "Discount:",
            &format!("-{}", format_paise_inr(data.discount_paise)),
            cols,
        ));
    }
    body_lines.push(lr_line(
        "Taxable Value:",
        &format_paise_inr(data.taxable_paise),
        cols,
    ));

    body_lines.push(sep.clone());
    body_lines.push(center_line("GST SUMMARY", cols));
    for ((cgst_bps, sgst_bps, igst_bps), (_taxable, cgst_amt, sgst_amt, igst_amt)) in tax_groups {
        if igst_bps > 0 || igst_amt > 0 {
            body_lines.push(lr_line(
                &format!("  IGST @ {}:", format_bps(igst_bps)),
                &format_paise_inr(igst_amt),
                cols,
            ));
        } else {
            body_lines.push(lr_line(
                &format!("  CGST @ {}:", format_bps(cgst_bps)),
                &format_paise_inr(cgst_amt),
                cols,
            ));
            body_lines.push(lr_line(
                &format!("  SGST @ {}:", format_bps(sgst_bps)),
                &format_paise_inr(sgst_amt),
                cols,
            ));
        }
    }

    if data.round_off_paise != 0 {
        body_lines.push(lr_line(
            "Round Off:",
            &format_paise_inr(data.round_off_paise),
            cols,
        ));
    }

    body_lines.push(eq_sep.clone());
    body_lines.push(lr_line(
        "GRAND TOTAL:",
        &format_paise_inr(data.grand_total_paise),
        cols,
    ));
    body_lines.push(eq_sep.clone());

    if !data.payments.is_empty() {
        append_payment_lines(&mut body_lines, data, cols);
        body_lines.push(sep.clone());
    }

    body_lines.push(center_line("Computer generated GST Tax Invoice", cols));
    if let Some(footer) = &data.receipt_footer {
        for l in wrap_text(footer, cols) {
            body_lines.push(center_line(&l, cols));
        }
    } else {
        body_lines.push(center_line("Thank you for visiting!", cols));
    }

    preview_lines.extend(body_lines.iter().cloned());

    let esc_body: Vec<String> = body_lines
        .iter()
        .map(|line| {
            line.replace('₹', "Rs.").replace(
                &format_paise_inr(data.grand_total_paise),
                &format_paise_ascii(data.grand_total_paise),
            )
        })
        .collect();
    let escpos_bytes =
        build_escpos_from_lines(&header_lines, &esc_body, &["GRAND TOTAL", "TAX INVOICE"]);

    GeneratedPrintJob {
        text: preview_lines.join("\n"),
        escpos_bytes,
    }
}

/// Default receipt generator delegating to the formal GST Tax Invoice layout.
pub fn generate_receipt(data: &ReceiptData, width: PaperWidth) -> GeneratedPrintJob {
    generate_tax_invoice(data, width)
}

fn strip_parcel_marker(notes: &str) -> String {
    let mut cleaned = notes.to_string();
    for marker in ["[PARCEL]", "[parcel]", "[Parcel]"] {
        cleaned = cleaned.replace(marker, "");
    }
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Generates a clean Kitchen Order Ticket (no prices/GST) highlighting mixed Dine-in vs Parcel items.
pub fn generate_kot(data: &KotData, width: PaperWidth) -> GeneratedPrintJob {
    let cols = width.columns();
    let sep = "-".repeat(cols);
    let eq_sep = "=".repeat(cols);

    let header_lines = vec![data.brand_name.clone()];
    let mut preview_lines: Vec<String> = header_lines
        .iter()
        .map(|l| center_line(l, cols))
        .collect();

    let parcel_count = data.items.iter().filter(|i| i.is_parcel).count();
    let dinein_count = data.items.len().saturating_sub(parcel_count);
    let is_mixed = parcel_count > 0 && dinein_count > 0;
    let display_type = if is_mixed {
        "MIXED (DINE-IN + PARCEL)".to_string()
    } else {
        data.order_type.replace('_', "-")
    };

    let mut body_lines: Vec<String> = Vec::new();
    body_lines.push(eq_sep.clone());
    body_lines.push(center_line("KITCHEN ORDER TICKET", cols));
    if data.is_reprint {
        body_lines.push(center_line("REPRINT", cols));
    }
    body_lines.push(eq_sep.clone());

    body_lines.push(lr_line("KOT:", &data.kot_number, cols));
    body_lines.push(lr_line("Order:", &data.order_number, cols));
    body_lines.push(lr_line("Type:", &display_type, cols));
    body_lines.push(lr_line(
        "Time:",
        &format_ist_datetime(&data.issued_at_utc),
        cols,
    ));
    body_lines.push(lr_line("Staff:", &data.cashier_name, cols));
    body_lines.push(sep.clone());
    body_lines.push(lr_line("QTY  ITEM", "MODE", cols));
    body_lines.push(sep.clone());

    for item in &data.items {
        let base_title = match &item.variant_name {
            Some(v) if !v.trim().is_empty() => format!("{} ({})", item.product_name, v),
            _ => item.product_name.clone(),
        };
        let mode_label = if item.is_parcel {
            "PARCEL"
        } else if is_mixed || data.order_type == "DINE_IN" {
            "DINE-IN"
        } else {
            ""
        };
        let left = format!("{}x {}", item.quantity, base_title);
        body_lines.push(lr_line(&left, mode_label, cols));

        for addon in &item.addons {
            for l in wrap_text(&format!("+ {addon}"), cols.saturating_sub(4)) {
                body_lines.push(format!("    {l}"));
            }
        }
        if let Some(raw_note) = &item.notes {
            let clean = strip_parcel_marker(raw_note);
            if !clean.is_empty() {
                for l in wrap_text(&format!("Note: {clean}"), cols.saturating_sub(4)) {
                    body_lines.push(format!("    {l}"));
                }
            }
        }
    }

    if let Some(ord_note) = &data.notes {
        if !ord_note.trim().is_empty() {
            body_lines.push(sep.clone());
            for l in wrap_text(&format!("Order Note: {}", ord_note.trim()), cols) {
                body_lines.push(l);
            }
        }
    }

    body_lines.push(eq_sep);
    let total_qty: i64 = data.items.iter().map(|i| i.quantity).sum();
    body_lines.push(lr_line("TOTAL ITEMS", &total_qty.to_string(), cols));

    preview_lines.extend(body_lines.iter().cloned());
    let escpos_bytes =
        build_escpos_from_lines(&header_lines, &body_lines, &["KITCHEN ORDER TICKET", "PARCEL", "TOTAL ITEMS"]);

    GeneratedPrintJob {
        text: preview_lines.join("\n"),
        escpos_bytes,
    }
}

/// Dispatches a print job to Preview, File output directory, or Windows Print Spooler (`winspool.drv`).
pub fn dispatch_print_job(
    mode: PrinterMode,
    printer_name: &str,
    output_dir: &Path,
    filename_prefix: &str,
    job: &GeneratedPrintJob,
) -> AppResult<PrintDispatchResult> {
    match mode {
        PrinterMode::Preview => Ok(PrintDispatchResult {
            printed: false,
            mode: mode.as_str().to_string(),
            output_path: None,
        }),
        PrinterMode::File => {
            fs::create_dir_all(output_dir)?;
            let safe_prefix: String = filename_prefix
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let txt_path: PathBuf = output_dir.join(format!("{safe_prefix}.txt"));
            let bin_path: PathBuf = output_dir.join(format!("{safe_prefix}.escpos.bin"));
            fs::write(&txt_path, job.text.as_bytes())?;
            fs::write(&bin_path, &job.escpos_bytes)?;
            Ok(PrintDispatchResult {
                printed: true,
                mode: mode.as_str().to_string(),
                output_path: Some(txt_path.to_string_lossy().to_string()),
            })
        }
        PrinterMode::WindowsSpooler => {
            if printer_name.trim().is_empty() {
                return Err(AppError::Printer(
                    "No Windows printer name configured in Settings".into(),
                ));
            }
            send_raw_to_windows_spooler(printer_name.trim(), filename_prefix, &job.escpos_bytes)?;
            Ok(PrintDispatchResult {
                printed: true,
                mode: mode.as_str().to_string(),
                output_path: None,
            })
        }
    }
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn send_raw_to_windows_spooler(printer_name: &str, doc_name: &str, bytes: &[u8]) -> AppResult<()> {
    use core::ffi::c_void;
    use std::ptr::{null, null_mut};

    #[repr(C)]
    #[allow(non_snake_case)]
    struct DocInfo1W {
        pDocName: *mut u16,
        pOutputFile: *mut u16,
        pDatatype: *mut u16,
    }

    #[link(name = "winspool")]
    extern "system" {
        fn OpenPrinterW(
            pPrinterName: *const u16,
            phPrinter: *mut *mut c_void,
            pDefault: *const c_void,
        ) -> i32;
        fn StartDocPrinterW(hPrinter: *mut c_void, level: u32, pDocInfo: *const DocInfo1W) -> u32;
        fn StartPagePrinter(hPrinter: *mut c_void) -> i32;
        fn WritePrinter(
            hPrinter: *mut c_void,
            pBuf: *const u8,
            cbBuf: u32,
            pcWritten: *mut u32,
        ) -> i32;
        fn EndPagePrinter(hPrinter: *mut c_void) -> i32;
        fn EndDocPrinter(hPrinter: *mut c_void) -> i32;
        fn ClosePrinter(hPrinter: *mut c_void) -> i32;
    }

    let printer_w = to_wide_null(printer_name);
    let mut doc_w = to_wide_null(doc_name);
    let mut raw_w = to_wide_null("RAW");

    let mut handle: *mut c_void = null_mut();
    let opened = unsafe { OpenPrinterW(printer_w.as_ptr(), &mut handle, null()) };
    if opened == 0 || handle.is_null() {
        return Err(AppError::Printer(format!(
            "Failed to open Windows printer '{printer_name}'"
        )));
    }

    let doc_info = DocInfo1W {
        pDocName: doc_w.as_mut_ptr(),
        pOutputFile: null_mut(),
        pDatatype: raw_w.as_mut_ptr(),
    };

    let result = (|| -> AppResult<()> {
        let job_id = unsafe { StartDocPrinterW(handle, 1, &doc_info) };
        if job_id == 0 {
            return Err(AppError::Printer(
                "Windows StartDocPrinterW failed".into(),
            ));
        }

        if unsafe { StartPagePrinter(handle) } == 0 {
            unsafe { EndDocPrinter(handle) };
            return Err(AppError::Printer(
                "Windows StartPagePrinter failed".into(),
            ));
        }

        let len_u32 = u32::try_from(bytes.len())
            .map_err(|_| AppError::Printer("Print payload exceeds u32".into()))?;
        let mut written: u32 = 0;
        let ok = unsafe { WritePrinter(handle, bytes.as_ptr(), len_u32, &mut written) };
        unsafe {
            EndPagePrinter(handle);
            EndDocPrinter(handle);
        }

        if ok == 0 || written != len_u32 {
            return Err(AppError::Printer(format!(
                "Windows WritePrinter wrote {written}/{len_u32} bytes"
            )));
        }
        Ok(())
    })();

    unsafe {
        ClosePrinter(handle);
    }
    result
}

#[cfg(not(windows))]
fn send_raw_to_windows_spooler(
    _printer_name: &str,
    _doc_name: &str,
    _bytes: &[u8],
) -> AppResult<()> {
    Err(AppError::Printer(
        "Windows Print Spooler is only available on Windows hosts".into(),
    ))
}
