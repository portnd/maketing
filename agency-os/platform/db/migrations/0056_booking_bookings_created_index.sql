-- migrate:no-transaction
-- Booking: a brand's bookings by request time, for the progress report's booking-request counts (ADR 0052).
-- Built concurrently so writes are never blocked. A no-transaction migration is one statement, so
-- the runner applies the session lock/statement timeouts before executing it.
-- squawk-ignore require-lock-timeout, require-statement-timeout
CREATE INDEX CONCURRENTLY IF NOT EXISTS bookings_brand_created_idx
  ON booking.bookings (tenant_id, brand_id, created_at);
