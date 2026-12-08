'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const handlers = {};
const calls = [];
let failAt = null;
let waterIsActive = true;

const db = {
    async query(sql, params = []) {
        return runQuery(sql, params);
    },
    async connect() {
        return {
            query: runQuery,
            release() {}
        };
    }
};

async function runQuery(sql, params = []) {
    calls.push({ sql, params });

    if (failAt && sql.includes(failAt)) {
        throw new Error('Simulated database failure');
    }

    if (/SELECT menu_item_id, name, category, base_price/.test(sql)) {
        return {
            rows: [{
                menu_item_id: 25,
                name: 'Coffee w/ Ice Cream',
                category: 'coffee',
                base_price: '6.75'
            }, {
                // As if a manager switched water on with a price.
                menu_item_id: 48,
                name: 'water',
                category: 'Specialty',
                base_price: '0.10'
            }, {
                menu_item_id: 49,
                name: 'Mango',
                category: 'Smoothie',
                base_price: '5.25'
            }, {
                menu_item_id: 51,
                name: 'Matcha Ice Blended',
                category: 'Matcha',
                base_price: '6.50'
            }, {
                menu_item_id: 27,
                name: 'Matcha Pearl Milk Tea',
                category: 'Milk Tea',
                base_price: '6.75'
            }, {
                menu_item_id: 50,
                name: 'Bubble Waffle',
                category: 'food',
                base_price: '12.99'
            }].filter(item => item.menu_item_id !== 48 || waterIsActive)
        };
    }

    if (/SUM\(oi.quantity\) DESC/.test(sql)) {
        return { rows: [] };
    }

    if (/AS water_id/.test(sql)) {
        const filtersInactive = /\bis_active\s*=\s*true\b/i.test(sql);
        return { rows: waterIsActive || !filtersInactive ? [{ water_id: 48 }] : [] };
    }

    if (/enum_range/.test(sql)) {
        return { rows: ['coffee', 'Smoothie', 'Seasonal', 'Food'].map(category => ({ category })) };
    }

    if (/SELECT i.inventory_id, i.name, i.unit/.test(sql)) {
        return { rows: [{ inventory_id: 30, name: 'Egg Pudding', unit: 'g', usual_portion: '60' }] };
    }

    if (/SELECT mii.menu_item_id, i.inventory_id/.test(sql)) {
        return { rows: [{ menu_item_id: 27, inventory_id: 25, name: 'Tapioca Pearls', category: 'topping' }] };
    }

    if (/INSERT INTO orders/.test(sql)) {
        return { rows: [{ order_id: 123 }] };
    }

    if (
        /INSERT INTO order_items/.test(sql) ||
        /INSERT INTO kitchen_inventory_pending/.test(sql) ||
        /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql.trim())
    ) {
        return { rows: [], rowCount: 1 };
    }

    throw new Error('Unexpected SQL: ' + sql);
}

const originalLoad = Module._load;

Module._load = function (request, parent, isMain) {
    if (request === 'express') {
        return {
            Router() {
                return {
                    use() {},
                    get(url, fn) {
                        handlers['GET ' + url] = fn;
                    },
                    post(url, fn) {
                        handlers['POST ' + url] = fn;
                    }
                };
            }
        };
    }

    if (
        request === '../db' &&
        parent?.filename.endsWith(path.join('routes', 'kiosk.js'))
    ) {
        return db;
    }

    if (
        request === './inventory-usage' &&
        parent?.filename.endsWith(path.join('routes', 'kiosk.js'))
    ) {
        return {
            ensureTables: async () => {},
            recordPending: async (client, orderId) => {
                await client.query(
                    'INSERT INTO kitchen_inventory_pending (order_id) VALUES ($1)',
                    [orderId]
                );
            }
        };
    }

    if (
        request === './coupons' &&
        parent?.filename.endsWith(path.join('routes', 'kiosk.js'))
    ) {
        return {
            router: {},
            CouponError: class CouponError extends Error {},
            discountCents: () => 0
        };
    }

    return originalLoad.apply(this, arguments);
};

try {
    require('../routes/kiosk');
} finally {
    Module._load = originalLoad;
}

function fakeRes() {
    return {
        code: 200,
        response: null,
        status(code) {
            this.code = code;
            return this;
        },
        json(data) {
            this.response = data;
            return this;
        }
    };
}

function makeOrder() {
    return {
        body: {
            items: [{
                menuItemId: 25,
                quantity: 1,
                size: 'M',
                sugar: '100%',
                ice: 'regular',
                toppingIds: []
            }],
            couponCode: null
        }
    };
}

test('checkout inserts order and items and commits', async () => {
    calls.length = 0;
    failAt = null;

    const res = fakeRes();
    await handlers['POST /orders'](makeOrder(), res);

    assert.equal(res.code, 201);
    assert.equal(res.response.orderId, 123);
    assert.ok(calls.some(c => /INSERT INTO orders/.test(c.sql)));
    assert.ok(calls.some(c => /INSERT INTO order_items/.test(c.sql)));
    assert.ok(calls.some(c => /INSERT INTO kitchen_inventory_pending/.test(c.sql)));
    assert.ok(calls.some(c => c.sql === 'COMMIT'));
});

test('water is free and saved plain, whatever the browser sends', async () => {
    calls.length = 0;
    failAt = null;

    const req = makeOrder();
    req.body.items.push({
        menuItemId: 48,
        quantity: 2,
        size: 'L',
        sugar: 'Extra',
        ice: 'none',
        toppingIds: [25]
    });

    const res = fakeRes();
    await handlers['POST /orders'](req, res);

    assert.equal(res.code, 201);
    // Only the coffee is charged: $6.75 plus tax.
    assert.equal(res.response.subtotal, '6.75');

    const waterLine = calls.find(c => {
        return /INSERT INTO order_items/.test(c.sql) && c.params[1] === 48;
    });
    assert.deepEqual(waterLine.params, [
        123, 48, 2, 'M', '0%', 'regular', '0.00', false, null, { kind: 'water' }
    ]);
});

test('menu offers water on its own, not as a customizable drink', async () => {
    const res = fakeRes();
    await handlers['GET /menu']({}, res);

    assert.equal(res.code, 200);
    assert.deepEqual(res.response.water, {
        id: 48,
        name: 'Water',
        price: 0,
        choices: { size: 'M', sugar: '0%', ice: 'regular' }
    });
    assert.ok(!res.response.items.some(item => item.id === 48));
    assert.equal(res.response.items.find(item => item.id === 49).blended, true);
    assert.equal(res.response.items.find(item => item.id === 51).blended, true);
    assert.equal(res.response.items.find(item => item.id === 25).blended, false);
});

test('inactive water is hidden and direct checkout is rejected before writes', async () => {
    waterIsActive = false;
    calls.length = 0;
    try {
        const menu = fakeRes();
        await handlers['GET /menu']({}, menu);
        assert.equal(menu.code, 200);
        assert.equal(menu.response.water, null);
        assert.ok(!menu.response.items.some(item => item.id === 48));

        const req = makeOrder();
        req.body.items[0].menuItemId = 48;
        const checkout = fakeRes();
        await handlers['POST /orders'](req, checkout);
        assert.equal(checkout.code, 400);
        assert.ok(!calls.some(call => /BEGIN|INSERT INTO orders/.test(call.sql)));
    } finally {
        waterIsActive = true;
    }
});

test('invalid temperature and ice combinations are rejected before checkout writes', async () => {
    for (const choices of [
        { menuItemId: 49, temperature: 'hot', ice: 'none' },
        { menuItemId: 49, temperature: 'cold', ice: 'less' },
        { menuItemId: 49, ice: 'none' },
        { menuItemId: 51, ice: 'less' },
        { temperature: 'hot', ice: 'regular' },
        { temperature: 'hot', ice: 'less' },
        { temperature: 'warm' }
    ]) {
        calls.length = 0;
        const req = makeOrder();
        Object.assign(req.body.items[0], choices);
        const res = fakeRes();
        await handlers['POST /orders'](req, res);
        assert.equal(res.code, 400, JSON.stringify(choices));
        assert.ok(!calls.some(c => c.sql === 'BEGIN'));
    }
});

test('card checkout retains separate valid hot and blended lines and quantities', async () => {
    calls.length = 0;
    const req = makeOrder();
    req.body.paymentMethod = 'card';
    Object.assign(req.body.items[0], {
        menuItemId: 27, temperature: 'hot', ice: 'none', sugar: '0%', quantity: 6
    });
    req.body.items.push({
        ...req.body.items[0], menuItemId: 49, temperature: 'cold', ice: 'regular',
        sugar: '50%', size: 'L', quantity: 2, toppingIds: [30]
    });
    const res = fakeRes();
    await handlers['POST /orders'](req, res);
    assert.equal(res.code, 201);
    assert.deepEqual(res.response, {
        orderId: 123, subtotal: '54.00', discount: '0.00', tax: '4.46', total: '58.46'
    });
    assert.equal(calls.find(c => /INSERT INTO orders/.test(c.sql)).params[5], 'card');
    assert.deepEqual(calls.filter(c => /INSERT INTO order_items/.test(c.sql)).map(c => c.params), [
        [123, 27, 6, 'M', '0%', 'none', '6.75', false, 'hot', {
            kind: 'drink', includedToppings: ['Tapioca Pearls'], extraToppings: [], removedToppings: []
        }],
        [123, 49, 2, 'L', '50%', 'regular', '6.75', false, 'cold', {
            kind: 'drink', includedToppings: [], extraToppings: ['Egg Pudding'], removedToppings: []
        }]
    ]);
});

test('same product keeps separate temperatures and topping instructions; food stays plain', async () => {
    calls.length = 0;
    const req = makeOrder();
    const matcha = { ...req.body.items[0], menuItemId: 27, sugar: '0%', ice: 'none' };
    req.body.items = [
        { ...matcha, temperature: 'hot', toppingIds: [30], removedToppingIds: [25] },
        { ...matcha, temperature: 'cold', toppingIds: [25] },
        { ...matcha, menuItemId: 50, temperature: 'hot', size: 'L', toppingIds: [30] }
    ];
    const res = fakeRes();
    await handlers['POST /orders'](req, res);
    assert.equal(res.code, 201);
    const lines = calls.filter(c => /INSERT INTO order_items/.test(c.sql)).map(c => c.params);
    assert.deepEqual(lines.map(line => line.slice(6)), [
        ['7.50', false, 'hot', {
            kind: 'drink', includedToppings: [], extraToppings: ['Egg Pudding'],
            removedToppings: ['Tapioca Pearls']
        }],
        ['6.75', false, 'cold', {
            kind: 'drink', includedToppings: ['Tapioca Pearls'], extraToppings: [],
            removedToppings: []
        }],
        ['12.99', false, null, { kind: 'food' }]
    ]);
});

test('checkout rolls back if order item insert fails', async () => {
    calls.length = 0;
    failAt = 'INSERT INTO order_items';

    const originalError = console.error;
    console.error = () => {};

    try {
        const res = fakeRes();
        await handlers['POST /orders'](makeOrder(), res);

        assert.equal(res.code, 500);
        assert.ok(calls.some(c => c.sql === 'ROLLBACK'));
        assert.ok(!calls.some(c => c.sql === 'COMMIT'));
    } finally {
        failAt = null;
        console.error = originalError;
    }
});
