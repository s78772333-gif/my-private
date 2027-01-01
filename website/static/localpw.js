// The two password pages (pages 3 and 4) are saved on THIS device only, so they do not sync.
// Every other page still saves to the server. Requests to /api/secrets/... are answered here.
(() => {
  const serverFetch = window.fetch.bind(window);

  // Small key/value store in the browser's own database (IndexedDB)
  const open = () => new Promise((ok, no) => {
    const r = indexedDB.open('gnm-local-passwords', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('box');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const run = async (mode, work) => {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction('box', mode);
      const req = work(t.objectStore('box'));
      t.oncomplete = () => { db.close(); ok(req.result); };
      t.onerror = t.onabort = () => { db.close(); no(t.error); };
    });
  };
  const read = k => run('readonly', s => s.get(k));
  const write = (k, v) => run('readwrite', s => s.put(v, k));

  // Entries are stored encrypted with a key that never leaves this device
  async function key() {
    let k = await read('key');
    if (!k) {
      k = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
      await write('key', k);
    }
    return k;
  }
  async function save(kind, items) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await key(), new TextEncoder().encode(JSON.stringify(items)));
    await write(kind, {iv, data});
  }
  async function load(kind) {
    const saved = await read(kind);
    if (!saved) return null;  // nothing on this device yet
    const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: saved.iv}, await key(), saved.data);
    return JSON.parse(new TextDecoder().decode(plain));
  }

  window.localPwSave = save;
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
  const sorted = items => [...items].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const now = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' ');

  async function handle(kind, id, opts) {
    const method = (opts.method || 'GET').toUpperCase();
    let items = await load(kind);
    if (items === null) {
      // First time on this device: copy what the server already has, one time only
      const r = await serverFetch(`/api/secrets/${kind}`, {headers: opts.headers});
      if (!r.ok) return r;
      items = (await r.json()).items;
      await save(kind, items);
    }
    if (method === 'GET') return reply({items: sorted(items)});

    if (method === 'DELETE') {
      items = id ? items.filter(i => i.id !== id) : [];
    } else {
      const d = JSON.parse(opts.body);
      const text = f => String(d[f] || '').trim();
      const entry = {name: text('name'), password: String(d.password || ''), userid: text('userid'), pin: text('pin')};
      if (kind === 'bank') Object.assign(entry, {holder: text('holder'), holder2: text('holder2'), txpass: String(d.txpass || '')});
      if (!entry.name || !entry.password) return reply({error: 'Enter both the name and the password.'}, 400);
      if (method === 'POST') {
        const newId = Date.now().toString(16) + Math.random().toString(16).slice(2, 10);
        items.push({id: newId, ...entry, added: now()});
      } else {
        const item = items.find(i => i.id === id);
        if (!item) return reply({error: 'That entry no longer exists.'}, 404);
        Object.assign(item, entry, {edited: now()});
      }
    }
    await save(kind, items);
    return reply({items: sorted(items)});
  }

  window.fetch = (url, opts = {}) => {
    const m = /^\/api\/secrets\/(web|bank|mfapp|misc)(?:\/([^/?]+))?$/.exec(String(url));
    return m ? handle(m[1], m[2], opts) : serverFetch(url, opts);
  };
})();

// Backup and restore for the two password pages. The backup file is encrypted with a
// passphrase you choose, so it can be restored after reinstalling or on another device.
(() => {
  // each password section can only read its own lists
  const kinds = () => ({banking: ['bank', 'mfapp'], website: ['web', 'misc']})[window.GATE?.section] || ['web', 'bank', 'mfapp', 'misc'];
  const pill = document.querySelector('#secLockState');
  if (!pill) return;
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  const raw = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const keyFrom = async (pass, salt) => crypto.subtle.deriveKey(
    {name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256'},
    await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']),
    {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);

  const call = async (path, opts = {}) => {
    const r = await window.fetch('/api/secrets/' + path, {...opts, headers: {'Content-Type': 'application/json', 'X-Sec-Token': secToken}});
    const body = await r.json();
    if (!r.ok) throw new Error(body.error || 'Could not read the passwords.');
    return body.items;
  };

  async function backup() {
    const pass = await ask('Choose a backup passphrase (at least 8 characters). Without it the file cannot be opened.', 'Passphrase', 'password');
    if (pass === null) return;
    if (pass.length < 8) return toast('Use at least 8 characters.', false);
    if (await ask('Type the passphrase again', 'Passphrase', 'password') !== pass) return toast('The passphrases did not match.', false);
    const all = {};
    for (const k of kinds()) all[k] = await call(k);
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await keyFrom(pass, salt), new TextEncoder().encode(JSON.stringify(all)));
    const text = JSON.stringify({salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data))});
    const name = `passwords-${window.GATE?.section || 'all'}-${new Date().toISOString().slice(0, 10)}.gnmbak`;
    if (window.Android) return window.Android.saveFile(name, btoa(text));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // Adds entries that are missing. Nothing already on this device is changed or deleted.
  async function restore(file) {
    const box = JSON.parse(await file.text());
    const pass = await ask('Enter the backup passphrase', 'Passphrase', 'password');
    if (pass === null) return;
    let all;
    try {
      all = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(
        {name: 'AES-GCM', iv: raw(box.iv)}, await keyFrom(pass, raw(box.salt)), raw(box.data))));
    } catch { throw new Error('Wrong passphrase or damaged file.'); }
    let added = 0;
    for (const k of kinds()) {
      const have = await call(k);
      const missing = (all[k] || []).filter(i => !have.some(h => h.id === i.id));
      if (missing.length) await window.localPwSave(k, [...have, ...missing]);
      added += missing.length;
    }
    toast(`${added} entries restored. Reopen this section to see them.`);
  }

  const bar = document.createElement('div');
  bar.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:50;display:none;gap:8px';
  const pick = document.createElement('input');
  pick.type = 'file'; pick.hidden = true;
  const button = (label, run) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn primary'; b.textContent = label; b.onclick = run;
    bar.appendChild(b);
  };
  const report = e => toast(e.message, false);
  button('Backup', () => backup().catch(report));
  button('Restore', () => pick.click());
  pick.onchange = () => { const f = pick.files[0]; pick.value = ''; if (f && secToken) restore(f).catch(report); };
  document.body.append(bar, pick);
  const show = () => { bar.style.display = !pill.hidden && pill.classList.contains('open') ? 'flex' : 'none'; };
  new MutationObserver(show).observe(pill, {attributes: true});
})();
