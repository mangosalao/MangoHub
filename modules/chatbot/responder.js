const namePattern = /^![a-z0-9_]{1,24}$/;

function createChatResponder(login, channel, lookup, clock = Date.now) {
    let nextReply = 0;
    return async (line, send) => {
        const message = /^:([a-z0-9_]+)![^ ]+ PRIVMSG #([a-z0-9_]+) :(.+)$/i.exec(line);
        if (!message || message[1].toLowerCase() === login || message[2].toLowerCase() !== channel ||
            clock() < nextReply) return;
        const name = message[3].trim().split(/\s+/, 1)[0].toLowerCase();
        if (!namePattern.test(name)) return;
        const reply = await lookup(name);
        if (reply && clock() >= nextReply && send(`PRIVMSG #${channel} :${reply}`)) {
            nextReply = clock() + 3000;
        }
    };
}

module.exports = { namePattern, createChatResponder };
