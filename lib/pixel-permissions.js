const INFINITE_PIXEL_FORMBAR_IDS = new Set([98, 130]);
const CLEAR_CANVAS_FORMBAR_ID = 98;

function hasInfinitePixels(user) {
    return Boolean(user && INFINITE_PIXEL_FORMBAR_IDS.has(Number(user.formbar_id)));
}

function canClearCanvas(user) {
    return Boolean(user && Number(user.formbar_id) === CLEAR_CANVAS_FORMBAR_ID);
}

module.exports = {
    hasInfinitePixels,
    canClearCanvas
};