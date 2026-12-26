/* ShortURL admin page. Plain JS, no build step.
 *
 * Security: long URLs and referrers are user input. Everything from the API is
 * inserted with textContent (via h()), never innerHTML, so a malicious URL
 * can't run script here. Links are only made clickable if they are http(s).
 */
'use strict';

const CSRF_HEADERS = { 'X-Requested-With': 'shorturl-admin' };
const DAY_MS = 24 * 60 * 60 * 1000;

const state = {
    from: null, // 'YYYY-MM-DD'
    to: null,
    bots: false,
    links: { q: '', status: 'all', sort: 'created', page: 1 },
};

let chart = null;

// ───────── helpers ─────────

/** Creates an element. Strings and numbers become text nodes (never HTML). */
function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') el.className = value;
        else if (key === 'text') el.textContent = value;
        else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
        else el.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of children.flat()) {
        if (child === null || child === undefined || child === false) continue;
        el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
}

const isoDay = (d) => d.toISOString().slice(0, 10);
const fmtNum = (n) => Number(n).toLocaleString();
const fmtDate = (s) => (s ? new Date(s).toLocaleString() : '—');
const isHttpUrl = (s) => /^https?:\/\//i.test(s);

function externalLink(url, text) {
    return isHttpUrl(url)
        ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow' }, text ?? url)
        : h('span', {}, text ?? url);
}

function showBanner(message, kind) {
    const banner = document.getElementById('banner');
    banner.textContent = message;
    banner.className = kind === 'warn' ? 'banner warn' : 'banner';
    banner.hidden = !message;
}

async function api(path, options = {}) {
    // Resolve against location.origin, never the page URL: if the page was opened
    // as http://user:pass@host/admin, relative URLs would inherit the credentials
    // and fetch() rejects those. The browser still sends the cached Basic auth.
    const res = await fetch(new URL(path, location.origin), { credentials: 'same-origin', ...options });
    if (res.status === 401) {
        // Credentials missing or changed: reloading makes the browser prompt again.
        location.reload();
        throw new Error('Not signed in');
    }
    if (res.status === 429) {
        const wait = res.headers.get('Retry-After');
        throw new Error(`Too many requests${wait ? `, try again in ${wait}s` : ''}`);
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
        throw new Error(message || `Request failed (${res.status})`);
    }
    return body;
}

function rangeQuery(extra = {}) {
    const params = new URLSearchParams({ from: state.from, to: state.to, bots: String(state.bots), ...extra });
    return params.toString();
}

function statusBadge(status) {
    return h('span', { class: `badge ${status}` }, status);
}

function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// ───────── building blocks ─────────

function kpi(label, value, sub) {
    return h('div', { class: 'card kpi' },
        h('div', { class: 'label' }, label),
        h('div', { class: 'value' }, fmtNum(value)),
        sub ? h('div', { class: 'sub' }, sub) : null,
    );
}

function breakdownCard(title, items, unknownLabel = 'Unknown') {
    const max = Math.max(1, ...items.map((i) => i.clicks));
    const list = items.length
        ? h('ul', { class: 'breakdown' }, items.map((item) => {
            const bar = h('span');
            bar.style.width = `${(item.clicks / max) * 100}%`;
            return h('li', {},
                h('div', { class: 'row' },
                    h('span', { class: item.value === null ? 'name unknown' : 'name', title: item.value ?? unknownLabel },
                        item.value ?? unknownLabel),
                    h('span', { class: 'count' }, fmtNum(item.clicks)),
                ),
                h('div', { class: 'bar' }, bar),
            );
        }))
        : h('p', { class: 'empty' }, 'No clicks in this range');
    return h('div', { class: 'card' }, h('h2', {}, title), list);
}

function breakdowns(data) {
    return h('div', { class: 'grid-2' },
        breakdownCard('Referrers', data.referrers, 'Direct / unknown'),
        breakdownCard('Browsers', data.browsers),
        breakdownCard('Operating systems', data.os),
        breakdownCard('Devices', data.devices),
    );
}

function clicksChart(points) {
    const canvas = h('canvas', { 'aria-label': 'Clicks per day', role: 'img' });
    const card = h('div', { class: 'card chart-card' }, h('h2', {}, 'Clicks per day'), h('div', { class: 'chart-wrap' }, canvas));

    // Draw after the canvas is in the document so it can size itself.
    queueMicrotask(() => {
        if (chart) chart.destroy();
        if (typeof Chart === 'undefined') return;
        const accent = cssVar('--accent');
        const second = cssVar('--series-2');
        const muted = cssVar('--muted');
        const grid = cssVar('--border');
        chart = new Chart(canvas, {
            type: 'line',
            data: {
                labels: points.map((p) => p.day),
                datasets: [
                    { label: 'Clicks', data: points.map((p) => p.clicks), borderColor: accent, backgroundColor: cssVar('--accent-soft'), fill: true, cubicInterpolationMode: 'monotone', pointRadius: points.length > 45 ? 0 : 2 },
                    { label: 'Unique visitors', data: points.map((p) => p.uniqueVisitors), borderColor: second, backgroundColor: second, cubicInterpolationMode: 'monotone', pointRadius: points.length > 45 ? 0 : 2 },
                ],
            },
            options: {
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { ticks: { color: muted, maxTicksLimit: 10 }, grid: { color: grid } },
                    y: { beginAtZero: true, ticks: { color: muted, precision: 0 }, grid: { color: grid } },
                },
                plugins: { legend: { labels: { color: muted } } },
            },
        });
    });
    return card;
}

// ───────── views ─────────

async function overviewView() {
    const data = await api(`/admin/api/overview?${rangeQuery()}`);
    const t = data.totals;
    const top = data.topLinks.length
        ? h('div', { class: 'table-wrap' }, h('table', {},
            h('thead', {}, h('tr', {}, h('th', {}, 'Code'), h('th', {}, 'Long URL'), h('th', { class: 'num' }, 'Clicks'))),
            h('tbody', {}, data.topLinks.map((l) => h('tr', {},
                h('td', {}, h('a', { href: `#/links/${encodeURIComponent(l.code)}` }, l.code)),
                h('td', { class: 'url', title: l.longUrl }, l.longUrl),
                h('td', { class: 'num' }, fmtNum(l.clicks)),
            ))),
        ))
        : h('p', { class: 'empty' }, 'No clicks in this range');

    return [
        h('h1', {}, 'Overview'),
        h('div', { class: 'kpis' },
            kpi('Clicks', t.clicks, state.bots ? 'bots included' : `${fmtNum(t.botClicks)} bot clicks hidden`),
            kpi('Links', t.links, `${fmtNum(t.activeLinks)} active`),
            kpi('Disabled links', t.disabledLinks),
            kpi('Bot clicks', t.botClicks, 'link previews, crawlers, scripts'),
        ),
        clicksChart(data.clicksPerDay),
        h('div', { class: 'card' }, h('h2', {}, 'Top links'), top),
        breakdowns(data),
    ];
}

async function linksView() {
    const s = state.links;
    const params = new URLSearchParams({ status: s.status, sort: s.sort, page: String(s.page), pageSize: '25', bots: String(state.bots) });
    if (s.q) params.set('q', s.q);
    const data = await api(`/admin/api/links?${params}`);

    let debounce;
    const search = h('input', {
        class: 'search', type: 'search', placeholder: 'Search by code or URL…', value: s.q, 'aria-label': 'Search',
        oninput: (e) => {
            clearTimeout(debounce);
            debounce = setTimeout(() => { s.q = e.target.value.trim(); s.page = 1; render(); }, 300);
        },
    });
    const select = (value, options, onChange, label) => h('select', { 'aria-label': label, onchange: (e) => onChange(e.target.value) },
        options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));

    const rows = data.links.map((l) => h('tr', {},
        h('td', {}, h('a', { href: `#/links/${encodeURIComponent(l.code)}` }, l.code)),
        h('td', { class: 'url', title: l.longUrl }, l.longUrl),
        h('td', { class: 'num' }, fmtNum(l.clicks)),
        h('td', {}, statusBadge(l.status)),
        h('td', {}, fmtDate(l.createdAt)),
        h('td', {}, fmtDate(l.expiresAt)),
        h('td', {}, fmtDate(l.lastClickAt)),
    ));

    const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    const go = (page) => { s.page = page; render(); };

    return [
        h('h1', {}, 'Links'),
        h('div', { class: 'toolbar' },
            search,
            select(s.status, [['all', 'All statuses'], ['active', 'Active'], ['expired', 'Expired'], ['disabled', 'Disabled']],
                (v) => { s.status = v; s.page = 1; render(); }, 'Status'),
            select(s.sort, [['created', 'Newest first'], ['clicks', 'Most clicks']],
                (v) => { s.sort = v; s.page = 1; render(); }, 'Sort'),
        ),
        h('div', { class: 'card' },
            data.links.length
                ? h('div', { class: 'table-wrap' }, h('table', {},
                    h('thead', {}, h('tr', {},
                        h('th', {}, 'Code'), h('th', {}, 'Long URL'), h('th', { class: 'num' }, 'Clicks'),
                        h('th', {}, 'Status'), h('th', {}, 'Created'), h('th', {}, 'Expires'), h('th', {}, 'Last click'))),
                    h('tbody', {}, rows)))
                : h('p', { class: 'empty' }, 'No links match'),
            h('div', { class: 'pager' },
                h('span', {}, `${fmtNum(data.total)} links · page ${data.page} of ${pages}`),
                h('button', { class: 'btn', disabled: data.page <= 1, onclick: () => go(data.page - 1) }, 'Previous'),
                h('button', { class: 'btn', disabled: data.page >= pages, onclick: () => go(data.page + 1) }, 'Next'),
            ),
        ),
        h('p', { class: 'hint' }, 'Click counts are all-time. Search and filters ignore the date range.'),
    ];
}

async function linkView(code) {
    const data = await api(`/admin/api/links/${encodeURIComponent(code)}?${rangeQuery()}`);
    const disabled = data.status === 'disabled';

    const toggle = h('button', {
        class: disabled ? 'btn primary' : 'btn danger',
        onclick: async () => {
            const verb = disabled ? 'enable' : 'disable';
            const question = disabled
                ? `Enable ${data.code} again? It will start redirecting immediately.`
                : `Disable ${data.code}? It will stop redirecting immediately.`;
            if (!confirm(question)) return;
            toggle.disabled = true;
            try {
                const result = await api(`/admin/api/links/${encodeURIComponent(data.code)}/${verb}`, { method: 'POST', headers: CSRF_HEADERS });
                await render();
                if (!result.cacheInvalidated) {
                    showBanner('Saved, but the cache could not be cleared (Redis unreachable). The old state may persist for up to CACHE_TTL.', 'warn');
                }
            } catch (err) {
                toggle.disabled = false;
                showBanner(err.message);
            }
        },
    }, disabled ? 'Enable link' : 'Disable link');

    return [
        h('a', { class: 'back', href: '#/links' }, '← All links'),
        h('div', { class: 'detail-head' },
            h('div', {},
                h('h1', {}, data.code, statusBadge(data.status)),
                h('div', {}, externalLink(data.shortUrl)),
            ),
            toggle,
        ),
        h('div', { class: 'card' },
            h('dl', { class: 'meta' },
                h('div', {}, h('dt', {}, 'Long URL'), h('dd', { class: 'long-url' }, externalLink(data.longUrl))),
                h('div', {}, h('dt', {}, 'Created'), h('dd', {}, fmtDate(data.createdAt))),
                h('div', {}, h('dt', {}, 'Expires'), h('dd', {}, fmtDate(data.expiresAt))),
                h('div', {}, h('dt', {}, 'Disabled'), h('dd', {}, fmtDate(data.disabledAt))),
            ),
        ),
        h('div', { class: 'kpis' },
            kpi('All-time clicks', data.totals.allTimeClicks, state.bots ? 'bots included' : 'bots excluded'),
            kpi('Clicks in range', data.totals.clicks),
            kpi('Bot clicks in range', data.totals.botClicks),
        ),
        clicksChart(data.clicksPerDay),
        breakdowns(data),
    ];
}

// ───────── routing & controls ─────────

function currentRoute() {
    const hash = location.hash.replace(/^#/, '') || '/';
    const detail = hash.match(/^\/links\/([^/?]+)$/);
    if (detail) return { name: 'link', code: decodeURIComponent(detail[1]) };
    if (hash.startsWith('/links')) return { name: 'links' };
    return { name: 'overview' };
}

let renderSeq = 0;

async function render() {
    const seq = ++renderSeq;
    const route = currentRoute();
    document.querySelectorAll('[data-nav]').forEach((a) => {
        a.classList.toggle('active', a.dataset.nav === (route.name === 'overview' ? 'overview' : 'links'));
    });
    showBanner('');
    try {
        const content = route.name === 'link' ? await linkView(route.code)
            : route.name === 'links' ? await linksView()
                : await overviewView();
        if (seq !== renderSeq) return; // a newer render started meanwhile
        document.getElementById('view').replaceChildren(...content);
    } catch (err) {
        if (seq !== renderSeq) return;
        document.getElementById('view').replaceChildren();
        showBanner(err.message);
    }
}

function setRange(days) {
    const to = new Date();
    state.to = isoDay(to);
    state.from = isoDay(new Date(to.getTime() - (days - 1) * DAY_MS));
    syncControls();
    render();
}

function syncControls() {
    document.getElementById('from').value = state.from;
    document.getElementById('to').value = state.to;
    document.getElementById('bots').checked = state.bots;
    const span = Math.round((new Date(state.to) - new Date(state.from)) / DAY_MS) + 1;
    const isToday = state.to === isoDay(new Date());
    document.querySelectorAll('[data-days]').forEach((b) => {
        b.classList.toggle('active', isToday && Number(b.dataset.days) === span);
    });
}

function init() {
    document.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => setRange(Number(b.dataset.days))));
    const onDate = () => {
        const from = document.getElementById('from').value;
        const to = document.getElementById('to').value;
        if (!from || !to) return;
        state.from = from;
        state.to = to;
        syncControls();
        render();
    };
    document.getElementById('from').addEventListener('change', onDate);
    document.getElementById('to').addEventListener('change', onDate);
    document.getElementById('bots').addEventListener('change', (e) => { state.bots = e.target.checked; render(); });
    window.addEventListener('hashchange', render);
    setRange(30);
}

init();
