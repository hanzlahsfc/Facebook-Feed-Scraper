/**
 * Popup script — UI logic for start/stop/export controls.
 */

document.addEventListener('DOMContentLoaded', () => {

  const btnStart         = document.getElementById('btnStart');
  const btnStop          = document.getElementById('btnStop');
  const btnCSV           = document.getElementById('btnCSV');
  const btnJSON          = document.getElementById('btnJSON');
  const btnCopy          = document.getElementById('btnCopy');
  const maxResultsInput  = document.getElementById('maxResults');
  const enrichedCheckbox = document.getElementById('enrichedMode');
  const requireEmailCheckbox   = document.getElementById('requireEmail');
  const requirePhoneCheckbox   = document.getElementById('requirePhone');
  const requireWebsiteCheckbox  = document.getElementById('requireWebsite');
  const delayMinInput    = document.getElementById('delayMin');
  const delayMaxInput    = document.getElementById('delayMax');
  const progressSection  = document.getElementById('progressSection');
  const progressBar      = document.getElementById('progressBar');
  const progressText     = document.getElementById('progressText');
  const progressCount    = document.getElementById('progressCount');
  const elapsedTimeEl    = document.getElementById('elapsedTime');
  const exportSection    = document.getElementById('exportSection');
  const exportCount      = document.getElementById('exportCount');
  const errorBanner      = document.getElementById('errorBanner');
  const errorText        = document.getElementById('errorText');
  const errorClose       = document.getElementById('errorClose');
  const statusText       = document.getElementById('statusText');
  const btnToggleCols    = document.getElementById('btnToggleColumns');
  const columnSelector   = document.getElementById('columnSelector');
  const statsBar         = document.getElementById('statsBar');
  const statsDuration    = document.getElementById('statsDuration');
  const statsRate        = document.getElementById('statsRate');
  const previewSection   = document.getElementById('previewSection');
  const previewHead      = document.getElementById('previewHead');
  const previewBody      = document.getElementById('previewBody');
  const previewNote      = document.getElementById('previewNote');
  const btnClosePreview  = document.getElementById('btnClosePreview');

  let collectedData  = [];
  let scrapeStart    = 0;
  let elapsedTimer   = null;
  let totalElapsed   = 0;

  // ---- Load persisted data ----

  chrome.storage.local.get(['fbScrapedData', 'fbScrapeTimestamp', 'fbScrapeRequirements', 'fbEnrichedMode'], (result) => {
    if (result.fbScrapedData && result.fbScrapedData.length > 0) {
      collectedData = result.fbScrapedData;
      showExportSection(collectedData.length);
      showPreview();
      const ago = timeSince(result.fbScrapeTimestamp);
      statusText.textContent = `${collectedData.length} records from ${ago}`;
    }

    if (result.fbEnrichedMode) enrichedCheckbox.checked = true;

    const requirements = Array.isArray(result.fbScrapeRequirements) ? result.fbScrapeRequirements : [];
    requireEmailCheckbox.checked = requirements.includes('emails');
    requirePhoneCheckbox.checked = requirements.includes('phones');
    requireWebsiteCheckbox.checked = requirements.includes('website');
  });

  enrichedCheckbox.addEventListener('change', () => {
    chrome.storage.local.set({ fbEnrichedMode: enrichedCheckbox.checked });
  });

  requireEmailCheckbox.addEventListener('change', persistRequirements);
  requirePhoneCheckbox.addEventListener('change', persistRequirements);
  requireWebsiteCheckbox.addEventListener('change', persistRequirements);

  // ---- Event listeners ----

  btnStart.addEventListener('click', startScraping);
  btnStop.addEventListener('click', stopScraping);
  btnCSV.addEventListener('click', () => exportData('csv'));
  btnJSON.addEventListener('click', () => exportData('json'));
  btnCopy.addEventListener('click', copyToClipboard);
  errorClose.addEventListener('click', () => errorBanner.classList.add('hidden'));
  btnToggleCols.addEventListener('click', () => {
    columnSelector.classList.toggle('hidden');
    btnToggleCols.textContent = columnSelector.classList.contains('hidden') ? 'Columns ▾' : 'Columns ▴';
  });
  btnClosePreview.addEventListener('click', () => previewSection.classList.add('hidden'));

  // ---- Listen for messages from background / content ----

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'SCRAPE_PROGRESS') updateProgress(msg);
    if (msg.type === 'SCRAPE_COMPLETE')  onScrapeComplete(msg.data, msg.elapsed);
    if (msg.type === 'SCRAPE_ERROR')     { showError(msg.error); resetUI(); }
  });

  // ---- Core ----

  async function startScraping() {
    const tab = await getActiveTab();
    if (!tab || !tab.url || !tab.url.includes('facebook.com')) {
      showError('Please navigate to a Facebook search results page first.');
      return;
    }

    hideError();
    collectedData = [];
    exportSection.classList.add('hidden');
    previewSection.classList.add('hidden');

    btnStart.classList.add('hidden');
    btnStop.classList.remove('hidden');
    progressSection.classList.remove('hidden');
    progressBar.classList.add('indeterminate');
    progressText.textContent = 'Scrolling search results...';
    progressCount.textContent = '0 found';
    elapsedTimeEl.textContent = '0:00';
    statusText.textContent = 'Running...';

    scrapeStart = Date.now();
    startElapsedTimer();

    const maxResults = parseInt(maxResultsInput.value, 10) || 100;
    const delayMin   = parseInt(delayMinInput.value, 10)   || 400;
    const delayMax   = parseInt(delayMaxInput.value, 10)   || 900;
    const requiredFields = getRequiredFields();

    chrome.storage.local.set({ fbScrapeRequirements: requiredFields });

    chrome.tabs.sendMessage(tab.id, {
      type: 'START_SCRAPE',
      maxResults,
      delayMin,
      delayMax,
      requiredFields,
    }, (response) => {
      if (chrome.runtime.lastError) {
        showError('Could not connect. Refresh the Facebook page and try again.');
        resetUI();
      }
    });
  }

  function stopScraping() {
    getActiveTab().then(tab => {
      if (tab) chrome.tabs.sendMessage(tab.id, { type: 'STOP_SCRAPE' });
    });
    chrome.runtime.sendMessage({ type: 'STOP_SCRAPE' });
    statusText.textContent = 'Stopped.';
    resetUI();
  }

  function updateProgress(data) {
    progressCount.textContent = `${data.count || 0} found`;

    if (data.phase === 'scrolling') {
      progressText.textContent = 'Scrolling and collecting links...';
    } else if (data.phase === 'enriching') {
      progressBar.classList.remove('indeterminate');
      const pct = data.total > 0 ? Math.round((data.current / data.total) * 100) : 0;
      progressBar.style.width = pct + '%';
      progressText.textContent = `Enriching profiles... (${data.current}/${data.total})`;
    }
  }

  function onScrapeComplete(data, elapsed) {
    collectedData = data || [];
    totalElapsed  = elapsed || (Date.now() - scrapeStart);
    stopElapsedTimer();
    resetUI();

    if (collectedData.length > 0) {
      showExportSection(collectedData.length);
      showPreview();
      showStats();
      statusText.textContent = `Done — ${collectedData.length} records extracted`;
    } else {
      statusText.textContent = 'No records found.';
    }
  }

  // ---- Export ----

  function getSelectedColumns() {
    return Array.from(columnSelector.querySelectorAll('input:checked')).map(cb => cb.value);
  }

  function getRequiredFields() {
    const requiredFields = [];
    if (requireEmailCheckbox.checked) requiredFields.push('emails');
    if (requirePhoneCheckbox.checked) requiredFields.push('phones');
    if (requireWebsiteCheckbox.checked) requiredFields.push('website');
    return requiredFields;
  }

  function persistRequirements() {
    chrome.storage.local.set({ fbScrapeRequirements: getRequiredFields() });
  }

  async function exportData(format) {
    if (!collectedData.length) { showError('No data to export.'); return; }

    const selectedKeys = getSelectedColumns();
    const timestamp    = new Date().toISOString().slice(0, 10);
    let filename, content, mimeType;

    if (format === 'csv') {
      content  = Export.toCSV(collectedData, selectedKeys);
      filename = `facebook-data-${timestamp}.csv`;
      mimeType = 'text/csv;charset=utf-8';
    } else {
      content  = Export.toJSON(collectedData, selectedKeys);
      filename = `facebook-data-${timestamp}.json`;
      mimeType = 'application/json;charset=utf-8';
    }

    chrome.runtime.sendMessage({ type: 'DOWNLOAD_FILE', content, filename, mimeType }, (res) => {
      if (res && res.success) {
        statusText.textContent = `Exported ${collectedData.length} records as ${format.toUpperCase()}`;
      } else {
        showError('Download failed: ' + (res?.error || 'unknown error'));
      }
    });
  }

  async function copyToClipboard() {
    if (!collectedData.length) { showError('No data to copy.'); return; }
    const tsv = Export.toTSV(collectedData, getSelectedColumns());
    try {
      await navigator.clipboard.writeText(tsv);
      statusText.textContent = `Copied ${collectedData.length} records to clipboard`;
      btnCopy.textContent = 'Copied!';
      setTimeout(() => { btnCopy.textContent = 'Copy'; }, 1500);
    } catch (err) {
      showError('Copy failed: ' + err.message);
    }
  }

  // ---- Preview ----

  function showPreview() {
    if (!collectedData.length) return;
    previewSection.classList.remove('hidden');

    const cols = Export.COLUMNS;
    previewHead.innerHTML = '<tr>' + cols.map(c => `<th>${c.header}</th>`).join('') + '</tr>';

    const maxPreview = 25;
    const rows = collectedData.slice(0, maxPreview);
    previewBody.innerHTML = rows.map(record =>
      '<tr>' + cols.map(c => {
        const val = record[c.key];
        const str = Array.isArray(val) ? val.join(', ') : (val != null ? String(val) : '');
        const esc = str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        return `<td title="${esc}">${esc || '—'}</td>`;
      }).join('') + '</tr>'
    ).join('');

    previewNote.textContent = collectedData.length > maxPreview
      ? `Showing ${maxPreview} of ${collectedData.length} records`
      : `${collectedData.length} records`;
  }

  // ---- Stats ----

  function showStats() {
    if (totalElapsed > 0 && collectedData.length > 0) {
      statsBar.classList.remove('hidden');
      statsDuration.textContent = `Duration: ${formatDuration(totalElapsed)}`;
      const rate = (collectedData.length / (totalElapsed / 1000)).toFixed(1);
      statsRate.textContent = `${rate} records/sec`;
    }
  }

  // ---- Timer ----

  function startElapsedTimer() {
    stopElapsedTimer();
    elapsedTimer = setInterval(() => {
      elapsedTimeEl.textContent = formatDuration(Date.now() - scrapeStart);
    }, 1000);
  }

  function stopElapsedTimer() {
    if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }
  }

  // ---- Helpers ----

  function getActiveTab() {
    return chrome.tabs.query({ active: true, currentWindow: true }).then(tabs => tabs[0]);
  }

  function showExportSection(count) {
    exportSection.classList.remove('hidden');
    exportCount.textContent = `(${count} records)`;
  }

  function showError(msg)  { errorText.textContent = msg; errorBanner.classList.remove('hidden'); }
  function hideError()     { errorBanner.classList.add('hidden'); }

  function resetUI() {
    btnStart.classList.remove('hidden');
    btnStop.classList.add('hidden');
    progressSection.classList.add('hidden');
    progressBar.classList.remove('indeterminate');
    progressBar.style.width = '0%';
    stopElapsedTimer();
  }

  function formatDuration(ms) {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function timeSince(ts) {
    if (!ts) return 'unknown time';
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.floor(h / 24)}d ago`;
  }
});
