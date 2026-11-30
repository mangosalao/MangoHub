const { timingSafeEqual } = require("node:crypto");

module.exports = function matchesServiceToken(expected, provided) {
    if (typeof expected !== "string" || typeof provided !== "string") return false;
    const expectedBytes = Buffer.from(expected);
    const providedBytes = Buffer.from(provided);
    return expectedBytes.length >= 32 && expectedBytes.length === providedBytes.length &&
        timingSafeEqual(expectedBytes, providedBytes);
};
