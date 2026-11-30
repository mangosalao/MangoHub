const form = document.getElementById("commandForm");
const nameInput = document.getElementById("commandName");
const replyInput = document.getElementById("commandReply");
const feedback = document.getElementById("feedback");
const connection = document.getElementById("connection");
const list = document.getElementById("commands");
const api = "/api/chatbot/commands";
const statuses = {
    disabled: "Chatbot desactivado. Configura la cuenta de bot para conectarlo a Twitch.",
    invalid_config: "Revisa la configuración de la cuenta de bot.",
    auth_error: "Twitch rechazó las credenciales del bot.",
    connected: "Conectado al chat de Twitch.",
    connecting: "Conectando a Twitch…",
    reconnecting: "Reconectando a Twitch…"
};

async function refresh() {
    const response = await fetch(api);
    if (!response.ok) throw new Error("No se pudieron cargar los comandos");
    const { commands, status } = await response.json();
    connection.textContent = statuses[status] || "";
    list.replaceChildren();
    if (!commands.length) {
        const empty = document.createElement("li");
        empty.textContent = "Todavía no hay comandos.";
        list.append(empty);
    }
    for (const { name, reply } of commands) {
        const row = document.createElement("li");
        const label = document.createElement("p");
        label.textContent = `${name} — ${reply}`;
        const edit = document.createElement("button");
        edit.textContent = "Editar";
        edit.className = "btn";
        edit.onclick = () => {
            nameInput.value = name;
            replyInput.value = reply;
            replyInput.focus();
        };
        const remove = document.createElement("button");
        remove.textContent = "Eliminar";
        remove.className = "btn btn-danger";
        remove.onclick = async () => {
            if (!confirm(`¿Eliminar el comando ${name}?`)) return;
            try {
                const result = await fetch(`${api}/${encodeURIComponent(name)}`, { method: "DELETE" });
                if (!result.ok) throw new Error("No se pudo eliminar el comando");
                await refresh();
                feedback.textContent = "Comando eliminado";
            } catch (error) {
                feedback.textContent = error.message;
            }
        };
        row.append(label, edit, remove);
        list.append(row);
    }
}

form.onsubmit = async (event) => {
    event.preventDefault();
    try {
        const result = await fetch(`${api}/${encodeURIComponent(nameInput.value.trim())}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reply: replyInput.value })
        });
        if (!result.ok) throw new Error((await result.json()).error || "No se pudo guardar el comando");
        form.reset();
        await refresh();
        feedback.textContent = "Comando guardado";
    } catch (error) {
        feedback.textContent = error.message;
    }
};

refresh().catch(error => { feedback.textContent = error.message; });
