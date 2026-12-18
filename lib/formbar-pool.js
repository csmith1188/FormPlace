const DEFAULT_FORMBAR_POOL_ID = 33;

function parseFormbarPoolId(value) {
    const normalized = value == null ? '' : String(value).trim();
    if (!normalized) {
        return DEFAULT_FORMBAR_POOL_ID;
    }

    if (!/^\d+$/.test(normalized)) {
        return null;
    }

    const poolId = Number(normalized);
    return Number.isSafeInteger(poolId) ? poolId : null;
}

module.exports = {
    DEFAULT_FORMBAR_POOL_ID,
    parseFormbarPoolId
};
