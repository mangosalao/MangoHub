const express = require("express");
const { requireStreamer } = require("../auth/auth");

const router = express.Router();

router.post("/test", requireStreamer, (req, res) => {
    req.app.locals.broadcastAlert("Alerta de prueba", "MangoHub está conectado con el overlay");
    res.json({ success: true });
});

function configureAlerts(app, io) {
    io.on("connection", (socket) => {
        if (socket.handshake.auth.overlay === "alerts") socket.join("alerts");
    });
    app.locals.broadcastAlert = (title, message) => {
        io.to("alerts").emit("stream-alert", { title, message });
    };
}

module.exports = { router, configureAlerts };
