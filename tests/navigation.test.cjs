const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const cname = fs.readFileSync(path.join(root, 'CNAME'), 'utf8').trim();
const siteOrigin = `https://${cname}`;
const languages = ['en', 'de', 'fr', 'es', 'pt', 'ru', 'ar'];
const pages = ['', 'services', 'first-time-importers', 'tiktok-sellers',
  'amazon-sellers', 'wholesalers', 'chain-stores', 'process', 'about',
  'faq', 'contact', 'sitemap'];
const origins = [
  { base: `${siteOrigin}/`, prefix: '/' },
  { base: 'https://edwarder2017.github.io/yws/', prefix: '/yws/' },
];

let checked = 0;

for (const language of languages) {
  for (const page of pages) {
    const dirRel = [language === 'en' ? '' : language, page].filter(Boolean).join('/');
    const urlRel = dirRel ? `${dirRel}/` : '';
    const relative = [dirRel, 'index.html'].filter(Boolean).join('/');
    const filename = path.join(root, relative);
    const html = fs.readFileSync(filename, 'utf8');

    const options = [...html.matchAll(/<option value="([^"]*)"[^>]*>([A-Z]{2})<\/option>/g)]
      .map((match) => ({ value: match[1], textContent: match[2] }));
    assert.equal(options.length, languages.length, relative);

    const links = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>/g)]
      .filter((match) => !match[0].includes('id="langHintLink"'));

    for (const href of [...links.map((match) => match[1]), ...options.map((option) => option.value)]) {
      if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(href)) continue;
      assert.ok(href, `${relative}: empty link`);
      assert.ok(!href.includes('index.html'), `${relative}: link should use clean directory URL, got ${href}`);

      for (const { base, prefix } of origins) {
        const currentUrl = new URL(urlRel, base);
        const target = new URL(href, currentUrl);
        assert.ok(target.pathname.startsWith(prefix), `${relative}: ${href} escaped ${prefix} -> ${target.pathname}`);
        const subPath = target.pathname.slice(prefix.length);
        const destFile = path.join(root, subPath, subPath.endsWith('/') || !subPath ? 'index.html' : '');
        assert.ok(fs.statSync(destFile).isFile(), `${relative}: ${href} -> ${destFile} must exist`);
        if (target.hash) {
          const content = fs.readFileSync(destFile, 'utf8');
          assert.ok(content.includes(`id="${decodeURIComponent(target.hash.slice(1))}"`),
            `${relative}: missing anchor ${href} in ${destFile}`);
        }
      }
      checked++;
    }

    // Verify language switcher targets
    for (const option of options) {
      const targetLanguage = option.textContent.toLowerCase();
      const expectedDir = [targetLanguage === 'en' ? '' : targetLanguage, page].filter(Boolean).join('/');
      const expectedRel = expectedDir ? `${expectedDir}/` : '';
      for (const { base } of origins) {
        assert.equal(
          new URL(option.value, new URL(urlRel, base)).href,
          new URL(expectedRel, base).href,
          `${relative}: switch to ${targetLanguage}`
        );
      }
    }

    // Verify local images resolve to real files
    for (const m of html.matchAll(/<img\b[^>]*src="([^"]*)"[^>]*>/g)) {
      if (/^https?:/i.test(m[1])) continue;
      const imgFile = path.resolve(path.dirname(filename), m[1]);
      assert.ok(fs.statSync(imgFile).isFile(), `${relative}: missing image ${m[1]}`);
    }

    // Verify homepage specifics: estimator anchor + active calculator listeners + 01 — 08 seal
    if (!page) {
      assert.match(html, /<a class="more" href="#estimator">/);
      assert.match(html, /calcForm\.addEventListener\("input", updateCalc\)/, `${relative}: missing calc input listener`);
      assert.match(html, /if \(calcForm \|\| cut\) \{ updateCalc\(\); \}/, `${relative}: missing initial updateCalc()`);
      assert.ok(!html.includes('01 — 06'), `${relative}: stale 01 — 06 seal`);

      // Execute inline script in a lightweight DOM sandbox to confirm updateCalc() runs and computes expected figures
      const i18nJson = html.match(/<script id="i18n"[^>]*>([\s\S]*?)<\/script>/)[1];
      const inlineJs = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
      const defaults = {
        cPrice: '2.40', cQty: '200', cUnits: '20', cCbm: '0.055',
        cFreight: '88', cDuty: '7.5', cInspect: '120', cHandling: '1.20', cCut: '15',
      };
      const els = { i18n: { textContent: i18nJson }, calcForm: { addEventListener: () => {} } };
      for (const [k, v] of Object.entries(defaults)) els[k] = { value: v, addEventListener: () => {} };
      for (const id of ['outUnit', 'outTotal', 'outCartons', 'outCbm', 'outFreight', 'outDuty', 'outExtras',
        'segGoods', 'segFreight', 'segDuty', 'segFees', 'pctGoods', 'pctFreight', 'pctDuty', 'pctFees',
        'shareCall', 'introNonGoods', 'cutPct', 'leverOut']) {
        els[id] = { textContent: '', innerHTML: '', style: {} };
      }
      vm.runInNewContext(inlineJs, {
        document: {
          getElementById: (id) => els[id] || null,
          querySelectorAll: () => [],
          documentElement: { lang: language },
          addEventListener: () => {},
        },
        window: { addEventListener: () => {}, location: { href: '' } },
        navigator: { languages: [language] },
        location: { hash: '' },
        sessionStorage: { getItem: () => null, setItem: () => {} },
      });
      assert.equal(els.outUnit.textContent, '$3.48', `${relative}: outUnit mismatch`);
      assert.equal(els.outTotal.textContent, '$696', `${relative}: outTotal mismatch`);
      assert.equal(els.pctGoods.textContent, '69%', `${relative}: pctGoods mismatch`);
    }

    // Verify sitemap page has 14 clickable links and no stale SITE_ORIGIN note
    if (page === 'sitemap') {
      const main = html.match(/<main>([\s\S]*?)<\/main>/)[1];
      const mainLinks = main.match(/<a\b[^>]*href="/g) || [];
      assert.equal(mainLinks.length, 14, `${relative}: expected 14 clickable sitemap links`);
      assert.ok(!main.includes('SITE_ORIGIN'), `${relative}: stale SITE_ORIGIN developer note`);
    }

    // Verify pageshow bfcache reset and language hint helper
    assert.match(html, /addEventListener\("pageshow"/, `${relative}: missing pageshow langSel reset`);
    const helper = html.match(/function targetHref\(want\)\{[\s\S]*?\n  \}/);
    assert.ok(helper, `${relative}: missing language hint helper`);
    for (const hash of ['', '#estimator']) {
      const targetHref = vm.runInNewContext(`(${helper[0]})`, {
        document: {
          querySelectorAll: (selector) => {
            assert.equal(selector, '#langSel option');
            return options;
          },
        },
        location: { hash },
      });
      for (const option of options) {
        assert.equal(targetHref(option.textContent.toLowerCase()), option.value + hash);
      }
      assert.equal(targetHref('zh'), null);
    }

    // Verify non-EN pages do not retain untranslated English foot-brand paragraph
    if (language !== 'en') {
      assert.ok(!html.includes('Sourcing and logistics for small-batch importers.'), `${relative}: untranslated foot-brand`);
    }

    // Verify canonical, og:url, hreflang match CNAME origin and no broken 404 third-party assets remain
    const expectedCanonical = `${siteOrigin}/${urlRel}`;
    assert.ok(html.includes(`rel="canonical" id="canonicalLink" href="${expectedCanonical}"`), `${relative}: canonical mismatch`);
    assert.ok(html.includes(`property="og:url" id="ogUrl" content="${expectedCanonical}"`), `${relative}: og:url mismatch`);
    assert.ok(!html.includes('https://www.ywssourcing.com'), `${relative}: stale www canonical/hreflang URL`);
    assert.ok(!html.includes('aka.doubaocdn.com'), `${relative}: broken doubaocdn og:image`);
    assert.ok(!html.includes('miaoda.feishu.cn'), `${relative}: broken feishu font URL`);
  }
}

// Verify sitemap.xml and robots.txt match CNAME origin
const sitemapXml = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
assert.ok(!sitemapXml.includes('https://www.ywssourcing.com'), 'sitemap.xml: stale www URLs');
assert.equal((sitemapXml.match(new RegExp(`<loc>${siteOrigin.replace('.', '\\.')}/`, 'g')) || []).length, 84, 'sitemap.xml: expected 84 apex locs');

const robotsTxt = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
assert.ok(robotsTxt.includes(`Sitemap: ${siteOrigin}/sitemap.xml`), 'robots.txt: Sitemap URL must match CNAME');

// Verify 404.html links
const html404 = fs.readFileSync(path.join(root, '404.html'), 'utf8');
const links404 = [...html404.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>/g)].map((m) => m[1]);
assert.ok(links404.length >= 18, '404.html should list all pages and languages');
for (const href of links404) {
  assert.ok(href.startsWith('/'), `404.html: expected root-relative path, got ${href}`);
  const dest = path.join(root, href.slice(1), 'index.html');
  assert.ok(fs.statSync(dest).isFile(), `404.html: broken target ${href}`);
}

console.log(`Passed: ${languages.length * pages.length} pages, ${checked} local links (${siteOrigin} + GitHub Pages subpath), SEO canonical/sitemap/robots, anchors, 404, and calculator.`);
