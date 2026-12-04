let trackedSites = [];
let dailyTotals = {};
let currentSession = null;
let taskQueue = Promise.resolve();

function runExclusive(task)
{
    const next = taskQueue.then(task, task);
    taskQueue = next.catch(error => console.error("SiteTime:", error));
    return next;
}

function dateKey(date = new Date())
{
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function normalizeDomain(input)
{
    try
    {
        let value = input.trim().toLowerCase();

        if (!value.includes("://"))
        {
            value = "https://" + value;
        }

        const url = new URL(value);

        if (url.protocol !== "http:" && url.protocol !== "https:")
        {
            return null;
        }

        return url.hostname.replace(/^www\./, "");
    }
    catch
    {
        return null;
    }
}

function getTrackedDomain(host)
{
    if (!host)
    {
        return null;
    }

    host = host.replace(/^www\./, "").toLowerCase();

    return trackedSites
        .filter(site => host === site || host.endsWith("." + site))
        .sort((a, b) => b.length - a.length)[0] || null;
}

function addIntervalToDaily(target, domain, start, end)
{
    let cursor = start;

    while (cursor < end)
    {
        const currentDate = new Date(cursor);
        const key = dateKey(currentDate);

        const nextMidnight = new Date(
            currentDate.getFullYear(),
            currentDate.getMonth(),
            currentDate.getDate() + 1
        ).getTime();

        const segmentEnd = Math.min(end, nextMidnight);
        const elapsed = Math.max(0, segmentEnd - cursor);

        if (!target[key])
        {
            target[key] = {};
        }

        target[key][domain] = (target[key][domain] || 0) + elapsed;
        cursor = segmentEnd;
    }
}

async function saveData()
{
    await chrome.storage.local.set({
        trackedSites,
        dailyTotals
    });
}

async function saveSession()
{
    await chrome.storage.session.set({ currentSession });
}

async function loadData()
{
    const local = await chrome.storage.local.get([
        "trackedSites",
        "dailyTotals",
        "totals"
    ]);

    const session = await chrome.storage.session.get("currentSession");

    trackedSites = local.trackedSites || [];
    dailyTotals = local.dailyTotals || {};

    // Перенос старой статистики в сегодняшний день.
    if (!local.dailyTotals && local.totals)
    {
        dailyTotals[dateKey()] = { ...local.totals };
    }

    currentSession = session.currentSession || null;

    await saveData();
}

async function stopSession()
{
    if (!currentSession)
    {
        return;
    }

    const now = Date.now();

    addIntervalToDaily(
        dailyTotals,
        currentSession.domain,
        currentSession.startedAt,
        now
    );

    currentSession = null;

    await saveData();
    await saveSession();
}

async function startSession(domain)
{
    if (!domain)
    {
        return;
    }

    currentSession = {
        domain,
        startedAt: Date.now()
    };

    await saveSession();
}

async function updateActiveSite()
{
    await stopSession();

    let focusedWindow;

    try
    {
        focusedWindow = await chrome.windows.getLastFocused();
    }
    catch
    {
        return;
    }

    if (!focusedWindow || !focusedWindow.focused)
    {
        return;
    }

    const tabs = await chrome.tabs.query({
        active: true,
        windowId: focusedWindow.id
    });

    if (!tabs.length || !tabs[0].url)
    {
        return;
    }

    let host;

    try
    {
        host = new URL(tabs[0].url).hostname;
    }
    catch
    {
        return;
    }

    const tracked = getTrackedDomain(host);

    if (tracked)
    {
        await startSession(tracked);
    }
}

function getStatsForDate(selectedDate, selectedMonth)
{
    const allDaily = JSON.parse(JSON.stringify(dailyTotals));

    // Добавляем ещё не сохранённое время текущего сеанса,
    // в том числе корректно разделяем его на границе суток.
    if (currentSession)
    {
        addIntervalToDaily(
            allDaily,
            currentSession.domain,
            currentSession.startedAt,
            Date.now()
        );
    }

    const today = dateKey();
    const selectedTotals = allDaily[selectedDate] || {};
    const todayTotals = allDaily[today] || {};
    const activityByDate = {};

    for (const [key, sites] of Object.entries(allDaily))
    {
        if (key.startsWith(selectedMonth))
        {
            activityByDate[key] = Object.values(sites)
                .reduce((sum, value) => sum + value, 0);
        }
    }

    return {
        trackedSites,
        totals: selectedTotals,
        todayTotals,
        activityByDate,
        currentDomain: currentSession ? currentSession.domain : null
    };
}

chrome.tabs.onActivated.addListener(() =>
{
    runExclusive(updateActiveSite);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) =>
{
    if ((changeInfo.url || changeInfo.status === "complete") && tab.active)
    {
        runExclusive(updateActiveSite);
    }
});

chrome.windows.onFocusChanged.addListener(windowId =>
{
    if (windowId === chrome.windows.WINDOW_ID_NONE)
    {
        runExclusive(stopSession);
    }
    else
    {
        runExclusive(updateActiveSite);
    }
});

chrome.alarms.create("checkpoint", {
    periodInMinutes: 1
});

chrome.alarms.onAlarm.addListener(alarm =>
{
    if (alarm.name !== "checkpoint")
    {
        return;
    }

    runExclusive(async () =>
    {
        if (!currentSession)
        {
            return;
        }

        const now = Date.now();

        addIntervalToDaily(
            dailyTotals,
            currentSession.domain,
            currentSession.startedAt,
            now
        );

        currentSession.startedAt = now;

        await saveData();
        await saveSession();
    });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) =>
{
    runExclusive(async () =>
    {
        if (message.action === "getStats")
        {
            return getStatsForDate(
                message.date || dateKey(),
                message.month || dateKey().slice(0, 7)
            );
        }

        if (message.action === "addSite")
        {
            const domain = normalizeDomain(message.domain);

            if (!domain)
            {
                return {
                    success: false,
                    error: "Некорректный адрес сайта"
                };
            }

            if (!trackedSites.includes(domain))
            {
                trackedSites.push(domain);
                await saveData();
                await updateActiveSite();
            }

            return { success: true };
        }

        if (message.action === "removeSite")
        {
            await stopSession();

            trackedSites = trackedSites.filter(
                site => site !== message.domain
            );

            for (const day of Object.keys(dailyTotals))
            {
                delete dailyTotals[day][message.domain];

                if (Object.keys(dailyTotals[day]).length === 0)
                {
                    delete dailyTotals[day];
                }
            }

            await saveData();
            await updateActiveSite();

            return { success: true };
        }

        if (message.action === "reset")
        {
            dailyTotals = {};

            if (currentSession)
            {
                currentSession.startedAt = Date.now();
            }

            await saveData();
            await saveSession();

            return { success: true };
        }

        return {
            success: false,
            error: "Неизвестная команда"
        };
    })
    .then(sendResponse)
    .catch(error =>
    {
        console.error("SiteTime message error:", error);
        sendResponse({
            success: false,
            error: error.message || "Внутренняя ошибка"
        });
    });

    return true;
});

async function init()
{
    await loadData();
    await updateActiveSite();
}

runExclusive(init);
