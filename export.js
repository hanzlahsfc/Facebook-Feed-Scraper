/**
 * Export module — CSV, JSON, and TSV generation for Facebook scraped data.
 */

const Export = (() => {
  const COLUMNS = [
    { key: 'name',        header: 'Business Name' },
    { key: 'emails',      header: 'Emails'        },
    { key: 'phones',      header: 'Phones'        },
    { key: 'website',     header: 'Website'       },
    { key: 'description', header: 'Description'   },
    { key: 'post1',       header: 'Latest Post 1' },
    { key: 'post2',       header: 'Latest Post 2' },
    { key: 'url',         header: 'Facebook URL'  },
    { key: 'scrapedAt',   header: 'Scraped At'    },
  ];

  function filterColumns(selectedKeys) {
    if (!selectedKeys || selectedKeys.length === 0) return COLUMNS;
    return COLUMNS.filter(c => selectedKeys.includes(c.key));
  }

  function normalizeValue(record, key) {
    const val = record[key];
    if (Array.isArray(val)) return val.join(' | ');
    return val != null ? String(val) : '';
  }

  function csvEscape(value) {
    const str = String(value ?? '');
    if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function toCSV(records, selectedKeys) {
    const cols   = filterColumns(selectedKeys);
    const header = cols.map(c => csvEscape(c.header)).join(',');
    const rows   = records.map(r => cols.map(c => csvEscape(normalizeValue(r, c.key))).join(','));
    return [header, ...rows].join('\r\n');
  }

  function toJSON(records, selectedKeys) {
    const cols = filterColumns(selectedKeys);
    return JSON.stringify(
      records.map(r => {
        const obj = {};
        for (const c of cols) obj[c.key] = r[c.key] ?? null;
        return obj;
      }),
      null, 2
    );
  }

  function toTSV(records, selectedKeys) {
    const cols   = filterColumns(selectedKeys);
    const header = cols.map(c => c.header).join('\t');
    const rows   = records.map(r => cols.map(c => normalizeValue(r, c.key)).join('\t'));
    return [header, ...rows].join('\n');
  }

  return { toCSV, toJSON, toTSV, COLUMNS };
})();
