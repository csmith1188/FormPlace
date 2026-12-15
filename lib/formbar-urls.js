// Formbar RC URL helpers (client host for login, API host for REST + sockets)
function stripTrailingSlash(value) {
    return String(value || '').replace(/\/+$/, '');
}

function stripOauthSuffix(value) {
    return stripTrailingSlash(value).replace(/\/oauth$/i, '');
}

function getFormbarClientUrl() {
    const raw =
        process.env.FORMBAR_CLIENT_URL ||
        process.env.AUTH_URL ||
        'https://formbeta.yorktechapps.com';
    return stripOauthSuffix(raw) || 'https://formbeta.yorktechapps.com';
}

function getFormbarApiUrl() {
    const raw = process.env.FORMBAR_API_URL || '';
    if (raw) return stripTrailingSlash(raw);

    // Legacy single-host: AUTH_URL used for both OAuth and API
    const legacy = process.env.AUTH_URL;
    if (legacy) {
        const base = stripOauthSuffix(legacy);
        if (base && !/formbeta\.yorktechapps\.com$/i.test(base)) return base;
    }
    return 'https://formbarapi.yorktechapps.com';
}

/** REST base including /api/v1 (no trailing slash) */
function getFormbarApiBase() {
    const apiUrl = getFormbarApiUrl();
    if (!apiUrl) return null;
    if (/\/api\/v1$/i.test(apiUrl)) return apiUrl;
    if (/\/api$/i.test(apiUrl)) return `${apiUrl}/v1`;
    return `${apiUrl}/api/v1`;
}

module.exports = {
    stripTrailingSlash,
    getFormbarClientUrl,
    getFormbarApiUrl,
    getFormbarApiBase
};
