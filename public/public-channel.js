async function loadChannel() {
    const id = location.pathname.split("/").filter(Boolean).at(-1);
    const status = document.getElementById("channel-status");
    try {
        const response = await fetch(`/api/channels/public/${encodeURIComponent(id)}`);
        if (response.status === 404) {
            status.textContent = "Este canal aún no está publicado.";
            return;
        }
        if (!response.ok) throw new Error();
        const channel = await response.json();
        document.title = `${channel.display_name} · MangoHub`;
        document.getElementById("channel-name").textContent = channel.display_name;
        document.getElementById("twitch-link").href = `https://www.twitch.tv/${encodeURIComponent(channel.login)}`;
        if (channel.paypal_url) {
            document.getElementById("paypal-link").href = channel.paypal_url;
            document.getElementById("currency").textContent = channel.currency ? `Moneda preferida: ${channel.currency}` : "";
            document.getElementById("donate").hidden = false;
        }
        document.getElementById("public-channel").hidden = false;
        status.hidden = true;
        setupAudioForm(id);
    } catch {
        status.textContent = "No pudimos cargar el canal.";
    }
}

loadChannel();

async function setupAudioForm(id) {
    const signIn = document.getElementById("audio-login");
    signIn.href = "/auth/twitch?" + new URLSearchParams({ canal: id });
    const form = document.getElementById("audio-form");
    const status = document.getElementById("audio-status");
    const send = document.getElementById("send-audio");
    try {
        const profile = await fetch("/auth/profile");
        if (!profile.ok || !(await profile.json()).logged) return;
    } catch {
        return;
    }
    document.getElementById("audio-prompt").hidden = true;
    form.hidden = false;
    form.onsubmit = async (event) => {
        event.preventDefault();
        const file = document.getElementById("audio-file").files[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
            status.textContent = "El audio supera el máximo de 5 MB.";
            return;
        }
        send.disabled = true;
        const body = new FormData();
        body.append("audio", file);
        try {
            const response = await fetch(`/api/channels/public/${encodeURIComponent(id)}/audio`, { method: "POST", body });
            if (!response.ok) throw new Error((await response.json()).error || "No se pudo enviar el audio");
            status.textContent = "Audio enviado al canal";
            form.reset();
        } catch (error) {
            status.textContent = error.message;
        } finally {
            send.disabled = false;
        }
    };
}
