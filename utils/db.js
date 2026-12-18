const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { hasInfinitePixels } = require('../lib/pixel-permissions');

const DB_PATH = path.join(__dirname, '..', 'database', 'place.db');

let db = null;
let databaseQueue = Promise.resolve();

async function withDatabaseLock(callback) {
    const previousOperation = databaseQueue;
    let releaseOperation;
    databaseQueue = new Promise((resolve) => {
        releaseOperation = resolve;
    });
    await previousOperation;

    try {
        return await callback();
    } finally {
        releaseOperation();
    }
}

// Initialize database connection
function initDB() {
    return new Promise((resolve, reject) => {
        // Ensure database directory exists
        const fs = require('fs');
        const dbDir = path.dirname(DB_PATH);
        if (!fs.existsSync(dbDir)) {
            fs.mkdirSync(dbDir, { recursive: true });
        }
        
        db = new sqlite3.Database(DB_PATH, (err) => {
            if (err) {
                console.error('Error opening database:', err);
                reject(err);
            } else {
                console.log('Connected to SQLite database');
                // Run initialization SQL
                const initSQL = fs.readFileSync(path.join(__dirname, '..', 'database', 'init.sql'), 'utf8');
                db.exec(initSQL, (err) => {
                    if (err) {
                        console.error('Error initializing database:', err);
                        reject(err);
                    } else {
                        resolve();
                    }
                });
            }
        });
    });
}

// Get database instance
function getDB() {
    if (!db) {
        throw new Error('Database not initialized. Call initDB() first.');
    }
    return db;
}

function queryUnlocked(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDB().all(sql, params, (err, rows) => {
            if (err) {
                reject(err);
            } else {
                resolve(rows);
            }
        });
    });
}

function query(sql, params = []) {
    return withDatabaseLock(() => queryUnlocked(sql, params));
}

function runUnlocked(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDB().run(sql, params, function(err) {
            if (err) {
                reject(err);
            } else {
                resolve({ lastID: this.lastID, changes: this.changes });
            }
        });
    });
}

// Run helper (for INSERT, UPDATE, DELETE)
function run(sql, params = []) {
    return withDatabaseLock(() => runUnlocked(sql, params));
}

// Get user by Formbar ID
async function getUserByFormbarId(formbarId) {
    const rows = await query('SELECT * FROM users WHERE formbar_id = ?', [formbarId]);
    return rows[0] || null;
}

// Create or update user
async function createOrUpdateUser(formbarId, displayName) {
    const existing = await getUserByFormbarId(formbarId);
    if (existing) {
        await run('UPDATE users SET display_name = ? WHERE formbar_id = ?', [displayName, formbarId]);
        return await getUserByFormbarId(formbarId);
    } else {
        await run('INSERT INTO users (formbar_id, display_name) VALUES (?, ?)', [formbarId, displayName]);
        return await getUserByFormbarId(formbarId);
    }
}

// Get user by ID
async function getUserById(userId) {
    const rows = await query('SELECT * FROM users WHERE id = ?', [userId]);
    return rows[0] || null;
}

// Update user pixel balance
async function updateUserBalance(userId, newBalance) {
    await run('UPDATE users SET pixel_balance = ? WHERE id = ?', [newBalance, userId]);
}

// Get canvas state (current state - latest pixel at each coordinate)
async function getCanvasState() {
    // Get the latest pixel for each coordinate
    const rows = await query(`
        SELECT c.x, c.y, c.color
        FROM canvas c
        INNER JOIN (
            SELECT x, y, MAX(placed_at) as max_time
            FROM canvas
            GROUP BY x, y
        ) latest ON c.x = latest.x AND c.y = latest.y AND c.placed_at = latest.max_time
        ORDER BY c.y, c.x
    `);
    return rows;
}

// Get all pixels for replay (ordered chronologically)
async function getAllPixelsForReplay() {
    const rows = await query('SELECT * FROM canvas ORDER BY placed_at ASC');
    return rows;
}

// Get canvas as 2D array (64 rows x 128 columns) for JSON export
async function getCanvasAs2D() {
    // Initialize 2D array with white background
    const canvas = Array(64).fill(null).map(() => Array(128).fill('#D3D3D3'));
    
    // Get the latest pixel for each coordinate
    const rows = await query(`
        SELECT c.x, c.y, c.color
        FROM canvas c
        INNER JOIN (
            SELECT x, y, MAX(placed_at) as max_time
            FROM canvas
            GROUP BY x, y
        ) latest ON c.x = latest.x AND c.y = latest.y AND c.placed_at = latest.max_time
    `);
    
    // Fill in the pixels
    for (const pixel of rows) {
        if (pixel.x >= 0 && pixel.x < 128 && pixel.y >= 0 && pixel.y < 64) {
            canvas[pixel.y][pixel.x] = pixel.color;
        }
    }
    
    return canvas;
}

// Place a pixel
async function placePixel(x, y, color, userId) {
    await run('INSERT INTO canvas (x, y, color, user_id) VALUES (?, ?, ?, ?)', [x, y, color, userId]);
}

async function clearCanvas() {
    await run('DELETE FROM canvas');
}

async function placePixelBatch(pixels, userId) {
    return withDatabaseLock(async () => {
        await runUnlocked('BEGIN IMMEDIATE');

        try {
            const users = await queryUnlocked(
                'SELECT pixel_balance, formbar_id FROM users WHERE id = ?',
                [userId]
            );
            const user = users[0];
            if (!user) {
                await runUnlocked('ROLLBACK');
                return { error: 'User not found' };
            }

            const currentPixels = await queryUnlocked(`
                SELECT c.x, c.y, c.color
                FROM canvas c
                INNER JOIN (
                    SELECT x, y, MAX(placed_at) AS max_time
                    FROM canvas
                    GROUP BY x, y
                ) latest ON c.x = latest.x AND c.y = latest.y AND c.placed_at = latest.max_time
            `);
            const colorsByCoordinate = new Map(
                currentPixels.map((pixel) => [`${pixel.x},${pixel.y}`, pixel.color])
            );
            const desiredPixels = new Map(
                pixels.map((pixel) => [`${pixel.x},${pixel.y}`, pixel])
            );
            const changedPixels = Array.from(desiredPixels.values()).filter((pixel) => {
                const currentColor = colorsByCoordinate.get(`${pixel.x},${pixel.y}`) || '#D3D3D3';
                return currentColor.toLowerCase() !== pixel.color.toLowerCase();
            });
            const userHasInfinitePixels = hasInfinitePixels(user);

            if (!userHasInfinitePixels && user.pixel_balance < changedPixels.length) {
                await runUnlocked('ROLLBACK');
                return { error: 'Too little pixels' };
            }

            for (const pixel of changedPixels) {
                await runUnlocked(
                    'INSERT INTO canvas (x, y, color, user_id) VALUES (?, ?, ?, ?)',
                    [pixel.x, pixel.y, pixel.color, userId]
                );
            }

            const newBalance = userHasInfinitePixels
                ? user.pixel_balance
                : user.pixel_balance - changedPixels.length;
            if (!userHasInfinitePixels && changedPixels.length > 0) {
                await runUnlocked('UPDATE users SET pixel_balance = ? WHERE id = ?', [newBalance, userId]);
            }

            await runUnlocked('COMMIT');
            return {
                pixels: changedPixels,
                balance: userHasInfinitePixels ? '∞' : newBalance
            };
        } catch (error) {
            await runUnlocked('ROLLBACK');
            throw error;
        }
    });
}

// Get the latest color at a specific coordinate (or null if none)
async function getPixelColorAt(x, y) {
    const rows = await query(
        `
        SELECT color
        FROM canvas
        WHERE x = ? AND y = ?
        ORDER BY placed_at DESC
        LIMIT 1
        `,
        [x, y]
    );
    return rows[0] ? rows[0].color : null;
}

// Create transaction record
async function createTransaction(userId, packSize, pixelsPurchased, digipogsSpent, discountPercent) {
    await run(
        'INSERT INTO transactions (user_id, pack_size, pixels_purchased, digipogs_spent, discount_percent) VALUES (?, ?, ?, ?, ?)',
        [userId, packSize, pixelsPurchased, digipogsSpent, discountPercent]
    );
}

// Close database connection
function closeDB() {
    if (db) {
        db.close((err) => {
            if (err) {
                console.error('Error closing database:', err);
            } else {
                console.log('Database connection closed');
            }
        });
    }
}

module.exports = {
    initDB,
    getDB,
    query,
    run,
    getUserByFormbarId,
    createOrUpdateUser,
    getUserById,
    updateUserBalance,
    getCanvasState,
    getAllPixelsForReplay,
    getCanvasAs2D,
    placePixel,
    clearCanvas,
    placePixelBatch,
    getPixelColorAt,
    createTransaction,
    closeDB
};
