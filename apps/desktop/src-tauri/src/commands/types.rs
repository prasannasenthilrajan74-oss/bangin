use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::domain::money::SupplyType;
use crate::sync::{
    SyncAddonDto, SyncBranchDto, SyncCategoryDto, SyncComboDto, SyncProductDto,
    SyncTaxCategoryDto,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OkResponse {
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceConfigDto {
    pub is_enrolled: bool,
    pub device_id: String,
    pub branch_id: String,
    pub device_code: String,
    pub device_name: String,
    pub api_base_url: String,
    pub printer_width_mm: i32,
    pub printer_mode: String,
    pub printer_name: String,
    pub backup_frequency_hours: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrollDeviceInput {
    pub api_base_url: String,
    pub enrollment_code: String,
    pub device_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapOfflineDemoInput {
    pub brand_name: String,
    pub branch_name: String,
    pub address: String,
    pub phone: String,
    pub gstin: Option<String>,
    pub admin_username: String,
    pub admin_full_name: String,
    pub admin_password: String,
    pub cashier_username: Option<String>,
    pub cashier_full_name: Option<String>,
    pub cashier_password: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLocalSettingsInput {
    pub api_base_url: Option<String>,
    pub printer_width_mm: Option<i32>,
    pub printer_mode: Option<String>,
    pub printer_name: Option<String>,
    pub backup_frequency_hours: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginInput {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyAdminOverrideInput {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyAdminOverrideResponse {
    pub authorized: bool,
    pub admin_user_id: String,
    pub admin_full_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuCatalogDto {
    pub menu_version: i64,
    pub branch: SyncBranchDto,
    pub tax_categories: Vec<SyncTaxCategoryDto>,
    pub categories: Vec<SyncCategoryDto>,
    pub products: Vec<SyncProductDto>,
    pub addons: Vec<SyncAddonDto>,
    pub combos: Vec<SyncComboDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportLocalMenuInput {
    pub json_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportLocalMenuResult {
    pub imported_categories: usize,
    pub imported_products: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenCashSessionInput {
    pub opening_cash_paise: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashSessionDto {
    pub id: String,
    pub branch_id: String,
    pub device_id: String,
    pub opened_by: String,
    pub opened_by_name: String,
    pub opened_at: String,
    pub opening_cash_paise: i64,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosingPreviewDto {
    pub cash_session: CashSessionDto,
    pub business_date: String,
    pub total_invoices: i64,
    pub cash_collections_paise: i64,
    pub upi_collections_paise: i64,
    pub split_payments_count: i64,
    pub refunds_paise: i64,
    pub discounts_paise: i64,
    pub cancelled_invoices_count: i64,
    pub expected_cash_paise: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitDailyClosingInput {
    pub actual_cash_paise: i64,
    pub remarks: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyClosingDto {
    pub id: String,
    pub cash_session_id: String,
    pub branch_id: String,
    pub device_id: String,
    pub business_date: String,
    pub total_invoices: i64,
    pub cash_collections_paise: i64,
    pub upi_collections_paise: i64,
    pub split_payments_count: i64,
    pub refunds_paise: i64,
    pub discounts_paise: i64,
    pub cancelled_invoices_count: i64,
    pub expected_cash_paise: i64,
    pub actual_cash_paise: i64,
    pub cash_difference_paise: i64,
    pub remarks: Option<String>,
    pub closed_by: String,
    pub closed_by_name: String,
    pub closed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartItemInput {
    pub product_id: String,
    pub variant_id: Option<String>,
    pub quantity: i64,
    #[serde(default)]
    pub addon_ids: Vec<String>,
    #[serde(default)]
    pub item_discount_paise: i64,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalculateCartPreviewInput {
    pub supply_type: Option<SupplyType>,
    pub bill_discount_type: Option<String>,
    pub bill_discount_value: Option<i64>,
    pub items: Vec<CartItemInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedAddonDto {
    pub id: String,
    pub name: String,
    pub price_paise: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartPreviewLineDto {
    pub product_id: String,
    pub variant_id: Option<String>,
    pub product_name: String,
    pub variant_name: Option<String>,
    pub hsn_sac_code: String,
    pub tax_category_name: String,
    pub quantity: i64,
    pub unit_price_paise: i64,
    pub addons_total_paise: i64,
    pub addons: Vec<ResolvedAddonDto>,
    pub gross_before_discount_paise: i64,
    pub discount_paise: i64,
    pub taxable_value_paise: i64,
    pub cgst_rate_bps: i64,
    pub cgst_amount_paise: i64,
    pub sgst_rate_bps: i64,
    pub sgst_amount_paise: i64,
    pub igst_rate_bps: i64,
    pub igst_amount_paise: i64,
    pub total_tax_paise: i64,
    pub line_total_paise: i64,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartPreviewResult {
    pub subtotal_paise: i64,
    pub discount_paise: i64,
    pub taxable_paise: i64,
    pub cgst_paise: i64,
    pub sgst_paise: i64,
    pub igst_paise: i64,
    pub round_off_paise: i64,
    pub grand_total_paise: i64,
    pub lines: Vec<CartPreviewLineDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOrUpdateOrderInput {
    pub order_id: Option<String>,
    pub order_type: String,
    pub notes: Option<String>,
    pub items: Vec<CartItemInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderItemDto {
    pub id: String,
    pub order_id: String,
    pub product_id: String,
    pub variant_id: Option<String>,
    pub product_name: String,
    pub variant_name: Option<String>,
    pub quantity: i64,
    pub unit_price_paise: i64,
    pub addons_json: String,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderDto {
    pub id: String,
    pub branch_id: String,
    pub device_id: String,
    pub order_number: String,
    pub order_type: String,
    pub status: String,
    pub notes: Option<String>,
    pub cashier_id: String,
    pub created_at: String,
    pub updated_at: String,
    pub items: Vec<OrderItemDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelOrderInput {
    pub order_id: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBillingStatusInput {
    pub order_id: Option<String>,
    pub invoice_id: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentInput {
    pub payment_method: String,
    pub amount_paise: i64,
    pub tendered_paise: Option<i64>,
    pub reference_note: Option<String>,
    #[serde(default)]
    pub confirmed_external_upi_box: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueInvoiceInput {
    pub order_id: Option<String>,
    pub order_type: String,
    pub notes: Option<String>,
    pub supply_type: Option<SupplyType>,
    pub bill_discount_type: Option<String>,
    pub bill_discount_value: Option<i64>,
    pub bill_discount_reason: Option<String>,
    pub admin_override: Option<VerifyAdminOverrideInput>,
    pub items: Vec<CartItemInput>,
    pub payments: Vec<PaymentInput>,
    #[serde(default)]
    pub allow_pending_upi: bool,
    pub initial_status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceHeaderDto {
    pub id: String,
    pub branch_id: String,
    pub device_id: String,
    pub order_id: String,
    pub invoice_number: String,
    pub financial_year: String,
    pub shop_name_snapshot: String,
    pub shop_address_snapshot: String,
    pub shop_gstin_snapshot: Option<String>,
    pub shop_state_code: String,
    pub supply_type: String,
    pub customer_id: Option<String>,
    pub cashier_id: String,
    pub cashier_name_snapshot: String,
    pub status: String,
    pub subtotal_paise: i64,
    pub discount_paise: i64,
    pub taxable_paise: i64,
    pub cgst_paise: i64,
    pub sgst_paise: i64,
    pub igst_paise: i64,
    pub round_off_paise: i64,
    pub grand_total_paise: i64,
    pub issued_at: String,
    pub cancelled_at: Option<String>,
    pub cancel_reason: Option<String>,
    pub cancelled_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceItemDto {
    pub id: String,
    pub invoice_id: String,
    pub product_id: String,
    pub variant_id: Option<String>,
    pub product_name_snapshot: String,
    pub variant_name_snapshot: Option<String>,
    pub hsn_sac_snapshot: String,
    pub tax_category_snapshot: String,
    pub quantity: i64,
    pub unit_price_paise: i64,
    pub addons_total_paise: i64,
    pub addons_snapshot_json: String,
    pub discount_paise: i64,
    pub taxable_value_paise: i64,
    pub cgst_rate_bps: i64,
    pub cgst_amount_paise: i64,
    pub sgst_rate_bps: i64,
    pub sgst_amount_paise: i64,
    pub igst_rate_bps: i64,
    pub igst_amount_paise: i64,
    pub line_total_paise: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentRecordDto {
    pub id: String,
    pub invoice_id: String,
    pub branch_id: String,
    pub device_id: String,
    pub payment_method: String,
    pub amount_paise: i64,
    pub tendered_paise: i64,
    pub change_paise: i64,
    pub reference_note: Option<String>,
    pub manual_confirmation_status: String,
    pub confirmed_by: Option<String>,
    pub confirmed_at: Option<String>,
    pub cashier_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefundDto {
    pub id: String,
    pub invoice_id: String,
    pub payment_id: Option<String>,
    pub refund_method: String,
    pub amount_paise: i64,
    pub reason: String,
    pub requested_by: String,
    pub approved_by: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditNoteDto {
    pub id: String,
    pub credit_note_number: String,
    pub original_invoice_id: String,
    pub refund_id: String,
    pub taxable_paise: i64,
    pub cgst_paise: i64,
    pub sgst_paise: i64,
    pub igst_paise: i64,
    pub total_paise: i64,
    pub reason: String,
    pub issued_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceDetailDto {
    pub invoice: InvoiceHeaderDto,
    pub items: Vec<InvoiceItemDto>,
    pub payments: Vec<PaymentRecordDto>,
    pub refunds: Vec<RefundDto>,
    pub credit_notes: Vec<CreditNoteDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceSummaryDto {
    pub id: String,
    pub invoice_number: String,
    pub order_id: String,
    pub order_number: String,
    pub order_type: String,
    pub financial_year: String,
    pub cashier_id: String,
    pub cashier_name: String,
    pub status: String,
    pub subtotal_paise: i64,
    pub discount_paise: i64,
    pub taxable_paise: i64,
    pub cgst_paise: i64,
    pub sgst_paise: i64,
    pub igst_paise: i64,
    pub round_off_paise: i64,
    pub grand_total_paise: i64,
    pub issued_at: String,
    pub payment_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueInvoiceResponse {
    pub invoice: InvoiceDetailDto,
    pub receipt_text_58: String,
    pub receipt_text_80: String,
    pub bill_text_58: String,
    pub bill_text_80: String,
    pub invoice_text_58: String,
    pub invoice_text_80: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReprintReceiptInput {
    pub invoice_id: String,
    pub width_mm: Option<i32>,
    pub doc_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReprintReceiptResponse {
    pub receipt_text: String,
    pub printed: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintKotInput {
    pub order_id: String,
    pub is_reprint: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintKotResponse {
    pub kot_number: String,
    pub order_number: String,
    pub kot_text_58: String,
    pub kot_text_80: String,
    pub printed: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizedRefundInput {
    pub invoice_id: String,
    pub amount_paise: i64,
    pub refund_method: String,
    pub reason: String,
    pub admin_username: String,
    pub admin_password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorizedRefundResponse {
    pub refund_id: String,
    pub credit_note_number: String,
    pub status: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelInvoiceInput {
    pub invoice_id: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogDto {
    pub id: String,
    pub branch_id: String,
    pub device_id: String,
    pub user_id: Option<String>,
    pub user_role: String,
    pub action: String,
    pub affected_table: String,
    pub affected_id: String,
    pub previous_value_json: Option<Value>,
    pub new_value_json: Option<Value>,
    pub reason: Option<String>,
    pub occurred_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreBackupInput {
    pub backup_id: String,
    pub admin_username: String,
    pub admin_password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreBackupResponse {
    pub ok: bool,
    pub message: String,
}
