# FormPlace

FormPlace is a collaborative pixel canvas app inspired by r/place, using Formbar OAuth for authentication and Digipogs for in-app pixel purchases.

## Features

- Real-time collaborative canvas updates with Socket.io
- Formbar OAuth login/session support
- Pixel economy with balance tracking and Digipogs purchase flow
- Canvas replay page
- JSON canvas export endpoints:
  - raw 2D canvas (`/api/canvas/full`)
  - compressed payload (`/api/canvas/compressed`)
  - decompression helper script (`/api/canvas/decompress`)
  - PNG image export (`/api/canvas/png`)

## Tech Stack

- Node.js + Express
- Socket.io
- SQLite (`sqlite3`)
- EJS templates
- `express-session` + `connect-sqlite3`

## Requirements

- Node.js 18+ recommended
- npm

## Installation

1. Clone the repository.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Create a `site.env` or `.env` file in the project root:

   ```env
   PORT=3000
   THIS_URL=http://localhost:3000
   FORMBAR_CLIENT_URL=https://formbeta.yorktechapps.com
   FORMBAR_API_URL=https://formbarapi.yorktechapps.com
   SESSION_SECRET=replace-with-a-strong-secret
   APP_POOL_ID=33
   API_RATE_LIMIT_WINDOW_MS=60000
   API_RATE_LIMIT_MAX=120
   ```

4. Start the app:

   ```bash
   npm start
   ```

5. Open `http://localhost:3000`.

`site.env` is loaded before `.env`; environment variables already set by the
host take precedence over both files. For other users to complete login, set
`THIS_URL` to the app's reachable base URL (not `localhost`), without a
`/login` suffix. For example, on a shared local network use the server's
reachable LAN address.

## Environment Variables

- `PORT`: HTTP server port (default `3000`)
- `THIS_URL`: Public base URL of this app (used for OAuth callback URLs)
- `FORMBAR_CLIENT_URL`: Formbar RC client host (login / OAuth). Local Formbar.js: `http://localhost:5173`
- `FORMBAR_API_URL`: Formbar RC API host (token verification + Socket.IO). Local Formbar.js: `http://localhost:420`
- `SESSION_SECRET`: Session signing secret
- `APP_POOL_ID`: Formbar pool ID that receives purchase payments (default `33`; accepts `0` or any non-negative safe integer)
- `API_RATE_LIMIT_WINDOW_MS`: Rate-limit window size for `/api/*` routes in milliseconds (default `60000`)
- `API_RATE_LIMIT_MAX`: Max `/api/*` requests allowed per IP during each window (default `120`)

## App Routes

- `GET /`: Main canvas page (authenticated)
- `GET /login`: OAuth login redirect/callback
- `GET /logout`: Ends session
- `GET /replay`: Pixel replay page (public)

## Canvas API Documentation

All canvas API routes are currently public (no auth required).

All `/api/*` routes are rate limited per IP. When the limit is exceeded, the API returns HTTP `429`.

### `GET /api/canvas/full`

Returns the full canvas as a 2D color array.

#### Response

```json
{
  "width": 128,
  "height": 64,
  "data": [
    ["#FFFFFF", "#FFFFFF", "..."],
    ["#FFFFFF", "#FF0000", "..."]
  ]
}
```

### `GET /api/canvas/compressed`

Returns a compressed canvas payload using:

- **Palette aliases**: each unique color appears once in `palette`
- **Run-length encoding (RLE)**: `runs` stores repeated adjacent pixels as `[count, alias]`

Pixels are flattened row-by-row (left to right, top to bottom) before compression.

#### Response

```json
{
  "width": 128,
  "height": 64,
  "encoding": "palette-rle-v1",
  "palette": ["#FFFFFF", "#FF0000", "#000000"],
  "runs": [[1200, 0], [1, 1], [31, 0], [14, 2]],
  "pixelCount": 8192
}
```

#### Field Definitions

- `width`: Canvas width in pixels
- `height`: Canvas height in pixels
- `encoding`: Compression scheme identifier
- `palette`: Array of unique color strings
- `runs`: Array of `[count, alias]` tuples
  - `count`: Number of repeated pixels
  - `alias`: Index into `palette`
- `pixelCount`: Total decoded pixels (should equal `width * height`)

### `GET /api/canvas/decompress`

Returns a raw JavaScript helper script that can decode `/api/canvas/compressed` payloads.

The script exports:

- `decompressCanvasToFlat(payload)` -> `string[]`
- `decompressCanvas2D(payload)` -> `string[][]`

In browsers, these are available on `window.CanvasCompression`.
In Node/CommonJS, they are available via `module.exports`.

### `GET /api/canvas/png`

Returns the current canvas as a PNG image (`image/png`).

#### Query Parameters

- `scale` (optional): integer zoom multiplier from `1` to `32`
  - Default: `1`
  - Final output size: `(128 * scale) x (64 * scale)`

If `scale` is invalid, the endpoint returns `400` with a JSON error response.

#### Example

```bash
curl "http://localhost:3000/api/canvas/png" --output canvas.png
```

```bash
curl "http://localhost:3000/api/canvas/png?scale=8" --output canvas@8x.png
```

## Tutorial: Consume Compressed Canvas Data

### Browser Example

```html
<script src="http://localhost:3000/api/canvas/decompress"></script>
<script>
  async function loadCanvas() {
    const response = await fetch('http://localhost:3000/api/canvas/compressed');
    const compressed = await response.json();
    const rows = window.CanvasCompression.decompressCanvas2D(compressed);
    console.log('Rows:', rows.length, 'Columns:', rows[0].length);
  }

  loadCanvas();
</script>
```

### Node Example

```js
const { decompressCanvas2D } = require('./public/js/canvas-decompress');

async function loadCanvas() {
  const response = await fetch('http://localhost:3000/api/canvas/compressed');
  const compressed = await response.json();
  const rows = decompressCanvas2D(compressed);
  console.log(rows.length, rows[0].length);
}

loadCanvas();
```

### Render to a `<canvas>` in Browser

```js
async function paintToCanvas(canvasEl) {
  const [compressedRes, helperRes] = await Promise.all([
    fetch('/api/canvas/compressed'),
    fetch('/api/canvas/decompress')
  ]);

  // If the helper wasn't loaded by script tag, inject it dynamically.
  if (!window.CanvasCompression) {
    const helperSource = await helperRes.text();
    // eslint-disable-next-line no-eval
    eval(helperSource);
  }

  const payload = await compressedRes.json();
  const rows = window.CanvasCompression.decompressCanvas2D(payload);

  const ctx = canvasEl.getContext('2d');
  canvasEl.width = payload.width;
  canvasEl.height = payload.height;

  for (let y = 0; y < payload.height; y += 1) {
    for (let x = 0; x < payload.width; x += 1) {
      ctx.fillStyle = rows[y][x];
      ctx.fillRect(x, y, 1, 1);
    }
  }
}
```

## Socket.io API

The front-end and server exchange these main events:

- Client -> Server:
  - `placePixel`: `{ x, y, color }`
  - `purchasePixels`: `{ packSize, pin }`
  - `getBalance`: no payload
- Server -> Client:
  - `canvasState`: `[{ x, y, color }, ...]`
  - `canvasUpdate`: `{ x, y, color }`
  - `balanceUpdate`: `number`
  - `purchaseSuccess`: `{ packSize, newBalance }`
  - `purchaseError`: `{ message }`
  - `error`: `{ message }`

## Development Notes

- Canvas dimensions are fixed at `128x64`.
- Default background color is white (`#000000`).
- SQLite database is created at `database/place.db`.
- Session storage uses `sessions.db` in project root.

## Troubleshooting

- **OAuth redirect loops**: verify `THIS_URL` matches how you access the app (exact public base, no `/login`). Failed token checks return a 401 page instead of redirecting back to Formbar.
- **Formbar purchase errors**: verify `FORMBAR_API_URL`, that `APP_POOL_ID` identifies an available Formbar pool, and that your Formbar account has a valid 4-6 digit PIN. Purchases use the OAuth Bearer token from the current login session.
- **Session issues**: set a strong `SESSION_SECRET` and restart server after updating env.

## License

ISC
