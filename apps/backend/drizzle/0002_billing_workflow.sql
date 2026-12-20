-- ==============================================================================
-- 0002_billing_workflow.sql
-- Removes KOT columns from orders and simplifies Order & Invoice statuses to
-- WAITING / PAID / COMPLETED (+ CANCELLED / REFUNDED for history/auditing).
-- ==============================================================================

-- 1. Normalize existing order statuses and drop KOT columns
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_kot_status_check;

UPDATE orders
SET status = 'WAITING'
WHERE status IN ('OPEN', 'IN_KITCHEN');

ALTER TABLE orders DROP COLUMN IF EXISTS kot_number;
ALTER TABLE orders DROP COLUMN IF EXISTS kot_status;

ALTER TABLE orders
  ADD CONSTRAINT orders_status_check
  CHECK (status IN ('WAITING', 'PAID', 'COMPLETED', 'CANCELLED'));

-- 2. Normalize existing invoice statuses
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_status_check;

UPDATE invoices
SET status = 'WAITING'
WHERE status IN ('DRAFT', 'PAYMENT_PENDING', 'PARTIALLY_PAID');

ALTER TABLE invoices
  ADD CONSTRAINT invoices_status_check
  CHECK (status IN ('WAITING', 'PAID', 'COMPLETED', 'CANCELLED', 'REFUNDED'));
