const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createChatOutbound } = require("../modules/chatbot/outbound");
const { createChatResponder } = require("../modules/chatbot/responder");

test("el bot responde en el canal correcto y limita respuestas simultáneas", async () => {
    const output = [];
    let now = 1000;
    const outbound = createChatOutbound("canal", () => now);
    outbound.attach(line => { output.push(line); return true; });
    const respond = createChatResponder("mangobot", "canal",
        async (name) => name === "!reglas" ? "Respeta a la comunidad" : undefined, outbound);
    await respond(":mangobot!user@host PRIVMSG #canal :!reglas");
    await respond(":viewer!user@host PRIVMSG #otro :!reglas");
    await respond(":viewer!user@host PRIVMSG #canal :!distinto");
    assert.deepEqual(output, []);
    const input = ":viewer!user@host PRIVMSG #canal :!REGLAS por favor";
    await Promise.all([respond(input), respond(input)]);
    assert.deepEqual(output, ["PRIVMSG #canal :Respeta a la comunidad"]);
    now += 3000;
    await respond(input);
    assert.equal(output.length, 2);
});

test("avisos y comandos comparten ritmo, y los avisos esperan en orden", () => {
    const output = [];
    let now = 1000;
    let pending;
    const outbound = createChatOutbound("canal", () => now,
        (callback) => { pending = callback; return callback; },
        () => { pending = undefined; });
    assert.equal(outbound.announce("En desconexión"), false);
    outbound.attach(line => { output.push(line); return true; });
    outbound.reply("Reglas del chat");
    outbound.announce("Ganadora: Ana\r\nPRIVMSG #otro :texto");
    outbound.announce("Gracias por la donación");
    assert.equal(outbound.canReply(), false);
    assert.equal(output.length, 1);
    now += 3000;
    pending();
    assert.equal(output[1], "PRIVMSG #canal :Ganadora: Ana  PRIVMSG #otro :texto");
    now += 3000;
    pending();
    assert.equal(output[2], "PRIVMSG #canal :Gracias por la donación");
    outbound.announce("Pendiente");
    outbound.detach();
    assert.equal(pending, undefined);
});
