use std::path::Path;

use chrono::{FixedOffset, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::auth::{check_permission, require_active_session, verify_admin_override, AuthenticatedUser};
use crate::commands::types::*;
use crate::db::{
    allocate_sequence, enqueue_sync_event, get_config_or, write_audit_log, DbManager,
    DEFAULT_BRANCH_ID,
};
use crate::domain::money::{
    calculate_line_tax, divide_round_half_up_i128, format_credit_note_number,
    format_invoice_number, format_kot_number, format_order_number, indian_financial_year,
    SupplyType, TaxCalculationInput,
};
use crate::error::{AppError, AppResult};
use crate::printer::{
    dispatch_print_job, generate_customer_bill, generate_kot, generate_tax_invoice, KotData,
    KotItemData, PaperWidth, PrinterMode, ReceiptAddonLine, ReceiptData, ReceiptItemData,
    ReceiptPaymentData,
};
use crate::sync::SyncEngine;

pub fn preview_cart_in_conn(
    conn: &Connection,
    input: &CalculateCartPreviewInput,
) -> AppResult<CartPreviewResult> {
    if input.items.is_empty() {
        return Err(AppError::Validation("Cart cannot be empty".into()));
    }
    let supply_type = input.supply_type.unwrap_or(SupplyType::IntraState);

    struct DraftLine {
        item: CartItemInput,
        product_name: String,
        variant_name: Option<String>,
        hsn_sac_code: String,
        tax_category_name: String,
        is_tax_inclusive: bool,
        cgst_bps: i64,
        sgst_bps: i64,
        igst_bps: i64,
        unit_price_paise: i64,
        addons_total_paise: i64,
        addons: Vec<ResolvedAddonDto>,
        gross_before_discount_paise: i64,
        remaining_after_item_disc: i64,
    }

    let mut drafts = Vec::with_capacity(input.items.len());
    let mut total_remaining_after_item_disc: i64 = 0;

    for item in &input.items {
        if item.quantity <= 0 {
            return Err(AppError::Validation("Item quantity must be positive".into()));
        }
        if item.item_discount_paise < 0 {
            return Err(AppError::Validation(
                "Item discount cannot be negative".into(),
            ));
        }

        let prod_row = conn
            .query_row(
                "SELECT p.id, p.name, p.base_price_paise, p.hsn_sac_code, p.is_available,
                        p.is_active, p.is_combo, t.name, t.is_tax_inclusive,
                        t.cgst_bps, t.sgst_bps, t.igst_bps
                 FROM products p
                 JOIN tax_categories t ON t.id = p.tax_category_id
                 WHERE p.id = ?1",
                params![item.product_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)? != 0,
                        r.get::<_, i64>(5)? != 0,
                        r.get::<_, i64>(6)? != 0,
                        r.get::<_, String>(7)?,
                        r.get::<_, i64>(8)? != 0,
                        r.get::<_, i64>(9)?,
                        r.get::<_, i64>(10)?,
                        r.get::<_, i64>(11)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| {
                AppError::NotFound(format!("Product '{}' not found", item.product_id))
            })?;

        let (
            _pid,
            product_name,
            base_price_paise,
            hsn_sac_code,
            is_available,
            is_active,
            is_combo,
            tax_category_name,
            is_tax_inclusive,
            cgst_bps,
            sgst_bps,
            igst_bps,
        ) = prod_row;

        if !is_active || !is_available {
            return Err(AppError::Validation(format!(
                "Product '{product_name}' is currently unavailable"
            )));
        }

        let (unit_price_paise, variant_name) = if let Some(vid) = &item.variant_id {
            let v_row = conn
                .query_row(
                    "SELECT name, price_paise, is_active FROM product_variants
                     WHERE id = ?1 AND product_id = ?2",
                    params![vid, item.product_id],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)? != 0)),
                )
                .optional()?
                .ok_or_else(|| {
                    AppError::NotFound(format!("Variant '{vid}' not found for '{product_name}'"))
                })?;
            if !v_row.2 {
                return Err(AppError::Validation(format!(
                    "Variant '{}' of '{product_name}' is inactive",
                    v_row.0
                )));
            }
            (v_row.1, Some(v_row.0))
        } else if is_combo {
            let combo_price: Option<i64> = conn
                .query_row(
                    "SELECT bundle_price_paise FROM combos WHERE product_id = ?1 AND is_active = 1",
                    params![item.product_id],
                    |r| r.get(0),
                )
                .optional()?;
            (combo_price.unwrap_or(base_price_paise), None)
        } else {
            (base_price_paise, None)
        };

        let mut resolved_addons = Vec::with_capacity(item.addon_ids.len());
        let mut addons_total_paise: i64 = 0;
        for addon_id in &item.addon_ids {
            let a_row = conn
                .query_row(
                    "SELECT id, name, price_paise, is_available, is_active FROM addons WHERE id = ?1",
                    params![addon_id],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, i64>(2)?,
                            r.get::<_, i64>(3)? != 0,
                            r.get::<_, i64>(4)? != 0,
                        ))
                    },
                )
                .optional()?
                .ok_or_else(|| AppError::NotFound(format!("Addon '{addon_id}' not found")))?;

            if !a_row.4 || !a_row.3 {
                return Err(AppError::Validation(format!(
                    "Addon '{}' is unavailable",
                    a_row.1
                )));
            }
            addons_total_paise += a_row.2;
            resolved_addons.push(ResolvedAddonDto {
                id: a_row.0,
                name: a_row.1,
                price_paise: a_row.2,
            });
        }

        let per_unit = unit_price_paise + addons_total_paise;
        let gross_before = per_unit
            .checked_mul(item.quantity)
            .ok_or_else(|| AppError::Validation("Line subtotal overflow".into()))?;
        if item.item_discount_paise > gross_before {
            return Err(AppError::Validation(format!(
                "Item discount exceeds gross amount for '{product_name}'"
            )));
        }
        let rem = gross_before - item.item_discount_paise;
        total_remaining_after_item_disc += rem;

        drafts.push(DraftLine {
            item: item.clone(),
            product_name,
            variant_name,
            hsn_sac_code,
            tax_category_name,
            is_tax_inclusive,
            cgst_bps,
            sgst_bps,
            igst_bps,
            unit_price_paise,
            addons_total_paise,
            addons: resolved_addons,
            gross_before_discount_paise: gross_before,
            remaining_after_item_disc: rem,
        });
    }

    let bill_discount_paise = match input.bill_discount_type.as_deref() {
        Some(raw) if !raw.trim().is_empty() => {
            let val = input.bill_discount_value.unwrap_or(0);
            if val < 0 {
                return Err(AppError::Validation(
                    "Discount value cannot be negative".into(),
                ));
            }
            match raw.trim().to_uppercase().as_str() {
                "PERCENT" => {
                    if val > 10_000 {
                        return Err(AppError::Validation(
                            "Percent discount cannot exceed 10000 bps (100%)".into(),
                        ));
                    }
                    divide_round_half_up_i128(
                        (total_remaining_after_item_disc as i128) * (val as i128),
                        10_000,
                    )?
                }
                "FLAT" => {
                    if val > total_remaining_after_item_disc {
                        return Err(AppError::Validation(
                            "Flat discount cannot exceed cart total".into(),
                        ));
                    }
                    val
                }
                other => {
                    return Err(AppError::Validation(format!(
                        "Unsupported billDiscountType '{other}'; expected PERCENT or FLAT"
                    )))
                }
            }
        }
        _ => 0,
    };

    let remaining_vec: Vec<i64> = drafts.iter().map(|d| d.remaining_after_item_disc).collect();
    let allocated_bill_discounts = allocate_bill_discount(&remaining_vec, bill_discount_paise);

    let mut lines = Vec::with_capacity(drafts.len());
    let mut subtotal_paise = 0;
    let mut discount_paise = 0;
    let mut taxable_paise = 0;
    let mut cgst_paise = 0;
    let mut sgst_paise = 0;
    let mut igst_paise = 0;
    let mut grand_total_paise = 0;

    for (draft, bill_alloc) in drafts.into_iter().zip(allocated_bill_discounts.into_iter()) {
        let total_line_discount = draft.item.item_discount_paise + bill_alloc;
        let calc = calculate_line_tax(&TaxCalculationInput {
            unit_price_paise: draft.unit_price_paise,
            addons_total_paise: draft.addons_total_paise,
            quantity: draft.item.quantity,
            discount_paise: total_line_discount,
            is_tax_inclusive: draft.is_tax_inclusive,
            cgst_rate_bps: draft.cgst_bps,
            sgst_rate_bps: draft.sgst_bps,
            igst_rate_bps: draft.igst_bps,
            supply_type,
        })?;

        subtotal_paise += draft.gross_before_discount_paise;
        discount_paise += calc.discount_paise;
        taxable_paise += calc.taxable_value_paise;
        cgst_paise += calc.cgst_amount_paise;
        sgst_paise += calc.sgst_amount_paise;
        igst_paise += calc.igst_amount_paise;
        grand_total_paise += calc.line_total_paise;

        lines.push(CartPreviewLineDto {
            product_id: draft.item.product_id,
            variant_id: draft.item.variant_id,
            product_name: draft.product_name,
            variant_name: draft.variant_name,
            hsn_sac_code: draft.hsn_sac_code,
            tax_category_name: draft.tax_category_name,
            quantity: draft.item.quantity,
            unit_price_paise: draft.unit_price_paise,
            addons_total_paise: draft.addons_total_paise,
            addons: draft.addons,
            gross_before_discount_paise: calc.gross_before_discount_paise,
            discount_paise: calc.discount_paise,
            taxable_value_paise: calc.taxable_value_paise,
            cgst_rate_bps: calc.cgst_rate_bps,
            cgst_amount_paise: calc.cgst_amount_paise,
            sgst_rate_bps: calc.sgst_rate_bps,
            sgst_amount_paise: calc.sgst_amount_paise,
            igst_rate_bps: calc.igst_rate_bps,
            igst_amount_paise: calc.igst_amount_paise,
            total_tax_paise: calc.total_tax_paise,
            line_total_paise: calc.line_total_paise,
            notes: draft.item.notes,
        });
    }

    Ok(CartPreviewResult {
        subtotal_paise,
        discount_paise,
        taxable_paise,
        cgst_paise,
        sgst_paise,
        igst_paise,
        round_off_paise: 0,
        grand_total_paise,
        lines,
    })
}

fn allocate_bill_discount(capacities: &[i64], total_discount: i64) -> Vec<i64> {
    let mut allocs = vec![0i64; capacities.len()];
    if total_discount <= 0 || capacities.is_empty() {
        return allocs;
    }
    let total_cap: i128 = capacities.iter().map(|&c| c as i128).sum();
    if total_cap <= 0 {
        return allocs;
    }

    let mut remainders: Vec<(usize, i128)> = Vec::with_capacity(capacities.len());
    let mut assigned: i64 = 0;

    for (idx, &cap) in capacities.iter().enumerate() {
        let num = (total_discount as i128) * (cap as i128);
        let floor_val = (num / total_cap) as i64;
        let clamped = floor_val.min(cap);
        allocs[idx] = clamped;
        assigned += clamped;
        remainders.push((idx, num % total_cap));
    }

    let mut leftover = total_discount - assigned;
    remainders.sort_by(|a, b| b.1.cmp(&a.1));
    while leftover > 0 {
        let mut progressed = false;
        for &(idx, _) in &remainders {
            if leftover == 0 {
                break;
            }
            if allocs[idx] < capacities[idx] {
                allocs[idx] += 1;
                leftover -= 1;
                progressed = true;
            }
        }
        if !progressed {
            break;
        }
    }

    allocs
}

fn validate_order_type(raw: &str) -> AppResult<String> {
    let norm = raw.trim().to_uppercase();
    match norm.as_str() {
        "DINE_IN" | "TAKEAWAY" | "PARCEL" | "DELIVERY" => Ok(norm),
        other => Err(AppError::Validation(format!(
            "Invalid orderType '{other}'"
        ))),
    }
}

fn load_branch_codes(conn: &Connection) -> AppResult<(String, String, String)> {
    let branch_id = get_config_or(conn, "branch_id", DEFAULT_BRANCH_ID)?;
    let device_code = get_config_or(conn, "device_code", "1")?;
    let branch_code: String = conn
        .query_row(
            "SELECT branch_code FROM branches WHERE id = ?1 LIMIT 1",
            params![branch_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_else(|| "S".to_string());
    Ok((branch_id, branch_code, device_code))
}

fn fetch_order_dto(conn: &Connection, order_id: &str) -> AppResult<OrderDto> {
    let hdr = conn
        .query_row(
            "SELECT id, branch_id, device_id, order_number, order_type, status,
                    notes, cashier_id, created_at, updated_at
             FROM orders WHERE id = ?1",
            params![order_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Order '{order_id}' not found")))?;

    let mut stmt = conn.prepare(
        "SELECT id, order_id, product_id, variant_id, product_name, variant_name,
                quantity, unit_price_paise, addons_json, notes
         FROM order_items WHERE order_id = ?1",
    )?;
    let items = stmt
        .query_map(params![order_id], |r| {
            Ok(OrderItemDto {
                id: r.get(0)?,
                order_id: r.get(1)?,
                product_id: r.get(2)?,
                variant_id: r.get(3)?,
                product_name: r.get(4)?,
                variant_name: r.get(5)?,
                quantity: r.get(6)?,
                unit_price_paise: r.get(7)?,
                addons_json: r.get(8)?,
                notes: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(OrderDto {
        id: hdr.0,
        branch_id: hdr.1,
        device_id: hdr.2,
        order_number: hdr.3,
        order_type: hdr.4,
        status: hdr.5,
        notes: hdr.6,
        cashier_id: hdr.7,
        created_at: hdr.8,
        updated_at: hdr.9,
        items,
    })
}

pub fn create_or_update_order_impl(
    db: &DbManager,
    input: CreateOrUpdateOrderInput,
) -> AppResult<OrderDto> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "order:manage")?;
    let order_type = validate_order_type(&input.order_type)?;

    let preview_in = CalculateCartPreviewInput {
        supply_type: Some(SupplyType::IntraState),
        bill_discount_type: None,
        bill_discount_value: None,
        items: input.items.clone(),
    };

    let order_id = db.with_immediate_tx(|tx| {
        let preview = preview_cart_in_conn(tx, &preview_in)?;
        let (branch_id, branch_code, device_code) = load_branch_codes(tx)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        let now = Utc::now();
        let now_iso = now.to_rfc3339();
        let fy = indian_financial_year(now);

        let oid = if let Some(existing_id) = &input.order_id {
            let status: Option<String> = tx
                .query_row(
                    "SELECT status FROM orders WHERE id = ?1",
                    params![existing_id],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(st) = status else {
                return Err(AppError::NotFound(format!(
                    "Order '{existing_id}' not found"
                )));
            };
            if st == "COMPLETED" || st == "CANCELLED" {
                return Err(AppError::Conflict(format!(
                    "Cannot edit order in status '{st}'"
                )));
            }
            tx.execute(
                "UPDATE orders SET order_type = ?1, notes = ?2, updated_at = ?3 WHERE id = ?4",
                params![order_type, input.notes, now_iso, existing_id],
            )?;
            tx.execute(
                "DELETE FROM order_items WHERE order_id = ?1",
                params![existing_id],
            )?;
            existing_id.clone()
        } else {
            let seq = allocate_sequence(tx, &format!("ORD:{fy}"))?;
            let order_number = format_order_number(&branch_code, &device_code, seq)?;
            let new_id = Uuid::now_v7().to_string();
            tx.execute(
                "INSERT INTO orders (
                    id, branch_id, device_id, order_number, order_type, status,
                    notes, cashier_id, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, 'WAITING', ?6, ?7, ?8, ?9)",
                params![
                    new_id,
                    branch_id,
                    device_id,
                    order_number,
                    order_type,
                    input.notes,
                    user.id,
                    now_iso,
                    now_iso
                ],
            )?;
            new_id
        };

        for line in &preview.lines {
            let addons_json = serde_json::to_string(&line.addons)?;
            tx.execute(
                "INSERT INTO order_items (
                    id, order_id, product_id, variant_id, product_name, variant_name,
                    quantity, unit_price_paise, addons_json, notes
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    Uuid::now_v7().to_string(),
                    oid,
                    line.product_id,
                    line.variant_id,
                    line.product_name,
                    line.variant_name,
                    line.quantity,
                    line.unit_price_paise,
                    addons_json,
                    line.notes
                ],
            )?;
        }

        Ok(oid)
    })?;

    db.with_conn(|conn| fetch_order_dto(conn, &order_id))
}

pub fn cancel_order_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: CancelOrderInput,
) -> AppResult<OrderDto> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "order:manage")?;
    let reason = input
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Cancelled by operator")
        .to_string();

    db.with_immediate_tx(|tx| {
        let order = fetch_order_dto(tx, &input.order_id)?;
        if order.status == "CANCELLED" {
            return Err(AppError::Conflict("Order is already cancelled".into()));
        }
        let now_iso = Utc::now().to_rfc3339();
        let device_id = get_config_or(tx, "device_id", "local-device")?;

        tx.execute(
            "UPDATE orders SET status = 'CANCELLED', updated_at = ?1 WHERE id = ?2",
            params![now_iso, order.id],
        )?;

        // Cancel any linked non-refunded invoices and void their payments
        let mut inv_stmt = tx.prepare(
            "SELECT id, status FROM invoices WHERE order_id = ?1 AND status NOT IN ('CANCELLED', 'REFUNDED')",
        )?;
        let linked: Vec<(String, String)> = inv_stmt
            .query_map(params![order.id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(inv_stmt);

        for (inv_id, inv_status) in linked {
            tx.execute(
                "UPDATE invoices
                 SET status = 'CANCELLED', cancelled_at = ?1, cancel_reason = ?2, cancelled_by = ?3
                 WHERE id = ?4",
                params![now_iso, reason, user.id, inv_id],
            )?;
            tx.execute(
                "UPDATE payments SET manual_confirmation_status = 'VOIDED' WHERE invoice_id = ?1",
                params![inv_id],
            )?;
            write_audit_log(
                tx,
                &order.branch_id,
                &device_id,
                Some(&user.id),
                &user.role,
                "INVOICE_CANCELLED",
                "invoices",
                &inv_id,
                Some(&json!({ "status": inv_status })),
                Some(&json!({ "status": "CANCELLED" })),
                Some(&reason),
                false,
            )?;
            enqueue_sync_event(
                tx,
                &device_id,
                &format!("cancel-{inv_id}"),
                "INVOICE",
                &inv_id,
                "INVOICE_CANCELLED",
                &json!({
                    "invoiceId": inv_id,
                    "cancelledAt": now_iso,
                    "reason": reason,
                    "cancelledBy": user.id,
                    "userRole": user.role
                }),
            )?;
        }

        write_audit_log(
            tx,
            &order.branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "ORDER_CANCELLED",
            "orders",
            &order.id,
            Some(&json!({ "status": order.status })),
            Some(&json!({ "status": "CANCELLED" })),
            Some(&reason),
            false,
        )?;
        enqueue_sync_event(
            tx,
            &device_id,
            &format!("ord-cancel-{}", order.id),
            "ORDER",
            &order.id,
            "ORDER_CANCELLED",
            &json!({
                "orderId": order.id,
                "cancelledAt": now_iso,
                "reason": reason,
                "cancelledBy": user.id,
                "userRole": user.role
            }),
        )?;

        Ok(())
    })?;

    sync.notify_new_events();
    db.with_conn(|conn| fetch_order_dto(conn, &input.order_id))
}

pub fn update_billing_status_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: UpdateBillingStatusInput,
) -> AppResult<OkResponse> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "order:manage")?;
    let next_status = input.status.trim().to_uppercase();
    if next_status != "WAITING" && next_status != "PAID" && next_status != "COMPLETED" {
        return Err(AppError::Validation(format!(
            "Invalid billing status '{next_status}'; expected WAITING, PAID, or COMPLETED"
        )));
    }

    let emitted = db.with_immediate_tx(|tx| {
        let now_iso = Utc::now().to_rfc3339();
        let device_id = get_config_or(tx, "device_id", "local-device")?;

        let inv_row: Option<(String, String, String, String, i64)> = if let Some(iid) = &input.invoice_id {
            tx.query_row(
                "SELECT id, branch_id, order_id, status, grand_total_paise FROM invoices WHERE id = ?1",
                params![iid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?
        } else if let Some(oid) = &input.order_id {
            tx.query_row(
                "SELECT id, branch_id, order_id, status, grand_total_paise FROM invoices
                 WHERE order_id = ?1 AND status NOT IN ('CANCELLED', 'REFUNDED')
                 ORDER BY issued_at DESC LIMIT 1",
                params![oid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()?
        } else {
            return Err(AppError::Validation(
                "Either orderId or invoiceId is required".into(),
            ));
        };

        if let Some((inv_id, branch_id, order_id, cur_status, grand_total)) = inv_row {
            if cur_status == "CANCELLED" || cur_status == "REFUNDED" {
                return Err(AppError::Conflict(format!(
                    "Cannot change status of '{cur_status}' invoice"
                )));
            }
            if next_status == "PAID" || next_status == "COMPLETED" {
                let confirmed_sum: i64 = tx.query_row(
                    "SELECT COALESCE(SUM(amount_paise), 0) FROM payments
                     WHERE invoice_id = ?1 AND manual_confirmation_status = 'CONFIRMED'",
                    params![inv_id],
                    |r| r.get(0),
                )?;
                if confirmed_sum < grand_total {
                    return Err(AppError::Validation(
                        "Cannot mark unpaid bill as PAID or COMPLETED; collect payment first".into(),
                    ));
                }
            }

            tx.execute(
                "UPDATE invoices SET status = ?1 WHERE id = ?2",
                params![next_status, inv_id],
            )?;
            tx.execute(
                "UPDATE orders SET status = ?1, updated_at = ?2 WHERE id = ?3",
                params![next_status, now_iso, order_id],
            )?;

            write_audit_log(
                tx,
                &branch_id,
                &device_id,
                Some(&user.id),
                &user.role,
                "INVOICE_STATUS_UPDATED",
                "invoices",
                &inv_id,
                Some(&json!({ "status": cur_status })),
                Some(&json!({ "status": next_status })),
                None,
                false,
            )?;
            enqueue_sync_event(
                tx,
                &device_id,
                &format!("inv-status-{inv_id}-{next_status}"),
                "INVOICE",
                &inv_id,
                "INVOICE_STATUS_UPDATED",
                &json!({
                    "invoiceId": inv_id,
                    "status": next_status,
                    "updatedBy": user.id,
                    "userRole": user.role,
                    "updatedAt": now_iso
                }),
            )?;
            return Ok(true);
        }

        if let Some(oid) = &input.order_id {
            let cur_ord: Option<String> = tx
                .query_row("SELECT status FROM orders WHERE id = ?1", params![oid], |r| r.get(0))
                .optional()?;
            let Some(st) = cur_ord else {
                return Err(AppError::NotFound(format!("Order '{oid}' not found")));
            };
            if st == "CANCELLED" {
                return Err(AppError::Conflict("Cannot update cancelled order".into()));
            }
            tx.execute(
                "UPDATE orders SET status = ?1, updated_at = ?2 WHERE id = ?3",
                params![next_status, now_iso, oid],
            )?;
            return Ok(false);
        }

        Err(AppError::NotFound("Order or invoice not found".into()))
    })?;

    if emitted {
        sync.notify_new_events();
    }
    Ok(OkResponse { ok: true })
}

pub fn list_orders_impl(db: &DbManager) -> AppResult<Vec<OrderDto>> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "invoice:view")?;
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id FROM orders ORDER BY created_at DESC LIMIT 200",
        )?;
        let ids = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            out.push(fetch_order_dto(conn, &id)?);
        }
        Ok(out)
    })
}

fn authorize_discount_if_needed(
    db: &DbManager,
    user: &AuthenticatedUser,
    subtotal_paise: i64,
    discount_paise: i64,
    admin_override: Option<&VerifyAdminOverrideInput>,
) -> AppResult<Option<String>> {
    if discount_paise <= 0 {
        return Ok(None);
    }

    let effective_bps = if subtotal_paise > 0 {
        divide_round_half_up_i128((discount_paise as i128) * 10_000, subtotal_paise as i128)?
    } else {
        10_000
    };

    if user.permissions.iter().any(|p| p == "discount:unlimited") {
        return Ok(Some(user.id.clone()));
    }
    if user.permissions.iter().any(|p| p == "discount:apply")
        && effective_bps <= user.max_discount_bps
    {
        return Ok(Some(user.id.clone()));
    }

    if let Some(creds) = admin_override {
        let admin = verify_admin_override(
            db,
            &creds.username,
            &creds.password,
            Some("discount:unlimited"),
            Some("Authorized billing discount override"),
        )?;
        return Ok(Some(admin.id));
    }

    Err(AppError::Forbidden(format!(
        "Discount ({effective_bps} bps) exceeds cashier authority; administrator override required"
    )))
}

/// Atomically validates cart prices, taxes, RBAC discount rules, Cash/Manual-UPI/Split payments,
/// generates a GST Rule-46 invoice number, writes order/invoice/items/payments/allocations/audit/outbox
/// in a single `BEGIN IMMEDIATE` transaction, generates 58mm & 80mm receipts, and wakes sync.
pub fn issue_invoice_and_record_payments_impl(
    db: &DbManager,
    sync: &SyncEngine,
    printer_out_dir: &Path,
    input: IssueInvoiceInput,
) -> AppResult<IssueInvoiceResponse> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "billing:create")?;
    check_permission(&user, "invoice:issue")?;
    check_permission(&user, "payment:record")?;

    let order_type = validate_order_type(&input.order_type)?;
    let supply_type = input.supply_type.unwrap_or(SupplyType::IntraState);

    let requested_status = input
        .initial_status
        .as_deref()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| !s.is_empty());

    if let Some(st) = &requested_status {
        if st != "WAITING" && st != "PAID" && st != "COMPLETED" {
            return Err(AppError::Validation(format!(
                "Invalid initialStatus '{st}'; expected WAITING, PAID, or COMPLETED"
            )));
        }
    }

    if input.payments.is_empty() && requested_status.as_deref() != Some("WAITING") {
        return Err(AppError::Validation(
            "At least one payment entry (Cash or Manual UPI) is required".into(),
        ));
    }

    let preview_in = CalculateCartPreviewInput {
        supply_type: Some(supply_type),
        bill_discount_type: input.bill_discount_type.clone(),
        bill_discount_value: input.bill_discount_value,
        items: input.items.clone(),
    };

    let preview = db.with_conn(|conn| preview_cart_in_conn(conn, &preview_in))?;

    let _discount_approver = authorize_discount_if_needed(
        db,
        &user,
        preview.subtotal_paise,
        preview.discount_paise,
        input.admin_override.as_ref(),
    )?;

    // Validate payments strictly (Cash, manually confirmed UPI, or Split)
    struct PreparedPayment {
        id: String,
        method: String,
        amount_paise: i64,
        tendered_paise: i64,
        change_paise: i64,
        reference_note: Option<String>,
        confirmation_status: String,
        confirmed_by: Option<String>,
        confirmed_at: Option<String>,
    }

    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let fy = indian_financial_year(now);

    let mut prepared_payments = Vec::with_capacity(input.payments.len());
    let mut allocated_total: i64 = 0;
    let mut confirmed_total: i64 = 0;

    for p in &input.payments {
        if p.amount_paise <= 0 {
            return Err(AppError::Validation(
                "Payment amount must be greater than zero".into(),
            ));
        }
        let method = p.payment_method.trim().to_uppercase();
        match method.as_str() {
            "CASH" => {
                let tendered = p.tendered_paise.unwrap_or(p.amount_paise);
                if tendered < p.amount_paise {
                    return Err(AppError::Validation(format!(
                        "Cash tendered ({tendered} paise) cannot be less than allocated amount ({} paise)",
                        p.amount_paise
                    )));
                }
                let change = tendered - p.amount_paise;
                allocated_total += p.amount_paise;
                confirmed_total += p.amount_paise;
                prepared_payments.push(PreparedPayment {
                    id: Uuid::now_v7().to_string(),
                    method,
                    amount_paise: p.amount_paise,
                    tendered_paise: tendered,
                    change_paise: change,
                    reference_note: p.reference_note.clone(),
                    confirmation_status: "CONFIRMED".to_string(),
                    confirmed_by: Some(user.id.clone()),
                    confirmed_at: Some(now_iso.clone()),
                });
            }
            "UPI" => {
                if !input.allow_pending_upi && !p.confirmed_external_upi_box {
                    return Err(AppError::Validation(
                        "Operator must manually confirm receipt on external UPI payment box"
                            .into(),
                    ));
                }
                allocated_total += p.amount_paise;
                let (conf_status, conf_by, conf_at) = if p.confirmed_external_upi_box {
                    confirmed_total += p.amount_paise;
                    (
                        "CONFIRMED".to_string(),
                        Some(user.id.clone()),
                        Some(now_iso.clone()),
                    )
                } else {
                    ("PENDING".to_string(), None, None)
                };

                prepared_payments.push(PreparedPayment {
                    id: Uuid::now_v7().to_string(),
                    method,
                    amount_paise: p.amount_paise,
                    tendered_paise: p.amount_paise,
                    change_paise: 0,
                    reference_note: p.reference_note.clone(),
                    confirmation_status: conf_status,
                    confirmed_by: conf_by,
                    confirmed_at: conf_at,
                });
            }
            other => {
                return Err(AppError::Validation(format!(
                    "Forbidden payment method '{other}'; only CASH and manual UPI are permitted"
                )));
            }
        }
    }

    if !input.payments.is_empty() && allocated_total != preview.grand_total_paise {
        return Err(AppError::Validation(format!(
            "Payment total ({allocated_total} paise) must exactly equal grand total ({} paise)",
            preview.grand_total_paise
        )));
    }

    let invoice_status = if confirmed_total == preview.grand_total_paise {
        if requested_status.as_deref() == Some("COMPLETED") {
            "COMPLETED"
        } else {
            "PAID"
        }
    } else {
        "WAITING"
    };

    let (invoice_id, printer_width, printer_mode, printer_name) = db.with_immediate_tx(|tx| {
        let preview_tx = preview_cart_in_conn(tx, &preview_in)?;
        if preview_tx.grand_total_paise != preview.grand_total_paise {
            return Err(AppError::Conflict(
                "Menu price or tax changed concurrently; please recalculate cart".into(),
            ));
        }

        let (branch_id, branch_code, device_code) = load_branch_codes(tx)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;

        let branch_row = tx.query_row(
            "SELECT brand_name, name, address, state_code, gstin
             FROM branches WHERE id = ?1",
            params![branch_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            },
        )?;
        let shop_name_snapshot = if branch_row.1.is_empty() || branch_row.1 == branch_row.0 {
            branch_row.0.clone()
        } else {
            format!("{} - {}", branch_row.0, branch_row.1)
        };
        let shop_address_snapshot = branch_row.2;
        let shop_state_code = branch_row.3;
        let shop_gstin_snapshot = branch_row.4;

        let order_status = invoice_status;

        let (order_id, order_number, order_created_at) =
            if let Some(existing_oid) = &input.order_id {
                let existing = tx
                    .query_row(
                        "SELECT order_number, status, created_at
                         FROM orders WHERE id = ?1",
                        params![existing_oid],
                        |r| {
                            Ok((
                                r.get::<_, String>(0)?,
                                r.get::<_, String>(1)?,
                                r.get::<_, String>(2)?,
                            ))
                        },
                    )
                    .optional()?
                    .ok_or_else(|| {
                        AppError::NotFound(format!("Order '{existing_oid}' not found"))
                    })?;

                let existing_inv: Option<String> = tx
                    .query_row(
                        "SELECT id FROM invoices WHERE order_id = ?1 AND status != 'CANCELLED' LIMIT 1",
                        params![existing_oid],
                        |r| r.get(0),
                    )
                    .optional()?;
                if existing_inv.is_some() {
                    return Err(AppError::Conflict(
                        "Order already has an active invoice".into(),
                    ));
                }
                if existing.1 == "CANCELLED" {
                    return Err(AppError::Conflict("Cannot invoice a cancelled order".into()));
                }

                tx.execute(
                    "UPDATE orders
                     SET order_type = ?1, status = ?2, notes = COALESCE(?3, notes), updated_at = ?4
                     WHERE id = ?5",
                    params![order_type, order_status, input.notes, now_iso, existing_oid],
                )?;
                tx.execute(
                    "DELETE FROM order_items WHERE order_id = ?1",
                    params![existing_oid],
                )?;
                (
                    existing_oid.clone(),
                    existing.0,
                    existing.2,
                )
            } else {
                let ord_seq = allocate_sequence(tx, &format!("ORD:{fy}"))?;
                let ord_num = format_order_number(&branch_code, &device_code, ord_seq)?;
                let oid = Uuid::now_v7().to_string();
                tx.execute(
                    "INSERT INTO orders (
                        id, branch_id, device_id, order_number, order_type, status,
                        notes, cashier_id, created_at, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                    params![
                        oid,
                        branch_id,
                        device_id,
                        ord_num,
                        order_type,
                        order_status,
                        input.notes,
                        user.id,
                        now_iso,
                        now_iso
                    ],
                )?;
                (oid, ord_num, now_iso.clone())
            };

        for line in &preview_tx.lines {
            let addons_json = serde_json::to_string(&line.addons)?;
            tx.execute(
                "INSERT INTO order_items (
                    id, order_id, product_id, variant_id, product_name, variant_name,
                    quantity, unit_price_paise, addons_json, notes
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    Uuid::now_v7().to_string(),
                    order_id,
                    line.product_id,
                    line.variant_id,
                    line.product_name,
                    line.variant_name,
                    line.quantity,
                    line.unit_price_paise,
                    addons_json,
                    line.notes
                ],
            )?;
        }

        let inv_seq = allocate_sequence(tx, &format!("INV:{fy}"))?;
        let invoice_number = format_invoice_number(&branch_code, &device_code, &fy, inv_seq)?;
        let inv_id = Uuid::now_v7().to_string();

        tx.execute(
            "INSERT INTO invoices (
                id, branch_id, device_id, order_id, invoice_number, financial_year,
                shop_name_snapshot, shop_address_snapshot, shop_gstin_snapshot, shop_state_code,
                supply_type, customer_id, cashier_id, cashier_name_snapshot, status,
                subtotal_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise,
                igst_paise, round_off_paise, grand_total_paise, issued_at,
                cancelled_at, cancel_reason, cancelled_by
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6,
                ?7, ?8, ?9, ?10,
                ?11, NULL, ?12, ?13, ?14,
                ?15, ?16, ?17, ?18, ?19,
                ?20, ?21, ?22, ?23,
                NULL, NULL, NULL
            )",
            params![
                inv_id,
                branch_id,
                device_id,
                order_id,
                invoice_number,
                fy,
                shop_name_snapshot,
                shop_address_snapshot,
                shop_gstin_snapshot,
                shop_state_code,
                supply_type.as_str(),
                user.id,
                user.full_name,
                invoice_status,
                preview_tx.subtotal_paise,
                preview_tx.discount_paise,
                preview_tx.taxable_paise,
                preview_tx.cgst_paise,
                preview_tx.sgst_paise,
                preview_tx.igst_paise,
                preview_tx.round_off_paise,
                preview_tx.grand_total_paise,
                now_iso
            ],
        )?;

        let mut sync_items = Vec::with_capacity(preview_tx.lines.len());
        for line in &preview_tx.lines {
            let item_id = Uuid::now_v7().to_string();
            let addons_snapshot_json = serde_json::to_string(&line.addons)?;
            tx.execute(
                "INSERT INTO invoice_items (
                    id, invoice_id, product_id, variant_id, product_name_snapshot,
                    variant_name_snapshot, hsn_sac_snapshot, tax_category_snapshot,
                    quantity, unit_price_paise, addons_total_paise, addons_snapshot_json,
                    discount_paise, taxable_value_paise, cgst_rate_bps, cgst_amount_paise,
                    sgst_rate_bps, sgst_amount_paise, igst_rate_bps, igst_amount_paise,
                    line_total_paise
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5,
                    ?6, ?7, ?8,
                    ?9, ?10, ?11, ?12,
                    ?13, ?14, ?15, ?16,
                    ?17, ?18, ?19, ?20,
                    ?21
                )",
                params![
                    item_id,
                    inv_id,
                    line.product_id,
                    line.variant_id,
                    line.product_name,
                    line.variant_name,
                    line.hsn_sac_code,
                    line.tax_category_name,
                    line.quantity,
                    line.unit_price_paise,
                    line.addons_total_paise,
                    addons_snapshot_json,
                    line.discount_paise,
                    line.taxable_value_paise,
                    line.cgst_rate_bps,
                    line.cgst_amount_paise,
                    line.sgst_rate_bps,
                    line.sgst_amount_paise,
                    line.igst_rate_bps,
                    line.igst_amount_paise,
                    line.line_total_paise
                ],
            )?;

            sync_items.push(json!({
                "id": item_id,
                "invoiceId": inv_id,
                "productId": line.product_id,
                "variantId": line.variant_id,
                "productNameSnapshot": line.product_name,
                "variantNameSnapshot": line.variant_name,
                "hsnSacSnapshot": line.hsn_sac_code,
                "taxCategorySnapshot": line.tax_category_name,
                "quantity": line.quantity,
                "unitPricePaise": line.unit_price_paise,
                "addonsTotalPaise": line.addons_total_paise,
                "addonsSnapshotJson": addons_snapshot_json,
                "discountPaise": line.discount_paise,
                "taxableValuePaise": line.taxable_value_paise,
                "cgstRateBps": line.cgst_rate_bps,
                "cgstAmountPaise": line.cgst_amount_paise,
                "sgstRateBps": line.sgst_rate_bps,
                "sgstAmountPaise": line.sgst_amount_paise,
                "igstRateBps": line.igst_rate_bps,
                "igstAmountPaise": line.igst_amount_paise,
                "lineTotalPaise": line.line_total_paise
            }));
        }

        let mut sync_payments = Vec::with_capacity(prepared_payments.len());
        for p in &prepared_payments {
            tx.execute(
                "INSERT INTO payments (
                    id, invoice_id, branch_id, device_id, payment_method,
                    amount_paise, tendered_paise, change_paise, reference_note,
                    manual_confirmation_status, confirmed_by, confirmed_at,
                    cashier_id, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
                params![
                    p.id,
                    inv_id,
                    branch_id,
                    device_id,
                    p.method,
                    p.amount_paise,
                    p.tendered_paise,
                    p.change_paise,
                    p.reference_note,
                    p.confirmation_status,
                    p.confirmed_by,
                    p.confirmed_at,
                    user.id,
                    now_iso
                ],
            )?;

            tx.execute(
                "INSERT INTO payment_allocations (id, payment_id, invoice_id, allocated_paise, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    Uuid::now_v7().to_string(),
                    p.id,
                    inv_id,
                    p.amount_paise,
                    now_iso
                ],
            )?;

            sync_payments.push(json!({
                "id": p.id,
                "invoiceId": inv_id,
                "branchId": branch_id,
                "deviceId": device_id,
                "paymentMethod": p.method,
                "amountPaise": p.amount_paise,
                "tenderedPaise": p.tendered_paise,
                "changePaise": p.change_paise,
                "referenceNote": p.reference_note,
                "manualConfirmationStatus": p.confirmation_status,
                "confirmedBy": p.confirmed_by,
                "confirmedAt": p.confirmed_at,
                "cashierId": user.id,
                "createdAt": now_iso
            }));
        }

        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "INVOICE_ISSUED",
            "invoices",
            &inv_id,
            None,
            Some(&json!({
                "invoiceNumber": invoice_number,
                "grandTotalPaise": preview_tx.grand_total_paise,
                "status": invoice_status,
                "discountPaise": preview_tx.discount_paise,
                "discountReason": input.bill_discount_reason
            })),
            input.bill_discount_reason.as_deref(),
            false,
        )?;

        let sync_payload = json!({
            "order": {
                "id": order_id,
                "branchId": branch_id,
                "deviceId": device_id,
                "orderNumber": order_number,
                "orderType": order_type,
                "status": order_status,
                "notes": input.notes,
                "cashierId": user.id,
                "createdAt": order_created_at,
                "updatedAt": now_iso
            },
            "invoice": {
                "id": inv_id,
                "branchId": branch_id,
                "deviceId": device_id,
                "orderId": order_id,
                "invoiceNumber": invoice_number,
                "financialYear": fy,
                "shopNameSnapshot": shop_name_snapshot,
                "shopAddressSnapshot": shop_address_snapshot,
                "shopGstinSnapshot": shop_gstin_snapshot,
                "shopStateCode": shop_state_code,
                "supplyType": supply_type.as_str(),
                "customerId": Value::Null,
                "cashierId": user.id,
                "status": invoice_status,
                "subtotalPaise": preview_tx.subtotal_paise,
                "discountPaise": preview_tx.discount_paise,
                "taxablePaise": preview_tx.taxable_paise,
                "cgstPaise": preview_tx.cgst_paise,
                "sgstPaise": preview_tx.sgst_paise,
                "igstPaise": preview_tx.igst_paise,
                "roundOffPaise": preview_tx.round_off_paise,
                "grandTotalPaise": preview_tx.grand_total_paise,
                "issuedAt": now_iso
            },
            "items": sync_items,
            "payments": sync_payments
        });

        let idemp = format!("inv-{inv_id}");
        enqueue_sync_event(
            tx,
            &device_id,
            &idemp,
            "INVOICE",
            &inv_id,
            "INVOICE_ISSUED",
            &sync_payload,
        )?;

        let p_width: i32 = get_config_or(tx, "printer_width_mm", "80")?
            .parse()
            .unwrap_or(80);
        let p_mode = get_config_or(tx, "printer_mode", "PREVIEW")?;
        let p_name = get_config_or(tx, "printer_name", "")?;

        Ok((
            inv_id,
            PaperWidth::from_mm(p_width).unwrap_or(PaperWidth::Mm80),
            PrinterMode::from_str_checked(&p_mode).unwrap_or(PrinterMode::Preview),
            p_name,
        ))
    })?;

    sync.notify_new_events();

    let (detail, receipt_data) = db.with_conn(|conn| {
        let d = fetch_invoice_detail_in_conn(conn, &invoice_id)?;
        let r = build_receipt_data_in_conn(conn, &d, false)?;
        Ok((d, r))
    })?;

    let bill_58 = generate_customer_bill(&receipt_data, PaperWidth::Mm58);
    let bill_80 = generate_customer_bill(&receipt_data, PaperWidth::Mm80);
    let inv_58 = generate_tax_invoice(&receipt_data, PaperWidth::Mm58);
    let inv_80 = generate_tax_invoice(&receipt_data, PaperWidth::Mm80);

    let active_job = if printer_width == PaperWidth::Mm58 {
        &bill_58
    } else {
        &bill_80
    };
    let _ = dispatch_print_job(
        printer_mode,
        &printer_name,
        printer_out_dir,
        &detail.invoice.invoice_number,
        active_job,
    );

    Ok(IssueInvoiceResponse {
        invoice: detail,
        receipt_text_58: inv_58.text.clone(),
        receipt_text_80: inv_80.text.clone(),
        bill_text_58: bill_58.text,
        bill_text_80: bill_80.text,
        invoice_text_58: inv_58.text,
        invoice_text_80: inv_80.text,
    })
}

/// Confirms a previously pending UPI payment after operator checks external UPI box.
pub fn confirm_pending_upi_payment_impl(
    db: &DbManager,
    sync: &SyncEngine,
    payment_id: &str,
    confirmed_upi_box: bool,
    reference_note: Option<String>,
) -> AppResult<InvoiceDetailDto> {
    if !confirmed_upi_box {
        return Err(AppError::Validation(
            "Manual confirmation of external UPI box is required".into(),
        ));
    }
    let user = require_active_session(db, None)?;
    check_permission(&user, "payment:record")?;

    let invoice_id = db.with_immediate_tx(|tx| {
        let now_iso = Utc::now().to_rfc3339();
        let row = tx
            .query_row(
                "SELECT invoice_id, branch_id, device_id, payment_method, amount_paise,
                        tendered_paise, change_paise, manual_confirmation_status,
                        cashier_id, created_at
                 FROM payments WHERE id = ?1",
                params![payment_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                        r.get::<_, i64>(5)?,
                        r.get::<_, i64>(6)?,
                        r.get::<_, String>(7)?,
                        r.get::<_, String>(8)?,
                        r.get::<_, String>(9)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound("Payment not found".into()))?;

        let (inv_id, branch_id, device_id, method, amount_paise, tendered, change, status, cashier_id, created_at) = row;
        if method != "UPI" {
            return Err(AppError::Validation("Only UPI payments need manual box confirmation".into()));
        }
        if status != "PENDING" {
            return Err(AppError::Conflict(format!("Payment is already '{status}'")));
        }

        tx.execute(
            "UPDATE payments
             SET manual_confirmation_status = 'CONFIRMED',
                 confirmed_by = ?1,
                 confirmed_at = ?2,
                 reference_note = COALESCE(?3, reference_note)
             WHERE id = ?4",
            params![user.id, now_iso, reference_note, payment_id],
        )?;

        let grand_total: i64 = tx.query_row(
            "SELECT grand_total_paise FROM invoices WHERE id = ?1",
            params![inv_id],
            |r| r.get(0),
        )?;
        let confirmed_sum: i64 = tx.query_row(
            "SELECT COALESCE(SUM(amount_paise), 0) FROM payments
             WHERE invoice_id = ?1 AND manual_confirmation_status = 'CONFIRMED'",
            params![inv_id],
            |r| r.get(0),
        )?;

        let next_inv_status = if confirmed_sum >= grand_total {
            "PAID"
        } else {
            "WAITING"
        };

        tx.execute(
            "UPDATE invoices SET status = ?1 WHERE id = ?2 AND status NOT IN ('CANCELLED', 'REFUNDED')",
            params![next_inv_status, inv_id],
        )?;

        if next_inv_status == "PAID" {
            tx.execute(
                "UPDATE orders SET status = 'PAID', updated_at = ?1
                 WHERE id = (SELECT order_id FROM invoices WHERE id = ?2)",
                params![now_iso, inv_id],
            )?;
        }

        let payload = json!({
            "id": payment_id,
            "invoiceId": inv_id,
            "branchId": branch_id,
            "deviceId": device_id,
            "paymentMethod": method,
            "amountPaise": amount_paise,
            "tenderedPaise": tendered,
            "changePaise": change,
            "referenceNote": reference_note,
            "manualConfirmationStatus": "CONFIRMED",
            "confirmedBy": user.id,
            "confirmedAt": now_iso,
            "cashierId": cashier_id,
            "createdAt": created_at,
        });
        enqueue_sync_event(
            tx,
            &device_id,
            &format!("pay-confirm-{payment_id}"),
            "PAYMENT",
            payment_id,
            "PAYMENT_RECORDED",
            &payload,
        )?;

        Ok(inv_id)
    })?;

    sync.notify_new_events();
    get_invoice_detail_impl(db, &invoice_id)
}

pub fn fetch_invoice_detail_in_conn(
    conn: &Connection,
    invoice_id: &str,
) -> AppResult<InvoiceDetailDto> {
    let inv = conn
        .query_row(
            "SELECT id, branch_id, device_id, order_id, invoice_number, financial_year,
                    shop_name_snapshot, shop_address_snapshot, shop_gstin_snapshot,
                    shop_state_code, supply_type, customer_id, cashier_id,
                    cashier_name_snapshot, status, subtotal_paise, discount_paise,
                    taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
                    grand_total_paise, issued_at, cancelled_at, cancel_reason, cancelled_by
             FROM invoices WHERE id = ?1",
            params![invoice_id],
            |r| {
                Ok(InvoiceHeaderDto {
                    id: r.get(0)?,
                    branch_id: r.get(1)?,
                    device_id: r.get(2)?,
                    order_id: r.get(3)?,
                    invoice_number: r.get(4)?,
                    financial_year: r.get(5)?,
                    shop_name_snapshot: r.get(6)?,
                    shop_address_snapshot: r.get(7)?,
                    shop_gstin_snapshot: r.get(8)?,
                    shop_state_code: r.get(9)?,
                    supply_type: r.get(10)?,
                    customer_id: r.get(11)?,
                    cashier_id: r.get(12)?,
                    cashier_name_snapshot: r.get(13)?,
                    status: r.get(14)?,
                    subtotal_paise: r.get(15)?,
                    discount_paise: r.get(16)?,
                    taxable_paise: r.get(17)?,
                    cgst_paise: r.get(18)?,
                    sgst_paise: r.get(19)?,
                    igst_paise: r.get(20)?,
                    round_off_paise: r.get(21)?,
                    grand_total_paise: r.get(22)?,
                    issued_at: r.get(23)?,
                    cancelled_at: r.get(24)?,
                    cancel_reason: r.get(25)?,
                    cancelled_by: r.get(26)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Invoice '{invoice_id}' not found")))?;

    let mut item_stmt = conn.prepare(
        "SELECT id, invoice_id, product_id, variant_id, product_name_snapshot,
                variant_name_snapshot, hsn_sac_snapshot, tax_category_snapshot,
                quantity, unit_price_paise, addons_total_paise, addons_snapshot_json,
                discount_paise, taxable_value_paise, cgst_rate_bps, cgst_amount_paise,
                sgst_rate_bps, sgst_amount_paise, igst_rate_bps, igst_amount_paise,
                line_total_paise
         FROM invoice_items WHERE invoice_id = ?1",
    )?;
    let items = item_stmt
        .query_map(params![invoice_id], |r| {
            Ok(InvoiceItemDto {
                id: r.get(0)?,
                invoice_id: r.get(1)?,
                product_id: r.get(2)?,
                variant_id: r.get(3)?,
                product_name_snapshot: r.get(4)?,
                variant_name_snapshot: r.get(5)?,
                hsn_sac_snapshot: r.get(6)?,
                tax_category_snapshot: r.get(7)?,
                quantity: r.get(8)?,
                unit_price_paise: r.get(9)?,
                addons_total_paise: r.get(10)?,
                addons_snapshot_json: r.get(11)?,
                discount_paise: r.get(12)?,
                taxable_value_paise: r.get(13)?,
                cgst_rate_bps: r.get(14)?,
                cgst_amount_paise: r.get(15)?,
                sgst_rate_bps: r.get(16)?,
                sgst_amount_paise: r.get(17)?,
                igst_rate_bps: r.get(18)?,
                igst_amount_paise: r.get(19)?,
                line_total_paise: r.get(20)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut pay_stmt = conn.prepare(
        "SELECT id, invoice_id, branch_id, device_id, payment_method, amount_paise,
                tendered_paise, change_paise, reference_note, manual_confirmation_status,
                confirmed_by, confirmed_at, cashier_id, created_at
         FROM payments WHERE invoice_id = ?1 ORDER BY created_at ASC",
    )?;
    let payments = pay_stmt
        .query_map(params![invoice_id], |r| {
            Ok(PaymentRecordDto {
                id: r.get(0)?,
                invoice_id: r.get(1)?,
                branch_id: r.get(2)?,
                device_id: r.get(3)?,
                payment_method: r.get(4)?,
                amount_paise: r.get(5)?,
                tendered_paise: r.get(6)?,
                change_paise: r.get(7)?,
                reference_note: r.get(8)?,
                manual_confirmation_status: r.get(9)?,
                confirmed_by: r.get(10)?,
                confirmed_at: r.get(11)?,
                cashier_id: r.get(12)?,
                created_at: r.get(13)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut ref_stmt = conn.prepare(
        "SELECT id, invoice_id, payment_id, refund_method, amount_paise, reason,
                requested_by, approved_by, status, created_at
         FROM refunds WHERE invoice_id = ?1 ORDER BY created_at DESC",
    )?;
    let refunds = ref_stmt
        .query_map(params![invoice_id], |r| {
            Ok(RefundDto {
                id: r.get(0)?,
                invoice_id: r.get(1)?,
                payment_id: r.get(2)?,
                refund_method: r.get(3)?,
                amount_paise: r.get(4)?,
                reason: r.get(5)?,
                requested_by: r.get(6)?,
                approved_by: r.get(7)?,
                status: r.get(8)?,
                created_at: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut cn_stmt = conn.prepare(
        "SELECT id, credit_note_number, original_invoice_id, refund_id, taxable_paise,
                cgst_paise, sgst_paise, igst_paise, total_paise, reason, issued_at
         FROM credit_notes WHERE original_invoice_id = ?1 ORDER BY issued_at DESC",
    )?;
    let credit_notes = cn_stmt
        .query_map(params![invoice_id], |r| {
            Ok(CreditNoteDto {
                id: r.get(0)?,
                credit_note_number: r.get(1)?,
                original_invoice_id: r.get(2)?,
                refund_id: r.get(3)?,
                taxable_paise: r.get(4)?,
                cgst_paise: r.get(5)?,
                sgst_paise: r.get(6)?,
                igst_paise: r.get(7)?,
                total_paise: r.get(8)?,
                reason: r.get(9)?,
                issued_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(InvoiceDetailDto {
        invoice: inv,
        items,
        payments,
        refunds,
        credit_notes,
    })
}

pub fn build_receipt_data_in_conn(
    conn: &Connection,
    detail: &InvoiceDetailDto,
    is_reprint: bool,
) -> AppResult<ReceiptData> {
    let branch_meta = conn
        .query_row(
            "SELECT brand_name, phone, receipt_header, receipt_footer FROM branches WHERE id = ?1",
            params![detail.invoice.branch_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .optional()?
        .unwrap_or_else(|| ("Bangin'".to_string(), "".to_string(), None, None));

    let order_meta = conn
        .query_row(
            "SELECT order_number, order_type FROM orders WHERE id = ?1",
            params![detail.invoice.order_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
        .unwrap_or_else(|| ("ORD".to_string(), "DINE_IN".to_string()));

    let mut order_item_notes_stmt = conn.prepare(
        "SELECT product_id, COALESCE(variant_id, ''), notes FROM order_items WHERE order_id = ?1",
    )?;
    let order_notes_rows: Vec<(String, String, Option<String>)> = order_item_notes_stmt
        .query_map(params![detail.invoice.order_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut consumed_note_idx = vec![false; order_notes_rows.len()];

    let items = detail
        .items
        .iter()
        .map(|it| {
            let parsed: Vec<ResolvedAddonDto> =
                serde_json::from_str(&it.addons_snapshot_json).unwrap_or_default();
            let it_variant = it.variant_id.as_deref().unwrap_or("");
            let matched_note = order_notes_rows
                .iter()
                .enumerate()
                .find(|(idx, (pid, vid, _))| {
                    !consumed_note_idx[*idx] && pid == &it.product_id && vid == it_variant
                })
                .map(|(idx, (_, _, note))| {
                    consumed_note_idx[idx] = true;
                    note.clone()
                })
                .flatten();
            ReceiptItemData {
                product_name: it.product_name_snapshot.clone(),
                variant_name: it.variant_name_snapshot.clone(),
                hsn_sac_code: it.hsn_sac_snapshot.clone(),
                quantity: it.quantity,
                unit_price_paise: it.unit_price_paise,
                addons_total_paise: it.addons_total_paise,
                addons: parsed
                    .into_iter()
                    .map(|a| ReceiptAddonLine {
                        name: a.name,
                        price_paise: a.price_paise,
                    })
                    .collect(),
                discount_paise: it.discount_paise,
                taxable_value_paise: it.taxable_value_paise,
                cgst_rate_bps: it.cgst_rate_bps,
                cgst_amount_paise: it.cgst_amount_paise,
                sgst_rate_bps: it.sgst_rate_bps,
                sgst_amount_paise: it.sgst_amount_paise,
                igst_rate_bps: it.igst_rate_bps,
                igst_amount_paise: it.igst_amount_paise,
                line_total_paise: it.line_total_paise,
                notes: matched_note,
            }
        })
        .collect();

    let payments = detail
        .payments
        .iter()
        .map(|p| ReceiptPaymentData {
            payment_method: p.payment_method.clone(),
            amount_paise: p.amount_paise,
            tendered_paise: p.tendered_paise,
            change_paise: p.change_paise,
            manual_confirmation_status: p.manual_confirmation_status.clone(),
            reference_note: p.reference_note.clone(),
        })
        .collect();

    Ok(ReceiptData {
        brand_name: branch_meta.0,
        shop_name: detail.invoice.shop_name_snapshot.clone(),
        shop_address: detail.invoice.shop_address_snapshot.clone(),
        shop_phone: branch_meta.1,
        shop_gstin: detail.invoice.shop_gstin_snapshot.clone(),
        receipt_header: branch_meta.2,
        receipt_footer: branch_meta.3,
        invoice_number: detail.invoice.invoice_number.clone(),
        invoice_status: detail.invoice.status.clone(),
        order_number: order_meta.0,
        order_type: order_meta.1,
        issued_at_utc: detail.invoice.issued_at.clone(),
        cashier_id: detail.invoice.cashier_id.clone(),
        cashier_name: detail.invoice.cashier_name_snapshot.clone(),
        supply_type: detail.invoice.supply_type.clone(),
        subtotal_paise: detail.invoice.subtotal_paise,
        discount_paise: detail.invoice.discount_paise,
        taxable_paise: detail.invoice.taxable_paise,
        cgst_paise: detail.invoice.cgst_paise,
        sgst_paise: detail.invoice.sgst_paise,
        igst_paise: detail.invoice.igst_paise,
        round_off_paise: detail.invoice.round_off_paise,
        grand_total_paise: detail.invoice.grand_total_paise,
        items,
        payments,
        is_reprint,
    })
}

pub fn get_invoice_detail_impl(db: &DbManager, invoice_id: &str) -> AppResult<InvoiceDetailDto> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "invoice:view")?;
    db.with_conn(|conn| fetch_invoice_detail_in_conn(conn, invoice_id))
}

pub fn list_invoices_impl(
    db: &DbManager,
    query: Option<String>,
    status: Option<String>,
) -> AppResult<Vec<InvoiceSummaryDto>> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "invoice:view")?;

    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT i.id, i.invoice_number, i.order_id, o.order_number, o.order_type,
                    i.financial_year, i.cashier_id, i.cashier_name_snapshot, i.status,
                    i.subtotal_paise, i.discount_paise, i.taxable_paise, i.cgst_paise,
                    i.sgst_paise, i.igst_paise, i.round_off_paise, i.grand_total_paise,
                    i.issued_at
             FROM invoices i
             JOIN orders o ON o.id = i.order_id
             ORDER BY i.issued_at DESC
             LIMIT 300",
        )?;

        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, i64>(9)?,
                    r.get::<_, i64>(10)?,
                    r.get::<_, i64>(11)?,
                    r.get::<_, i64>(12)?,
                    r.get::<_, i64>(13)?,
                    r.get::<_, i64>(14)?,
                    r.get::<_, i64>(15)?,
                    r.get::<_, i64>(16)?,
                    r.get::<_, String>(17)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let q_norm = query.map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty());
        let st_norm = status.map(|s| s.trim().to_ascii_uppercase()).filter(|s| !s.is_empty());

        let mut out = Vec::new();
        for row in rows {
            if let Some(st) = &st_norm {
                if row.8 != *st {
                    continue;
                }
            }
            if let Some(q) = &q_norm {
                if !row.1.to_ascii_lowercase().contains(q)
                    && !row.3.to_ascii_lowercase().contains(q)
                    && !row.7.to_ascii_lowercase().contains(q)
                {
                    continue;
                }
            }

            let mut p_stmt = conn.prepare(
                "SELECT payment_method, manual_confirmation_status FROM payments WHERE invoice_id = ?1",
            )?;
            let methods = p_stmt
                .query_map(params![row.0], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let summary_parts: Vec<String> = methods
                .into_iter()
                .map(|(m, st)| {
                    if st == "CONFIRMED" {
                        m
                    } else {
                        format!("{m}({st})")
                    }
                })
                .collect();

            out.push(InvoiceSummaryDto {
                id: row.0,
                invoice_number: row.1,
                order_id: row.2,
                order_number: row.3,
                order_type: row.4,
                financial_year: row.5,
                cashier_id: row.6,
                cashier_name: row.7,
                status: row.8,
                subtotal_paise: row.9,
                discount_paise: row.10,
                taxable_paise: row.11,
                cgst_paise: row.12,
                sgst_paise: row.13,
                igst_paise: row.14,
                round_off_paise: row.15,
                grand_total_paise: row.16,
                issued_at: row.17,
                payment_summary: summary_parts.join(" + "),
            });
        }
        Ok(out)
    })
}

pub fn reprint_receipt_impl(
    db: &DbManager,
    sync: &SyncEngine,
    printer_out_dir: &Path,
    input: ReprintReceiptInput,
) -> AppResult<ReprintReceiptResponse> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "receipt:print")?;

    let (receipt_data, width, mode, printer_name) = db.with_immediate_tx(|tx| {
        let detail = fetch_invoice_detail_in_conn(tx, &input.invoice_id)?;
        let receipt_data = build_receipt_data_in_conn(tx, &detail, true)?;
        let width_mm = match input.width_mm {
            Some(w) => w,
            None => get_config_or(tx, "printer_width_mm", "80")?
                .parse()
                .unwrap_or(80),
        };
        let width = PaperWidth::from_mm(width_mm)?;
        let mode_str = get_config_or(tx, "printer_mode", "PREVIEW")?;
        let mode = PrinterMode::from_str_checked(&mode_str)?;
        let printer_name = get_config_or(tx, "printer_name", "")?;

        let branch_id = detail.invoice.branch_id.clone();
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "RECEIPT_REPRINT",
            "invoices",
            &detail.invoice.id,
            None,
            Some(&json!({
                "invoiceNumber": detail.invoice.invoice_number,
                "widthMm": width.mm()
            })),
            Some("Cashier/Admin receipt reprint"),
            true,
        )?;

        Ok((receipt_data, width, mode, printer_name))
    })?;

    sync.notify_new_events();

    let is_bill = input
        .doc_type
        .as_deref()
        .map(|s| s.trim().eq_ignore_ascii_case("BILL"))
        .unwrap_or(false);
    let job = if is_bill {
        generate_customer_bill(&receipt_data, width)
    } else {
        generate_tax_invoice(&receipt_data, width)
    };
    let suffix = if is_bill { "bill" } else { "invoice" };
    let dispatch = dispatch_print_job(
        mode,
        &printer_name,
        printer_out_dir,
        &format!("{}_{suffix}_reprint", receipt_data.invoice_number),
        &job,
    )?;

    Ok(ReprintReceiptResponse {
        receipt_text: job.text,
        printed: dispatch.printed,
    })
}

pub fn print_kot_impl(
    db: &DbManager,
    printer_out_dir: &Path,
    input: PrintKotInput,
) -> AppResult<PrintKotResponse> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "order:manage")?;
    let is_reprint = input.is_reprint.unwrap_or(false);

    let (kot_data, width, mode, printer_name) = db.with_immediate_tx(|tx| {
        let order = fetch_order_dto(tx, &input.order_id)?;
        let branch_code = tx
            .query_row(
                "SELECT branch_code FROM branches WHERE id = ?1",
                params![order.branch_id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .unwrap_or_else(|| "S".to_string());
        let brand_name = tx
            .query_row(
                "SELECT brand_name FROM branches WHERE id = ?1",
                params![order.branch_id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .unwrap_or_else(|| "Bangin'".to_string());
        let device_code = get_config_or(tx, "device_code", "1")?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        let now_utc = Utc::now();
        let fy = indian_financial_year(now_utc);
        let seq = allocate_sequence(tx, &format!("KOT:{fy}"))?;
        let kot_number = format_kot_number(&branch_code, &device_code, seq)?;

        let items: Vec<KotItemData> = order
            .items
            .iter()
            .map(|it| {
                let parsed: Vec<ResolvedAddonDto> =
                    serde_json::from_str(&it.addons_json).unwrap_or_default();
                let is_parcel = order.order_type == "PARCEL"
                    || it
                        .notes
                        .as_deref()
                        .map(|n| n.to_ascii_uppercase().contains("[PARCEL]"))
                        .unwrap_or(false);
                KotItemData {
                    product_name: it.product_name.clone(),
                    variant_name: it.variant_name.clone(),
                    quantity: it.quantity,
                    addons: parsed.into_iter().map(|a| a.name).collect(),
                    notes: it.notes.clone(),
                    is_parcel,
                }
            })
            .collect();

        let width_mm = get_config_or(tx, "printer_width_mm", "80")?
            .parse()
            .unwrap_or(80);
        let width = PaperWidth::from_mm(width_mm)?;
        let mode_str = get_config_or(tx, "printer_mode", "PREVIEW")?;
        let mode = PrinterMode::from_str_checked(&mode_str)?;
        let printer_name = get_config_or(tx, "printer_name", "")?;

        write_audit_log(
            tx,
            &order.branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "KOT_PRINTED",
            "orders",
            &order.id,
            None,
            Some(&json!({
                "kotNumber": kot_number,
                "orderNumber": order.order_number,
                "isReprint": is_reprint,
                "itemCount": items.len(),
            })),
            Some(if is_reprint {
                "KOT reprint"
            } else {
                "Kitchen Order Ticket issued"
            }),
            false,
        )?;

        Ok((
            KotData {
                brand_name,
                kot_number,
                order_number: order.order_number,
                order_type: order.order_type,
                issued_at_utc: now_utc.to_rfc3339(),
                cashier_name: user.full_name.clone(),
                notes: order.notes,
                items,
                is_reprint,
            },
            width,
            mode,
            printer_name,
        ))
    })?;

    let job_58 = generate_kot(&kot_data, PaperWidth::Mm58);
    let job_80 = generate_kot(&kot_data, PaperWidth::Mm80);
    let active_job = if width == PaperWidth::Mm58 {
        &job_58
    } else {
        &job_80
    };

    let dispatch = dispatch_print_job(
        mode,
        &printer_name,
        printer_out_dir,
        &format!("{}_kot", kot_data.kot_number),
        active_job,
    )?;

    Ok(PrintKotResponse {
        kot_number: kot_data.kot_number,
        order_number: kot_data.order_number,
        kot_text_58: job_58.text,
        kot_text_80: job_80.text,
        printed: dispatch.printed,
    })
}

pub fn authorized_refund_invoice_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: AuthorizedRefundInput,
) -> AppResult<AuthorizedRefundResponse> {
    let requester = require_active_session(db, None)?;
    if input.reason.trim().is_empty() {
        return Err(AppError::Validation("Refund reason is required".into()));
    }
    let refund_method = input.refund_method.trim().to_uppercase();
    if refund_method != "CASH" && refund_method != "UPI_MANUAL" {
        return Err(AppError::Validation(format!(
            "Invalid refundMethod '{refund_method}'; expected CASH or UPI_MANUAL"
        )));
    }

    let approver = verify_admin_override(
        db,
        &input.admin_username,
        &input.admin_password,
        Some("refund:approve"),
        Some(&format!("Invoice refund: {}", input.reason.trim())),
    )?;

    let (refund_id, credit_note_number) = db.with_immediate_tx(|tx| {
        let detail = fetch_invoice_detail_in_conn(tx, &input.invoice_id)?;
        let inv = &detail.invoice;
        if inv.status == "CANCELLED" || inv.status == "REFUNDED" || inv.status == "WAITING" {
            return Err(AppError::Conflict(format!(
                "Cannot refund invoice in status '{}'",
                inv.status
            )));
        }

        let already_refunded: i64 = detail.refunds.iter().map(|r| r.amount_paise).sum();
        let remaining = inv.grand_total_paise - already_refunded;
        if input.amount_paise <= 0 || input.amount_paise > remaining {
            return Err(AppError::Validation(format!(
                "Refund amount ({}) must be between 1 and remaining refundable balance ({remaining})",
                input.amount_paise
            )));
        }

        let now = Utc::now();
        let now_iso = now.to_rfc3339();
        let refund_id = Uuid::now_v7().to_string();

        tx.execute(
            "INSERT INTO refunds (
                id, invoice_id, payment_id, refund_method, amount_paise,
                reason, requested_by, approved_by, status, created_at
            ) VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, 'COMPLETED', ?8)",
            params![
                refund_id,
                inv.id,
                refund_method,
                input.amount_paise,
                input.reason.trim(),
                requester.id,
                approver.id,
                now_iso
            ],
        )?;

        let denom = inv.grand_total_paise.max(1) as i128;
        let num_amt = input.amount_paise as i128;
        let cn_taxable = divide_round_half_up_i128((inv.taxable_paise as i128) * num_amt, denom)?;
        let cn_cgst = divide_round_half_up_i128((inv.cgst_paise as i128) * num_amt, denom)?;
        let cn_sgst = divide_round_half_up_i128((inv.sgst_paise as i128) * num_amt, denom)?;
        let cn_igst = divide_round_half_up_i128((inv.igst_paise as i128) * num_amt, denom)?;

        let (_branch_id, branch_code, device_code) = load_branch_codes(tx)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        let cn_seq = allocate_sequence(tx, &format!("CN:{}", inv.financial_year))?;
        let cn_number =
            format_credit_note_number(&branch_code, &device_code, &inv.financial_year, cn_seq)?;
        let cn_id = Uuid::now_v7().to_string();

        tx.execute(
            "INSERT INTO credit_notes (
                id, credit_note_number, original_invoice_id, refund_id,
                taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise,
                reason, issued_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                cn_id,
                cn_number,
                inv.id,
                refund_id,
                cn_taxable,
                cn_cgst,
                cn_sgst,
                cn_igst,
                input.amount_paise,
                input.reason.trim(),
                now_iso
            ],
        )?;

        if already_refunded + input.amount_paise == inv.grand_total_paise {
            tx.execute(
                "UPDATE invoices SET status = 'REFUNDED' WHERE id = ?1",
                params![inv.id],
            )?;
        }

        let hsn_sac = detail
            .items
            .first()
            .map(|i| i.hsn_sac_snapshot.clone())
            .unwrap_or_else(|| "996331".to_string());

        write_audit_log(
            tx,
            &inv.branch_id,
            &device_id,
            Some(&approver.id),
            &approver.role,
            "REFUND_ISSUED",
            "refunds",
            &refund_id,
            None,
            Some(&json!({
                "invoiceId": inv.id,
                "amountPaise": input.amount_paise,
                "creditNoteNumber": cn_number,
                "requestedBy": requester.id
            })),
            Some(input.reason.trim()),
            false,
        )?;

        let payload = json!({
            "refund": {
                "id": refund_id,
                "invoiceId": inv.id,
                "paymentId": Value::Null,
                "refundMethod": refund_method,
                "amountPaise": input.amount_paise,
                "reason": input.reason.trim(),
                "requestedBy": requester.id,
                "approvedBy": approver.id,
                "createdAt": now_iso
            },
            "creditNote": {
                "id": cn_id,
                "creditNoteNumber": cn_number,
                "originalInvoiceId": inv.id,
                "refundId": refund_id,
                "taxablePaise": cn_taxable,
                "cgstPaise": cn_cgst,
                "sgstPaise": cn_sgst,
                "igstPaise": cn_igst,
                "totalPaise": input.amount_paise,
                "supplyType": inv.supply_type,
                "hsnSacCode": hsn_sac,
                "reason": input.reason.trim(),
                "issuedAt": now_iso
            }
        });

        enqueue_sync_event(
            tx,
            &device_id,
            &format!("refund-{refund_id}"),
            "REFUND",
            &refund_id,
            "REFUND_ISSUED",
            &payload,
        )?;

        Ok((refund_id, cn_number))
    })?;

    sync.notify_new_events();
    Ok(AuthorizedRefundResponse {
        refund_id,
        credit_note_number,
        status: "COMPLETED".to_string(),
    })
}

pub fn cancel_invoice_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: CancelInvoiceInput,
) -> AppResult<OkResponse> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "invoice:cancel")?;
    let reason = input
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Cancelled by operator")
        .to_string();

    db.with_immediate_tx(|tx| {
        let detail = fetch_invoice_detail_in_conn(tx, &input.invoice_id)?;
        let inv = &detail.invoice;
        if inv.status == "CANCELLED" || inv.status == "REFUNDED" {
            return Err(AppError::Conflict(format!(
                "Invoice is already '{}'",
                inv.status
            )));
        }
        let now_iso = Utc::now().to_rfc3339();
        let device_id = get_config_or(tx, "device_id", "local-device")?;

        tx.execute(
            "UPDATE invoices
             SET status = 'CANCELLED', cancelled_at = ?1, cancel_reason = ?2, cancelled_by = ?3
             WHERE id = ?4",
            params![now_iso, reason, user.id, inv.id],
        )?;
        tx.execute(
            "UPDATE payments SET manual_confirmation_status = 'VOIDED' WHERE invoice_id = ?1",
            params![inv.id],
        )?;
        tx.execute(
            "UPDATE orders SET status = 'CANCELLED', updated_at = ?1 WHERE id = ?2",
            params![now_iso, inv.order_id],
        )?;

        write_audit_log(
            tx,
            &inv.branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "INVOICE_CANCELLED",
            "invoices",
            &inv.id,
            Some(&json!({ "status": inv.status })),
            Some(&json!({ "status": "CANCELLED" })),
            Some(&reason),
            false,
        )?;

        let payload = json!({
            "invoiceId": inv.id,
            "cancelledAt": now_iso,
            "reason": reason,
            "cancelledBy": user.id,
            "userRole": user.role
        });
        enqueue_sync_event(
            tx,
            &device_id,
            &format!("cancel-{}", inv.id),
            "INVOICE",
            &inv.id,
            "INVOICE_CANCELLED",
            &payload,
        )?;

        Ok(())
    })?;

    sync.notify_new_events();
    Ok(OkResponse { ok: true })
}

pub fn list_payments_impl(db: &DbManager) -> AppResult<Vec<PaymentRecordDto>> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "invoice:view")?;

    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, invoice_id, branch_id, device_id, payment_method, amount_paise,
                    tendered_paise, change_paise, reference_note, manual_confirmation_status,
                    confirmed_by, confirmed_at, cashier_id, created_at
             FROM payments
             ORDER BY created_at DESC
             LIMIT 300",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(PaymentRecordDto {
                    id: r.get(0)?,
                    invoice_id: r.get(1)?,
                    branch_id: r.get(2)?,
                    device_id: r.get(3)?,
                    payment_method: r.get(4)?,
                    amount_paise: r.get(5)?,
                    tendered_paise: r.get(6)?,
                    change_paise: r.get(7)?,
                    reference_note: r.get(8)?,
                    manual_confirmation_status: r.get(9)?,
                    confirmed_by: r.get(10)?,
                    confirmed_at: r.get(11)?,
                    cashier_id: r.get(12)?,
                    created_at: r.get(13)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

pub fn open_cash_session_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: OpenCashSessionInput,
) -> AppResult<CashSessionDto> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "cash_session:manage")?;
    if input.opening_cash_paise < 0 {
        return Err(AppError::Validation(
            "Opening cash cannot be negative".into(),
        ));
    }

    let session_dto = db.with_immediate_tx(|tx| {
        let open_exists: Option<String> = tx
            .query_row(
                "SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        if open_exists.is_some() {
            return Err(AppError::Conflict(
                "An active OPEN cash session already exists; close it before opening a new one"
                    .into(),
            ));
        }

        let branch_id = get_config_or(tx, "branch_id", DEFAULT_BRANCH_ID)?;
        let device_id = get_config_or(tx, "device_id", "local-device")?;
        let id = Uuid::now_v7().to_string();
        let now_iso = Utc::now().to_rfc3339();

        tx.execute(
            "INSERT INTO cash_sessions (
                id, branch_id, device_id, opened_by, opened_by_name,
                opened_at, opening_cash_paise, status
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'OPEN')",
            params![
                id,
                branch_id,
                device_id,
                user.id,
                user.full_name,
                now_iso,
                input.opening_cash_paise
            ],
        )?;

        write_audit_log(
            tx,
            &branch_id,
            &device_id,
            Some(&user.id),
            &user.role,
            "CASH_SESSION_OPENED",
            "cash_sessions",
            &id,
            None,
            Some(&json!({ "openingCashPaise": input.opening_cash_paise })),
            None,
            false,
        )?;

        enqueue_sync_event(
            tx,
            &device_id,
            &format!("cash-open-{id}"),
            "CASH_SESSION",
            &id,
            "CASH_SESSION_OPENED",
            &json!({
                "id": id,
                "openedBy": user.id,
                "openedAt": now_iso,
                "openingCashPaise": input.opening_cash_paise,
                "status": "OPEN"
            }),
        )?;

        Ok(CashSessionDto {
            id,
            branch_id,
            device_id,
            opened_by: user.id,
            opened_by_name: user.full_name,
            opened_at: now_iso,
            opening_cash_paise: input.opening_cash_paise,
            status: "OPEN".to_string(),
        })
    })?;

    sync.notify_new_events();
    Ok(session_dto)
}

pub fn get_active_cash_session_impl(db: &DbManager) -> AppResult<Option<CashSessionDto>> {
    db.with_conn(|conn| fetch_active_cash_session_in_conn(conn))
}

fn fetch_active_cash_session_in_conn(conn: &Connection) -> AppResult<Option<CashSessionDto>> {
    let row = conn
        .query_row(
            "SELECT id, branch_id, device_id, opened_by, opened_by_name,
                    opened_at, opening_cash_paise, status
             FROM cash_sessions
             WHERE status = 'OPEN'
             ORDER BY opened_at DESC
             LIMIT 1",
            [],
            |r| {
                Ok(CashSessionDto {
                    id: r.get(0)?,
                    branch_id: r.get(1)?,
                    device_id: r.get(2)?,
                    opened_by: r.get(3)?,
                    opened_by_name: r.get(4)?,
                    opened_at: r.get(5)?,
                    opening_cash_paise: r.get(6)?,
                    status: r.get(7)?,
                })
            },
        )
        .optional()?;
    Ok(row)
}

fn compute_closing_preview_in_conn(conn: &Connection) -> AppResult<(ClosingPreviewDto, i64)> {
    let session = fetch_active_cash_session_in_conn(conn)?
        .ok_or_else(|| AppError::NotFound("No active OPEN cash session found".into()))?;

    let since = &session.opened_at;

    let total_invoices: i64 = conn.query_row(
        "SELECT COUNT(*) FROM invoices
         WHERE issued_at >= ?1 AND status NOT IN ('WAITING', 'CANCELLED')",
        params![since],
        |r| r.get(0),
    )?;
    let cancelled_invoices_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM invoices WHERE issued_at >= ?1 AND status = 'CANCELLED'",
        params![since],
        |r| r.get(0),
    )?;
    let discounts_paise: i64 = conn.query_row(
        "SELECT COALESCE(SUM(discount_paise), 0) FROM invoices
         WHERE issued_at >= ?1 AND status NOT IN ('WAITING', 'CANCELLED')",
        params![since],
        |r| r.get(0),
    )?;

    let cash_collections_paise: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount_paise), 0) FROM payments
         WHERE created_at >= ?1 AND payment_method = 'CASH' AND manual_confirmation_status = 'CONFIRMED'",
        params![since],
        |r| r.get(0),
    )?;
    let upi_collections_paise: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount_paise), 0) FROM payments
         WHERE created_at >= ?1 AND payment_method = 'UPI' AND manual_confirmation_status = 'CONFIRMED'",
        params![since],
        |r| r.get(0),
    )?;

    let split_payments_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM (
            SELECT invoice_id FROM payments
            WHERE created_at >= ?1 AND manual_confirmation_status = 'CONFIRMED'
            GROUP BY invoice_id HAVING COUNT(*) > 1
        )",
        params![since],
        |r| r.get(0),
    )?;

    let refunds_paise: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount_paise), 0) FROM refunds WHERE created_at >= ?1",
        params![since],
        |r| r.get(0),
    )?;
    let cash_refunds_paise: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount_paise), 0) FROM refunds
         WHERE created_at >= ?1 AND refund_method = 'CASH'",
        params![since],
        |r| r.get(0),
    )?;

    let expected_cash_paise =
        session.opening_cash_paise + cash_collections_paise - cash_refunds_paise;

    let ist = FixedOffset::east_opt(5 * 3600 + 1800).expect("valid IST offset");
    let business_date = Utc::now().with_timezone(&ist).format("%Y-%m-%d").to_string();

    let preview = ClosingPreviewDto {
        cash_session: session,
        business_date,
        total_invoices,
        cash_collections_paise,
        upi_collections_paise,
        split_payments_count,
        refunds_paise,
        discounts_paise,
        cancelled_invoices_count,
        expected_cash_paise,
    };

    Ok((preview, cash_refunds_paise))
}

pub fn get_closing_preview_impl(db: &DbManager) -> AppResult<ClosingPreviewDto> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "cash_session:manage")?;
    db.with_conn(|conn| {
        let (preview, _) = compute_closing_preview_in_conn(conn)?;
        Ok(preview)
    })
}

pub fn submit_daily_closing_impl(
    db: &DbManager,
    sync: &SyncEngine,
    input: SubmitDailyClosingInput,
) -> AppResult<DailyClosingDto> {
    let user = require_active_session(db, None)?;
    check_permission(&user, "cash_session:manage")?;
    if input.actual_cash_paise < 0 {
        return Err(AppError::Validation(
            "Actual counted cash cannot be negative".into(),
        ));
    }

    let closing = db.with_immediate_tx(|tx| {
        let (preview, _cash_refunds) = compute_closing_preview_in_conn(tx)?;
        let cash_difference_paise = input.actual_cash_paise - preview.expected_cash_paise;
        let id = Uuid::now_v7().to_string();
        let closed_at = Utc::now().to_rfc3339();
        let sess = &preview.cash_session;

        tx.execute(
            "INSERT INTO daily_closings (
                id, cash_session_id, branch_id, device_id, business_date,
                total_invoices, cash_collections_paise, upi_collections_paise,
                split_payments_count, refunds_paise, discounts_paise,
                cancelled_invoices_count, expected_cash_paise, actual_cash_paise,
                cash_difference_paise, remarks, closed_by, closed_by_name, closed_at
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5,
                ?6, ?7, ?8,
                ?9, ?10, ?11,
                ?12, ?13, ?14,
                ?15, ?16, ?17, ?18, ?19
            )",
            params![
                id,
                sess.id,
                sess.branch_id,
                sess.device_id,
                preview.business_date,
                preview.total_invoices,
                preview.cash_collections_paise,
                preview.upi_collections_paise,
                preview.split_payments_count,
                preview.refunds_paise,
                preview.discounts_paise,
                preview.cancelled_invoices_count,
                preview.expected_cash_paise,
                input.actual_cash_paise,
                cash_difference_paise,
                input.remarks,
                user.id,
                user.full_name,
                closed_at
            ],
        )?;

        tx.execute(
            "UPDATE cash_sessions SET status = 'CLOSED' WHERE id = ?1",
            params![sess.id],
        )?;

        write_audit_log(
            tx,
            &sess.branch_id,
            &sess.device_id,
            Some(&user.id),
            &user.role,
            "DAILY_CLOSING_SUBMITTED",
            "daily_closings",
            &id,
            None,
            Some(&json!({
                "cashSessionId": sess.id,
                "expectedCashPaise": preview.expected_cash_paise,
                "actualCashPaise": input.actual_cash_paise,
                "cashDifferencePaise": cash_difference_paise
            })),
            input.remarks.as_deref(),
            false,
        )?;

        enqueue_sync_event(
            tx,
            &sess.device_id,
            &format!("closing-{id}"),
            "DAILY_CLOSING",
            &id,
            "DAILY_CLOSING_SUBMITTED",
            &json!({
                "id": id,
                "cashSessionId": sess.id,
                "businessDate": preview.business_date,
                "totalInvoices": preview.total_invoices,
                "cashCollectionsPaise": preview.cash_collections_paise,
                "upiCollectionsPaise": preview.upi_collections_paise,
                "splitPaymentsCount": preview.split_payments_count,
                "refundsPaise": preview.refunds_paise,
                "discountsPaise": preview.discounts_paise,
                "cancelledInvoicesCount": preview.cancelled_invoices_count,
                "expectedCashPaise": preview.expected_cash_paise,
                "actualCashPaise": input.actual_cash_paise,
                "cashDifferencePaise": cash_difference_paise,
                "remarks": input.remarks,
                "closedBy": user.id,
                "closedAt": closed_at
            }),
        )?;

        Ok(DailyClosingDto {
            id,
            cash_session_id: sess.id.clone(),
            branch_id: sess.branch_id.clone(),
            device_id: sess.device_id.clone(),
            business_date: preview.business_date,
            total_invoices: preview.total_invoices,
            cash_collections_paise: preview.cash_collections_paise,
            upi_collections_paise: preview.upi_collections_paise,
            split_payments_count: preview.split_payments_count,
            refunds_paise: preview.refunds_paise,
            discounts_paise: preview.discounts_paise,
            cancelled_invoices_count: preview.cancelled_invoices_count,
            expected_cash_paise: preview.expected_cash_paise,
            actual_cash_paise: input.actual_cash_paise,
            cash_difference_paise,
            remarks: input.remarks,
            closed_by: user.id,
            closed_by_name: user.full_name,
            closed_at,
        })
    })?;

    sync.notify_new_events();
    Ok(closing)
}
