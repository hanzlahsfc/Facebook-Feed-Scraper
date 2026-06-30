/**
 * Content script — Facebook Feed Scraper
 *
 * Designed for facebook.com/search/top/ feed results.
 * Scrapes posts/posts from the feed, extracts the posting page's name + URL.
 * Only captures pages that have recent activity (active pages).
 */

(() => {
  let isRunning  = false;
  let shouldStop = false;

  function sleep(ms) {
    return new Promise(res => setTimeout(res, ms));
  }

  function extractEmails(text) {
    const raw = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
    return [...new Set(raw)].filter(e =>
      !e.includes('facebook.com') &&
      !e.includes('sentry') &&
      !/\.(png|jpg|gif|svg|webp)$/i.test(e)
    );
  }

  function extractPhones(text) {
    const raw = text.match(/(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}/g) || [];
    return [...new Set(raw)];
  }

  function getPageSlug(url) {
    try {
      const u = new URL(url);
      const path = u.pathname.replace(/\/+$/, '');
      const segments = path.split('/').filter(Boolean);
      if (segments.length === 0) return '';
      const first = segments[0].toLowerCase();
      if (first === 'profile.php') {
        const pid = u.searchParams.get('id');
        return pid ? `profile.php?id=${pid}` : '';
      }
      if (first === 'pages' && segments.length >= 3) return segments[2].toLowerCase();
      if (first === 'photo' || first === 'video' || first === 'reel' || first === 'story') return '';
      return first;
    } catch (_) { return ''; }
  }

  const SKIP_SLUGS = new Set([
    'search', 'watch', 'marketplace', 'gaming', 'groups',
    'events', 'pages', 'bookmarks', 'friends', 'notifications',
    'messages', 'settings', 'help', 'login', 'policies',
    'fundraisers', 'stories', 'reels', 'feed', 'home', 'me',
    'ads', 'explore', 'saved', 'weather', 'news', 'offers',
  ]);

  async function scrapeFeedPosts(maxResults, delayMin, delayMax) {
    const seen = new Set();
    const results = [];
    let noNewCount = 0;
    const MAX_STALE = 10;

    while (isRunning && !shouldStop && results.length < maxResults) {
      const articles = document.querySelectorAll('div[role="article"]');
      let newInThisScroll = 0;

      for (const article of articles) {
        if (results.length >= maxResults) break;

        // Find all links in this post
        const links = article.querySelectorAll('a[href]');

        for (const a of links) {
          let href = a.href || '';
          let url;
          try { url = new URL(href, window.location.href); } catch (_) { continue; }

          const host = url.hostname.toLowerCase();
          if (!host.includes('facebook.com') && !host.endsWith('fb.com')) continue;

          const slug = getPageSlug(href);
          if (!slug || SKIP_SLUGS.has(slug) || seen.has(slug)) continue;

          // Get the link text — likely the page name
          let name = '';
          const titleSpan = a.querySelector('span[dir="auto"]');
          if (titleSpan) {
            name = titleSpan.innerText.trim();
          } else {
            name = a.innerText.trim();
          }

          if (!name || name.length < 2) continue;
          const lower = name.toLowerCase();
          if (lower.includes('notifications') || lower === 'chats' ||
              lower === 'follow' || lower === 'home' || lower === 'groups' ||
              lower === 'see more' || lower === 'see all') continue;

          seen.add(slug);
          results.push({
            name,
            url: 'https://www.facebook.com/' + slug,
            emails: [],
            phones: [],
            website: '',
            address: '',
            description: '',
            post1: '',
            post2: '',
          });
          newInThisScroll++;
          break; // One page per post is enough
        }
      }

      chrome.runtime.sendMessage({
        type: 'SCRAPE_PROGRESS',
        phase: 'scrolling',
        count: results.length,
      });

      if (results.length >= maxResults) break;

      window.scrollBy(0, 1000);
      const waitMs = delayMin + Math.random() * (delayMax - delayMin);
      await sleep(waitMs);

      if (newInThisScroll === 0) {
        noNewCount++;
        if (noNewCount >= MAX_STALE) {
          window.scrollTo(0, document.body.scrollHeight);
          await sleep(3000);
          // Re-check after big scroll
          const recheck = document.querySelectorAll('div[role="article"]');
          if (recheck.length === articles.length) break;
          noNewCount = 0;
        }
      } else {
        noNewCount = 0;
      }
    }
    return results;
  }

  function enrichCurrentPage() {
    const text = document.body.innerText;

    let name = '';
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle && ogTitle.content) {
      name = ogTitle.content.replace(/\s*[\|\-–].*Facebook.*$/i, '').trim();
    }
    if (!name || name.toLowerCase() === 'facebook') {
      const h1 = document.querySelector('h1');
      if (h1) name = h1.textContent.trim();
    }
    if (!name || name.toLowerCase() === 'facebook') {
      name = document.title.split(/[\|\-–]/)[0].replace(/facebook/i, '').trim();
    }

    const emails = extractEmails(text);
    const phones = extractPhones(text);

    let website = '';
    const SOCIAL_SKIP = [
      'facebook.com', 'fb.com', 'instagram.com', 'twitter.com',
      'youtube.com', 'tiktok.com', 'linkedin.com', 'bing.com',
      'google.com', 'apple.com', 'yelp.com', 'tripadvisor.com',
      'doordash.com', 'ubereats.com', 'grubhub.com', 'postmates.com',
      'foursquare.com', 'waze.com', 'yahoo.com', 'messenger.com',
      'whatsapp.com', 'slack.com', 't.me'
    ];

    for (const link of document.querySelectorAll('a[href]')) {
      let href = link.href || '';
      if (!href.startsWith('http')) continue;

      if (href.includes('l.facebook.com/l.php') || href.includes('lm.facebook.com/l.php')) {
        try {
          const redirectUrl = new URL(href);
          const decoded = decodeURIComponent(redirectUrl.searchParams.get('u') || '');
          if (decoded.startsWith('http')) href = decoded;
        } catch (_) {}
      }

      if (!href.startsWith('http')) continue;
      if (SOCIAL_SKIP.some(d => href.includes(d))) continue;

      try {
        const u = new URL(href);
        if (u.hostname && u.hostname.includes('.')) {
          website = u.origin + u.pathname.replace(/\/$/, '');
          break;
        }
      } catch (_) {}
    }

    if (!website) {
      const urlMatch = text.match(/https?:\/\/(?!www\.facebook\.com|l\.facebook)[\w\-]+(\.[\w]{2,})+(\/[^\s]*)*/i);
      if (urlMatch) website = urlMatch[0].trim();
    }

    let description = '';
    const metaDesc = document.querySelector('meta[name="description"]');
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (metaDesc && metaDesc.content) description = metaDesc.content.trim();
    else if (ogDesc && ogDesc.content) description = ogDesc.content.trim();

    const posts = [];
    const postArticles = Array.from(document.querySelectorAll('div[role="article"]'));

    postArticles.forEach(el => {
      if (posts.length >= 2) return;
      const msg = el.querySelector('[data-ad-comet-preview="post_message"]') || el;
      const cleanText = msg.innerText.substring(0, 350).replace(/\s+/g, ' ').trim();
      if (cleanText.length > 20 && !posts.includes(cleanText)) {
        posts.push(cleanText);
      }
    });

    return {
      name,
      emails,
      phones,
      website,
      description: description.substring(0, 400),
      post1: posts[0] || '',
      post2: posts[1] || '',
      url: window.location.href,
      scrapedAt: new Date().toISOString(),
    };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'START_SCRAPE') {
      if (isRunning) { sendResponse({ status: 'already_running' }); return; }
      isRunning  = true;
      shouldStop = false;

      (async () => {
        try {
          const results = await scrapeFeedPosts(
            msg.maxResults || 100,
            msg.delayMin   || 1500,
            msg.delayMax   || 2500
          );
          chrome.runtime.sendMessage({ type: 'LIST_COMPLETE', data: results });
        } catch (err) {
          chrome.runtime.sendMessage({ type: 'SCRAPE_ERROR', error: err.message });
        } finally {
          isRunning = false;
        }
      })();

      sendResponse({ status: 'started' });
      return true;
    }

    if (msg.type === 'ENRICH_PAGE') {
      sleep(msg.waitMs || 3500).then(() => {
        sendResponse({ data: enrichCurrentPage() });
      });
      return true;
    }

    if (msg.type === 'STOP_SCRAPE') {
      shouldStop = true;
      isRunning  = false;
      sendResponse({ status: 'stopped' });
    }
  });
})();
