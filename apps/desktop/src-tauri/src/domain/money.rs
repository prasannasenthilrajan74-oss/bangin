use chrono::{DateTime, Datelike, FixedOffset, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SupplyType {
    #[serde(rename = "INTRA_STATE")]
    IntraState,
    #[serde(rename = "INTER_STATE")]
    InterState,
}

impl Default for SupplyType {
    fn default() -> Self {
        Self::IntraState
    }
}

impl SupplyType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::IntraState => "INTRA_STATE",
            Self::InterState => "INTER_STATE",
        }
    }

    pub fn from_str_checked(s: &str) -> AppResult<Self> {
        match s.trim().to_uppercase().as_str() {
            "INTRA_STATE" => Ok(Self::IntraState),
            "INTER_STATE" => Ok(Self::InterState),
            other => Err(AppError::Validation(format!(
                "Invalid supplyType '{other}'; expected INTRA_STATE or INTER_STATE"
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaxCalculationInput {
    pub unit_price_paise: i64,
    pub addons_total_paise: i64,
    pub quantity: i64,
    pub discount_paise: i64,
    pub is_tax_inclusive: bool,
    pub cgst_rate_bps: i64,
    pub sgst_rate_bps: i64,
    pub igst_rate_bps: i64,
    pub supply_type: SupplyType,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineTaxCalculationResult {
    pub gross_before_discount_paise: i64,
    pub discount_paise: i64,
    pub gross_after_discount_paise: i64,
    pub taxable_value_paise: i64,
    pub cgst_rate_bps: i64,
    pub cgst_amount_paise: i64,
    pub sgst_rate_bps: i64,
    pub sgst_amount_paise: i64,
    pub igst_rate_bps: i64,
    pub igst_amount_paise: i64,
    pub total_tax_paise: i64,
    pub line_total_paise: i64,
}

/// Deterministic half-up integer division for non-negative numerators and positive denominators.
/// Mirrors `divideRoundHalfUpBigInt` in `packages/shared-contracts/src/money.ts`.
pub fn divide_round_half_up_i128(numerator: i128, denominator: i128) -> AppResult<i64> {
    if denominator <= 0 {
        return Err(AppError::Validation("Denominator must be positive".into()));
    }
    if numerator < 0 {
        return Err(AppError::Validation(
            "Numerator must be non-negative".into(),
        ));
    }
    let two_num = numerator
        .checked_mul(2)
        .ok_or_else(|| AppError::Validation("Integer overflow in monetary calculation".into()))?;
    let two_den = denominator
        .checked_mul(2)
        .ok_or_else(|| AppError::Validation("Integer overflow in monetary calculation".into()))?;
    let sum = two_num
        .checked_add(denominator)
        .ok_or_else(|| AppError::Validation("Integer overflow in monetary calculation".into()))?;
    let quotient = sum / two_den;
    i64::try_from(quotient)
        .map_err(|_| AppError::Validation("Integer overflow in monetary calculation".into()))
}

/// Exact GST breakdown and line total in integer paise.
/// Mirrors `calculateLineTax` in `packages/shared-contracts/src/money.ts` bit-for-bit.
pub fn calculate_line_tax(input: &TaxCalculationInput) -> AppResult<LineTaxCalculationResult> {
    if input.quantity <= 0 {
        return Err(AppError::Validation("quantity must be positive".into()));
    }
    if input.unit_price_paise < 0 || input.addons_total_paise < 0 || input.discount_paise < 0 {
        return Err(AppError::Validation(
            "Monetary amounts cannot be negative".into(),
        ));
    }
    if input.cgst_rate_bps < 0 || input.sgst_rate_bps < 0 || input.igst_rate_bps < 0 {
        return Err(AppError::Validation("Tax rates cannot be negative".into()));
    }

    let effective_cgst_bps = if input.supply_type == SupplyType::IntraState {
        input.cgst_rate_bps
    } else {
        0
    };
    let effective_sgst_bps = if input.supply_type == SupplyType::IntraState {
        input.sgst_rate_bps
    } else {
        0
    };
    let effective_igst_bps = if input.supply_type == SupplyType::InterState {
        input.igst_rate_bps
    } else {
        0
    };

    let per_unit_total = (input.unit_price_paise as i128) + (input.addons_total_paise as i128);
    let gross_before_discount_big = per_unit_total
        .checked_mul(input.quantity as i128)
        .ok_or_else(|| AppError::Validation("Integer overflow in line gross".into()))?;
    let gross_before_discount_paise = i64::try_from(gross_before_discount_big)
        .map_err(|_| AppError::Validation("Integer overflow in grossBeforeDiscountPaise".into()))?;

    if input.discount_paise > gross_before_discount_paise {
        return Err(AppError::Validation(
            "discountPaise cannot exceed line gross amount".into(),
        ));
    }

    let gross_after_discount_paise = gross_before_discount_paise - input.discount_paise;
    let gross_big = gross_after_discount_paise as i128;
    let total_rate_bps = effective_cgst_bps + effective_sgst_bps + effective_igst_bps;

    if input.is_tax_inclusive {
        if total_rate_bps == 0 {
            return Ok(LineTaxCalculationResult {
                gross_before_discount_paise,
                discount_paise: input.discount_paise,
                gross_after_discount_paise,
                taxable_value_paise: gross_after_discount_paise,
                cgst_rate_bps: 0,
                cgst_amount_paise: 0,
                sgst_rate_bps: 0,
                sgst_amount_paise: 0,
                igst_rate_bps: 0,
                igst_amount_paise: 0,
                total_tax_paise: 0,
                line_total_paise: gross_after_discount_paise,
            });
        }

        let taxable_value_paise =
            divide_round_half_up_i128(gross_big * 10_000, 10_000 + total_rate_bps as i128)?;
        let total_tax_paise = gross_after_discount_paise - taxable_value_paise;

        let mut cgst_amount_paise = 0;
        let mut sgst_amount_paise = 0;
        let mut igst_amount_paise = 0;

        if input.supply_type == SupplyType::IntraState {
            cgst_amount_paise = divide_round_half_up_i128(
                (total_tax_paise as i128) * (effective_cgst_bps as i128),
                total_rate_bps as i128,
            )?;
            sgst_amount_paise = total_tax_paise - cgst_amount_paise;
        } else {
            igst_amount_paise = total_tax_paise;
        }

        return Ok(LineTaxCalculationResult {
            gross_before_discount_paise,
            discount_paise: input.discount_paise,
            gross_after_discount_paise,
            taxable_value_paise,
            cgst_rate_bps: effective_cgst_bps,
            cgst_amount_paise,
            sgst_rate_bps: effective_sgst_bps,
            sgst_amount_paise,
            igst_rate_bps: effective_igst_bps,
            igst_amount_paise,
            total_tax_paise,
            line_total_paise: gross_after_discount_paise,
        });
    }

    // Tax-exclusive mode
    let taxable_value_paise = gross_after_discount_paise;
    let cgst_amount_paise = if effective_cgst_bps > 0 {
        divide_round_half_up_i128(
            (taxable_value_paise as i128) * (effective_cgst_bps as i128),
            10_000,
        )?
    } else {
        0
    };
    let sgst_amount_paise = if effective_sgst_bps > 0 {
        divide_round_half_up_i128(
            (taxable_value_paise as i128) * (effective_sgst_bps as i128),
            10_000,
        )?
    } else {
        0
    };
    let igst_amount_paise = if effective_igst_bps > 0 {
        divide_round_half_up_i128(
            (taxable_value_paise as i128) * (effective_igst_bps as i128),
            10_000,
        )?
    } else {
        0
    };

    let total_tax_paise = cgst_amount_paise + sgst_amount_paise + igst_amount_paise;
    let line_total_paise = taxable_value_paise + total_tax_paise;

    Ok(LineTaxCalculationResult {
        gross_before_discount_paise,
        discount_paise: input.discount_paise,
        gross_after_discount_paise,
        taxable_value_paise,
        cgst_rate_bps: effective_cgst_bps,
        cgst_amount_paise,
        sgst_rate_bps: effective_sgst_bps,
        sgst_amount_paise,
        igst_rate_bps: effective_igst_bps,
        igst_amount_paise,
        total_tax_paise,
        line_total_paise,
    })
}

/// Computes Indian Financial Year 4-digit code (e.g. "2627" for Apr 2026 - Mar 2027) in IST (+05:30).
pub fn indian_financial_year(utc_dt: DateTime<Utc>) -> String {
    let ist = FixedOffset::east_opt(5 * 3600 + 1800).expect("valid IST offset");
    let local = utc_dt.with_timezone(&ist);
    let year = local.year();
    let start_year = if local.month() >= 4 { year } else { year - 1 };
    let end_year = start_year + 1;
    format!("{:02}{:02}", start_year % 100, end_year % 100)
}

fn sanitize_code(raw: &str, max_len: usize, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .take(max_len)
        .collect();
    if cleaned.is_empty() {
        fallback.to_string()
    } else {
        cleaned
    }
}

/// Formats GST Rule-46 compliant invoice number (`<= 16` characters), e.g., `S1/2627/000001`.
pub fn format_invoice_number(
    branch_code: &str,
    device_code: &str,
    fy: &str,
    seq: i64,
) -> AppResult<String> {
    if !(1..=999_999).contains(&seq) {
        return Err(AppError::Validation(format!(
            "Invoice sequence {seq} out of 1..=999999 range"
        )));
    }
    let b = sanitize_code(branch_code, 2, "S");
    let d = sanitize_code(device_code, 2, "1");
    let fy_clean = sanitize_code(fy, 4, "2627");
    let num = format!("{b}{d}/{fy_clean}/{seq:06}");
    if num.len() > 16 {
        return Err(AppError::Validation(format!(
            "Invoice number '{num}' exceeds GST Rule-46 16-char limit"
        )));
    }
    Ok(num)
}

/// Formats sequential POS order number, e.g. `ORD-S1-000001`.
pub fn format_order_number(branch_code: &str, device_code: &str, seq: i64) -> AppResult<String> {
    if seq <= 0 {
        return Err(AppError::Validation("Order sequence must be positive".into()));
    }
    let b = sanitize_code(branch_code, 2, "S");
    let d = sanitize_code(device_code, 2, "1");
    Ok(format!("ORD-{b}{d}-{seq:06}"))
}

/// Formats sequential Kitchen Order Ticket number, e.g. `KOT-S1-000001`.
pub fn format_kot_number(branch_code: &str, device_code: &str, seq: i64) -> AppResult<String> {
    if seq <= 0 {
        return Err(AppError::Validation("KOT sequence must be positive".into()));
    }
    let b = sanitize_code(branch_code, 2, "S");
    let d = sanitize_code(device_code, 2, "1");
    Ok(format!("KOT-{b}{d}-{seq:06}"))
}

/// Formats GST Rule-46 compliant credit note number (`<= 16` chars), e.g. `CNS1/2627/000001`.
pub fn format_credit_note_number(
    branch_code: &str,
    device_code: &str,
    fy: &str,
    seq: i64,
) -> AppResult<String> {
    if !(1..=999_999).contains(&seq) {
        return Err(AppError::Validation(format!(
            "Credit note sequence {seq} out of 1..=999999 range"
        )));
    }
    let b = sanitize_code(branch_code, 1, "S");
    let d = sanitize_code(device_code, 1, "1");
    let fy_clean = sanitize_code(fy, 4, "2627");
    let num = format!("CN{b}{d}/{fy_clean}/{seq:06}");
    if num.len() > 16 {
        return Err(AppError::Validation(format!(
            "Credit note number '{num}' exceeds 16-char limit"
        )));
    }
    Ok(num)
}

/// Formats paise into Indian Rupee decimal string without symbol, e.g. `18000` -> `180.00`.
pub fn format_paise_plain(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let abs = paise.unsigned_abs();
    let rupees = abs / 100;
    let rem = abs % 100;
    format!("{sign}{rupees}.{rem:02}")
}

/// Formats paise with ASCII `Rs.` prefix for ESC/POS thermal compatibility.
pub fn format_paise_ascii(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let abs = paise.unsigned_abs();
    let rupees = abs / 100;
    let rem = abs % 100;
    format!("{sign}Rs.{rupees}.{rem:02}")
}

/// Formats paise with `₹` prefix for UTF-8 display previews.
pub fn format_paise_inr(paise: i64) -> String {
    let sign = if paise < 0 { "-" } else { "" };
    let abs = paise.unsigned_abs();
    let rupees = abs / 100;
    let rem = abs % 100;
    format!("{sign}₹{rupees}.{rem:02}")
}

/// Formats basis points into readable percentage string, e.g. `250` -> `2.50%`, `500` -> `5%`.
pub fn format_bps(bps: i64) -> String {
    if bps % 100 == 0 {
        format!("{}%", bps / 100)
    } else {
        format!("{:.2}%", (bps as f64) / 100.0)
    }
}

/// Deterministic canonical JSON serializer matching backend's `canonicalJson()` bit-for-bit.
/// Object keys are sorted lexicographically, arrays preserve order, zero extraneous whitespace.
pub fn canonical_json(value: &Value) -> String {
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(b) => {
            if *b {
                "true".to_string()
            } else {
                "false".to_string()
            }
        }
        Value::Number(n) => n.to_string(),
        Value::String(s) => serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string()),
        Value::Array(arr) => {
            let items: Vec<String> = arr.iter().map(canonical_json).collect();
            format!("[{}]", items.join(","))
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let pairs: Vec<String> = keys
                .into_iter()
                .map(|k| {
                    let key_json = serde_json::to_string(k).unwrap_or_else(|_| "\"\"".to_string());
                    let val_json = canonical_json(&map[k]);
                    format!("{key_json}:{val_json}")
                })
                .collect();
            format!("{{{}}}", pairs.join(","))
        }
    }
}

/// Lowercase SHA-256 hex digest.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Computes canonical JSON + SHA-256 hex digest of any JSON `Value`.
pub fn canonical_payload_sha256(value: &Value) -> (String, String) {
    let canon = canonical_json(value);
    let hash = sha256_hex(canon.as_bytes());
    (canon, hash)
}
