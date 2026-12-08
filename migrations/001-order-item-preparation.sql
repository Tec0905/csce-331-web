-- Apply before deploying the application version that writes these fields.
-- NULL preserves unknown preparation details for historical and cashier orders.
-- The previous application can run with these columns left in place.
BEGIN;

ALTER TABLE order_items
    ADD COLUMN IF NOT EXISTS temperature text,
    ADD COLUMN IF NOT EXISTS preparation jsonb;

-- IF NOT EXISTS also skips incompatible columns, so check their definitions.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = 'order_items'::regclass
          AND NOT attisdropped
          AND attname IN ('temperature', 'preparation')
          AND (
              attnotnull OR atthasdef OR attidentity <> '' OR attgenerated <> ''
              OR (attname = 'temperature' AND atttypid <> 'text'::regtype)
              OR (attname = 'preparation' AND atttypid <> 'jsonb'::regtype)
          )
    ) THEN
        RAISE EXCEPTION 'order_items preparation columns must be nullable text/JSONB with no defaults';
    END IF;
END $$;

-- Reapply the named check even when the columns were created previously.
ALTER TABLE order_items
    DROP CONSTRAINT IF EXISTS order_items_temperature_ice_check,
    ADD CONSTRAINT order_items_temperature_ice_check
        CHECK (temperature IN ('hot', 'cold')
            AND (temperature <> 'hot' OR (ice_level IS NOT NULL AND ice_level = 'none')));

COMMIT;
