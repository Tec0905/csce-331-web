'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const handlers = {};
const sentRequests = [];
let nextResponse = null;
let nextError = null;

const menu = {
    items: [
        {
            id: 1,
            name: 'Classic Pearl Milk Tea',
            category: 'Milk Tea',
            price: 5.8,
            popular: true,
            ingredients: ['Black Tea', 'Tapioca Pearls'],
            includedToppingIds: [25]
        },
        {
            id: 13,
            name: 'Mango Green Tea',
            category: 'Fruit Tea',
            price: 5.8,
            popular: false,
            ingredients: ['Jasmine Green Tea', 'Mango Syrup'],
            includedToppingIds: []
        }
    ],
    toppings: [
        { id: 25, name: 'Tapioca Pearls', price: 0.75 },
        { id: 28, name: 'Lychee Jelly', price: 0.75 }
    ],
    sizes: [
        { id: 'M', label: 'Medium', detail: '16 oz', upcharge: 0 },
        { id: 'L', label: 'Large', detail: '24 oz', upcharge: 0.75 }
    ],
    sugarLevels: ['0%', '25%', '50%', '75%', '100%'].map(id => ({ id, label: id })),
    iceLevels: [
        { id: 'none', label: 'No ice' },
        { id: 'less', label: 'Less ice' },
        { id: 'regular', label: 'Regular ice' }
    ],
    defaultChoices: { size: 'M', sugar: '100%', ice: 'regular' },
    taxRate: 0.0825
};

class APIError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

class FakeAnthropic {
    constructor() {
        this.beta = {
            messages: {
                async create(request) {
                    sentRequests.push(request);

                    if (nextError) {
                        throw nextError;
                    }

                    return nextResponse;
                }
            }
        };
    }
}

FakeAnthropic.APIError = APIError;
FakeAnthropic.AuthenticationError = class extends APIError {};
FakeAnthropic.RateLimitError = class extends APIError {};

const originalLoad = Module._load;

Module._load = function (request, parent) {
    const fromChat = parent?.filename.endsWith(path.join('routes', 'chat.js'));

    if (request === 'express') {
        return {
            Router() {
                return {
                    post(url, fn) {
                        handlers['POST ' + url] = fn;
                    }
                };
            }
        };
    }

    if (fromChat && request === '@anthropic-ai/sdk') return FakeAnthropic;
    if (fromChat && request === '../db') return {};
    if (fromChat && request === './kiosk') return { getKioskMenu: async () => menu };

    return originalLoad.apply(this, arguments);
};

try {
    require('../routes/chat');
} finally {
    Module._load = originalLoad;
}

let ipCounter = 0;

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

// Each request gets its own address so the rate limit only applies where tested.
function makeRequest(body, ip = 'test-' + ipCounter++) {
    return {
        ip,
        body: {
            messages: [{ role: 'user', content: 'Something fruity?' }],
            language: 'en',
            cart: [],
            ...body
        }
    };
}

function claudeAnswers(answer, extra = {}) {
    return {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(answer) }],
        ...extra
    };
}

async function send(body, ip) {
    const res = fakeRes();
    await handlers['POST /'](makeRequest(body, ip), res);
    return res;
}

test.beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    sentRequests.length = 0;
    nextError = null;
    nextResponse = claudeAnswers({ reply: 'Try a fruit tea!', suggestions: [] });
});

test('rejects conversations the kiosk should never send', async () => {
    const bad = [
        { messages: [] },
        { messages: 'hi' },
        { messages: [{ role: 'assistant', content: 'Hi' }] },
        { messages: [{ role: 'user', content: '   ' }] },
        { messages: [{ role: 'user', content: 'x'.repeat(501) }] },
        { messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }] },
        { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] },
        { messages: Array.from({ length: 21 }, (_, i) => ({
            role: i % 2 === 0 ? 'user' : 'assistant', content: 'hi'
        })) }
    ];

    for (const body of bad) {
        const res = await send(body);
        assert.equal(res.code, 400, JSON.stringify(body).slice(0, 80));
    }

    assert.equal(sentRequests.length, 0);
});

test('answers 503 without calling Claude when no API key is set', async () => {
    delete process.env.ANTHROPIC_API_KEY;

    const res = await send({});

    assert.equal(res.code, 503);
    assert.equal(sentRequests.length, 0);
});

test('sends the menu, language, and cart to Claude with fallbacks on', async () => {
    await send({ language: 'es', cart: ['1 × Mango Green Tea (Medium)'] });

    const request = sentRequests[0];
    assert.equal(request.model, 'claude-opus-5-5');
    assert.equal(request.fallbacks, 'default');
    assert.deepEqual(request.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(request.output_config.effort, 'low');
    assert.equal(request.output_config.format.type, 'json_schema');
    assert.match(request.system[0].text, /id 1: Classic Pearl Milk Tea/);
    assert.deepEqual(request.system[0].cache_control, { type: 'ephemeral' });
    assert.match(request.system[1].text, /Spanish/);
    assert.match(request.system[1].text, /Mango Green Tea \(Medium\)/);
});

test('turns valid suggestions into priced cards and drops invalid ones', async () => {
    nextResponse = claudeAnswers({
        reply: 'Here are some ideas.',
        suggestions: [
            // Pearls are already in this drink, so only the lychee jelly is extra.
            { menuItemId: 1, size: 'L', sugar: '50%', ice: 'less', toppingIds: [25, 28, 28] },
            { menuItemId: 999, size: 'M', sugar: '50%', ice: 'less', toppingIds: [] },
            { menuItemId: 13, size: 'XL', sugar: '50%', ice: 'less', toppingIds: [] },
            { menuItemId: 13, size: 'M', sugar: '0%', ice: 'none', toppingIds: [77] }
        ]
    });

    const res = await send({});

    assert.equal(res.code, 200);
    assert.equal(res.response.reply, 'Here are some ideas.');
    assert.deepEqual(res.response.suggestions, [
        {
            menuItemId: 1,
            name: 'Classic Pearl Milk Tea',
            size: 'L',
            sugar: '50%',
            ice: 'less',
            toppingIds: [28],
            description: 'Large · 50% sugar · Less ice · + Lychee Jelly',
            price: 7.3
        },
        {
            menuItemId: 13,
            name: 'Mango Green Tea',
            size: 'M',
            sugar: '0%',
            ice: 'none',
            toppingIds: [],
            description: 'Medium · 0% sugar · No ice',
            price: 5.8
        }
    ]);
});

test('shows at most three suggestions', async () => {
    const suggestion = { menuItemId: 13, size: 'M', sugar: '50%', ice: 'less', toppingIds: [] };
    nextResponse = claudeAnswers({ reply: 'Lots!', suggestions: Array(5).fill(suggestion) });

    const res = await send({});

    assert.equal(res.response.suggestions.length, 3);
});

test('uses the fallback model answer after a switch point', async () => {
    nextResponse = {
        stop_reason: 'end_turn',
        content: [
            { type: 'text', text: '{"reply": "partial' },
            { type: 'fallback', from: { model: 'a' }, to: { model: 'b' } },
            { type: 'text', text: JSON.stringify({ reply: 'From the fallback.', suggestions: [] }) }
        ]
    };

    const res = await send({});

    assert.equal(res.response.reply, 'From the fallback.');
});

test('a refusal or unreadable answer gets a polite reply in the right language', async () => {
    nextResponse = { stop_reason: 'refusal', content: [] };
    const refused = await send({ language: 'es' });
    assert.equal(refused.code, 200);
    assert.match(refused.response.reply, /Lo siento/);
    assert.deepEqual(refused.response.suggestions, []);

    nextResponse = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] };
    const unreadable = await send({});
    assert.equal(unreadable.code, 200);
    assert.match(unreadable.response.reply, /Sorry/);
});

test('an Anthropic API failure answers 503', async () => {
    nextError = new FakeAnthropic.APIError(500, 'Overloaded');

    const res = await send({});

    assert.equal(res.code, 503);
});

test('limits how many messages one kiosk can send', async () => {
    for (let i = 0; i < 20; i++) {
        const res = await send({}, 'busy-kiosk');
        assert.equal(res.code, 200);
    }

    const blocked = await send({}, 'busy-kiosk');

    assert.equal(blocked.code, 429);
    assert.equal(sentRequests.length, 20);
});
