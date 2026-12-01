'use strict';
const $ = (t, p = {}, ...k) => {
  const e = document.createElement(t);
  for (const [a, v] of Object.entries(p)) a.startsWith('on') ? e.addEventListener(a.slice(2), v) : e.setAttribute(a, v);
  e.append(...k.flat().filter((x) => x != null && x !== false));
  return e;
};
const api = async (u, m = 'GET', b) => {
  const r = await fetch('/api' + u, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b && JSON.stringify(b) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong.');
  return d;
};
const I = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10', explore: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5',
  user: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21a8 8 0 0116 0', cog: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4',
  heart: 'M12 20s-7-4.6-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.4-7 10-7 10z', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
};
const ic = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = `<path d="${d}"/>`; return s; };
const ago = (t) => { const s = (Date.now() - t) / 1e3; return s < 60 ? 'now' : s < 3600 ? (s / 60 | 0) + 'm' : s < 86400 ? (s / 3600 | 0) + 'h' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
const left = (t) => { const s = (t - Date.now()) / 1e3; return s < 3600 ? Math.max(1, Math.ceil(s / 60)) + 'm' : s < 86400 ? Math.ceil(s / 3600) + 'h' : Math.ceil(s / 86400) + 'd'; };
const toast = (m) => { const t = $('div', { class: 'toast', role: 'status' }, m); document.body.append(t); setTimeout(() => t.remove(), 3000); };
const avatar = (u) => $('a', { class: 'av', href: '#/u/' + u.handle, 'aria-label': u.name }, (u.name || u.handle)[0].toUpperCase());
const app = document.getElementById('app');
let me = null;

function post(p) {
  let cnt;
  const like = $('button', { class: 'act' + (p.liked ? ' on' : ''), 'aria-label': 'Like', onclick: async () => {
    try { const r = await api(`/posts/${p.id}/like`, 'POST'); like.classList.toggle('on', r.liked); cnt.textContent = r.likes || ''; } catch (e) { toast(e.message); }
  } }, ic(I.heart), (cnt = $('span', {}, p.likes || '')));
  const del = p.handle === me.handle && $('button', { class: 'act', 'aria-label': 'Delete post', onclick: async () => {
    if (!confirm('Delete this post for good?')) return;
    try { await api('/posts/' + p.id, 'DELETE'); el.remove(); } catch (e) { toast(e.message); }
  } }, ic(I.trash));
  const el = $('article', { class: 'post' }, avatar(p), $('div', {},
    $('div', { class: 'meta' }, $('b', {}, p.name), $('a', { href: '#/u/' + p.handle }, '@' + p.handle), ago(p.created), p.expires && $('span', {}, 'gone in ' + left(p.expires))),
    $('div', { class: 'body' }, p.body), $('div', {}, like, del)));
  return el;
}

function feed(tab) {
  const list = $('div'), more = $('button', { class: 'btn ghost more', hidden: '' }, 'Load more'), el = $('div', {}, list, more);
  let last = 0;
  const load = async () => {
    more.disabled = true;
    try {
      const { posts } = await api(`/feed?tab=${encodeURIComponent(tab)}&before=${last}`);
      list.append(...posts.map(post));
      if (posts.length) last = posts.at(-1).id;
      more.hidden = posts.length < 30;
      if (!list.children.length) list.append($('p', { class: 'empty' }, tab === 'home' ? 'Nothing here yet. Post something, or follow people from Explore.' : 'No posts yet.'));
    } catch (e) { toast(e.message); }
    more.disabled = false;
  };
  more.onclick = load;
  return { el, reset: () => { list.replaceChildren(); last = 0; return load(); } };
}

function composer(onPost) {
  const t = $('textarea', { placeholder: "What's happening?", maxlength: 300, rows: 2, 'aria-label': 'Post text' });
  const ttl = $('select', { 'aria-label': 'Auto-delete' }, ...[['0', 'Keep until I delete'], ['3600000', 'Vanish in 1 hour'], ['86400000', 'Vanish in 24 hours'], ['604800000', 'Vanish in 7 days']].map(([v, l]) => $('option', { value: v }, l)));
  const n = $('span', { class: 'n' }, '300'), b = $('button', { class: 'btn', disabled: '' }, 'Post');
  t.oninput = () => { n.textContent = 300 - t.value.length; b.disabled = !t.value.trim(); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
  b.onclick = async () => {
    b.disabled = true;
    try { await api('/posts', 'POST', { body: t.value, ttl: +ttl.value }); t.value = ''; t.oninput(); onPost(); } catch (e) { toast(e.message); b.disabled = false; }
  };
  return $('div', { class: 'compose' }, avatar(me), $('div', {}, t, $('div', { class: 'row' }, ttl, n, b)));
}

async function profile(main, h) {
  try {
    const u = await api('/u/' + encodeURIComponent(h)), f = feed('@' + u.handle);
    const fb = !u.you && $('button', { class: 'btn' + (u.follows ? ' ghost' : ''), onclick: async () => {
      try { const r = await api(`/u/${u.handle}/follow`, 'POST'); fb.textContent = r.follows ? 'Following' : 'Follow'; fb.classList.toggle('ghost', r.follows); } catch (e) { toast(e.message); }
    } }, u.follows ? 'Following' : 'Follow');
    main.append($('header', {}, u.name), $('div', { class: 'prof' }, $('div', { class: 'top' }, avatar(u), fb), $('h2', {}, u.name), $('div', { class: 'meta' }, '@' + u.handle),
      u.bio && $('p', { class: 'body' }, u.bio), $('div', { class: 'meta' }, `${u.following} following`, `${u.followers} followers`)), f.el);
    f.reset();
  } catch (e) { main.append($('p', { class: 'empty' }, e.message)); }
}

function settings(main) {
  const nm = $('input', { value: me.name, maxlength: 40, 'aria-label': 'Display name' }), bio = $('textarea', { rows: 3, maxlength: 160, placeholder: 'Bio', 'aria-label': 'Bio' });
  bio.value = me.bio || '';
  const pw = $('input', { type: 'password', placeholder: 'Password to confirm', autocomplete: 'current-password' });
  main.append($('header', {}, 'Settings'), $('div', { class: 'set' },
    $('h3', {}, 'Profile'), nm, bio,
    $('button', { class: 'btn', onclick: async () => { try { me = await api('/me', 'PATCH', { name: nm.value, bio: bio.value }); toast('Saved'); } catch (e) { toast(e.message); } } }, 'Save changes'),
    $('h3', {}, 'Your data'), $('p', {}, 'Download everything stored about you.'), $('a', { class: 'btn ghost', href: '/api/export', download: 'hush-export.json' }, 'Download my data'),
    $('h3', {}, 'Account'), $('button', { class: 'btn ghost', onclick: async () => { await api('/logout', 'POST'); me = null; render(); } }, 'Log out'),
    $('h3', {}, 'Delete account'), $('p', {}, 'Permanently removes your profile, posts, likes and follows.'), pw,
    $('button', { class: 'btn danger', onclick: async () => {
      if (!confirm('Delete your account permanently?')) return;
      try { await api('/me', 'DELETE', { password: pw.value }); me = null; render(); } catch (e) { toast(e.message); }
    } }, 'Delete my account')));
}

async function side(el) {
  el.append($('div', { class: 'card' }, $('h3', {}, 'Built to stay out of your way'), $('ul', {}, ...['No ads or trackers', 'No email required', 'IP addresses are never stored', 'Posts can delete themselves'].map((t) => $('li', {}, t)))));
  try {
    const { users } = await api('/who');
    if (users.length) el.prepend($('div', { class: 'card' }, $('h3', {}, 'Who to follow'), ...users.map((u) => $('a', { class: 'who', href: '#/u/' + u.handle }, $('b', {}, u.name), $('div', { class: 'meta' }, '@' + u.handle)))));
  } catch {}
}

function authView() {
  let reg = false;
  const box = $('div', { class: 'auth' });
  const draw = () => {
    const h = $('input', { placeholder: 'Handle', autocomplete: 'username', maxlength: 20, autocapitalize: 'none', 'aria-label': 'Handle' });
    const nm = $('input', { placeholder: 'Display name (optional)', maxlength: 40, 'aria-label': 'Display name' });
    const pw = $('input', { type: 'password', placeholder: 'Password, 10+ characters', autocomplete: reg ? 'new-password' : 'current-password', 'aria-label': 'Password' });
    const err = $('p', { class: 'err', role: 'alert' });
    const go = async () => {
      try { me = await api(reg ? '/register' : '/login', 'POST', { handle: h.value.trim(), name: nm.value.trim(), password: pw.value }); location.hash = '#/home'; render(); } catch (e) { err.textContent = e.message; }
    };
    pw.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    box.replaceChildren($('h1', {}, 'hush'), $('p', {}, 'A quieter place to post. No ads, no trackers, no email needed.'), h, reg && nm, pw, err,
      $('button', { class: 'btn', onclick: go }, reg ? 'Create account' : 'Log in'),
      $('button', { class: 'link', onclick: () => { reg = !reg; draw(); } }, reg ? 'Have an account? Log in' : 'New here? Create an account'));
  };
  draw();
  return box;
}

function navEl() {
  const items = [['home', 'Home'], ['explore', 'Explore'], ['u/' + me.handle, 'Profile'], ['settings', 'Settings']];
  const icon = { home: 'home', explore: 'explore', 'u/': 'user', settings: 'cog' };
  return $('nav', {}, $('a', { class: 'logo', href: '#/home' }, 'hush'),
    ...items.map(([h, l]) => $('a', { href: '#/' + h, class: location.hash === '#/' + h || (h === 'home' && !location.hash) ? 'on' : '', 'aria-label': l }, ic(I[icon[h.slice(0, 2) === 'u/' ? 'u/' : h]]), $('span', {}, l))),
    $('a', { class: 'cta', href: '#/home' }, 'Post'));
}

function render() {
  if (!me) return app.replaceChildren(authView());
  const [p, a] = (location.hash.slice(2) || 'home').split('/'), main = $('main'), aside = $('aside');
  app.replaceChildren($('div', { class: 'shell' }, navEl(), main, aside));
  window.scrollTo(0, 0);
  side(aside);
  if (p === 'explore') { const f = feed('explore'); main.append($('header', {}, 'Explore'), f.el); f.reset(); }
  else if (p === 'u') profile(main, a);
  else if (p === 'settings') settings(main);
  else { const f = feed('home'); main.append($('header', {}, 'Home'), composer(() => f.reset()), f.el); f.reset(); }
}

addEventListener('hashchange', render);
api('/me').then((u) => { me = u; }).catch(() => {}).finally(render);
