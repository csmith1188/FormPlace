// Initialize Socket.io connection
const socket = io();

// Canvas setup
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const colorPicker = document.getElementById('colorPicker');
const colorDropperBtn = document.getElementById('colorDropper');
const toolStatus = document.getElementById('toolStatus');
const toolButtons = document.querySelectorAll('.drawing-tool');
const clearCanvasBtn = document.getElementById('clearCanvasBtn');
const canvasZoom = document.getElementById('canvasZoom');
const zoomDisplay = document.getElementById('zoomDisplay');
const zoomOutBtn = document.getElementById('zoomOut');
const zoomInBtn = document.getElementById('zoomIn');
const zoomResetBtn = document.getElementById('zoomReset');
let selectedColor = '#FFFFFF';
let currentCanvas = {};
let dropperMode = false;
let selectedTool = 'pixel';
let lineStart = null;
const balanceElement = document.getElementById('pixelBalance');
let pixelBalance = balanceElement?.textContent.trim() === '∞'
    ? Infinity
    : Number(balanceElement?.textContent.trim() || 0);

function setToolStatus(message, isError = false) {
    if (!toolStatus) return;
    toolStatus.textContent = message;
    toolStatus.classList.toggle('error', isError);
}

function setSelectedTool(tool) {
    selectedTool = tool;
    lineStart = null;
    toolButtons.forEach((button) => {
        const isActive = button.dataset.tool === tool;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
    });
    setDropperMode(false);
    setToolStatus(`${tool[0].toUpperCase()}${tool.slice(1)} tool selected`);
}

function setDropperMode(enabled) {
    dropperMode = enabled;

    if (!colorDropperBtn) {
        return;
    }

    colorDropperBtn.classList.toggle('active', enabled);
    colorDropperBtn.textContent = enabled ? 'Dropper (On)' : 'Dropper';
    canvas.style.cursor = enabled ? 'copy' : 'crosshair';
}

// Base display scale keeps the canvas readable at its default zoom.
const SCALE = 5;
canvas.style.imageRendering = 'pixelated';
let zoomLevel = 1;

function updateCanvasZoom() {
    const displayScale = SCALE * zoomLevel;
    canvas.style.width = `${canvas.width * displayScale}px`;
    canvas.style.height = `${canvas.height * displayScale}px`;
    canvasZoom.value = zoomLevel;
    zoomDisplay.value = `${Math.round(zoomLevel * 100)}%`;
}

canvasZoom.addEventListener('input', () => {
    zoomLevel = Number(canvasZoom.value);
    updateCanvasZoom();
});

zoomOutBtn.addEventListener('click', () => {
    canvasZoom.stepDown();
    zoomLevel = Number(canvasZoom.value);
    updateCanvasZoom();
});

zoomInBtn.addEventListener('click', () => {
    canvasZoom.stepUp();
    zoomLevel = Number(canvasZoom.value);
    updateCanvasZoom();
});

zoomResetBtn.addEventListener('click', () => {
    zoomLevel = 1;
    updateCanvasZoom();
});

updateCanvasZoom();

// Initialize canvas with light grey background
function initCanvas() {
    // Create a light grey canvas
    for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 128; x++) {
            currentCanvas[`${x},${y}`] = '#D3D3D3';
        }
    }
    drawCanvas();
}

// Draw the canvas
function drawCanvas() {
    // Clear canvas
    ctx.fillStyle = '#D3D3D3';
    ctx.fillRect(0, 0, 128, 64);

    // Draw all pixels
    for (const [key, color] of Object.entries(currentCanvas)) {
        const [x, y] = key.split(',').map(Number);
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
    }
}

// Load initial canvas state
if (typeof canvasState !== 'undefined') {
    canvasState.forEach(pixel => {
        currentCanvas[`${pixel.x},${pixel.y}`] = pixel.color;
    });
    drawCanvas();
} else {
    initCanvas();
}

// Color picker change
colorPicker.addEventListener('change', (e) => {
    selectedColor = e.target.value;
});

// Dropper button toggle
if (colorDropperBtn) {
    colorDropperBtn.addEventListener('click', () => {
        setDropperMode(!dropperMode);
        if (dropperMode) setToolStatus('Dropper: choose a color from the canvas');
    });
}

toolButtons.forEach((button) => {
    button.addEventListener('click', () => setSelectedTool(button.dataset.tool));
});

if (clearCanvasBtn) {
    clearCanvasBtn.addEventListener('click', () => {
        const confirmed = window.confirm('Clear the entire map and erase its replay history? This cannot be undone.');
        if (confirmed) {
            socket.emit('clearCanvas');
            setToolStatus('Clearing map...');
        }
    });
}

function getCanvasPixel(event) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: Math.floor((event.clientX - rect.left) / (rect.width / canvas.width)),
        y: Math.floor((event.clientY - rect.top) / (rect.height / canvas.height))
    };
}

function createLine(start, end) {
    const pixels = [];
    let x = start.x;
    let y = start.y;
    const deltaX = Math.abs(end.x - start.x);
    const stepX = start.x < end.x ? 1 : -1;
    const deltaY = -Math.abs(end.y - start.y);
    const stepY = start.y < end.y ? 1 : -1;
    let error = deltaX + deltaY;

    while (true) {
        pixels.push({ x, y, color: selectedColor });
        if (x === end.x && y === end.y) break;
        const doubledError = 2 * error;
        if (doubledError >= deltaY) {
            error += deltaY;
            x += stepX;
        }
        if (doubledError <= deltaX) {
            error += deltaX;
            y += stepY;
        }
    }
    return pixels;
}

function createBucketFill(start) {
    const targetColor = currentCanvas[`${start.x},${start.y}`] || '#D3D3D3';
    if (targetColor.toLowerCase() === selectedColor.toLowerCase()) return [];

    const pixels = [];
    const pending = [start];
    const visited = new Set();
    while (pending.length > 0) {
        const point = pending.pop();
        const key = `${point.x},${point.y}`;
        if (visited.has(key) || (currentCanvas[key] || '#D3D3D3').toLowerCase() !== targetColor.toLowerCase()) {
            continue;
        }
        visited.add(key);
        pixels.push({ x: point.x, y: point.y, color: selectedColor });
        if (point.x > 0) pending.push({ x: point.x - 1, y: point.y });
        if (point.x < 127) pending.push({ x: point.x + 1, y: point.y });
        if (point.y > 0) pending.push({ x: point.x, y: point.y - 1 });
        if (point.y < 63) pending.push({ x: point.x, y: point.y + 1 });
    }
    return pixels;
}

function placePixels(pixels) {
    const changedPixels = pixels.filter((pixel) => {
        const currentColor = currentCanvas[`${pixel.x},${pixel.y}`] || '#D3D3D3';
        return currentColor.toLowerCase() !== pixel.color.toLowerCase();
    });
    if (changedPixels.length === 0) {
        setToolStatus('No pixels to change');
        return;
    }
    if (pixelBalance !== Infinity && changedPixels.length > pixelBalance) {
        setToolStatus('Too little pixels', true);
        return;
    }
    socket.emit('placePixels', { pixels: changedPixels });
    setToolStatus(`Placing ${changedPixels.length} pixel${changedPixels.length === 1 ? '' : 's'}`);
}

// Canvas click handler
canvas.addEventListener('click', (e) => {
    const { x, y } = getCanvasPixel(e);

    // Validate coordinates
    if (x >= 0 && x < 128 && y >= 0 && y < 64) {
        const key = `${x},${y}`;
        const existingColor = currentCanvas[key] || '#D3D3D3';

        if (dropperMode) {
            // Set selected color to the color at the clicked pixel
            selectedColor = existingColor;
            colorPicker.value = existingColor;
            // Turn off dropper after picking
            setDropperMode(false);
            setToolStatus('Color selected');
        } else if (selectedTool === 'bucket') {
            placePixels(createBucketFill({ x, y }));
        } else if (selectedTool === 'line') {
            if (!lineStart) {
                lineStart = { x, y };
                setToolStatus('Select the line end point');
            } else {
                placePixels(createLine(lineStart, { x, y }));
                lineStart = null;
            }
        } else {
            placePixels([{ x, y, color: selectedColor }]);
        }
    }
});

// Escape cancels dropper mode
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dropperMode) {
        setDropperMode(false);
    }
});

// Socket.io event handlers
socket.on('canvasState', (state) => {
    state.forEach(pixel => {
        currentCanvas[`${pixel.x},${pixel.y}`] = pixel.color;
    });
    drawCanvas();
});

socket.on('canvasCleared', () => {
    currentCanvas = {};
    initCanvas();
    setToolStatus('Map cleared');
});

socket.on('canvasUpdate', (data) => {
    currentCanvas[`${data.x},${data.y}`] = data.color;
    drawCanvas();
});

socket.on('balanceUpdate', (balance) => {
    pixelBalance = balance === '∞' ? Infinity : Number(balance);
    const balanceDisplay = document.getElementById('pixelBalance');
    const pixelBalanceText = document.getElementById('pixelBalanceText');
    if (balanceDisplay) balanceDisplay.textContent = balance;
    if (pixelBalanceText) pixelBalanceText.textContent = balance;
});

socket.on('error', (data) => {
    const message = data && data.message ? data.message : 'Request failed';
    setToolStatus(message, true);
    if (message !== 'Too little pixels') alert('Error: ' + message);
});

// Purchase functionality
let selectedPackSize = null;
const packButtons = document.querySelectorAll('.pack-btn');
const purchaseModal = document.getElementById('purchaseModal');
const purchaseForm = document.getElementById('purchaseForm');
const packInfo = document.getElementById('packInfo');
const purchaseMessage = document.getElementById('purchaseMessage');
const cancelBtn = document.getElementById('cancelPurchase');
const closeBtn = document.querySelector('.close');

packButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        selectedPackSize = parseInt(btn.dataset.pack);
        const packData = {
            10: { price: 10, discount: '0%' },
            25: { price: 23, discount: '8%' },
            50: { price: 43, discount: '14%' },
            100: { price: 80, discount: '20%' }
        };
        const data = packData[selectedPackSize];
        if (data.discount === '0%') {
            packInfo.textContent = `Purchase ${selectedPackSize} pixels for ${data.price} Digipogs`;
        } else {
            packInfo.textContent = `Purchase ${selectedPackSize} pixels for ${data.price} Digipogs (${data.discount} discount)`;
        }
        purchaseMessage.textContent = '';
        purchaseModal.style.display = 'block';
    });
});

closeBtn.addEventListener('click', () => {
    purchaseModal.style.display = 'none';
    purchaseForm.reset();
});

cancelBtn.addEventListener('click', () => {
    purchaseModal.style.display = 'none';
    purchaseForm.reset();
});

window.addEventListener('click', (e) => {
    if (e.target === purchaseModal) {
        purchaseModal.style.display = 'none';
        purchaseForm.reset();
    }
});

purchaseForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const pin = document.getElementById('pin').value;
    
    if (!selectedPackSize) {
        purchaseMessage.textContent = 'Please select a pack size';
        purchaseMessage.className = 'message error';
        return;
    }

    // Validate PIN length (4-6 digits)
    if (!pin || pin.length < 4 || pin.length > 6 || !/^\d+$/.test(pin)) {
        purchaseMessage.textContent = 'Please enter a valid PIN (4-6 digits)';
        purchaseMessage.className = 'message error';
        return;
    }

    purchaseMessage.textContent = 'Processing purchase...';
    purchaseMessage.className = 'message info';

    socket.emit('purchasePixels', {
        packSize: selectedPackSize,
        pin: pin
    });
});

socket.on('purchaseSuccess', (data) => {
    purchaseMessage.textContent = `Success! You now have ${data.newBalance} pixels.`;
    purchaseMessage.className = 'message success';
    purchaseForm.reset();
    setTimeout(() => {
        purchaseModal.style.display = 'none';
    }, 2000);
});

socket.on('purchaseError', (data) => {
    const errorMessage = data && data.message;
    purchaseMessage.textContent = 'Error: ' + (
        typeof errorMessage === 'string'
            ? errorMessage
            : errorMessage == null
                ? 'Purchase failed'
                : JSON.stringify(errorMessage)
    );
    purchaseMessage.className = 'message error';
});

// Request balance on load
socket.emit('getBalance');
