const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createChatResponder } = require("../modules/chatbot/responder");

test("el bot responde en el canal correcto y limita respuestas simultáneas", async () => {
    const output = [];
    let now = 1000;
    const respond = createChatResponder("mangobot", "canal",
        async (name) => name === "!reglas" ? "Respeta a la comunidad" : undefined, () => now);
    const send = (line) => { output.push(line); return true; };
    await respond(":mangobot!user@host PRIVMSG #canal :!reglas", send);
    await respond(":viewer!user@host PRIVMSG #otro :!reglas", send);
    await respond(":viewer!user@host PRIVMSG #canal :!distinto", send);
    assert.deepEqual(output, []);
    const input = ":viewer!user@host PRIVMSG #canal :!REGLAS por favor";
    await Promise.all([respond(input, send), respond(input, send)]);
    assert.deepEqual(output, ["PRIVMSG #canal :Respeta a la comunidad"]);
    now += 3000;
    await respond(input, send);
    assert.equal(output.length, 2);
});
