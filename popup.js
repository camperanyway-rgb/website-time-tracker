function formatTime(milliseconds)
{
    const seconds = Math.floor(milliseconds / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remaining = seconds % 60;

    return [hours, minutes, remaining]
        .map(value => String(value).padStart(2, "0"))
        .join(":");
}

function localDateKey(date)
{
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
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

let selectedDate = new Date();
let visibleMonth = new Date();

selectedDate.setHours(0, 0, 0, 0);
visibleMonth = new Date(
    selectedDate.getFullYear(),
    selectedDate.getMonth(),
    1
);

function renderCalendar(activityByDate)
{
    const calendar = document.getElementById("calendarDays");
    calendar.replaceChildren();

    const year = visibleMonth.getFullYear();
    const month = visibleMonth.getMonth();

    document.getElementById("monthLabel").textContent =
        new Intl.DateTimeFormat("ru-RU", {
            month: "long",
            year: "numeric"
        }).format(visibleMonth);

    const firstDay = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const offset = (firstDay.getDay() + 6) % 7;
    const todayKey = localDateKey(new Date());
    const selectedKey = localDateKey(selectedDate);

    for (let i = 0; i < offset; i++)
    {
        const blank = document.createElement("div");
        blank.className = "calendar-blank";
        calendar.appendChild(blank);
    }

    for (let day = 1; day <= daysInMonth; day++)
    {
        const date = new Date(year, month, day);
        const key = localDateKey(date);
        const button = document.createElement("button");

        button.className = "calendar-day";
        button.textContent = day;

        if (key === todayKey)
        {
            button.classList.add("today");
        }

        if (key === selectedKey)
        {
            button.classList.add("selected");
        }

        if (activityByDate[key] > 0)
        {
            button.classList.add("has-activity");
        }

        if (key > todayKey)
        {
            button.disabled = true;
            button.classList.add("future");
        }

        button.addEventListener("click", () =>
        {
            selectedDate = date;
            render();
        });

        calendar.appendChild(button);
    }

    document.getElementById("selectedDateLabel").textContent =
        new Intl.DateTimeFormat("ru-RU", {
            day: "numeric",
            month: "long",
            year: "numeric"
        }).format(selectedDate);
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

    const rowTime = document.createElement("div");
    rowTime.className = "site-row-time";
    rowTime.textContent = formatTime(milliseconds);

    row.append(favicon, info, rowTime);

    return row;
}

async function render()
{
    try
    {
        const date = localDateKey(selectedDate);
        const month = localDateKey(visibleMonth).slice(0, 7);

        const response = await send({
            action: "getStats",
            date,
            month
        });

        if (!response)
        {
            throw new Error("Background не вернул ответ");
        }

        const trackedSites = response.trackedSites || [];
        const selectedTotals = response.totals || {};
        const todayTotals = response.todayTotals || {};
        const activityByDate = response.activityByDate || {};
        const currentDomain = response.currentDomain || null;

        document.getElementById("currentDomain").textContent =
            currentDomain || "Нет активного сайта";

        document.getElementById("currentTime").textContent =
            currentDomain
                ? formatTime(todayTotals[currentDomain] || 0)
                : "00:00:00";

        renderCalendar(activityByDate);

        const container = document.getElementById("sites");
        container.replaceChildren();

        document.getElementById("siteCount").textContent =
            `${trackedSites.length} ${trackedSites.length === 1
                ? "сайт"
                : trackedSites.length >= 2 && trackedSites.length <= 4
                    ? "сайта"
                    : "сайтов"}`;

        let totalMilliseconds = 0;

        for (const domain of trackedSites)
        {
            const milliseconds = selectedTotals[domain] || 0;
            totalMilliseconds += milliseconds;
            container.appendChild(renderSite(domain, milliseconds));
        }

        if (trackedSites.length === 0)
        {
            const empty = document.createElement("div");
            empty.className = "empty";
            empty.textContent = "Добавь сайт, чтобы начать отслеживание";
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

document.getElementById("add").addEventListener("click", addSite);

document.getElementById("domain").addEventListener("keydown", event =>
{
    if (event.key === "Enter")
    {
        addSite();
    }
});

document.getElementById("reset").addEventListener("click", async () =>
{
    if (!confirm("Сбросить статистику за все дни?"))
    {
        return;
    }

    try
    {
        await send({ action: "reset" });
        await render();
    }
    catch (error)
    {
        alert("Не удалось сбросить статистику: " + error);
    }
});

document.getElementById("previousMonth").addEventListener("click", () =>
{
    visibleMonth = new Date(
        visibleMonth.getFullYear(),
        visibleMonth.getMonth() - 1,
        1
    );

    render();
});

document.getElementById("nextMonth").addEventListener("click", () =>
{
    const now = new Date();
    const next = new Date(
        visibleMonth.getFullYear(),
        visibleMonth.getMonth() + 1,
        1
    );

    if (next <= new Date(now.getFullYear(), now.getMonth(), 1))
    {
        visibleMonth = next;
        render();
    }
});

render();
setInterval(render, 1000);
