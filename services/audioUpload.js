const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const multer = require("multer");

function createAudioUpload(directory) {
    fs.mkdirSync(directory, { recursive: true });
    const storage = multer.diskStorage({
        destination: (req, file, callback) => callback(null, directory),
        filename: (req, file, callback) => callback(null, randomUUID() + ".webm")
    });
    return multer({
        storage,
        limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024 },
        fileFilter(req, file, callback) {
            if (file.mimetype === "audio/webm") return callback(null, true);
            callback(Object.assign(new Error("Formato de audio inválido"), { code: "UNSUPPORTED_AUDIO" }));
        }
    });
}

async function isWebm(filePath) {
    const file = await fs.promises.open(filePath, "r");
    const header = Buffer.alloc(4);
    try {
        await file.read(header, 0, header.length, 0);
        return header.equals(Buffer.from("1a45dfa3", "hex"));
    } finally {
        await file.close();
    }
}

module.exports = { createAudioUpload, isWebm };
