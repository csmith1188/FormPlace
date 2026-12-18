const assert = require('node:assert/strict');
const { test } = require('node:test');
const { calculatePrice, purchasePixels } = require('../utils/digipogs');
const { DEFAULT_FORMBAR_POOL_ID, parseFormbarPoolId } = require('../lib/formbar-pool');

async function withMockFetch(mockFetch, callback) {
    const originalFetch = global.fetch;
    global.fetch = mockFetch;
    try {
        await callback();
    } finally {
        global.fetch = originalFetch;
    }
}

test('purchase uses the Formbar Bearer token and preserves PIN zeros', async () => {
    const configuredPoolId = parseFormbarPoolId('42');
    await withMockFetch(async (url, options) => {
        assert.equal(url, 'https://formbar.example/api/v1/exchanges');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers.Authorization, 'Bearer user-token');
        assert.equal(options.headers.API, undefined);
        assert.equal(options.headers['Content-Type'], 'application/json');
        assert.deepEqual(JSON.parse(options.body), {
            from: {
                id: 12,
                type: 'user',
                offer: { '0': 23 },
                pin: '0012'
            },
            to: {
                id: configuredPoolId,
                type: 'pool',
                request: {}
            },
            reason: 'Purchase 25 pixels'
        });
        return {
            ok: true,
            status: 200,
            json: async () => ({ success: true, data: { exchangeId: 'exchange-1' } })
        };
    }, async () => {
        const result = await purchasePixels(
            'https://formbar.example/api/v1',
            'user-token',
            12,
            configuredPoolId,
            'pool',
            25,
            '0012',
            23
        );

        assert.equal(result.exchangeId, 'exchange-1');
        assert.equal(result.digipogsSpent, 23);
        assert.equal(result.pixelsPurchased, 25);
    });
});

test('purchase rejects a missing Formbar token without contacting Formbar', async () => {
    let fetchCalled = false;
    await withMockFetch(async () => {
        fetchCalled = true;
    }, async () => {
        await assert.rejects(
            purchasePixels('https://formbar.example/api/v1', '', 12, 33, 'pool', 10, '1234', 10),
            { message: 'Formbar login expired. Please sign in again.' }
        );
    });
    assert.equal(fetchCalled, false);
});

test('pool ID configuration defaults to 33 and accepts valid pool IDs', () => {
    assert.equal(DEFAULT_FORMBAR_POOL_ID, 33);
    assert.equal(parseFormbarPoolId(undefined), 33);
    assert.equal(parseFormbarPoolId(''), 33);
    assert.equal(parseFormbarPoolId('42'), 42);
    assert.equal(parseFormbarPoolId('0'), 0);
    assert.equal(parseFormbarPoolId('1.5'), null);
    assert.equal(parseFormbarPoolId('42abc'), null);
    assert.equal(parseFormbarPoolId('9007199254740992'), null);
});

test('fractional tier prices are rounded to whole Digipogs', () => {
    assert.equal(calculatePrice(25).totalPrice, 23);
    assert.equal(calculatePrice(25).discount, 8);
    assert.equal(calculatePrice(50).totalPrice, 43);
    assert.equal(calculatePrice(50).discount, 14);
    assert.equal(calculatePrice(100).totalPrice, 80);
});

test('invalid PIN is rejected without contacting Formbar', async () => {
    let fetchCalled = false;
    await withMockFetch(async () => {
        fetchCalled = true;
    }, async () => {
        await assert.rejects(
            purchasePixels('https://formbar.example/api/v1', 'user-token', 12, 34, 'user', 10, '12', 10),
            { message: 'Invalid PIN' }
        );
    });
    assert.equal(fetchCalled, false);
});

test('Formbar rejection is surfaced and pending exchanges do not count as purchases', async () => {
    await withMockFetch(async () => ({
        ok: false,
        status: 401,
        json: async () => ({ error: 'Invalid PIN' })
    }), async () => {
        await assert.rejects(
            purchasePixels('https://formbar.example/api/v1', 'user-token', 12, 34, 'user', 10, '1234', 10),
            { message: 'Invalid PIN' }
        );
    });

    await withMockFetch(async () => ({
        ok: true,
        status: 201,
        json: async () => ({ success: true, data: { exchangeId: 'exchange-2' } })
    }), async () => {
        await assert.rejects(
            purchasePixels('https://formbar.example/api/v1', 'user-token', 12, 34, 'user', 10, '1234', 10),
            { message: 'Formbar exchange is pending approval; pixels were not credited.' }
        );
    });
});

test('structured Formbar errors are shown as readable messages', async () => {
    await withMockFetch(async () => ({
        ok: false,
        status: 400,
        json: async () => ({
            success: false,
            message: { pin: ['The PIN is incorrect'] }
        })
    }), async () => {
        await assert.rejects(
            purchasePixels('https://formbar.example/api/v1', 'user-token', 12, 33, 'pool', 10, '1234', 10),
            { message: 'pin: The PIN is incorrect' }
        );
    });

    await withMockFetch(async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: { code: 'POOL_UNAVAILABLE' } })
    }), async () => {
        await assert.rejects(
            purchasePixels('https://formbar.example/api/v1', 'user-token', 12, 33, 'pool', 10, '1234', 10),
            { message: 'code: POOL_UNAVAILABLE' }
        );
    });
});
