let trackedSites = [];
let totals = {};
let currentSession = null;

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
        .filter(site =>
            host === site || host.endsWith("." + site))
        .sort((a, b) => b.length - a.length)[0] || null;
}

async function saveTotals()
{
    await chrome.storage.local.set({
        trackedSites,
        totals
    });
}

async function saveSession()
{
    await chrome.storage.session.set({
        currentSession
    });
}

async function loadData()
{
    const local = await chrome.storage.local.get([
        "trackedSites",
        "totals"
    ]);

    const session = await chrome.storage.session.get(
        "currentSession"
    );

    trackedSites = local.trackedSites || [];
    totals = local.totals || {};
    currentSession = session.currentSession || null;
}

async function stopSession()
{
    if (currentSession)
    {
        const elapsed = Math.max(
            0,
            Date.now() - currentSession.startedAt
        );

        totals[currentSession.domain] =
            (totals[currentSession.domain] || 0) + elapsed;

        currentSession = null;

        await saveTotals();
        await saveSession();
    }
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

    const window = await chrome.windows.getLastFocused();

    if (!window || !window.focused)
    {
        return;
    }

    const tabs = await chrome.tabs.query({
        active: true,
        windowId: window.id
    });

    if (!tabs.length || !tabs[0].url)
    {
        return;
    }

    const host = normalizeDomain(tabs[0].url);

    if (!host)
    {
        return;
    }

    const tracked = getTrackedDomain(host);

    if (tracked)
    {
        await startSession(tracked);
    }
}

chrome.tabs.onActivated.addListener(async () =>
{
    await updateActiveSite();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) =>
{
    if (changeInfo.url && tab.active)
    {
        await updateActiveSite();
    }
});

chrome.windows.onFocusChanged.addListener(async (windowId) =>
{
    if (windowId === chrome.windows.WINDOW_ID_NONE)
    {
        await stopSession();
    }
    else
    {
        await updateActiveSite();
    }
});

chrome.alarms.create("checkpoint", {
    periodInMinutes: 1
});

chrome.alarms.onAlarm.addListener(async (alarm) =>
{
    if (alarm.name !== "checkpoint" || !currentSession)
    {
        return;
    }

    const domain = currentSession.domain;

    const elapsed = Math.max(
        0,
        Date.now() - currentSession.startedAt
    );

    totals[domain] = (totals[domain] || 0) + elapsed;

    currentSession.startedAt = Date.now();

    await saveTotals();
    await saveSession();
});

chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) =>
    {
        (async () =>
        {
            if (message.action === "getStats")
            {
                const result = { ...totals };

                if (currentSession)
                {
                    const elapsed = Math.max(
                        0,
                        Date.now() - currentSession.startedAt
                    );

                    result[currentSession.domain] =
                        (result[currentSession.domain] || 0) +
                        elapsed;
                }

                sendResponse({
                    trackedSites,
                    totals: result,
                    currentDomain: currentSession
                        ? currentSession.domain
                        : null
                });
            }

            if (message.action === "addSite")
            {
                const domain = normalizeDomain(message.domain);

                if (!domain)
                {
                    sendResponse({
                        success: false,
                        error: "Некорректный адрес сайта"
                    });

                    return;
                }

                if (!trackedSites.includes(domain))
                {
                    trackedSites.push(domain);

                    await saveTotals();
                    await updateActiveSite();
                }

                sendResponse({ success: true });
            }

            if (message.action === "removeSite")
            {
                await stopSession();

                trackedSites = trackedSites.filter(
                    site => site !== message.domain
                );

                delete totals[message.domain];

                await saveTotals();
                await updateActiveSite();

                sendResponse({ success: true });
            }

            if (message.action === "reset")
            {
                totals = {};

                if (currentSession)
                {
                    currentSession.startedAt = Date.now();
                }

                await saveTotals();
                await saveSession();

                sendResponse({ success: true });
            }
        })();

        return true;
    }
);

async function init()
{
    await loadData();

    currentSession = null;

    await saveSession();
    await updateActiveSite();
}

init();
