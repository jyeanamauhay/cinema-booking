const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const safe = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`), peso = n => '₱' + n.toLocaleString('en-PH');
const time = m => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'am' : 'pm'}`;
const D = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], nice = (d, o = { weekday: 'long', month: 'long', day: 'numeric' }) => new Date(d + 'T00:00').toLocaleDateString('en-PH', o);
let role, today, day, show, picked = [], tab, first = true;
const toast = t => { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2800); };
async function api(url, method = 'GET', data) {
  let r; try { r = await fetch('/api/' + url, { method, headers: data ? { 'Content-Type': 'application/json' } : {}, body: data && JSON.stringify(data) }); } catch { throw Error('Cannot reach the server. Try again.'); }
  const j = await r.json().catch(() => ({ error: 'Something went wrong. Try again.' }));
  if (r.status === 401 && url !== 'login') { role = null; login(); } if (!r.ok) throw Error(j.error); return j;
}
const go = f => async (...a) => { try { await f(...a); } catch (e) { toast(e.message); } };
const plus = n => { const d = new Date(today + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const days = () => `<div class="days np">${Array.from({ length: 7 }, (_, i) => plus(i)).map((d, i) => `<button data-day="${d}" aria-pressed="${d === day}"><b>${nice(d, { day: 'numeric', month: 'short' })}</b>${i ? nice(d, { weekday: 'short' }) : 'Today'}</button>`).join('')}</div>`;

function login() {
  $('#app').innerHTML = `<main class="login" style="max-width:none"><div class="tick"><div><h1>Movie<br>Ticket</h1><p>Sell seats at the counter, or run the week's schedule.</p></div><form novalidate><label>Username<input name="username" autocomplete="username" autocapitalize="none"></label><label>Password<input name="password" type="password" autocomplete="current-password"></label><button class="btn">Sign in</button><div><p style="font-size:1rem;margin-bottom:8px">Just looking? Open the demo as</p><div class="demo"><button type="button" data-demo="cashier">Cashier</button><button type="button" data-demo="manager">Manager</button></div></div><p class="err" style="margin:0" role="alert"></p></form></div></main>`;
  const f = $('form'), enter = async () => { try { role = (await api('login', 'POST', { username: f.username.value, password: f.password.value })).role; start(); } catch (e) { $('.err').textContent = e.message; } };
  f.onsubmit = e => { e.preventDefault(); enter(); };
  $$('[data-demo]').forEach(b => b.onclick = () => { f.username.value = b.dataset.demo; f.password.value = b.dataset.demo + '123'; enter(); });
}
const tabs = { cashier: { sell: 'Sell tickets' }, manager: { plan: 'Schedule', movies: 'Movies', prices: 'Prices' } };
function frame(html) {
  $('#app').innerHTML = `<header class="bar"><span class="logo">MovieTicket</span>${Object.entries(tabs[role]).map(([k, v]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ''}>${v}</button>`).join('')}<button class="out" id="out">Sign out</button></header><main>${html}</main>`;
  $('#out').onclick = go(async () => { await api('logout', 'POST'); role = null; login(); }); $$('[data-tab]').forEach(b => b.onclick = () => open(b.dataset.tab)); $$('[data-day]').forEach(b => b.onclick = () => { day = b.dataset.day; open(tab); });
}
const pages = {
  async sell() {
    let l = await api('shows?day=' + day);
    if (first) { first = false; if (l.every(s => s.over)) { day = plus(1); l = await api('shows?day=' + day); } } /* late at night, open on tomorrow */
    const by = Object.values(Object.groupBy ? Object.groupBy(l, s => s.movie_id) : l.reduce((o, s) => ((o[s.movie_id] ??= []).push(s), o), {}));
    frame(`<h1>${day === today ? 'Showing today' : nice(day)}</h1>${days()}<div class="films">${by.map(g => `<article class="film"><div class="poster a${g[0].art}"><b>${safe(g[0].name)}</b></div><div><h3>${safe(g[0].name)}</h3><p>${g[0].length} min, ${safe(g[0].language)}</p><div class="times">${g.map(s => `<button data-show="${s.id}" ${s.over || s.sold >= s.seats ? 'disabled' : ''}><b>${time(s.start)}</b>${s.over ? 'Started' : s.sold >= s.seats ? 'Sold out' : `${s.format}, hall ${s.hall}`}</button>`).join('')}</div></div></article>`).join('') || '<p>No shows on this day.</p>'}</div>`);
    $$('[data-show]').forEach(b => b.onclick = go(() => seats(b.dataset.show)));
  },
  async plan() {
    const [l, m] = await Promise.all([api('shows?day=' + day), api('movies')]);
    frame(`<h1>Schedule</h1>${days()}<section class="panel"><h2>Add a show</h2><br><form class="form"><label>Movie<select name="movie_id">${m.map(x => `<option value="${x.id}">${safe(x.name)}</option>`).join('')}</select></label><label>Format<select name="format"></select></label><label>Hall<select name="hall"><option>1</option><option>2</option><option>3</option></select></label><label>Start<input name="start" type="time" value="09:00" min="08:00" max="22:00" required></label><button class="btn">Add show</button></form><p class="err" role="alert"></p></section>
    <section class="panel tw"><table><thead><tr><th>Time</th><th>Movie</th><th>Format</th><th>Hall</th><th>Sold</th><th></th></tr></thead><tbody>${l.sort((a, b) => a.start - b.start || a.hall - b.hall).map(s => `<tr><td>${time(s.start)}</td><td>${safe(s.name)}</td><td>${s.format}</td><td>${s.hall}</td><td>${s.sold} of ${s.seats}</td><td><button class="lnk" data-view="${s.id}">Bookings</button>${s.sold ? '' : `<button class="lnk" data-del="${s.id}">Remove</button>`}</td></tr>`).join('') || '<tr><td colspan="6">No shows on this day.</td></tr>'}</tbody></table></section>`);
    const f = $('form'), fm = () => f.format.innerHTML = (m.find(x => x.id == f.movie_id.value)?.formats ?? '').split(' ').map(x => `<option>${x}</option>`).join(''); fm(); f.movie_id.onchange = fm;
    f.onsubmit = async e => { e.preventDefault(); const [h, n] = f.start.value.split(':'); try { await api('shows', 'POST', { movie_id: f.movie_id.value, format: f.format.value, hall: f.hall.value, start: h * 60 + +n, day }); await pages.plan(); toast('Show added'); } catch (x) { $('.err') && ($('.err').textContent = x.message); } };
    $$('[data-del]').forEach(b => b.onclick = go(async () => { if (confirm('Remove this show?')) { await api('shows/' + b.dataset.del, 'DELETE'); await pages.plan(); toast('Show removed'); } }));
    $$('[data-view]').forEach(b => b.onclick = go(async () => { const s = await api('shows/' + b.dataset.view); frame(`<button class="lnk np" id="back">Back to schedule</button><h1>${safe(s.name)}</h1><p>${nice(s.day)}, ${time(s.start)}, hall ${s.hall}</p><section class="panel tw"><table><thead><tr><th>Ticket</th><th>Seat</th><th>Price</th></tr></thead><tbody>${s.tickets.map(t => `<tr><td>${t.code}</td><td>${t.seat}</td><td>${peso(t.price)}</td></tr>`).join('') || '<tr><td colspan="3">No tickets sold yet.</td></tr>'}</tbody></table></section>`); $('#back').onclick = () => open('plan'); }));
  },
  async movies() {
    const m = await api('movies');
    frame(`<h1>Movies</h1><section class="panel"><h2>Add a movie</h2><br><form class="form" novalidate><label>Title<input name="title" maxlength="60"></label><label>Length in minutes<input name="len" type="number" value="110"></label><label>Language<input name="language" value="English" maxlength="30"></label><label>First day<input name="starts" type="date" value="${today}"></label><label>Last day<input name="ends" type="date" value="${plus(21)}"></label><div class="ch">${['2D', '3D', '4DX'].map((x, i) => `<label><input type="checkbox" name="fm" value="${x}" ${i ? '' : 'checked'}>${x}</label>`).join('')}</div><button class="btn">Add movie</button></form><p class="err" role="alert"></p></section><br><div class="films">${m.map(x => `<article class="film"><div class="poster a${x.art}"><b>${safe(x.name)}</b></div><div><h3>${safe(x.name)}</h3><p>${x.length} min, ${safe(x.language)}</p><p>${x.formats.split(' ').join(', ')}</p><p>${x.ends > '2090' ? 'Open run' : 'Until ' + nice(x.ends, { month: 'long', day: 'numeric' })}</p></div></article>`).join('')}</div>`);
    const f = $('form'), v = n => f.elements[n].value; f.onsubmit = async e => { e.preventDefault(); try { await api('movies', 'POST', { name: v('title'), length: v('len'), language: v('language'), starts: v('starts'), ends: v('ends'), formats: $$('[name=fm]:checked').map(x => x.value) }); await pages.movies(); toast('Movie added. Give it a show in Schedule.'); } catch (x) { $('.err') && ($('.err').textContent = x.message); } };
  },
  async prices() {
    const p = await api('prices');
    frame(`<h1>Prices</h1><p style="margin-top:10px">Standard seats. Gold seats cost one and a half times as much. Changes save when you leave a box.</p><section class="panel tw"><table><thead><tr><th>Day</th><th>2D</th><th>3D</th><th>4DX</th></tr></thead><tbody>${D.map((d, i) => `<tr><td>${d}</td>${['2D', '3D', '4DX'].map(f => `<td><input type="number" min="1" max="5000" aria-label="${d} ${f}" data-f="${f}" data-w="${i}" value="${p.find(x => x.format === f && x.weekday === i).price}"></td>`).join('')}</tr>`).join('')}</tbody></table></section>`);
    $$('[data-f]').forEach(i => i.onchange = async () => { try { await api('prices', 'PUT', { format: i.dataset.f, weekday: i.dataset.w, price: i.value }); i.defaultValue = i.value; toast('Price saved'); } catch (e) { i.value = i.defaultValue; toast(e.message); } });
  }
};
async function seats(id) {
  show = await api('shows/' + id); picked = [];
  const row = (k, n) => Array.from({ length: n }, (_, i) => k + (i + 1)).map(s => `<button class="seat ${k === 'G' ? 'g' : ''}" data-seat="${s}" aria-pressed="false" aria-label="Seat ${s}" ${show.taken.includes(s) ? 'disabled' : ''}>${s.slice(1)}</button>`).join('');
  frame(`<button class="lnk" id="back">Back to shows</button><h1>${safe(show.name)}</h1><p>${nice(show.day)}, ${time(show.start)}, ${show.format}, hall ${show.hall}</p><div class="desk"><div class="hall"><div class="screen">Screen</div><p>Standard, ${peso(show.price)}</p><div class="seats">${row('S', show.standard)}</div><p>Gold, ${peso(show.gold_price)}</p><div class="seats">${row('G', show.gold)}</div></div><aside class="side"><h2>Order</h2><div id="sum" aria-live="polite"></div><button class="btn" id="sell">Sell tickets</button></aside></div>`);
  const cost = s => s[0] === 'G' ? show.gold_price : show.price, sum = () => { $('#sum').innerHTML = (picked.map(s => `<div class="r"><span>${s[0] === 'G' ? 'Gold' : 'Standard'} ${s.slice(1)}</span><span>${peso(cost(s))}</span></div>`).join('') || '<p style="margin:10px 0">Choose up to 10 seats.</p>') + `<div class="r tt"><span>Total</span><span>${peso(picked.reduce((a, s) => a + cost(s), 0))}</span></div>`; $('#sell').disabled = !picked.length; }; sum();
  $('#back').onclick = () => open('sell');
  $$('[data-seat]').forEach(b => b.onclick = () => { const s = b.dataset.seat; if (picked.includes(s)) picked = picked.filter(x => x !== s); else if (picked.length < 10) picked.push(s); else return toast('Ten seats is the limit for one sale.'); b.setAttribute('aria-pressed', picked.includes(s)); sum(); });
  $('#sell').onclick = async () => { $('#sell').disabled = true; try { done(await api(`shows/${id}/book`, 'POST', { seats: picked })); } catch (e) { if (role) await go(seats)(id); toast(e.message); } };
}
function done(r) {
  frame(`<h1>${r.tickets.length === 1 ? 'Ticket sold' : r.tickets.length + ' tickets sold'}</h1><p>Collect ${peso(r.total)}.</p><div class="stubs">${r.tickets.map(t => `<article class="stub"><div><h2>${safe(show.name)}</h2><p>${nice(show.day)}, ${time(show.start)}</p><p>${show.format}, hall ${show.hall}, ${peso(t.price)}</p><p>${t.code}</p></div><div>${t.seat[0] === 'G' ? 'Gold' : 'Standard'}<b>${t.seat.slice(1)}</b></div></article>`).join('')}</div><div class="np"><button class="btn y" id="pr">Print</button> <button class="btn" id="nx">Next customer</button></div>`);
  $('#pr').onclick = () => print(); $('#nx').onclick = () => open('sell'); scrollTo(0, 0);
}
const open = go(async t => { tab = t; await pages[t](); });
const start = () => open(Object.keys(tabs[role])[0]);
api('me').then(m => { role = m.role; today = day = m.today; role ? start() : login(); }).catch(e => toast(e.message));
