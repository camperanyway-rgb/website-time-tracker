function formatTime(ms)
{
    const seconds = Math.floor(ms / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remaining = seconds % 60;

    return [hours, minutes, remaining]
        .map(value => String(value).padStart(2, "0"))
        .join(":");
}

function send(message)
{
    return new Promise((resolve, reject) =>
    {
        chrome.runtime.sendMessage(message, response =>
        {
            if (chrome.runtime.lastError)
            {
                reject(chrome.runtime.lastError.message);
                return;
            }

            resolve(response);
        });
    });
}

function getFavicon(domain)
{
    return "https://www.google.com/s2/favicons?domain=" +
        encodeURIComponent(domain) + "&sz=64";
}

function renderSite(domain, milliseconds)
{
    const row = document.createElement("div");
    row.className = "site";

    const favicon = document.createElement("img");
    favicon.className = "favicon";
    favicon.src = getFavicon(domain);
    favicon.alt = "";

    favicon.addEventListener("error", () =>
    {
        favicon.style.visibility = "hidden";
    });

    const info = document.createElement("div");
    info.className = "site-info";

    const name = document.createElement("div");
    name.className = "site-name";
    name.textContent = domain;

    const time = document.createElement("div");
    time.className = "site-time";
    time.textContent = formatTime(milliseconds);

    info.append(name, time);

    const remove = document.createElement("button");
    remove.className = "remove";
    remove.textContent = "×";
    remove.title = "Удалить сайт";

    remove.addEventListener("click", async () =>
    {
        try
        {
            await send({
                action: "removeSite",
                domain
            });

            await render();
        }
        catch (error)
        {
            alert("Не удалось удалить сайт: " + error);
        }
    });

    row.append(favicon, info, remove);

    return row;
}

async function render()
{
    try
    {
        const response = await send({
            action: "getStats"
        });

        if (!response)
        {
            throw new Error("Background не вернул ответ");
        }

        const trackedSites = response.trackedSites || [];
        const totals = response.totals || {};

        const currentDomain =
            response.currentDomain || null;

        document.getElementById("currentDomain").textContent =
            currentDomain || "Нет активного сайта";

        document.getElementById("currentTime").textContent =
            currentDomain
                ? formatTime(totals[currentDomain] || 0)
                : "00:00:00";

        const container = document.getElementById("sites");
        container.replaceChildren();

        document.getElementById("siteCount").textContent =
            trackedSites.length + " " +
            (trackedSites.length === 1
                ? "сайт"
                : trackedSites.length >= 2 &&
                  trackedSites.length <= 4
                    ? "сайта"
                    : "сайтов");

        let totalMilliseconds = 0;

        for (const domain of trackedSites)
        {
            const milliseconds = totals[domain] || 0;

            totalMilliseconds += milliseconds;

            container.appendChild(
                renderSite(domain, milliseconds)
            );
        }

        if (trackedSites.length === 0)
        {
            const empty = document.createElement("div");
            empty.className = "empty";
            empty.textContent =
                "Добавь сайт, чтобы начать отслеживание";

            container.appendChild(empty);
        }

        document.getElementById("totalTime").textContent =
            formatTime(totalMilliseconds);
    }
    catch (error)
    {
        document.getElementById("currentDomain").textContent =
            "Ошибка подключения";

        console.error("SiteTime:", error);
    }
}

async function addSite()
{
    const input = document.getElementById("domain");

    if (!input.value.trim())
    {
        return;
    }

    try
    {
        const result = await send({
            action: "addSite",
            domain: input.value.trim()
        });

        if (!result || !result.success)
        {
            alert(result?.error || "Не удалось добавить сайт");
            return;
        }

        input.value = "";

        await render();
    }
    catch (error)
    {
        alert("Ошибка связи с background: " + error);
    }
}

document.getElementById("add").addEventListener(
    "click",
    addSite
);

document.getElementById("domain").addEventListener(
    "keydown",
    event =>
    {
        if (event.key === "Enter")
        {
            addSite();
        }
    }
);

document.getElementById("reset").addEventListener(
    "click",
    async () =>
    {
        if (!confirm("Сбросить статистику всех сайтов?"))
        {
            return;
        }

        try
        {
            await send({
                action: "reset"
            });

            await render();
        }
        catch (error)
        {
            alert("Не удалось сбросить статистику: " + error);
        }
    }
);

render();

setInterval(render, 1000);
