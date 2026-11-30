// Pages for search engines and Google Shopping, built from the public products table (the one the storefront reads):
// /produkt/<id> (one page per product), /sitemap.xml (home plus every product) and /feed.xml (Merchant
// Center feed). Buying still happens in the storefront: the product page links to /?produkt=<id>.
// Same layout as NEXORA's worker/seo.js; only the catalogue source, labels and brand differ.

const CATEGORY_LABELS = {
  women: 'Damenmode', men: 'Herrenmode', evening: 'Abendkleider', jewelry: 'Schmuck', watches: 'Uhren',
  gifts: 'Geschenke', accessories: 'Accessoires', bags: 'Taschen', scarves: 'Tücher & Schals'
};
// Google product categories (taxonomy ids). Gifts and accessories are mixed, so Google picks those itself.
const GOOGLE_CATEGORIES = { women: '1604', men: '1604', evening: '1604', jewelry: '188', watches: '201', bags: '6551', scarves: '177' };

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (text, max) => {
  const clean = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
};
const euro = cents => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100);
const sized = (url, w) => /^https:\/\/([a-z0-9-]+\.)*(cjdropshipping\.com|aliyuncs\.com)\//i.test(url || '') && !String(url).includes('?') ? `${url}?x-oss-process=image/resize,w_${w}` : url;

// Active products are public (RLS), so the publishable key is enough.
async function catalog(env) {
  const r = await fetch(new URL('/rest/v1/products?select=id,name,category,description,price,image_url,updated_at&active=eq.true&order=created_at.desc', env.SUPABASE_URL), {
    headers: { apikey: env.SUPABASE_ANON_KEY }, cf: { cacheTtl: 300 }
  });
  if (!r.ok) return { updatedAt: null, products: [] };
  const rows = await r.json();
  const products = rows.map(p => ({ id: p.id, name: p.name, category: String(p.category || '').toLowerCase(), description: p.description, priceCents: Math.round(Number(p.price) * 100), imageUrl: p.image_url, images: [], updatedAt: p.updated_at }))
    .filter(p => p.id && p.name && p.priceCents > 0);
  return { updatedAt: products.map(p => p.updatedAt).sort().pop() || null, products };
}

const productUrl = (origin, id) => `${origin}/produkt/${encodeURIComponent(id)}`;

export async function sitemap(env, url) {
  const { updatedAt, products } = await catalog(env);
  const day = (updatedAt || new Date().toISOString()).slice(0, 10);
  const entry = (loc, freq, prio) => `  <url><loc>${esc(loc)}</loc><lastmod>${day}</lastmod><changefreq>${freq}</changefreq><priority>${prio}</priority></url>`;
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[entry(`${url.origin}/`, 'daily', '1.0'), ...products.map(p => entry(productUrl(url.origin, p.id), 'weekly', '0.7'))].join('\n')}
</urlset>`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}

export async function feed(env, url) {
  const { products } = await catalog(env);
  const items = products.filter(p => p.imageUrl).map(p => {
    const category = GOOGLE_CATEGORIES[p.category];
    const extra = [...new Set((p.images || []).filter(u => u && u !== p.imageUrl))].slice(0, 5)
      .map(u => `<g:additional_image_link>${esc(sized(u, 1200))}</g:additional_image_link>`).join('');
    return `<item>
<g:id>${esc(p.id)}</g:id>
<title>${esc(plain(p.name, 150))}</title>
<description>${esc(plain(p.description || p.name, 5000))}</description>
<link>${esc(productUrl(url.origin, p.id))}</link>
<g:image_link>${esc(sized(p.imageUrl, 1200))}</g:image_link>${extra}
<g:availability>in_stock</g:availability>
<g:price>${(Number(p.priceCents) / 100).toFixed(2)} EUR</g:price>
<g:condition>new</g:condition>
<g:brand>SAKANVIP</g:brand>
<g:identifier_exists>no</g:identifier_exists>${category ? `\n<g:google_product_category>${category}</g:google_product_category>` : ''}
<g:product_type>${esc(CATEGORY_LABELS[p.category] || p.category || '')}</g:product_type>
<g:shipping><g:country>DE</g:country><g:price>0.00 EUR</g:price></g:shipping>
</item>`;
  }).join('\n');
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>SAKANVIP</title>
<link>${url.origin}/</link>
<description>SAKANVIP Produkt-Feed</description>
${items}
</channel>
</rss>`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}

export async function productPage(env, url, id) {
  const { products } = await catalog(env);
  const p = products.find(x => x.id === id);
  if (!p) return new Response('<!doctype html><meta charset="utf-8"><title>Nicht gefunden | SAKANVIP</title><p>Dieser Artikel ist nicht mehr verfügbar. <a href="/">Zur Startseite</a></p>', { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const label = CATEGORY_LABELS[p.category] || 'Kollektion';
  const pageUrl = productUrl(url.origin, p.id);
  const image = p.imageUrl ? sized(p.imageUrl, 1200) : `${url.origin}/og-image.jpg`;
  const description = plain(`${p.name} für ${euro(p.priceCents)} bei SAKANVIP. Kostenlose Lieferung in die EU. ${p.description || ''}`, 155);
  const related = products.filter(x => x.category === p.category && x.id !== p.id).slice(0, 4);
  const buy = `/?produkt=${encodeURIComponent(p.id)}`;
  const data = {
    '@context': 'https://schema.org', '@type': 'Product', name: p.name, sku: p.id, category: label, url: pageUrl,
    description: plain(p.description || p.name, 5000), image: [image], brand: { '@type': 'Brand', name: 'SAKANVIP' },
    offers: {
      '@type': 'Offer', url: pageUrl, price: (Number(p.priceCents) / 100).toFixed(2), priceCurrency: 'EUR',
      availability: 'https://schema.org/InStock', itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: 'SAKANVIP' },
      shippingDetails: { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: '0.00', currency: 'EUR' }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'DE' } }
    }
  };
  const html = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(p.name)} – ${esc(euro(p.priceCents))} | SAKANVIP</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(pageUrl)}">
<meta property="og:type" content="product"><meta property="og:site_name" content="SAKANVIP"><meta property="og:url" content="${esc(pageUrl)}">
<meta property="og:title" content="${esc(p.name)}"><meta property="og:description" content="${esc(description)}"><meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.png"><meta name="theme-color" content="#0f0d14">
<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<style>
:root{--ink:#0f0d14;--gold:#d4af37;--ivory:#f3e9d2;--muted:#b9ae9a}*{box-sizing:border-box}
body{margin:0;background:var(--ink);color:var(--ivory);font:15px/1.6 Inter,system-ui,-apple-system,Segoe UI,sans-serif}
a{color:inherit}header{display:flex;justify-content:space-between;align-items:center;padding:18px 5vw;border-bottom:1px solid #d4af3755}
.brand{font:500 26px Georgia,serif;letter-spacing:.18em;text-decoration:none;color:var(--gold)}header a.back{font-size:13px;text-decoration:none;color:var(--muted)}
.crumbs{width:min(1150px,90%);margin:20px auto 0;font-size:13px;color:var(--muted)}.crumbs a{color:var(--gold);text-decoration:none}
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:44px;width:min(1150px,90%);margin:22px auto 0}
.pic{aspect-ratio:4/5;border:1px solid #d4af3766;overflow:hidden;background:#1a1620}.pic img{width:100%;height:100%;object-fit:cover}
.cat{color:var(--gold);font-size:12px;letter-spacing:.2em;text-transform:uppercase}h1{font:400 clamp(30px,4vw,44px)/1.1 Georgia,serif;margin:10px 0 14px}
.price{font:500 28px Georgia,serif;color:#f1d58a;margin:0}.note{color:var(--muted);font-size:13px;margin:4px 0 22px}
.buy{display:inline-block;padding:14px 26px;background:linear-gradient(135deg,#f0d78a,#b8902f);color:#1a140a;font-weight:700;letter-spacing:.12em;text-transform:uppercase;font-size:12px;text-decoration:none}
.desc{margin-top:28px;border-top:1px solid #d4af3744;padding-top:16px;color:#ddd3c0}h2{font:400 24px Georgia,serif;margin:0 0 8px}
.more{width:min(1150px,90%);margin:50px auto 60px}.more ul{list-style:none;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.more a{display:flex;flex-direction:column;gap:6px;text-decoration:none}.more img{width:100%;aspect-ratio:4/5;object-fit:cover;border:1px solid #d4af3755}.more b{color:#f1d58a;font-weight:500}
@media(max-width:760px){main{grid-template-columns:1fr;gap:22px}.more ul{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style></head><body>
<header><a class="brand" href="/">SAKANVIP</a><a class="back" href="/#${esc(p.category)}">← Alle ${esc(label)}</a></header>
<nav class="crumbs" aria-label="Brotkrumen"><a href="/">Startseite</a> / <a href="/#${esc(p.category)}">${esc(label)}</a> / ${esc(p.name)}</nav>
<main>
<div class="pic">${p.imageUrl ? `<img src="${esc(sized(p.imageUrl, 960))}" alt="${esc(p.name)}" width="960" height="1200">` : ''}</div>
<div><p class="cat">${esc(label)}</p><h1>${esc(p.name)}</h1><p class="price">${esc(euro(p.priceCents))}</p>
<p class="note">Endpreis · kostenlose Lieferung in die EU</p>
<a class="buy" href="${esc(buy)}">Größe wählen und kaufen</a>
${p.description ? `<div class="desc"><h2>Details</h2><p>${esc(plain(p.description, 2000))}</p></div>` : ''}</div>
</main>
${related.length ? `<section class="more"><h2>Mehr aus ${esc(label)}</h2><ul>${related.map(x => `<li><a href="/produkt/${encodeURIComponent(x.id)}">${x.imageUrl ? `<img src="${esc(sized(x.imageUrl, 360))}" alt="${esc(x.name)}" loading="lazy" width="360" height="450">` : ''}<span>${esc(x.name)}</span><b>${esc(euro(x.priceCents))}</b></a></li>`).join('')}</ul></section>` : ''}
</body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600' } });
}
