const form = document.getElementById("donation-settings");
const email = document.getElementById("paypal-email");
const handle = document.getElementById("paypal-handle");
const currency = document.getElementById("currency");
const save = document.getElementById("save-channel");
const saveStatus = document.getElementById("save-status");
const link = document.getElementById("public-link");
const refresh = document.getElementById("refresh-live");

function renderChannel(channel) {
    document.getElementById("channel-name").textContent = channel.display_name;
    email.value = channel.paypal_email;
    handle.value = channel.paypal_handle;
    currency.value = channel.currency;
    document.getElementById("publication").hidden = channel.published;
    document.getElementById("share-actions").hidden = !channel.published;
    link.href = channel.public_path;
    link.textContent = link.href;
    save.textContent = channel.published ? "Guardar ajustes" : "Publicar canal";
}

async function loadLive() {
    refresh.disabled = true;
    const status = document.getElementById("live-status");
    const details = document.getElementById("live-details");
    status.textContent = "Consultando Twitch…";
    details.hidden = true;
    try {
        const response = await fetch("/api/channels/mine/live");
        if (!response.ok) throw new Error();
        const stream = await response.json();
        status.textContent = stream.live ? stream.title || "En directo" : "Canal fuera de línea";
        if (stream.live) {
            document.getElementById("viewer-count").textContent = new Intl.NumberFormat("es-CL").format(stream.viewers);
            document.getElementById("category").textContent = stream.category || "Sin categoría";
            document.getElementById("started-at").textContent = new Date(stream.started_at).toLocaleString("es-CL");
            details.hidden = false;
        }
    } catch {
        status.textContent = "No pudimos consultar el directo. Intenta actualizar.";
    } finally {
        refresh.disabled = false;
    }
}

refresh.onclick = loadLive;
document.getElementById("copy-link").onclick = async () => {
    const status = document.getElementById("share-status");
    try {
        await navigator.clipboard.writeText(link.href);
        status.textContent = "Enlace copiado";
    } catch {
        status.textContent = "Puedes copiar el enlace seleccionándolo.";
    }
};

form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
        const response = await fetch("/api/channels/mine", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paypal_email: email.value, paypal_handle: handle.value, currency: currency.value })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "No se pudieron guardar los ajustes");
        renderChannel(result);
        saveStatus.textContent = "Ajustes guardados";
    } catch (error) {
        saveStatus.textContent = error.message;
    } finally {
        save.disabled = false;
    }
};

async function initialize() {
    const status = document.getElementById("load-status");
    try {
        const response = await fetch("/api/channels/mine");
        if (!response.ok) throw new Error();
        renderChannel(await response.json());
        document.getElementById("channel-content").hidden = false;
        status.hidden = true;
        await Promise.all([loadLive(), loadInbox()]);
    } catch {
        status.textContent = "No pudimos cargar tu canal. Vuelve a iniciar sesión desde MangoHub.";
    }
}

const refreshAudio = document.getElementById("refresh-audio");

async function loadInbox() {
    const status = document.getElementById("inbox-status");
    const list = document.getElementById("inbox");
    refreshAudio.disabled = true;
    try {
        const response = await fetch("/api/channels/mine/audio");
        if (!response.ok) throw new Error();
        const rows = await response.json();
        list.replaceChildren();
        status.textContent = rows.length ? "" : "Todavía no hay audios para tu canal.";
        for (const row of rows) {
            const item = document.createElement("li");
            const sender = document.createElement("span");
            sender.textContent = row.sender_name;
            const player = document.createElement("audio");
            player.controls = true;
            player.preload = "none";
            player.src = `/api/channels/mine/audio/${encodeURIComponent(row.id)}`;
            item.append(sender, player);
            list.append(item);
        }
    } catch {
        status.textContent = "No pudimos cargar los audios.";
    } finally {
        refreshAudio.disabled = false;
    }
}

refreshAudio.onclick = loadInbox;
initialize();
