/*
 * Aurora on its own server.
 * Gives the page the same `claude.use("db" | "user" | "downloads")` it uses inside Claude,
 * backed by this server's API, plus sign-in, accounts and the accountant's view-only mode.
 */
(function () {
  'use strict';
  const LANG = (() => { try { return localStorage.getItem('kusht-lang') === 'en' ? 'en' : 'hy'; } catch (e) { return 'hy'; } })();
  const T = {
    hy: {
      signIn: 'Մուտք', user: 'Օգտանուն', pass: 'Գաղտնաբառ', enter: 'Մտնել', wrong: 'Սխալ օգտանուն կամ գաղտնաբառ։',
      many: 'Շատ փորձեր։ Փորձիր 15 րոպեից։', setupH: 'Ստեղծիր սեփականատիրոջ հաշիվը', setupP: 'Սա արվում է մեկ անգամ։ Կոդը կա սերվերի կարգավորումներում (SETUP_TOKEN)։',
      code: 'Կարգավորման կոդ', name: 'Անուն', pass8: 'Գաղտնաբառ (առնվազն 8 նիշ)', create: 'Ստեղծել և մտնել', offline: 'Սերվերը չի պատասխանում։ Ստուգիր կապը և թարմացրու էջը։',
      logout: 'Ելք', accounts: 'Հաշիվներ', close: 'Փակել', roleAdmin: 'Սեփականատեր', roleViewer: 'Հաշվապահ (միայն դիտել)', roleManager: 'Մենեջեր (ներկայություն)',
      addUser: 'Ավելացնել հաշիվ', save: 'Պահել', del: 'Ջնջել', resetPw: 'Նոր գաղտնաբառ', you: 'դու', newPw: 'Նոր գաղտնաբառը (8+ նիշ)',
      confirmDel: 'Ջնջե՞լ այս հաշիվը։', done: 'Պահված է։', dataH: 'Տվյալներ', exp: 'Ներբեռնել բոլոր տվյալները', imp: 'Ներմուծել Aurora-ի ֆայլը',
      impEmpty: 'Ներմուծել։ Ընտրիր Claude-ի Aurora-ից ներբեռնված aurora-data-....json ֆայլը։', impReplace: 'Բազան դատարկ չէ։ Ներմուծելը կփոխարինի բոլոր ներկա տվյալները (պահուստը ավտոմատ կպահվի)։ Շարունակե՞լ։',
      impOk: n => `Ներմուծված է ${n} փաստաթուղթ։`, roBar: 'Միայն դիտելու մուտք', roNo: 'Սա միայն դիտելու մուտք է, ոչինչ չի պահվում։', myPw: 'Փոխել իմ գաղտնաբառը', oldPw: 'Ներկա գաղտնաբառը',
      err: 'Չստացվեց', userHint: 'Լատինատառ, առանց բացատի', install: 'Հեռախոսում՝ Chrome → ⋮ → Add to Home screen'
    },
    en: {
      signIn: 'Sign in', user: 'Username', pass: 'Password', enter: 'Sign in', wrong: 'Wrong username or password.',
      many: 'Too many attempts. Try again in 15 minutes.', setupH: 'Create the owner account', setupP: 'This is done once. The code is in the server settings (SETUP_TOKEN).',
      code: 'Setup code', name: 'Name', pass8: 'Password (at least 8 characters)', create: 'Create and sign in', offline: 'The server is not answering. Check the connection and reload.',
      logout: 'Sign out', accounts: 'Accounts', close: 'Close', roleAdmin: 'Owner', roleViewer: 'Accountant (view only)', roleManager: 'Manager (attendance)',
      addUser: 'Add account', save: 'Save', del: 'Delete', resetPw: 'New password', you: 'you', newPw: 'New password (8+ characters)',
      confirmDel: 'Delete this account?', done: 'Saved.', dataH: 'Data', exp: 'Download all data', imp: 'Import an Aurora file',
      impEmpty: 'Import. Choose the aurora-data-....json file downloaded from Aurora in Claude.', impReplace: 'The database is not empty. Importing replaces all current data (a backup is kept automatically). Continue?',
      impOk: n => `Imported ${n} documents.`, roBar: 'View-only access', roNo: 'This is view-only access; nothing is saved.', myPw: 'Change my password', oldPw: 'Current password',
      err: 'Failed', userHint: 'Latin letters, no spaces', install: 'On a phone: Chrome → ⋮ → Add to Home screen'
    }
  }[LANG];
  const ROLE_LABEL = { admin: T.roleAdmin, viewer: T.roleViewer, manager: T.roleManager };

  async function call(method, url, body) {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Aurora': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let j = null; try { j = await r.json(); } catch (e) { /* empty */ }
    if (!r.ok) { const e = new Error((j && j.error) || r.statusText); e.status = r.status; e.code = r.status === 403 ? 'permission-denied' : r.status === 401 ? 'revoked' : 'save_failed'; throw e; }
    return j;
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- styles for the adapter's own screens ---------- */
  const css = `
  .au-gate{position:fixed;inset:0;z-index:1000;background:#4a1529;display:grid;place-items:center;padding:20px;font-family:"Inter","Noto Sans Armenian",system-ui,sans-serif}
  .au-card{background:#fff;color:#1c191b;border-radius:18px;padding:28px 26px;width:min(380px,100%);box-shadow:0 20px 60px rgba(0,0,0,.25)}
  .au-card h1{margin:0 0 4px;font-size:26px;font-weight:600;letter-spacing:-.01em}.au-card .au-sub{margin:0 0 20px;color:#655f65;font-size:14px}
  .au-card label{display:block;font-size:13px;font-weight:600;margin:12px 0 6px}
  .au-card input,.au-dlg input,.au-dlg select{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:11px 12px;border:1px solid #d9d2d7;border-radius:10px;background:#fff;color:#1c191b}
  .au-card input:focus,.au-dlg input:focus,.au-dlg select:focus{outline:2px solid #8a1f42;outline-offset:1px;border-color:#8a1f42}
  .au-btn{appearance:none;border:0;border-radius:10px;background:#8a1f42;color:#fff;font:inherit;font-weight:600;font-size:15px;min-height:46px;padding:0 18px;cursor:pointer}
  .au-btn:hover{background:#74193a}.au-btn.au-ghost{background:#f6f3f5;color:#1c191b}.au-btn.au-ghost:hover{background:#ece6ea}.au-btn.au-danger{background:#fff;color:#b3261e;border:1px solid #e8c9c6}
  .au-card .au-btn{width:100%;margin-top:20px}.au-msg{min-height:20px;margin-top:12px;font-size:14px;color:#b3261e}
  .au-acct{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
  .au-acct button{appearance:none;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:none;color:inherit;font:inherit;font-size:12px;font-weight:600;border-radius:10px;min-height:36px;padding:0 10px;cursor:pointer}
  .au-acct .au-who{font-size:12px;opacity:.8;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  @media(min-width:1024px){.hbar .au-acct{order:5;margin:12px 10px 0;color:var(--spine-ink)}}
  @media(max-width:1023px){.hbar .au-acct .au-who{display:none}.hbar .au-acct{color:var(--spine-ink)}}
  .au-mgrbar{display:flex;justify-content:flex-end;gap:8px;margin:0 0 10px;color:var(--ink,#1c191b)}
  body.mgprev .au-mgrbar{display:none}
  .au-dlg{border:0;border-radius:18px;padding:0;width:min(640px,calc(100vw - 24px));max-height:calc(100vh - 40px);box-shadow:0 20px 60px rgba(0,0,0,.3);color:#1c191b;font-family:"Inter","Noto Sans Armenian",system-ui,sans-serif}
  .au-dlg::backdrop{background:rgba(30,10,18,.45)}
  .au-dlg .au-in{padding:22px 22px 18px}.au-dlg h2{margin:0 0 14px;font-size:20px}.au-dlg h3{margin:22px 0 10px;font-size:15px}
  .au-row{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;padding:12px 0;border-top:1px solid #eee7eb}
  .au-row .au-meta{font-size:13px;color:#655f65}.au-row .au-act{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
  .au-row .au-act .au-btn{min-height:36px;font-size:13px;padding:0 10px}
  .au-form{display:grid;grid-template-columns:1fr 1fr;gap:10px}.au-form .au-full{grid-column:1/-1}
  .au-form label{font-size:12px;font-weight:600;display:block;margin-bottom:4px;color:#655f65}
  @media(max-width:560px){.au-form{grid-template-columns:1fr}}
  .au-foot{display:flex;justify-content:space-between;gap:10px;margin-top:18px;flex-wrap:wrap}
  .au-note{font-size:13px;color:#655f65;margin:6px 0 0}
  /* accountant: nothing that writes is offered */
  .robar{display:flex;align-items:baseline;gap:10px;margin:0 0 22px;padding:12px 16px;background:var(--soft);border-left:3px solid var(--ochre);border-radius:10px;font-size:14px}
  body.ro :is(#addBtn,#stAdd,#addRec,#mnUpd,#cashUpd,#hrFromEd,#cpReimb,#fSave,#fDel,#sSave,#pSave,#bsSave,#mAdd,.mDel,[data-pay],[data-paid],[data-taxpay],section:has(#bkpBtn),#mgOpen){display:none!important}
  body.ro :is([data-rk],[data-mark],.regseg button){pointer-events:none}
  body.ro dialog.sheet form :is(input,select,textarea){pointer-events:none;background:var(--soft)}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ---------- sign-in / first-run screens ---------- */
  function gate(kind, needsToken) {
    const g = document.createElement('div'); g.className = 'au-gate';
    if (kind === 'setup') {
      g.innerHTML = `<form class="au-card" autocomplete="on"><h1>Aurora</h1><p class="au-sub">${esc(T.setupH)}. ${esc(T.setupP)}</p>
        ${needsToken ? `<label for="au-t">${esc(T.code)}</label><input id="au-t" required autocomplete="off">` : ''}
        <label for="au-n">${esc(T.name)}</label><input id="au-n" required autocomplete="name">
        <label for="au-u">${esc(T.user)}</label><input id="au-u" required autocomplete="username" autocapitalize="none" spellcheck="false" pattern="[A-Za-z0-9_.@-]{3,64}" title="${esc(T.userHint)}">
        <label for="au-p">${esc(T.pass8)}</label><input id="au-p" type="password" required minlength="8" autocomplete="new-password">
        <button class="au-btn" type="submit">${esc(T.create)}</button><div class="au-msg" role="alert"></div></form>`;
    } else {
      g.innerHTML = `<form class="au-card" autocomplete="on"><h1>Aurora</h1><p class="au-sub">KUSHT · ${esc(T.signIn)}</p>
        <label for="au-u">${esc(T.user)}</label><input id="au-u" required autocomplete="username" autocapitalize="none" spellcheck="false">
        <label for="au-p">${esc(T.pass)}</label><input id="au-p" type="password" required autocomplete="current-password">
        <button class="au-btn" type="submit">${esc(T.enter)}</button><div class="au-msg" role="alert"></div></form>`;
    }
    const mount = () => { document.body.appendChild(g); const f = g.querySelector('input'); if (f) f.focus(); };
    if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
    const form = g.querySelector('form'), msg = g.querySelector('.au-msg');
    form.addEventListener('submit', async ev => {
      ev.preventDefault(); msg.textContent = ''; const b = form.querySelector('button'); b.disabled = true;
      const v = id => (g.querySelector('#' + id) || {}).value || '';
      try {
        if (kind === 'setup') await call('POST', '/api/setup', { token: v('au-t'), name: v('au-n'), username: v('au-u').trim(), password: v('au-p') });
        else await call('POST', '/api/login', { username: v('au-u').trim(), password: v('au-p') });
        location.reload();
      } catch (e) { msg.textContent = e.status === 429 ? T.many : e.status === 401 ? T.wrong : (e.message || T.err); b.disabled = false; }
    });
  }

  /* ---------- the database Aurora talks to ---------- */
  const cols = new Map();            /* name -> {docs: Map(id -> data), loaded, listeners:Set, promise} */
  let es = null;
  function colState(name) {
    let c = cols.get(name);
    if (!c) { c = { docs: new Map(), loaded: false, listeners: new Set(), promise: null }; cols.set(name, c); }
    return c;
  }
  const snap = c => {
    const docs = [...c.docs.entries()].map(([id, data]) => ({ id, exists: true, data: () => JSON.parse(JSON.stringify(data)) }));
    return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f), metadata: { fromCache: false, hasPendingWrites: false } };
  };
  const emit = name => { const c = colState(name); const s = snap(c); c.listeners.forEach(l => { try { l.next(s); } catch (e) { console.error(e); } }); };
  function load(name) {
    const c = colState(name);
    if (!c.promise) c.promise = call('GET', '/api/col/' + encodeURIComponent(name)).then(j => {
      c.docs = new Map(j.docs.map(d => [d.id, d.data])); c.loaded = true; return c;
    }).catch(e => { c.promise = null; throw e; });
    return c.promise;
  }
  function startEvents() {
    if (es) return;
    es = new EventSource('/api/events');
    es.addEventListener('change', ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      const c = cols.get(m.c); if (!c || !c.loaded) return;
      if (m.op === 'delete') c.docs.delete(m.id); else c.docs.set(m.id, m.data);
      emit(m.c);
    });
    es.addEventListener('reload', () => location.reload());
    es.onopen = () => { /* after a reconnect, catch up on anything missed */
      for (const [name, c] of cols) if (c.loaded && c.listeners.size) { c.promise = null; load(name).then(() => emit(name)).catch(() => {}); }
    };
  }
  const local = (name, id, data) => { const c = cols.get(name); if (c && c.loaded) { if (data === undefined) c.docs.delete(id); else c.docs.set(id, data); emit(name); } };
  function docRef(name, id) {
    return {
      id,
      async get() { await load(name); const d = colState(name).docs.get(id); return { id, exists: d !== undefined, data: () => d === undefined ? undefined : JSON.parse(JSON.stringify(d)) }; },
      async set(data, opts) {
        const r = await call('PUT', `/api/doc/${encodeURIComponent(name)}/${encodeURIComponent(id)}`, { data, merge: !!(opts && opts.merge) });
        local(name, id, opts && opts.merge ? { ...(colState(name).docs.get(id) || {}), ...data } : data); return r;
      },
      async update(data) { return this.set(data, { merge: true }); },
      async delete() { await call('DELETE', `/api/doc/${encodeURIComponent(name)}/${encodeURIComponent(id)}`); local(name, id); }
    };
  }
  function colRef(name) {
    const ref = {
      id: name,
      doc: id => docRef(name, String(id)),
      async add(data) { const r = await call('POST', '/api/col/' + encodeURIComponent(name), { data }); local(name, r.id, data); return docRef(name, r.id); },
      async get() { await load(name); return snap(colState(name)); },
      onSnapshot(next, error) {
        const c = colState(name), l = { next: typeof next === 'function' ? next : next.next, error: typeof next === 'function' ? error : next.error };
        c.listeners.add(l); startEvents();
        load(name).then(() => { if (c.listeners.has(l)) l.next(snap(c)); }).catch(e => { if (l.error) l.error(e); });
        return () => c.listeners.delete(l);
      },
      where: () => ref, orderBy: () => ref, limit: () => ref
    };
    return ref;
  }
  const db = { collection: name => colRef(String(name)), doc: p => { const k = String(p).split('/'); return docRef(k[0], k.slice(1).join('/')); } };
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: /\.csv$/i.test(filename) ? 'text/csv;charset=utf-8' : /\.json$/i.test(filename) ? 'application/json' : 'application/octet-stream' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
  };

  /* ---------- account controls ---------- */
  function toastMsg(s) { const t = document.getElementById('toast'); if (t && typeof window.toast === 'function') window.toast(s); else alert(s); }
  function accountBar(me) {
    const bar = document.createElement('div'); bar.className = 'au-acct';
    bar.innerHTML = `<span class="au-who" title="${esc(me.name)}">${esc(me.name)}</span>${me.role === 'admin' ? `<button type="button" data-au="acc">${esc(T.accounts)}</button>` : `<button type="button" data-au="pw">${esc(T.myPw)}</button>`}<button type="button" data-au="out">${esc(T.logout)}</button>`;
    bar.addEventListener('click', ev => {
      const b = ev.target.closest('[data-au]'); if (!b) return;
      if (b.dataset.au === 'out') call('POST', '/api/logout').finally(() => location.reload());
      if (b.dataset.au === 'acc') accountsDialog(me);
      if (b.dataset.au === 'pw') passwordDialog();
    });
    return bar;
  }
  function dialog(html) {
    const d = document.createElement('dialog'); d.className = 'au-dlg'; d.innerHTML = `<div class="au-in">${html}</div>`;
    document.body.appendChild(d); d.addEventListener('close', () => d.remove()); d.showModal(); return d;
  }
  function passwordDialog() {
    const d = dialog(`<h2>${esc(T.myPw)}</h2><form class="au-form"><div class="au-full"><label>${esc(T.oldPw)}</label><input type="password" name="old" required autocomplete="current-password"></div>
      <div class="au-full"><label>${esc(T.newPw)}</label><input type="password" name="pw" required minlength="8" autocomplete="new-password"></div>
      <div class="au-foot au-full"><button type="button" class="au-btn au-ghost" data-x>${esc(T.close)}</button><button class="au-btn">${esc(T.save)}</button></div><div class="au-msg au-full" role="alert"></div></form>`);
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('form').addEventListener('submit', async ev => {
      ev.preventDefault(); const f = ev.target;
      try { await call('POST', '/api/me/password', { old: f.old.value, password: f.pw.value }); d.close(); toastMsg(T.done); } catch (e) { f.querySelector('.au-msg').textContent = e.message; }
    });
  }
  async function accountsDialog(me) {
    const d = dialog(`<h2>${esc(T.accounts)}</h2><div data-list></div>
      <h3>${esc(T.addUser)}</h3>
      <form class="au-form" data-add autocomplete="off">
        <div><label>${esc(T.name)}</label><input name="name" required></div>
        <div><label>${esc(T.user)}</label><input name="username" required autocapitalize="none" spellcheck="false" pattern="[A-Za-z0-9_.@-]{3,64}" title="${esc(T.userHint)}"></div>
        <div><label>${esc(T.pass8)}</label><input name="password" type="password" required minlength="8" autocomplete="new-password"></div>
        <div><label>&nbsp;</label><select name="role"><option value="manager">${esc(T.roleManager)}</option><option value="viewer">${esc(T.roleViewer)}</option><option value="admin">${esc(T.roleAdmin)}</option></select></div>
        <div class="au-full"><button class="au-btn">${esc(T.addUser)}</button></div><div class="au-msg au-full" role="alert"></div>
      </form>
      <p class="au-note">${esc(T.install)}</p>
      <h3>${esc(T.dataH)}</h3>
      <div class="au-foot" style="justify-content:flex-start;margin-top:0"><a class="au-btn au-ghost" href="/api/export" style="display:inline-flex;align-items:center;text-decoration:none">${esc(T.exp)}</a>
      <label class="au-btn au-ghost" style="display:inline-flex;align-items:center">${esc(T.imp)}<input type="file" accept="application/json,.json" data-imp hidden></label></div>
      <div class="au-msg" data-impmsg role="status"></div>
      <div class="au-foot"><span></span><button type="button" class="au-btn au-ghost" data-x>${esc(T.close)}</button></div>`);
    d.querySelector('[data-x]').onclick = () => d.close();
    const list = d.querySelector('[data-list]');
    async function refresh() {
      const j = await call('GET', '/api/users');
      list.innerHTML = j.users.map(u => `<div class="au-row" data-id="${u.id}"><div><b>${esc(u.name)}</b> <span class="au-meta">· ${esc(u.username)}${u.id === j.me ? ' (' + esc(T.you) + ')' : ''}</span>
        <div><select data-role ${u.id === j.me ? 'disabled' : ''} style="margin-top:6px;max-width:260px">${['admin', 'viewer', 'manager'].map(r => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${esc(ROLE_LABEL[r])}</option>`).join('')}</select></div></div>
        <div class="au-act"><button type="button" class="au-btn au-ghost" data-pw>${esc(T.resetPw)}</button>${u.id === j.me ? '' : `<button type="button" class="au-btn au-danger" data-del>${esc(T.del)}</button>`}</div></div>`).join('');
    }
    list.addEventListener('change', async ev => {
      const s = ev.target.closest('[data-role]'); if (!s) return; const id = s.closest('[data-id]').dataset.id;
      try { await call('PUT', '/api/users/' + id, { role: s.value }); toastMsg(T.done); } catch (e) { alert(e.message); refresh(); }
    });
    list.addEventListener('click', async ev => {
      const row = ev.target.closest('[data-id]'); if (!row) return; const id = row.dataset.id;
      if (ev.target.closest('[data-del]')) { if (!confirm(T.confirmDel)) return; try { await call('DELETE', '/api/users/' + id); refresh(); } catch (e) { alert(e.message); } }
      if (ev.target.closest('[data-pw]')) { const pw = prompt(T.newPw); if (!pw) return; try { await call('PUT', '/api/users/' + id, { password: pw }); toastMsg(T.done); } catch (e) { alert(e.message); } }
    });
    d.querySelector('[data-add]').addEventListener('submit', async ev => {
      ev.preventDefault(); const f = ev.target, m = f.querySelector('.au-msg'); m.textContent = '';
      try { await call('POST', '/api/users', { name: f.name.value, username: f.username.value.trim(), password: f.password.value, role: f.role.value }); f.reset(); refresh(); toastMsg(T.done); } catch (e) { m.textContent = e.message; }
    });
    d.querySelector('[data-imp]').addEventListener('change', async ev => {
      const file = ev.target.files[0]; ev.target.value = ''; if (!file) return; const m = d.querySelector('[data-impmsg]'); m.textContent = '';
      let body; try { body = JSON.parse(await file.text()); } catch (e) { m.textContent = 'JSON?'; return; }
      try { const r = await call('POST', '/api/import', body); m.style.color = '#1e7a4f'; m.textContent = T.impOk(r.documents); }
      catch (e) {
        if (e.status === 409 && confirm(T.impReplace)) { try { const r = await call('POST', '/api/import', { ...body, replace: true }); m.style.color = '#1e7a4f'; m.textContent = T.impOk(r.documents); } catch (e2) { m.textContent = e2.message; } }
        else m.textContent = e.message;
      }
    });
    refresh();
  }

  /* ---------- start ---------- */
  const state = call('GET', '/api/state').catch(() => null);
  let ready = null;
  const gateOpen = new Promise(resolve => { ready = resolve; });
  state.then(s => {
    if (!s) { gate('login'); const g = document.querySelector('.au-gate .au-msg'); if (g) g.textContent = T.offline; return; }
    if (s.setup) return gate('setup', s.needsToken);
    if (!s.user) return gate('login');
    const me = s.user; window.AURORA_USER = me;
    const place = () => {
      if (me.role === 'viewer') {
        document.body.classList.add('ro');
        const main = document.querySelector('main');
        if (main && !main.querySelector('.robar')) { const b = document.createElement('div'); b.className = 'robar'; b.setAttribute('role', 'note'); b.innerHTML = `<b>${esc(T.roBar)}</b><span>${esc(me.name)}</span>`; main.prepend(b); }
      }
      if (me.role === 'manager') {
        const v = document.getElementById('vMgr');
        if (v && !v.querySelector('.au-mgrbar')) { const w = document.createElement('div'); w.className = 'au-mgrbar'; w.appendChild(accountBar(me)); v.prepend(w); }
      } else {
        const hb = document.querySelector('.hbar');
        if (hb && !hb.querySelector('.au-acct')) hb.appendChild(accountBar(me));
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', place); else place();
    ready(me);
  });

  const viewOnly = me => me.role === 'viewer';
  const guard = (me, fn) => async (...a) => { if (viewOnly(me)) { toastMsg(T.roNo); const e = new Error('view only'); e.code = 'permission-denied'; throw e; } return fn(...a); };
  window.claude = {
    use(name) {
      return gateOpen.then(me => {
        if (name === 'db') {
          if (!viewOnly(me)) return db;
          /* accountant: same reads, every write refused before it leaves the page */
          const ro = { collection: n => { const c = colRef(String(n)); return { ...c, add: guard(me, c.add), doc: id => { const d = c.doc(id); return { ...d, set: guard(me, d.set), update: guard(me, d.update), delete: guard(me, d.delete) }; } }; } };
          return ro;
        }
        if (name === 'user') return { canEdit: async () => me.role !== 'manager', id: async () => me.username, name: async () => me.name, role: me.role };
        if (name === 'downloads') return downloads;
        return null;
      });
    }
  };
})();
