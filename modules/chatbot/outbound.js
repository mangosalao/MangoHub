const INTERVAL = 3000;
const MAX_PENDING = 20;

function chatText(value) {
    const text = value.replace(/[\x00-\x1f\x7f]/g, " ").trim();
    let output = "";
    let size = 0;
    for (const character of text) {
        size += Buffer.byteLength(character);
        if (size > 400) break;
        output += character;
    }
    return output;
}

function createChatOutbound(channel, clock = Date.now, schedule = setTimeout, cancel = clearTimeout) {
    let write;
    let timer;
    let nextSend = 0;
    const announcements = [];

    function send(message) {
        const text = chatText(message);
        if (!write || !text || text.startsWith("/") || !write(`PRIVMSG #${channel} :${text}`)) return false;
        nextSend = clock() + INTERVAL;
        return true;
    }

    function flush() {
        timer = undefined;
        if (!write || !announcements.length) return;
        const delay = nextSend - clock();
        if (delay > 0) {
            timer = schedule(flush, delay);
            return;
        }
        if (send(announcements.shift()) && announcements.length) timer = schedule(flush, INTERVAL);
    }

    return {
        attach(sender) {
            write = sender;
        },
        detach() {
            write = undefined;
            announcements.length = 0;
            cancel(timer);
            timer = undefined;
        },
        canReply() {
            return Boolean(write) && !announcements.length && clock() >= nextSend;
        },
        reply(message) {
            if (this.canReply()) send(message);
        },
        announce(message) {
            if (!write || announcements.length >= MAX_PENDING) return false;
            announcements.push(message);
            if (timer === undefined) flush();
            return true;
        }
    };
}

module.exports = { createChatOutbound };
