# Facebook Feed Scraper

A Chrome extension that scrapes active business pages from Facebook search **feed** results (`/search/top/`). Unlike page-catalog scrapers, this only captures businesses that have **recent posts** — meaning they're active and more likely to engage.

## How It Works

1. Navigate to `facebook.com/search/top/?q=restaurants+in+cleveland`
2. Open the extension popup and click **Start Scraping**
3. The extension scrolls the feed, finds posts, and extracts the **page that posted** each one
4. Optional **Enriched Mode**: visits each page's About section to extract email, phone, and website
5. Export results as CSV, JSON, or copy to clipboard

## Why Feed Scraping?

Facebook's Pages tab shows every page that matches your search — including abandoned/dead pages. The feed/top results only show pages that have **recently posted**, filtering for active businesses automatically.

## Installation

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the `Facebook_Feed_Scraper` folder
4. Navigate to a Facebook search top results page and start scraping

## Usage Notes

- Use **enriched mode** sparingly — visiting each page's About section takes time
- Without enrichment, the extension just collects names and Facebook URLs (fast)
- The feed scrolls slower than the Pages tab; adjust scroll speed settings as needed
