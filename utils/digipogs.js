// Pricing table (base rate: 1 Digipog per pixel + tier discounts)
const PRICING = {
    10: { pricePerPixel: 1.0, totalPrice: 10, discount: 0 },
    25: { pricePerPixel: 0.92, totalPrice: 23, discount: 8 },
    50: { pricePerPixel: 0.86, totalPrice: 43, discount: 14 },
    100: { pricePerPixel: 0.8, totalPrice: 80, discount: 20 }
};

/**
 * Calculate price for a pixel pack
 * @param {number} packSize - Size of the pack (10, 25, 50, or 100)
 * @returns {Object} Price information or null if invalid pack size
 */
function calculatePrice(packSize) {
    if (!PRICING[packSize]) {
        return null;
    }
    return PRICING[packSize];
}

function formatErrorValue(value) {
    if (typeof value === 'string') {
        return value;
    }
    if (value == null) {
        return '';
    }
    if (Array.isArray(value)) {
        return value.map(formatErrorValue).filter(Boolean).join('; ');
    }
    if (typeof value === 'object') {
        for (const key of ['message', 'error', 'detail', 'details', 'errors', 'reason']) {
            if (value[key] !== undefined) {
                const formatted = formatErrorValue(value[key]);
                if (formatted) return formatted;
            }
        }
        const entries = Object.entries(value)
            .map(([key, item]) => {
                const formatted = formatErrorValue(item);
                return formatted ? `${key}: ${formatted}` : '';
            })
            .filter(Boolean);
        return entries.length ? entries.join('; ') : JSON.stringify(value);
    }
    return String(value);
}

/**
 * Purchase pixels using a one-way Formbar exchange
 * @param {string} formbarApiBase - Formbar API base including /api/v1
 * @param {string} accessToken - Formbar user's OAuth access token
 * @param {number} fromUserId - User's Formbar ID (sender)
 * @param {number} toAccountId - Application user or pool ID (receiver)
 * @param {'user'|'pool'} toAccountType - Receiver type
 * @param {number} packSize - Size of pack to purchase
 * @param {string} pin - User's PIN
 * @param {number} amount - Amount of digipogs to transfer
 * @returns {Promise<Object>} Result of the purchase
 */
async function purchasePixels(formbarApiBase, accessToken, fromUserId, toAccountId, toAccountType, packSize, pin, amount) {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
        throw new Error('Formbar login expired. Please sign in again.');
    }

    if (!/^\d{4,6}$/.test(String(pin))) {
        throw new Error('Invalid PIN');
    }

    const response = await fetch(`${formbarApiBase}/exchanges`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
        },
        body: JSON.stringify({
            from: {
                id: Number(fromUserId),
                type: 'user',
                offer: { '0': amount },
                pin: String(pin)
            },
            to: {
                id: Number(toAccountId),
                type: toAccountType,
                request: {}
            },
            reason: `Purchase ${packSize} pixels`
        }),
        signal: AbortSignal.timeout(10000)
    });

    let payload;
    try {
        payload = await response.json();
    } catch {
        throw new Error(`Formbar exchange failed (HTTP ${response.status})`);
    }

    if (response.status === 201) {
        throw new Error(
            formatErrorValue(payload?.message) ||
            formatErrorValue(payload?.error) ||
            'Formbar exchange is pending approval; pixels were not credited.'
        );
    }

    if (!response.ok || !payload?.success) {
        throw new Error(
            formatErrorValue(payload?.message) ||
            formatErrorValue(payload?.error) ||
            `Formbar exchange failed (HTTP ${response.status})`
        );
    }

    return {
        success: true,
        exchangeId: payload.data?.exchangeId,
        packSize,
        pixelsPurchased: packSize,
        digipogsSpent: amount,
        discountPercent: PRICING[packSize].discount,
        message: payload.message
    };
}

module.exports = {
    calculatePrice,
    purchasePixels,
    PRICING
};
