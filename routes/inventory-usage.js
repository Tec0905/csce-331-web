'use strict';

const pool = require('../db');

// Inventory is used up when the kitchen moves an order to this stage
// ('ready' = the drinks are made, 'served' = picked up).
const DEDUCT_WHEN = 'ready';

// Reports and restock estimates only count an order once its ingredients were
// actually used. Orders placed before this feature have no hold row, so they
// were already deducted at checkout and still count. Needs the alias "h":
//   LEFT JOIN order_inventory_hold h ON h.order_id = o.order_id
const USED_FILTER = '(h.order_id IS NULL OR h.deducted_at IS NOT NULL)';

// order_inventory_hold: one row per new order, deducted_at stays NULL until the
//   kitchen finishes it. Claiming that row is what makes a deduction happen once.
// order_extra_toppings: extras are chosen per drink at checkout but the order
//   tables don't store them, so the amounts are kept here for the kitchen step.
let tablesReady;
function ensureTables() {
    if (!tablesReady) {
        tablesReady = (async () => {
            await pool.query(`
                CREATE TABLE IF NOT EXISTS order_inventory_hold (
                    order_id BIGINT PRIMARY KEY REFERENCES orders(order_id) ON DELETE CASCADE,
                    deducted_at TIMESTAMPTZ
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

// Called inside the checkout transaction, so it is saved with the order.
async function recordPending(client, orderId, pricedLines) {
    await client.query(
        'INSERT INTO order_inventory_hold (order_id) VALUES ($1)',
        [orderId]
    );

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
// Safe to call twice: only the first call finds an unclaimed hold row.
async function deductForOrder(client, orderId) {
    const claimed = await client.query(
        `UPDATE order_inventory_hold SET deducted_at = NOW()
         WHERE order_id = $1 AND deducted_at IS NULL
         RETURNING order_id`,
        [orderId]
    );

    if (claimed.rowCount === 0) return false;

    await client.query(
        `UPDATE inventory i
         SET quantity_on_hand = GREATEST(i.quantity_on_hand - u.used, 0)
         FROM (
             SELECT mii.inventory_id, SUM(oi.quantity * mii.quantity_used) AS used
             FROM order_items oi
             JOIN menu_item_ingredients mii ON mii.menu_item_id = oi.menu_item_id
             WHERE oi.order_id = $1
             GROUP BY mii.inventory_id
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

module.exports = { DEDUCT_WHEN, USED_FILTER, ensureTables, recordPending, deductForOrder };
