const express = require('express');
const jwt = require('jsonwebtoken');
const { createOrUpdateUser } = require('../utils/db');
const { stripTrailingSlash, getFormbarClientUrl, getFormbarApiBase } = require('../lib/formbar-urls');

const router = express.Router();

// Formbar RC: login/OAuth lives on the CLIENT host, REST lives on the API host
const FORMBAR_CLIENT_URL = getFormbarClientUrl();
const FORMBAR_API_BASE = getFormbarApiBase(); // includes /api/v1
const THIS_URL = stripTrailingSlash(
    (process.env.THIS_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/login\/?$/i, '')
);

// Helper function to append path to THIS_URL, handling trailing slashes
function appendPath(baseUrl, path) {
    const cleanBase = baseUrl.replace(/\/+$/, ''); // Remove trailing slashes
    const cleanPath = path.replace(/^\/+/, ''); // Remove leading slashes
    return `${cleanBase}/${cleanPath}`;
}

/**
 * Build the Formbar client OAuth URL that sends the user back to /login on this app
 */
function buildOAuthUrl(extraParams = {}) {
    const url = new URL('/oauth', FORMBAR_CLIENT_URL);
    for (const [key, value] of Object.entries(extraParams)) {
        if (value) url.searchParams.set(key, value);
    }
    url.searchParams.set('redirectURL', appendPath(THIS_URL, '/login'));
    return url.toString();
}

/**
 * Middleware to check if user is authenticated
 */
function isAuthenticated(req, res, next) {
    if (!req.session.user) {
        return res.redirect('/login');
    }

    // Expiry is read from the JWT payload at login time (decode is used for exp only,
    // never as proof of identity - identity is verified against the Formbar API).
    const exp = req.session.tokenExp;
    const currentTime = Math.floor(Date.now() / 1000);
    if (exp && exp < currentTime) {
        // Token expired, send back through Formbar (with refresh token if we have one)
        return res.redirect(buildOAuthUrl({ refreshToken: req.session.refreshToken }));
    }

    next();
}

/**
 * Login route - handles OAuth callback or redirects to Formbar
 */
router.get('/login', async (req, res) => {
    // No token: either already logged in, or start the OAuth flow
    if (!req.query.token) {
        if (req.session.user && req.session.formbarId) {
            return res.redirect('/');
        }
        return res.redirect(buildOAuthUrl());
    }

    const formbarToken = String(req.query.token);

    try {
        // Verify the token with the Formbar API. Bearer ONLY - never send this JWT as the `api` header.
        const meResponse = await fetch(`${FORMBAR_API_BASE}/user/me`, {
            headers: {
                Authorization: `Bearer ${formbarToken}`,
                Accept: 'application/json'
            }
        });

        if (!meResponse.ok) {
            req.session.destroy(() => {});
            // Do NOT redirect back to Formbar OAuth here - that causes an infinite loop.
            return res.status(401).send('Invalid or expired Formbar login token.');
        }

        const mePayload = await meResponse.json();
        const me = mePayload && mePayload.data;
        const displayName = me && (me.displayName || me.username || me.name);
        if (!mePayload || !mePayload.success || !me || !me.id || !displayName) {
            req.session.destroy(() => {});
            return res.status(401).send('Unable to verify Formbar user.');
        }

        // Create or update user in database using Formbar user ID
        const userRecord = await createOrUpdateUser(Number(me.id), displayName);

        // Decode only to read expiry / refresh token (identity already verified above)
        const decoded = jwt.decode(formbarToken) || {};

        // Store token and user info in session
        req.session.formbarToken = formbarToken;
        req.session.token = me;
        req.session.tokenExp = decoded.exp || null;
        req.session.refreshToken = decoded.refreshToken || null;
        req.session.user = displayName;
        // Use local DB user id for app logic
        req.session.userId = userRecord.id;
        // Keep Formbar user id separately for external transfers
        req.session.formbarId = userRecord.formbar_id;

        // Redirect to home page once the session is saved
        return req.session.save(() => res.redirect('/'));
    } catch (error) {
        console.error('Formbar login error:', error);
        req.session.destroy(() => {});
        return res.status(500).send('Unable to complete Formbar login.');
    }
});

/**
 * Logout route
 */
router.get('/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error('Logout error:', err);
        }
        res.redirect('/login');
    });
});

module.exports = { router, isAuthenticated };
