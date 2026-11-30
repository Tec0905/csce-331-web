'use strict';

const express = require('express');
const pool = require('../db');

const router = express.Router();

const BOARD_WINDOW_HOURS = 2;
const MAX_ORDERS = 100;
const UNDEFINED_TABLE = '42P01';

// Same time handling and void filter as the kitchen display, so both screens
// agree about which orders are current.
const CURRENT_ORDER_WHERE = `
    o.order_time >=
        (CURRENT_TIMESTAMP AT TIME ZONE 'America/Chicago') - ($1 * INTERVAL '1 hour')
    AND LOWER(COALESCE(o.status, '')) NOT IN
        ('void', 'voided', 'cancelled', 'canceled', 'refunded')
`;

// The pickup board shows every order that is still being made or waiting to be
// picked up. It gets order numbers and stages only: no items, no prices.
router.get('/', async (req, res) => {
    try {
        let result;

        try {
            result = await pool.query(`
                SELECT o.order_id,
                       COALESCE(k.status, 'new') AS status,
                       k.updated_at AS changed_at
                FROM orders o
                LEFT JOIN kitchen_order_status k ON k.order_id = o.order_id
                WHERE ${CURRENT_ORDER_WHERE}
                  AND COALESCE(k.status, 'new') <> 'served'
                ORDER BY o.order_time ASC, o.order_id ASC
                LIMIT ${MAX_ORDERS}
            `, [BOARD_WINDOW_HOURS]);
        } catch (error) {
            if (error.code !== UNDEFINED_TABLE) throw error;

            // The kitchen creates its table the first time its page loads.
            // Until then, every current order is simply "new".
            result = await pool.query(`
                SELECT o.order_id, 'new' AS status, NULL AS changed_at
                FROM orders o
                WHERE ${CURRENT_ORDER_WHERE}
                ORDER BY o.order_time ASC, o.order_id ASC
                LIMIT ${MAX_ORDERS}
            `, [BOARD_WINDOW_HOURS]);
        }

        res.set('Cache-Control', 'no-store');
        res.json({
            orders: result.rows.map(row => ({
                id: Number(row.order_id),
                status: row.status,
                changedAt: row.changed_at ? new Date(row.changed_at).toISOString() : null
            }))
        });
    } catch (error) {
        console.error('Could not load the order board:', error);

        res.status(500).json({ message: 'Could not load the order board.' });
    }
});

module.exports = router;
