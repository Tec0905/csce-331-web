const express = require('express');
const pool = require('../db');
const coupons = require('./coupons');
const inventoryUsage = require('./inventory-usage');
const { getCategories, displayCategory } = require('./menu-categories');

const router = express.Router();

// Slot machine routes: POST /api/kiosk/spin and GET /api/kiosk/coupons/:code
router.use(coupons.router);

// Pricing rules match the Project 2 cashier so both record sales the same way.
const TAX_RATE = 0.0825;
const LARGE_UPCHARGE_CENTS = 75;
const TOPPING_PRICE_CENTS = 75;

// Customers pick one at checkout. An older page that sends nothing gets card.
const PAYMENT_METHODS = ['card', 'cash'];
const DEFAULT_PAYMENT_METHOD = 'card';
const ORDER_STATUS = 'completed';
const TIP_CENTS = 0;

const POPULAR_ITEM_COUNT = 6;
const MAX_QUANTITY_PER_LINE = 50;

// Used for toppings that no recipe uses yet, so they have no usual portion.
const DEFAULT_TOPPING_PORTIONS = { g: 60, oz: 2, each: 1 };

// These ids are the exact values stored in the order_items table.
const SIZES = [
    { id: 'M', label: 'Medium', detail: '16 oz', upcharge: 0 },
    { id: 'L', label: 'Large', detail: '24 oz', upcharge: LARGE_UPCHARGE_CENTS / 100 }
];

const SUGAR_LEVELS = ['0%', '25%', '50%', '75%', '100%'].map(level => ({
    id: level,
    label: level
}));

const ICE_LEVELS = [
    { id: 'none', label: 'No ice' },
    { id: 'less', label: 'Less ice' },
    { id: 'regular', label: 'Regular ice' }
];

// The pages send "Extra" as a sugar choice. It is stored as 100% sugar with the
// extra_sugar flag on, because order_items only allows the five levels above.
const EXTRA_SUGAR = 'Extra';

const DEFAULT_CHOICES = { size: 'M', sugar: '100%', ice: 'regular' };
const WATER_CHOICES = { size: 'M', sugar: '0%', ice: 'regular' };

function isBlended(item) {
    return /\b(?:smoothies?|slush(?:ie|y|ies)?|blended|frapp[eé]s?)\b/i.test(item.category) ||
        /\b(?:smoothies?|slush(?:ie|y|ies)?|ice\s+blended|frapp[eé]s?)\b/i.test(item.name);
}

async function getWaterItemId(db) {
    const result = await db.query(
        `SELECT menu_item_id AS water_id FROM menu_items
         WHERE LOWER(name) = 'water' AND is_active = true
         ORDER BY menu_item_id LIMIT 1`
    );
    return result.rows[0]?.water_id ?? null;
}

// Thrown when the order itself is wrong, so the kiosk gets a 400 and not a 500.
class InvalidOrderError extends Error {}

function toCents(price) {
    return Math.round(Number(price) * 100);
}

function toDollars(cents) {
    return (cents / 100).toFixed(2);
}

// Kiosk orders have no cashier. KIOSK_EMPLOYEE_ID can name one to credit them to.
function getKioskEmployeeId() {
    return process.env.KIOSK_EMPLOYEE_ID
        ? Number(process.env.KIOSK_EMPLOYEE_ID)
        : 13;
}

async function getActiveMenuItems(db) {
    const result = await db.query(
        `SELECT menu_item_id, name, category, base_price
         FROM menu_items
         WHERE is_active = true
         ORDER BY category, name`
    );

    return result.rows;
}

// Everything a customer would care about in a recipe: no ice, cups, or straws.
async function getRecipeLines(db) {
    const result = await db.query(
        `SELECT mii.menu_item_id, i.inventory_id, i.name, i.category
         FROM menu_item_ingredients mii
         JOIN inventory i ON i.inventory_id = mii.inventory_id
         WHERE i.category <> 'supply' AND i.name <> 'Ice'
         ORDER BY i.category, i.inventory_id`
    );

    return result.rows;
}

// A topping's portion is however much of it the recipes usually use.
async function getToppings(db) {
    const result = await db.query(
        `SELECT i.inventory_id, i.name, i.unit,
                AVG(mii.quantity_used) AS usual_portion
         FROM inventory i
         LEFT JOIN menu_item_ingredients mii
             ON mii.inventory_id = i.inventory_id
         WHERE i.category = 'topping'
         GROUP BY i.inventory_id, i.name, i.unit
         ORDER BY i.inventory_id`
    );

    return result.rows.map(topping => ({
        id: topping.inventory_id,
        name: topping.name,
        portion: topping.usual_portion === null
            ? DEFAULT_TOPPING_PORTIONS[topping.unit]
            : Number(topping.usual_portion)
    }));
}

async function getPopularItemIds(db) {
    const result = await db.query(
        `SELECT oi.menu_item_id
         FROM order_items oi
         JOIN menu_items m ON m.menu_item_id = oi.menu_item_id
         WHERE m.is_active = true
         GROUP BY oi.menu_item_id
         ORDER BY SUM(oi.quantity) DESC, oi.menu_item_id
         LIMIT $1`,
        [POPULAR_ITEM_COUNT]
    );

    return new Set(result.rows.map(row => row.menu_item_id));
}

function validateLine(line) {
    const validChoices =
        SIZES.some(size => size.id === line.size) &&
        (line.sugar === EXTRA_SUGAR ||
            SUGAR_LEVELS.some(level => level.id === line.sugar)) &&
        ICE_LEVELS.some(level => level.id === line.ice);

    const validQuantity =
        Number.isInteger(line.quantity) &&
        line.quantity >= 1 &&
        line.quantity <= MAX_QUANTITY_PER_LINE;

    // Optional: included toppings the customer left out (such as no pearls).
    const validRemoved = line.removedToppingIds === undefined ||
        (Array.isArray(line.removedToppingIds) &&
            line.removedToppingIds.every(Number.isInteger));

    if (
        !Number.isInteger(line.menuItemId) ||
        !validChoices ||
        !validQuantity ||
        !Array.isArray(line.toppingIds) ||
        !line.toppingIds.every(Number.isInteger) ||
        !validRemoved
    ) {
        throw new InvalidOrderError('This order has an invalid drink in it.');
    }
}

function validateOrder(body) {
    if (!Array.isArray(body?.items) || body.items.length === 0) {
        throw new InvalidOrderError('This order has no drinks in it.');
    }

    if (body.couponCode !== undefined && body.couponCode !== null &&
        typeof body.couponCode !== 'string') {
        throw new InvalidOrderError('That coupon code is not valid.');
    }

    if (body.paymentMethod !== undefined && body.paymentMethod !== null &&
        !PAYMENT_METHODS.includes(body.paymentMethod)) {
        throw new InvalidOrderError('Please choose card or cash.');
    }

    body.items.forEach(line => {
        if (line === null || typeof line !== 'object') {
            throw new InvalidOrderError('This order has an invalid drink in it.');
        }

        validateLine(line);
    });
}

// Prices come from the database, never from the browser, so they can't be faked.
function priceOrder(lines, menuItems, toppings, recipeLines, waterId) {
    return lines.map(line => {
        const menuItem = menuItems.find(item => {
            return item.menu_item_id === line.menuItemId;
        });

        if (!menuItem) {
            throw new InvalidOrderError(
                'A drink in this order is no longer available.'
            );
        }

        if (line.menuItemId === waterId) {
            return {
                ...line, ...WATER_CHOICES, extraToppings: [], removedToppingIds: [],
                unitPriceCents: 0, sugarLevel: WATER_CHOICES.sugar, extraSugar: false,
                temperature: null, preparation: { kind: 'water' }
            };
        }

        if (/food|snack|dessert/i.test(menuItem.category)) {
            return {
                ...line, ...DEFAULT_CHOICES, extraToppings: [], removedToppingIds: [],
                unitPriceCents: toCents(menuItem.base_price),
                sugarLevel: DEFAULT_CHOICES.sugar, extraSugar: false,
                temperature: null, preparation: { kind: 'food' }
            };
        }

        const temperature = line.temperature === undefined ? 'cold' : line.temperature;
        if (temperature !== 'hot' && temperature !== 'cold') {
            throw new InvalidOrderError('Choose hot or cold.');
        }
        if (isBlended(menuItem) && (temperature !== 'cold' || line.ice !== 'regular')) {
            throw new InvalidOrderError('Blended drinks are served cold with their recipe ice.');
        }
        if (temperature === 'hot' && line.ice !== 'none') {
            throw new InvalidOrderError('Hot drinks must have no ice.');
        }

        const includedToppings = recipeLines
            .filter(recipe => {
                return recipe.menu_item_id === line.menuItemId &&
                    recipe.category === 'topping';
            });
        const includedIds = includedToppings.map(recipe => recipe.inventory_id);

        // A topping already in the recipe is free and used up by the recipe.
        const extraToppings = [...new Set(line.toppingIds)]
            .filter(id => !includedIds.includes(id))
            .map(id => {
                const topping = toppings.find(option => option.id === id);

                if (!topping) {
                    throw new InvalidOrderError(
                        'A topping in this order is no longer available.'
                    );
                }

                return topping;
            });

        // Only a topping that is in the recipe can be left out. It costs the same.
        const removedToppingIds = [...new Set(line.removedToppingIds || [])]
            .filter(id => includedIds.includes(id));
        const preparation = {
            kind: 'drink',
            includedToppings: includedToppings
                .filter(topping => !removedToppingIds.includes(topping.inventory_id))
                .map(topping => topping.name),
            extraToppings: extraToppings.map(topping => topping.name),
            removedToppings: includedToppings
                .filter(topping => removedToppingIds.includes(topping.inventory_id))
                .map(topping => topping.name)
        };

        const unitPriceCents =
            toCents(menuItem.base_price) +
            (line.size === 'L' ? LARGE_UPCHARGE_CENTS : 0) +
            extraToppings.length * TOPPING_PRICE_CENTS;

        const extraSugar = line.sugar === EXTRA_SUGAR;
        const sugarLevel = extraSugar ? '100%' : line.sugar;

        return {
            ...line,
            temperature,
            preparation,
            extraToppings,
            removedToppingIds,
            unitPriceCents,
            sugarLevel,
            extraSugar
        };
    });
}

// A slot machine coupon comes off before tax. The saved subtotal is what the
// customer actually paid for, so sales reports count the discounted amount.
function calculateTotals(pricedLines, coupon = null) {
    const itemsCents = pricedLines.reduce((sum, line) => {
        return sum + line.unitPriceCents * line.quantity;
    }, 0);

    const discountCents = coupons.discountCents(coupon, itemsCents);
    const subtotalCents = itemsCents - discountCents;
    const taxCents = Math.round(subtotalCents * TAX_RATE);

    return {
        itemsCents,
        discountCents,
        subtotalCents,
        taxCents,
        totalCents: subtotalCents + taxCents + TIP_CENTS
    };
}

async function insertOrder(client, totals, paymentMethod) {
    const result = await client.query(
        `INSERT INTO orders
             (order_time, employee_id, subtotal, tax, tip, total,
              payment_method, status)
         VALUES (NOW(), $1, $2, $3, $4, $5, $6, $7)
         RETURNING order_id`,
        [
            getKioskEmployeeId(),
            toDollars(totals.subtotalCents),
            toDollars(totals.taxCents),
            toDollars(TIP_CENTS),
            toDollars(totals.totalCents),
            paymentMethod,
            ORDER_STATUS
        ]
    );

    return result.rows[0].order_id;
}

async function insertOrderLine(client, orderId, line) {
    await client.query(
        `INSERT INTO order_items
             (order_id, menu_item_id, quantity, size, sugar_level, ice_level,
              unit_price, extra_sugar, temperature, preparation)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
            orderId,
            line.menuItemId,
            line.quantity,
            line.size,
            line.sugarLevel,
            line.ice,
            toDollars(line.unitPriceCents),
            line.extraSugar,
            line.temperature,
            line.preparation
        ]
    );
}

// All of an order is saved, or none of it is, coupon included.
async function saveOrder(pricedLines, couponCode, paymentMethod) {
    const client = await pool.connect();
    let stage = 'starting transaction';

    try {
        await inventoryUsage.ensureTables();
        await client.query('BEGIN');

        const coupon = couponCode
            ? await coupons.lockForOrder(client, couponCode)
            : null;
        const totals = calculateTotals(pricedLines, coupon);
        stage = 'inserting order';
        const orderId = await insertOrder(client, totals, paymentMethod);

        for (const line of pricedLines) {
            stage = 'inserting order item';
            await insertOrderLine(client, orderId, line);
        }

        // Ingredients are used up later, when the kitchen finishes the order.
        stage = 'recording pending inventory';
        await inventoryUsage.recordPending(client, orderId, pricedLines);

        if (coupon) {
            await coupons.markRedeemed(client, coupon, orderId, totals.discountCents);
        }

        await client.query('COMMIT');

        return { orderId, totals };
    } catch (error) {
    console.error('Kiosk transaction failed:', {
        stage,
        code: error.code,
        message: error.message,
        detail: error.detail,
        constraint: error.constraint,
        table: error.table,
        column: error.column
});

    try {
        await client.query('ROLLBACK');
    } catch (rollbackError) {
        console.error('Kiosk rollback failed:', rollbackError.message);
    }

    throw error;
}finally {
        client.release();
    }
}

// The full menu as the kiosk sees it. The chat assistant uses it too.
async function getKioskMenu(db) {
    const [menuItems, recipeLines, toppings, popularIds, categories, waterId] = await Promise.all([
        getActiveMenuItems(db),
        getRecipeLines(db),
        getToppings(db),
        getPopularItemIds(db),
        getCategories(db),
        getWaterItemId(db)
    ]);

    const items = menuItems.filter(item => item.menu_item_id !== waterId).map(item => {
        const recipe = recipeLines.filter(line => {
            return line.menu_item_id === item.menu_item_id;
        });

        return {
            id: item.menu_item_id,
            name: item.name,
            category: displayCategory(item.category, categories),
            price: Number(item.base_price),
            popular: popularIds.has(item.menu_item_id),
            blended: isBlended(item),
            ingredients: recipe.map(line => {
                return line.name.replace(' (brewed)', '');
            }),
            includedToppingIds: recipe
                .filter(line => line.category === 'topping')
                .map(line => line.inventory_id)
        };
    });

    return {
        // Every category in the database, in order, even ones with no drinks yet.
        categories,
        items,
        water: waterId === null
            ? null
            : { id: waterId, name: 'Water', price: 0, choices: WATER_CHOICES },
        toppings: toppings.map(({ id, name }) => ({
            id,
            name,
            price: TOPPING_PRICE_CENTS / 100
        })),
        sizes: SIZES,
        sugarLevels: SUGAR_LEVELS,
        iceLevels: ICE_LEVELS,
        defaultChoices: DEFAULT_CHOICES,
        taxRate: TAX_RATE
    };
}

router.get('/menu', async (req, res) => {
    try {
        res.json(await getKioskMenu(pool));
    } catch (error) {
        console.error('Could not load the kiosk menu:', error);

        res.status(500).json({ message: 'Could not load the menu.' });
    }
});

router.post('/orders', async (req, res) => {
    try {
        validateOrder(req.body);

        const [menuItems, toppings, recipeLines, waterId] = await Promise.all([
            getActiveMenuItems(pool),
            getToppings(pool),
            getRecipeLines(pool),
            getWaterItemId(pool)
        ]);

        const pricedLines =
            priceOrder(req.body.items, menuItems, toppings, recipeLines, waterId);
        const { orderId, totals } =
            await saveOrder(
                pricedLines,
                req.body.couponCode || null,
                req.body.paymentMethod || DEFAULT_PAYMENT_METHOD
            );

        res.status(201).json({
            orderId,
            subtotal: toDollars(totals.subtotalCents),
            discount: toDollars(totals.discountCents),
            tax: toDollars(totals.taxCents),
            total: toDollars(totals.totalCents)
        });
    } catch (error) {
        if (error instanceof InvalidOrderError) {
            res.status(400).json({ message: error.message });
            return;
        }

        // The order is fine but the coupon isn't, so the kiosk drops the coupon.
        if (error instanceof coupons.CouponError) {
            res.status(400).json({ message: error.message, couponInvalid: true });
            return;
        }

        console.error('Could not save the kiosk order:', error);

        res.status(500).json({ message: 'Could not place your order.' });
    }
});

module.exports = router;
module.exports.getKioskMenu = getKioskMenu;
