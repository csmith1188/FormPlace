const assert = require('node:assert/strict');
const { test } = require('node:test');
const { hasInfinitePixels, canClearCanvas } = require('../lib/pixel-permissions');

test('Formbar IDs 98 and 130 have infinite pixels', () => {
    assert.equal(hasInfinitePixels({ formbar_id: 98 }), true);
    assert.equal(hasInfinitePixels({ formbar_id: 130 }), true);
    assert.equal(hasInfinitePixels({ formbar_id: 129 }), false);
});

test('only Formbar ID 98 can clear the canvas', () => {
    assert.equal(canClearCanvas({ formbar_id: 98 }), true);
    assert.equal(canClearCanvas({ formbar_id: 130 }), false);
});