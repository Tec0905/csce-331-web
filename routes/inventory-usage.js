'use strict';

const pool = require('../db');

// Inventory is used up when the kitchen moves an order to this stage
// ('ready' = the drinks are made, 'served' = picked up).
const DEDUCT_WHEN = 'ready';

// The recipe amount of sugar is for 100% sweetness, so it is scaled by the sugar
// level on each drink (0% uses none, 25% a quarter, and so on). These are the
// inventory names (exactly as in the inventory table) that count as sugar.
const SUGAR_ITEMS = ['Cane Sugar Syrup'];

// How much more than a 100% drink an "Extra sugar" drink uses.
const EXTRA_SUGAR_FACTOR = 1.5;

// SQL for the share of the recipe amount one order line uses: 1 for every
// ingredient except sugar. Takes the aliases of inventory and order_items.
function sugarFactorSql(inventoryAlias, orderItemAlias) {
    const names = SUGAR_ITEMS.map(name => `'${name.replace(/'/g, "''")}'`).join(', ');

    return `(CASE WHEN ${inventoryAlias}.name IN (${names})
        THEN COALESCE(NULLIF(REGEXP_REPLACE(${orderItemAlias}.sugar_level, '[^0-9.]', '', 'g'), '')::numeric, 100) / 100
            * (CASE WHEN ${orderItemAlias}.extra_sugar THEN ${EXTRA_SUGAR_FACTOR} ELSE 1 END)
        ELSE 1 END)`;
}

// Reports and restock estimates only count an order once its ingredients were
// actually used, so an order still waiting in kitchen_inventory_pending is left
// out. Orders placed before this feature have no pending row and still count.
// Needs the orders alias "o".
const USED_FILTER = `NOT EXISTS (
    SELECT 1 FROM kitchen_inventory_pending p WHERE p.order_id = o.order_id
)`;

// kitchen_inventory_pending: one row per new order, owed to inventory. The kitchen
//   deletes it when it deducts, and only the call that deletes it deducts.
// kitchen_inventory_deductions: one row per order already deducted (a record).
// order_skipped_ingredients: an included topping the customer left out (such as
//   "no pearls"), as the amount the recipe would have used. Taken off the usage.
// order_extra_toppings: holds the measured extra topping amounts for deduction.
//   The per-line kitchen instructions live in order_items.preparation.
let tablesReady;
function ensureTables() {
    if (!tablesReady) {
        tablesReady = (async () => {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS kitchen_inventory_pending (
                    order_id BIGINT PRIMARY KEY REFERENCES orders(order_id) ON DELETE CASCADE,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )`);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS kitchen_inventory_deductions (
                    order_id BIGINT PRIMARY KEY REFERENCES orders(order_id) ON DELETE CASCADE,
                    deducted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )`);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS order_skipped_ingredients (
                    order_id BIGINT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
                    inventory_id BIGINT NOT NULL,
                    amount_skipped NUMERIC NOT NULL,
                    PRIMARY KEY (order_id, inventory_id)
                )`);
            await pool.query(`
                CREATE TABLE IF NOT EXISTS order_extra_toppings (
                    order_id BIGINT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
                    topping_id BIGINT NOT NULL,
                    amount_used NUMERIC NOT NULL
                )`);
        })().catch(error => {
            tablesReady = null; // Allow a retry after a transient error.
            throw error;
        });
    }
    return tablesReady;
}

// SQL for what the recipes used, one row per order and ingredient, with any
// included topping the customer left out taken off. Reports, restock estimates
// and the kitchen deduction all use it, so they always agree. whereSql is the
// caller's filter on the orders alias "o" (its $ placeholders are passed through).
function usedByOrderSql(whereSql) {
    return `SELECT o.order_id, inv.inventory_id, inv.name, inv.category, inv.unit,
            GREATEST(
                SUM(CASE
                    WHEN oi.temperature IS NOT NULL AND oi.ice_level = 'none' AND inv.name = 'Ice'
                    THEN 0
                    ELSE oi.quantity * mii.quantity_used * ${sugarFactorSql('inv', 'oi')}
                END)
                    - COALESCE(MAX(sk.amount_skipped), 0),
                0
            ) AS used
        FROM orders o
        JOIN order_items oi ON oi.order_id = o.order_id
        JOIN menu_item_ingredients mii ON mii.menu_item_id = oi.menu_item_id
        JOIN inventory inv ON inv.inventory_id = mii.inventory_id
        LEFT JOIN order_skipped_ingredients sk
            ON sk.order_id = o.order_id AND sk.inventory_id = inv.inventory_id
        WHERE ${whereSql}
        GROUP BY o.order_id, inv.inventory_id, inv.name, inv.category, inv.unit`;
}

// Called inside the checkout transaction, so it is saved with the order.
async function recordPending(client, orderId, pricedLines) {
    await client.query(
        'INSERT INTO kitchen_inventory_pending (order_id) VALUES ($1)',
        [orderId]
    );

    // Included toppings the customer left out: the recipe amount is not used.
    const skipped = new Map();

    for (const line of pricedLines) {
        for (const toppingId of line.removedToppingIds) {
            const recipe = await client.query(
                `SELECT quantity_used FROM menu_item_ingredients
                 WHERE menu_item_id = $1 AND inventory_id = $2`,
                [line.menuItemId, toppingId]
            );

            if (recipe.rowCount === 0) continue;

            const amount = Number(recipe.rows[0].quantity_used) * line.quantity;
            skipped.set(toppingId, (skipped.get(toppingId) || 0) + amount);
        }
    }

    for (const [inventoryId, amount] of skipped) {
        await client.query(
            `INSERT INTO order_skipped_ingredients (order_id, inventory_id, amount_skipped)
             VALUES ($1, $2, $3)`,
            [orderId, inventoryId, amount]
        );
    }

    for (const line of pricedLines) {
        for (const topping of line.extraToppings) {
            await client.query(
                `INSERT INTO order_extra_toppings (order_id, topping_id, amount_used)
                 VALUES ($1, $2, $3)`,
                [orderId, topping.id, topping.portion * line.quantity]
            );
        }
    }
}

// Called inside the kitchen's status transaction. Returns true if it deducted.
// Safe to call twice: only the first call finds the pending row to delete.
async function deductForOrder(client, orderId) {
    const claimed = await client.query(
        'DELETE FROM kitchen_inventory_pending WHERE order_id = $1 RETURNING order_id',
        [orderId]
    );

    if (claimed.rowCount === 0) return false;

    await client.query(
        `INSERT INTO kitchen_inventory_deductions (order_id) VALUES ($1)
         ON CONFLICT (order_id) DO NOTHING`,
        [orderId]
    );

    await client.query(
        `UPDATE inventory i
         SET quantity_on_hand = GREATEST(i.quantity_on_hand - u.used, 0)
         FROM (
             SELECT x.inventory_id, SUM(x.used) AS used
             FROM (${usedByOrderSql('o.order_id = $1')}) x
             GROUP BY x.inventory_id
         ) u
         WHERE u.inventory_id = i.inventory_id`,
        [orderId]
    );

    await client.query(
        `UPDATE inventory i
         SET quantity_on_hand = GREATEST(i.quantity_on_hand - e.used, 0)
         FROM (
             SELECT topping_id, SUM(amount_used) AS used
             FROM order_extra_toppings
             WHERE order_id = $1
             GROUP BY topping_id
         ) e
         WHERE e.topping_id = i.inventory_id`,
        [orderId]
    );

    return true;
}

module.exports = { DEDUCT_WHEN, USED_FILTER, sugarFactorSql, usedByOrderSql, ensureTables, recordPending, deductForOrder };
