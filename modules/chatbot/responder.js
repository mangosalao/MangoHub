const namePattern = /^![a-z0-9_]{1,24}$/;

function createChatResponder(login, channel, lookup, outbound) {
    return async (line) => {
        const message = /^:([a-z0-9_]+)![^ ]+ PRIVMSG #([a-z0-9_]+) :(.+)$/i.exec(line);
        if (!message || message[1].toLowerCase() === login || message[2].toLowerCase() !== channel ||
            !outbound.canReply()) return;
        const name = message[3].trim().split(/\s+/, 1)[0].toLowerCase();
        if (!namePattern.test(name)) return;
        const reply = await lookup(name);
        if (reply) outbound.reply(reply);
    };
}

module.exports = { namePattern, createChatResponder };
