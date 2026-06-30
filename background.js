/**
 * Background service worker.
 *
 * In enriched mode: navigates the SAME tab to each profile URL (no new windows),
 * waits for it to load, injects content script, extracts data, then moves on.
 */

let enrichQueue    = [];
let enrichResults  = [];
let enrichActive   = false;
let shouldStop     = false;
let enrichRequirements = [];
let sourceTabId    = null; // The original search results tab
let sourceTabUrl   = null; // URL to go back to after enrichment

function getFacebookPageKey(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('facebook.com') && !host.endsWith('fb.com')) return '';

    const pathname = parsed.pathname.replace(/\/+$/, '');
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length === 0) return '';

    const firstSegment = segments[0].toLowerCase();
    if (firstSegment === 'profile.php') {
      const profileId = parsed.searchParams.get('id');
      return profileId ? `profile.php?id=${profileId}` : 'profile.php';
    }

    return firstSegment;
  } catch (_) {
    return '';
  }
}

function isSameFacebookPage(expectedUrl, actualUrl) {
  const expectedKey = getFacebookPageKey(expectedUrl);
  if (!expectedKey) return false;

  // Direct key match (most common case)
  const actualKey = getFacebookPageKey(actualUrl);
  if (actualKey === expectedKey) return true;

  // Some pages redirect to /pages/Name/ID format — check if our slug appears in the path
  try {
    const actual = new URL(actualUrl);
    const actualPath = actual.pathname.toLowerCase();
    if (actualPath.includes('/' + expectedKey + '/') || actualPath.endsWith('/' + expectedKey)) {
      return true;
    }
  } catch (_) {}

  return false;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  // Forward progress to popup
  if (msg.type === 'SCRAPE_PROGRESS') {
    chrome.runtime.sendMessage(msg).catch(() => {});
  }

  // List collection done — either export or start enrichment
  if (msg.type === 'LIST_COMPLETE') {
    if (!msg.data || msg.data.length === 0) {
      chrome.runtime.sendMessage({
        type: 'SCRAPE_ERROR',
        error: 'No page links found. Go to Facebook Search → Pages tab, search for your target, then start.',
      }).catch(() => {});
      return;
    }

    chrome.storage.local.get(['fbEnrichedMode'], (prefs) => {
      if (prefs.fbEnrichedMode) {
        chrome.storage.local.get(['fbScrapeRequirements'], (requirements) => {
          enrichRequirements = Array.isArray(requirements.fbScrapeRequirements) ? requirements.fbScrapeRequirements : [];

        // Store source tab info so we can return after enrichment
        sourceTabId  = sender.tab ? sender.tab.id : null;
        sourceTabUrl = sender.tab ? sender.tab.url : null;

        enrichQueue   = msg.data;
        enrichResults = [];
        shouldStop    = false;
        runEnrichmentLoop();
        });
      } else {
        // No enrichment — save and return immediately
        chrome.storage.local.set({
          fbScrapedData: msg.data,
          fbScrapeTimestamp: Date.now(),
        });
        chrome.runtime.sendMessage({ type: 'SCRAPE_COMPLETE', data: msg.data, elapsed: 0 }).catch(() => {});
      }
    });
  }

  if (msg.type === 'STOP_SCRAPE') {
    shouldStop = true;
    if (enrichResults.length > 0) {
      chrome.storage.local.set({ fbScrapedData: enrichResults, fbScrapeTimestamp: Date.now() });
      chrome.runtime.sendMessage({ type: 'SCRAPE_COMPLETE', data: enrichResults, elapsed: 0 }).catch(() => {});
    }
  }

  if (msg.type === 'DOWNLOAD_FILE') {
    const { content, filename, mimeType } = msg;
    let dataUrl;

    if (Array.isArray(content)) {
      const bytes = new Uint8Array(content);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      dataUrl = 'data:' + mimeType + ';base64,' + btoa(bin);
    } else {
      const bom     = '\uFEFF';
      const encoder = new TextEncoder();
      const encoded = encoder.encode(bom + content);
      let bin = '';
      for (let i = 0; i < encoded.length; i++) bin += String.fromCharCode(encoded[i]);
      dataUrl = 'data:' + mimeType + ';base64,' + btoa(bin);
    }

    chrome.downloads.download({ url: dataUrl, filename, saveAs: true }, (downloadId) => {
      if (chrome.runtime.lastError) {
        sendResponse({ success: false, error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ success: true, downloadId });
      }
    });
    return true;
  }
});

// ---- Enrichment loop (same-tab navigation) ----

async function runEnrichmentLoop() {
  if (enrichActive || !sourceTabId) return;
  enrichActive = true;
  const startTime = Date.now();

  for (let i = 0; i < enrichQueue.length; i++) {
    if (shouldStop) break;

    const record = enrichQueue[i];

    chrome.runtime.sendMessage({
      type: 'SCRAPE_PROGRESS',
      phase: 'enriching',
      current: i + 1,
      total: enrichQueue.length,
      count: enrichResults.length,
    }).catch(() => {});

    try {
      // Reverted to a more stable navigation timeout
      const enriched = await navigateAndEnrich(sourceTabId, record);

      if (recordMatchesRequirements(enriched)) {
        enrichResults.push(enriched);
      }
    } catch (_) {
      if (recordMatchesRequirements(record)) {
        enrichResults.push(record);
      }
    }

    // Increased stability break between profiles (slightly longer but safer)
    await sleep(200 + Math.random() * 300);
  }

  // Navigate the source tab back to the original search results
  if (sourceTabId && sourceTabUrl) {
    chrome.tabs.update(sourceTabId, { url: sourceTabUrl }).catch(() => {});
  }

  enrichActive = false;

  chrome.storage.local.set({
    fbScrapedData: enrichResults,
    fbScrapeTimestamp: Date.now(),
    fbScrapeElapsed: Date.now() - startTime,
  });

  chrome.runtime.sendMessage({
    type: 'SCRAPE_COMPLETE',
    data: enrichResults,
    elapsed: Date.now() - startTime,
  }).catch(() => {});
}

function recordMatchesRequirements(record) {
  // Hard block "Notifications" AND "Chats" from ever appearing in the results
  const lowerName = (record.name || '').toLowerCase();
  if (lowerName.includes('notifications') || lowerName === 'chats') {
    return false;
  }

  return true;
}

async function navigateAndEnrich(tabId, baseRecord) {
  const profileUrl = baseRecord.url;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (shouldStop) return baseRecord;

    // Increased timeout to 12 seconds - 8s was too fast for FB to load dynamic content
    const result = await attemptNavigateAndEnrich(tabId, profileUrl, baseRecord, 12000);
    if (result.ok) return result.data;

    if (result.reason === 'stopped') return baseRecord;

    if (attempt < 1) {
      await sleep(500); // Give the tab a breather before retry
    }
  }

  return baseRecord;
}

function attemptNavigateAndEnrich(tabId, profileUrl, baseRecord, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    let timeoutId = null;

    const cleanup = () => {
      if (timeoutId) clearTimeout(timeoutId);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };

    const settle = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const fail = (reason) => {
      settle({ ok: false, reason });
    };

    const onUpdated = (updatedId, info) => {
      if (settled || shouldStop || updatedId !== tabId || info.status !== 'complete') return;

      chrome.tabs.get(tabId, (tab) => {
        if (settled || shouldStop) return;

        if (chrome.runtime.lastError || !tab || !tab.url) {
          fail('tab_lookup_failed');
          return;
        }

        if (!isSameFacebookPage(profileUrl, tab.url)) {
          fail('redirect_mismatch');
          return;
        }

        chrome.scripting.executeScript(
          { target: { tabId }, files: ['content.js'] },
          () => {
            if (settled || shouldStop) return;

            if (chrome.runtime.lastError) {
              fail('inject_failed');
              return;
            }

            chrome.tabs.sendMessage(tabId, { type: 'ENRICH_PAGE', waitMs: 800 }, (response) => {
              if (settled || shouldStop) return;

              if (chrome.runtime.lastError || !response || !response.data) {
                fail('message_failed');
                return;
              }

              const responseUrl = response.data.url || tab.url;
              if (!isSameFacebookPage(profileUrl, responseUrl)) {
                fail('response_mismatch');
                return;
              }

              const enrichedName = response.data.name || '';
              const lower = enrichedName.toLowerCase();
              // If enrichment returned a generic FB name, keep the original list-scraped name
              const finalName = (!enrichedName || lower.includes('notifications') || lower === 'chats' || lower.includes('facebook'))
                ? baseRecord.name
                : enrichedName;

              settle({
                ok: true,
                data: {
                  ...baseRecord,
                  ...response.data,
                  name: finalName,
                  url: baseRecord.url,
                },
              });
            });
          }
        );
      });
    };

    chrome.tabs.onUpdated.addListener(onUpdated);

    chrome.tabs.update(tabId, { url: profileUrl }, () => {
      if (settled || shouldStop) return;

      if (chrome.runtime.lastError) {
        fail('navigate_failed');
      }
    });

    timeoutId = setTimeout(() => {
      if (settled || shouldStop) return;
      fail('timeout');
    }, timeoutMs);
  });
}

function sleep(ms) {
  return new Promise(res => setTimeout(res, ms));
}
