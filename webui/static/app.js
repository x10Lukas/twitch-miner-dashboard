// Twitch Miner – Weboberfläche (ohne Frameworks, ohne externe Quellen)

const $app = document.getElementById('app');
const nf = new Intl.NumberFormat('de-DE');
const clone = (v) => structuredClone(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const S = {
  meta: null, saved: null, draft: null, rev: null, errors: {}, state: {}, page: 'uebersicht',
  open: new Set(), later: false, selected: null, days: 7, filter: '', view: 'all', sort: 'live', desc: true, period: localStorage.period ?? 'start', points: { rows: {} },
  events: [], lastEvent: 0, logQuery: '', logKind: 'main', daily: null, span: 14, bets: null, rows: [],
  tabs: {}, tabbed: false, tables: new Set(), told: new Set(), name: '', protected: true,
};

// --- Hilfen ---------------------------------------------------------------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && !['list', 'form'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const get = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
function put(o, path, value) {
  const keys = path.split('.'), last = keys.pop();
  let at = o;
  for (const k of keys) at = at[k] ??= {};
  if (value === undefined) delete at[last]; else at[last] = value;
}
async function api(path, method = 'GET', body) {
  const res = await fetch(`/api/${path}`, {
    method, headers: { 'X-Miner-UI': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { showLogin(); throw Object.assign(new Error('Bitte anmelden.'), { status: 401 }); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Das hat nicht geklappt.'), { status: res.status, data });
  return data;
}
let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}
function confirmBox(title, text, action, danger) {
  return new Promise((resolve) => {
    const done = (v) => { box.close(); box.remove(); resolve(v); };
    const box = h('dialog', { 'aria-label': title, oncancel: () => { box.remove(); resolve(false); } },
      h('h2', {}, title), h('p', {}, text),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => done(true) }, action)));
    document.body.append(box); box.showModal();
  });
}
/** Fenster mit Eingaben. Wirft send einen Fehler, bleibt es offen und zeigt ihn an. */
function formBox(title, text, fields, action, send, danger) {
  const error = h('p', { class: 'error', role: 'alert' }), close = () => { box.close(); box.remove(); };
  const box = h('dialog', { 'aria-label': title, oncancel: () => box.remove() }, h('form', { onsubmit: async (e) => {
    e.preventDefault(); error.textContent = '';
    try { await send(e.target.elements); close(); } catch (err) { error.textContent = err.message; }
  } }, h('h2', {}, title), text && h('p', {}, text), fields, error, h('div', { class: 'actions' },
    h('button', { type: 'button', class: 'btn', onclick: close }, 'Abbrechen'), h('button', { class: `btn ${danger ? 'danger' : 'primary'}` }, action))));
  document.body.append(box); box.showModal();
}
const passField = (name, label, ac = 'current-password') => h('label', { class: 'stackfield' }, label, h('input', { name, type: 'password', autocomplete: ac, required: true, minLength: ac === 'new-password' ? 10 : 0 }));
const ICONS = {
  uebersicht: 'M4 20v-8M10 20V5M16 20v-11M21 20H3', kanaele: 'M3 5h18v12H3zM8 21h8M10.5 8.5v5l4-2.5z', sammeln: 'M7 4h10l4 6-9 10L3 10zM3 10h18',
  wetten: 'M5 4h14v16H5zM9 8h.01M15 8h.01M12 12h.01M9 16h.01M15 16h.01', meldungen: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', protokoll: 'M6 3h8l4 4v14H6zM9 9h3M9 13h6M9 17h6',
  system: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  restart: 'M20 12a8 8 0 1 1-2.4-5.7L20 8.500M20 4v4.500h-4.500', stop: 'M7 7h10v10H7z', play: 'M8 5l11 7-11 7z',
};
const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
const logoOf = (look) => look?.logo || '/static/icon.svg';
const brand = (look) => h('div', { class: 'brand' }, h('img', { src: logoOf(look), alt: '' }), h('span', {}, look.name));
/** Bild verkleinern und als PNG ablegen. Dabei fällt alles weg, was kein Bild ist, etwa Skripte in SVG-Dateien. */
async function readLogo(file) {
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
  const w = img.naturalWidth || 256, ht = img.naturalHeight || 256;
  for (const size of [256, 192, 128, 64]) {
    const k = size / Math.max(w, ht), canvas = h('canvas', { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(ht * k)) });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/png');
    if (data.length <= 200000) return data;
  }
  throw new Error('zu groß');
}
const ago = (seconds) => {
  const m = Math.floor(seconds / 60), hr = Math.floor(m / 60), d = Math.floor(hr / 24);
  return d ? `${d} T ${hr % 24} Std` : hr ? `${hr} Std ${m % 60} Min` : `${m} Min`;
};
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const stamp = () => new Date().toLocaleDateString('sv-SE');
const signed = (n) => (n > 0 ? '+' : '') + nf.format(n);

// --- Texte ----------------------------------------------------------------
const T = {
  strategy: {
    SMART: 'Smart', SMART_MONEY: 'Höchster Einzeleinsatz',
    MOST_VOTED: 'Meiste Teilnehmer', HIGH_ODDS: 'Höchste Quote', PERCENTAGE: 'Höchste Gewinnchance',
    ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`NUMBER_${n}`, `Immer Antwort ${n}`])),
  },
  delay_mode: { FROM_END: 'Sekunden vor Ende', FROM_START: 'Sekunden nach Beginn', PERCENTAGE: 'Anteil der Laufzeit' },
  by: {
    total_users: 'Teilnehmer gesamt', total_points: 'Punkte gesamt', percentage_users: 'Teilnehmeranteil der Wahl (%)',
    odds_percentage: 'Gewinnchance der Wahl (%)', odds: 'Quote der Wahl', top_points: 'Höchster Einzeleinsatz der Wahl',
    decision_users: 'Teilnehmer der Wahl', decision_points: 'Punkte der Wahl',
  },
  where: { LTE: 'höchstens', LT: 'weniger als', GTE: 'mindestens', GT: 'mehr als' },
  chat: { ONLINE: 'Wenn der Kanal live ist', ALWAYS: 'Immer', OFFLINE: 'Nur wenn er offline ist', NEVER: 'Nie' },
  level: { DEBUG: 'Alles (sehr groß)', INFO: 'Normal', WARNING: 'Nur Warnungen', ERROR: 'Nur Fehler' },
  priority: {
    STREAK: ['Watch-Streaks', 'Kanäle, bei denen noch ein Streak-Bonus offen ist'],
    DROPS: ['Drops', 'Kanäle mit laufender Drop-Kampagne'],
    ORDER: ['Reihenfolge', 'Eigene Liste von oben nach unten, danach gefolgte Kanäle'],
    SUBSCRIBED: ['Abos', 'Kanäle mit Punkte-Multiplikator durch ein Abo'],
    POINTS_ASCENDING: ['Wenigste Punkte zuerst', 'Gleicht niedrige Kontostände an'],
    POINTS_DESCENDING: ['Meiste Punkte zuerst', 'Baut hohe Kontostände aus'],
  },
  color: { RESET: 'Standard', BLACK: 'Schwarz', RED: 'Rot', GREEN: 'Grün', YELLOW: 'Gelb', BLUE: 'Blau', MAGENTA: 'Magenta', CYAN: 'Cyan', WHITE: 'Weiß' },
  event: {
    STREAMER_ONLINE: 'Kanal geht live', STREAMER_OFFLINE: 'Kanal geht offline', GAIN_FOR_RAID: 'Punkte durch Raid',
    GAIN_FOR_CLAIM: 'Punkte durch Bonus', GAIN_FOR_WATCH: 'Punkte durch Zuschauen', GAIN_FOR_WATCH_STREAK: 'Punkte durch Streak',
    BET_WIN: 'Wette gewonnen', BET_LOSE: 'Wette verloren', BET_REFUND: 'Wette erstattet', BET_FILTERS: 'Wette übersprungen',
    BET_GENERAL: 'Wette allgemein', BET_FAILED: 'Wette fehlgeschlagen', BET_START: 'Wette geplant', BONUS_CLAIM: 'Bonus eingesammelt',
    MOMENT_CLAIM: 'Moment eingesammelt', JOIN_RAID: 'Raid beigetreten', DROP_CLAIM: 'Drop eingesammelt',
    DROP_STATUS: 'Drop-Fortschritt', CHAT_MENTION: 'Im Chat erwähnt',
  },
  status: {
    running: ['Läuft', 'good'], loading: ['Lädt Kanäle', 'warn'], starting: ['Startet', 'warn'], login: ['Wartet auf Anmeldung', 'warn'],
    stopping: ['Wird beendet', 'warn'], paused: ['Gestoppt', ''], error: ['Einstellungen prüfen', 'bad'], offline: ['Nicht erreichbar', 'bad'],
  },
};
const options = (keys, texts) => keys.map((k) => [k, texts?.[k] ?? k]);

// --- Formularfelder -------------------------------------------------------
const SWITCH_FIELDS = [
  ['make_predictions', 'Automatisch wetten', 'Setzt Kanalpunkte bei Vorhersagen. Die Regeln stehen unter „Wetten“.'],
  ['follow_raid', 'Raids folgen', 'Nimmt an Raids teil und bekommt dafür Bonuspunkte.'],
  ['claim_drops', 'Drops sammeln', 'Schaut Kampagnen und löst fertige Drops ein.'],
  ['claim_moments', 'Moments sammeln', 'Sammelt Twitch Moments automatisch ein.'],
  ['watch_streak', 'Watch-Streaks sichern', 'Bevorzugt Kanäle, bei denen ein Streak-Bonus offen ist.'],
  ['community_goals', 'Community-Ziele unterstützen', 'Gibt eigene Punkte für Ziele des Kanals aus.'],
].map(([key, label, hint]) => ({ key, label, hint, type: 'bool' }));
const CHAT_FIELD = () => ({ key: 'chat', label: 'Chat beitreten', hint: 'Man erscheint dann in der Zuschauerliste.', type: 'select', options: options(S.meta.chat, T.chat) });
const BET_FIELDS = () => [
  { key: 'strategy', label: 'Strategie', hint: 'Worauf gesetzt wird. Smart folgt der Mehrheit und nimmt bei knappem Stand die höhere Quote.', type: 'select', options: options(S.meta.strategies, T.strategy) },
  { key: 'percentage_gap', label: 'Abstand für Smart', hint: 'Liegen die ersten beiden Antworten näher zusammen, zählt die höhere Quote.', type: 'number', unit: '%', min: 0, max: 100, only: (b) => b.strategy === 'SMART' },
  { key: 'percentage', label: 'Einsatz', hint: 'Anteil des Guthabens pro Wette.', type: 'number', unit: '%', min: 1, max: 100 },
  { key: 'max_points', label: 'Höchster Einsatz', hint: 'Mehr wird nie gesetzt.', type: 'number', unit: 'Punkte', min: 10, max: 250000 },
  { key: 'minimum_points', label: 'Mindest\u00adguthaben', hint: 'Darunter wird auf dem Kanal nicht gewettet.', type: 'number', unit: 'Punkte', min: 0 },
  { key: 'stealth_mode', label: 'Unauffällig setzen', hint: 'Bleibt knapp unter dem höchsten Einsatz anderer.', type: 'bool' },
  { key: 'delay_mode', label: 'Zeitpunkt', hint: 'Spätes Setzen nutzt mehr Informationen.', type: 'select', options: options(S.meta.delay_modes, T.delay_mode) },
  { key: 'delay', label: 'Wartezeit', hint: 'Sekunden, oder bei „Anteil der Laufzeit“ ein Wert von 0 bis 1.', type: 'number', min: 0, max: 1800, step: 'any' },
];
const FILTER_FIELDS = () => [
  { key: 'by', label: 'Messwert', type: 'select', options: options(S.meta.filter_keys, T.by) },
  { key: 'where', label: 'Vergleich', type: 'select', options: options(S.meta.conditions, T.where) },
  { key: 'value', label: 'Grenzwert', type: 'number', min: 0, step: 'any' },
];

let uid = 0;
/** Zeile mit Feld. inherit: Standardwert, wenn das Feld leer bleiben darf (Abweichungen). */
function row(base, f, inherit) {
  const path = base ? `${base}.${f.key}` : f.key, id = `f${++uid}`;
  const value = get(S.draft, path), error = S.errors[path];
  const set = (v, redraw) => {
    put(S.draft, path, v); delete S.errors[path];
    // Ein neuer Dienst braucht erst noch seine Zugangsdaten
    if (/^notifications\.\w+\.enabled$/.test(path) && v) S.later = true;
    if (redraw || f.redraw) render(); else if (f.type === 'bool') updateSavebar(); else updateSavebar(true);
  };
  const typed = { onchange: () => askSave() };
  const aria = { id, 'aria-invalid': error ? 'true' : undefined, 'aria-describedby': `${id}h` };
  let field, toggle = false;
  if (inherit) {
    const name = f.type === 'bool' ? (inherit.value ? 'an' : 'aus') : f.type === 'select' ? f.options.find((o) => o[0] === inherit.value)?.[1] : nf.format(inherit.value);
    if (f.type === 'number') {
      field = h('input', { ...aria, ...typed, type: 'number', min: f.min, max: f.max, step: f.step ?? 1, value: value ?? '', placeholder: `Standard: ${name}`, oninput: (e) => set(e.target.value === '' ? undefined : Number(e.target.value)) });
    } else {
      const opts = f.type === 'bool' ? [['true', 'An'], ['false', 'Aus']] : f.options;
      field = select(aria, [['', `Standard (${name})`], ...opts], value === undefined ? '' : String(value),
        (v) => set(v === '' ? undefined : f.type === 'bool' ? v === 'true' : v, true));
    }
  } else if (f.type === 'bool') {
    toggle = true;
    field = h('input', { ...aria, type: 'checkbox', role: 'switch', class: 'switch', checked: value, onchange: (e) => set(e.target.checked) });
  } else if (f.type === 'select') {
    field = select(aria, f.options, value, (v) => set(v, true));
  } else if (f.type === 'number') {
    field = h('input', { ...aria, ...typed, type: 'number', min: f.min, max: f.max, step: f.step ?? 1, value: value ?? '', oninput: (e) => set(e.target.value === '' ? null : Number(e.target.value)) });
  } else if (f.secret) {
    const stored = value === S.meta.secret;
    field = h('input', { ...aria, ...typed, type: 'password', autocomplete: 'new-password', value: stored ? '' : value, placeholder: stored ? 'Gespeichert, neu eingeben' : '',
      oninput: (e) => set(e.target.value || (stored ? S.meta.secret : '')) });
  } else {
    field = h('input', { ...aria, ...typed, type: 'text', value: value ?? '', placeholder: f.placeholder, list: f.list, spellcheck: false, autocapitalize: 'off', oninput: (e) => set(e.target.value) });
  }
  return line(h('label', { htmlFor: id }, f.label), f.hint, f.unit ? h('div', { class: 'unit' }, field, h('span', {}, f.unit)) : field,
    { key: path, id: `${id}h`, error, cls: toggle ? 'toggle' : field.type === 'text' || field.type === 'password' ? 'long' : '' });
}
/** Beschriftung links, Bedienung rechts. Auf kleinen Bildschirmen steckt die Erklärung hinter dem Fragezeichen. */
function line(label, hint, field, { key = label.textContent, id, error, cls = 'toggle' } = {}) {
  const el = h('div', { class: `row ${cls} ${S.told.has(key) ? 'told' : ''}` },
    h('div', {}, h('div', { class: 'name' }, label, hint && h('button', { type: 'button', class: 'why', 'aria-label': `Erklärung zu ${label.textContent}`, 'aria-expanded': String(S.told.has(key)), onclick: (e) => {
      if (!S.told.delete(key)) S.told.add(key);
      el.classList.toggle('told', S.told.has(key)); e.target.setAttribute('aria-expanded', String(S.told.has(key)));
    } }, '?')), h('div', { id }, hint && h('div', { class: 'hint' }, hint), error && h('div', { class: 'error' }, error))),
    h('div', { class: 'field' }, field));
  return el;
}
const action = (name, hint, ...field) => line(h('b', {}, name), hint, field);
function select(props, opts, value, onpick) {
  const el = h('select', { ...props, onchange: (e) => onpick(e.target.value) }, opts.map(([v, text]) => h('option', { value: v }, text)));
  el.value = value;
  return el;
}
/** Bereich mit Überschrift. Zeilen hintereinander stehen auf breiten Karten nebeneinander. */
function card(title, text, ...body) {
  const parts = [];
  for (const el of body.flat(9).filter(Boolean)) {
    if (!el.classList.contains('row')) parts.push(el);
    else { if (!parts.at(-1)?.classList.contains('rows')) parts.push(h('div', { class: 'rows' })); parts.at(-1).append(el); }
  }
  return h('section', { class: 'card' }, h('header', {}, h('h2', {}, title), text && h('p', {}, text)), ...parts);
}
const part = (tab, el) => { el.dataset.tab = tab; return el; };
// --- Seiten ---------------------------------------------------------------
const PAGES = {
  uebersicht: ['Übersicht', pageOverview], kanaele: ['Kanäle', pageChannels], sammeln: ['Sammeln', pageCollect],
  wetten: ['Wetten', pageBets], meldungen: ['Meldungen', pageNotify], protokoll: ['Protokoll', pageLog], system: ['System', pageSystem],
};
/** Teile einer Seite. Passt alles auf den Bildschirm (fits), stehen sie nebeneinander, sonst sind es Reiter. */
const TABS = {
  uebersicht: { verlauf: 'Verlauf', tage: 'Pro Tag', liste: 'Kanäle' },
  kanaele: { liste: 'Eigene Liste', gefolgt: 'Gefolgt', ignoriert: 'Ignoriert' },
  sammeln: { was: 'Was', vorrang: 'Vorrang' }, wetten: { einsatz: 'Einsatz', filter: 'Filter', bilanz: 'Bilanz' },
  meldungen: { telegram: 'Telegram', discord: 'Discord', pushover: 'Pushover', gotify: 'Gotify', matrix: 'Matrix', webhook: 'Webhook' },
  system: { aussehen: 'Aussehen', konto: 'Konto', sicherung: 'Sicherung', protokoll: 'Protokoll', mehr: 'Mehr' },
};
const fits = {
  uebersicht: (w, ht) => (w >= 900 && ht >= 700) || (w >= 600 && ht >= 1000), kanaele: (w, ht) => (w >= 1100 && ht >= 600) || (w >= 600 && ht >= 1000),
  sammeln: (w, ht) => (w >= 1100 && ht >= 700) || (w >= 600 && ht >= 1100), wetten: (w, ht) => w >= 1600 && ht >= 860, meldungen: () => false, system: (w, ht) => w >= 1800 && ht >= 900,
};
/** Wo eine Einstellung zu finden ist: Seite und Reiter. */
function place(path) {
  const [a, b, c] = path.split('.');
  if (a === 'streamers') return ['kanaele', 'liste'];
  if (a === 'blacklist') return ['kanaele', 'ignoriert'];
  if (a.startsWith('followers')) return ['kanaele', 'gefolgt'];
  if (a === 'defaults' && b === 'bet') return ['wetten', c === 'filter' ? 'filter' : 'einsatz'];
  if (a === 'defaults' || a === 'claim_drops_startup') return ['sammeln', 'was'];
  if (a === 'priority') return ['sammeln', 'vorrang'];
  if (a === 'notifications') return ['meldungen', b];
  return ['system', { appearance: 'aussehen', username: 'konto', logger: 'protokoll' }[a] ?? 'mehr'];
}

function pageOverview() {
  const list = S.state.streamers ?? [];
  const sum = (key) => list.reduce((a, s) => a + s[key], 0);
  const stat = (label, value, cls = 'num') => h('div', {}, h('dt', {}, label), h('dd', { class: cls }, value));
  const running = S.state.status === 'running', ready = list.slice(0, loadedCount()), watching = S.state.watching ?? [];
  const today = Object.values(S.daily?.days[S.daily.today] ?? {}).reduce((a, v) => a + v[0], 0);
  if (!S.selected && ready.length) S.selected = [...ready].sort((a, b) => b.gained - a.gained || b.points - a.points)[0].name;
  return [
    h('dl', { class: 'stats' },
      stat('Punkte gesamt', nf.format(sum('points'))),
      stat('Heute', S.daily ? signed(today) : '–'),
      stat('Seit Start', running ? signed(sum('gained')) : '–'),
      stat('Live', ready.length ? `${list.filter((s) => s.online).length} von ${nf.format(ready.length)}` : '–'),
      stat('Zuletzt geschaut', watching.length ? watching.map((n) => h('div', { class: 'clip', title: n }, n)) : '–', watching.length ? 'names' : ''),
      stat('Laufzeit', running && S.state.started ? ago(S.state.now - S.state.started) : '–')),
    h('div', { class: 'charts' }, part('verlauf', h('section', { class: 'card', id: 'chartcard' })), part('tage', h('section', { class: 'card', id: 'daycard' }))),
    part('liste', h('section', { class: 'card grow' },
      h('header', { class: 'bar' }, h('div', { class: 'title' }, h('h2', {}, 'Herkunft der Punkte'), h('p', { id: 'since' })),
      h('div', { class: 'tools' },
        h('input', { type: 'search', placeholder: 'Kanal suchen', 'aria-label': 'Kanal suchen', value: S.filter, oninput: (e) => { S.filter = e.target.value; drawTable(); } }),
        select({ 'aria-label': 'Zeitraum der Punkte' }, Object.entries(PERIODS), S.period, (v) => { S.period = localStorage.period = v; loadPoints(); }),
        h('span', { class: 'chips', id: 'views', role: 'group', 'aria-label': 'Auswahl' }),
        h('button', { class: 'btn tight end', title: 'Diese Tabelle für Excel speichern', onclick: exportTable }, h('span', { class: 'txt' }, 'Als '), 'CSV', h('span', { class: 'txt' }, ' speichern')))),
      h('div', { class: 'scroll', id: 'table' }))),
  ];
}
function exportTable() {
  const head = ['Kanal', 'Live', 'Punkte', PERIODS[S.period], ...SOURCES.flatMap(([, name]) => [name, `${name} Anzahl`])];
  const lines = S.rows.map((s) => [s.name, s.online ? 'ja' : 'nein', s.points, s.sum, ...SOURCES.flatMap(([k]) => [s[k], s.from[k]?.[1] ?? 0])]);
  download(`twitch-punkte-${stamp()}.csv`, `\ufeff${[head, ...lines].map((l) => l.join(';')).join('\r\n')}`, 'text/csv');
}
/** Kanal in die eigene Liste holen und dort seine Einstellungen öffnen. */
function customize(name) {
  if (!S.draft.streamers.some((s) => s.username === name)) {
    S.draft.streamers.push({ username: name, enabled: true, overrides: {} });
    S.draft.blacklist = S.draft.blacklist.filter((n) => n !== name);
    S.later = true; // erst einstellen, dann speichern
  }
  S.open.add(name); location.hash = 'kanaele/liste';
}
function ignore(name) {
  S.draft.streamers = S.draft.streamers.filter((s) => s.username !== name);
  if (!S.draft.blacklist.includes(name)) S.draft.blacklist.push(name);
  updateSavebar(true); askSave(true);
}
/** So viele Kanäle sind fertig. Beim Laden kommen Punkte und Status der Reihe nach. */
function loadedCount() {
  const list = S.state.streamers ?? [];
  return S.state.status === 'loading' ? list.findLastIndex((s) => s.points > 0 || s.online) + 1 : list.length;
}
const VIEWS = { all: ['Alle', () => true], live: ['Live', (s) => s.online], offline: ['Offline', (s, ready) => ready && !s.online], open: ['Lädt noch', (s, ready) => !ready] };
const PERIODS = { start: 'Seit Start', today: 'Heute', 7: '7 Tage', 30: '30 Tage', all: 'Insgesamt' };
const SOURCES = [
  ['watch', 'Zuschauen', 'Punkte fürs Zuschauen'], ['claim', 'Bonus', 'Eingesammelte Bonustruhen'], ['streak', 'Streak', 'Mehrere Streams hintereinander geschaut'],
  ['raid', 'Raid', 'Teilnahme an Raids'], ['bets', 'Wetten', 'Gewinne minus Verluste aus Vorhersagen'],
  ['other', 'Andere', 'Offene Einsätze, eingelöste Belohnungen und Punkte, die du selbst verdient hast'],
];
async function loadPoints() {
  const period = S.period, data = await api(`points/${period}`);
  if (period !== S.period) return;
  S.points = data; drawTable();
}
function drawTable() {
  const box = document.getElementById('table'), views = document.getElementById('views');
  if (!box) return;
  const list = S.state.streamers ?? [], done = loadedCount();
  const key = JSON.stringify([list, done, S.filter, S.view, S.sort, S.desc, S.selected, S.period, S.points]);
  if (box.dataset.key === key) return; // nichts Neues: Fokus und Position behalten
  const all = list.map((s, i) => {
    const from = S.points.rows[s.name] ?? {}, row = { ...s, from, ready: i < done, sum: 0 };
    for (const [k] of SOURCES) { row[k] = from[k]?.[0] ?? 0; row.sum += row[k]; }
    return row;
  });
  const count = (k) => all.filter((s) => VIEWS[k][1](s, s.ready)).length;
  if (S.view === 'open' && !count('open')) S.view = 'all';
  const focus = document.activeElement?.dataset?.focus;
  box.dataset.key = key;
  views.replaceChildren(...Object.entries(VIEWS).filter(([k]) => k !== 'open' || count('open')).map(([k, [name]]) => h('button', {
    class: 'chip', 'aria-pressed': String(S.view === k), 'data-focus': `view-${k}`, onclick: () => { S.view = k; box.scrollTop = 0; drawTable(); } }, `${name} ${nf.format(count(k))}`)));
  const since = document.getElementById('since');
  since.textContent = S.points.since && S.period !== 'today' ? `Aufgezeichnet seit ${new Date(S.points.since).toLocaleDateString('de-DE')}.` : '';
  const q = S.filter.trim().toLowerCase(), live = (a, b) => b.online - a.online || b.ready - a.ready || b.sum - a.sum || b.points - a.points;
  const by = S.sort === 'live' ? live : S.sort === 'name' ? (a, b) => b.name.localeCompare(a.name) : (a, b) => b[S.sort] - a[S.sort] || live(a, b);
  const rows = all.filter((s) => VIEWS[S.view][1](s, s.ready) && s.name.includes(q)).sort(S.desc ? by : (a, b) => by(b, a));
  const top = box.scrollTop, left = box.scrollLeft;
  S.rows = rows;
  // Erster Klick: größte zuerst, zweiter: umgekehrt, dritter: wieder Live zuerst
  const sortBy = (k) => {
    const first = k !== 'name';
    if (S.sort !== k) Object.assign(S, { sort: k, desc: first }); else if (S.desc === first) S.desc = !first; else Object.assign(S, { sort: 'live', desc: true });
    box.scrollTop = 0; drawTable();
  };
  const th = (k, name, title, cls = 'r') => h('th', { class: cls, scope: 'col', title, 'aria-sort': S.sort === k ? (S.desc ? 'descending' : 'ascending') : undefined },
    h('button', { class: 'sort', 'data-focus': `sort-${k}`, onclick: () => sortBy(k) }, name, S.sort === k ? (S.desc ? ' ↓' : ' ↑') : ''));
  const amount = (n, times) => (n || times ? [h('span', { class: n < 0 ? 'neg' : '' }, signed(n)), times > 0 && h('small', {}, ` ${nf.format(times)}×`)] : h('span', { class: 'zero' }, '0'));
  const total = (k) => rows.reduce((a, s) => a + s[k], 0), times = (k) => rows.reduce((a, s) => a + (s.from[k]?.[1] ?? 0), 0);
  box.replaceChildren(rows.length ? h('table', {},
    h('thead', {},
      h('tr', {}, th('name', 'Kanal', '', ''), h('th', { class: 'wide', scope: 'col' }, 'Stream'), th('points', 'Punkte', 'Aktueller Kontostand'), th('sum', PERIODS[S.period], 'Alle Quellen zusammen'), SOURCES.map(([k, name, title]) => th(k, name, title))),
      h('tr', { class: 'total' }, h('th', { scope: 'row' }, `Summe (${nf.format(rows.length)})`), h('th', { class: 'wide' }), h('th', { class: 'r' }, nf.format(total('points'))), h('th', { class: 'r' }, amount(total('sum'))), SOURCES.map(([k]) => h('th', { class: 'r' }, amount(total(k), times(k)))))),
    h('tbody', {}, rows.map((s) => h('tr', { 'aria-selected': String(s.name === S.selected) },
      h('td', {}, h('span', { class: `dot ${s.online ? 'on' : s.ready ? '' : 'wait'}`, title: s.online ? 'live' : s.ready ? 'offline' : 'lädt noch' }), ' ',
        h('button', { class: 'link', 'data-focus': s.name, onclick: () => { S.selected = s.name; drawTable(); loadChart(); } }, s.name)),
      h('td', { class: 'wide muted small' }, h('div', { class: 'clip', title: s.title ?? '' }, s.online ? [s.viewers != null && `${nf.format(s.viewers)} Zuschauer`, s.game, s.title].filter(Boolean).join(' · ') : s.ready ? 'offline' : 'Status noch unbekannt')),
      h('td', { class: 'r' }, s.ready ? nf.format(s.points) : h('span', { class: 'muted small' }, 'lädt noch')),
      h('td', { class: 'r strong' }, amount(s.sum)), SOURCES.map(([k]) => h('td', { class: 'r' }, amount(s[k], s.from[k]?.[1])))))))
    : h('p', { class: 'pad muted' }, list.length ? 'Kein Kanal passt zu dieser Auswahl.' : 'Sobald der Miner Kanäle geladen hat, erscheinen sie hier.'));
  box.scrollTop = top; box.scrollLeft = left;
  if (focus) [...document.querySelectorAll('[data-focus]')].find((el) => el.dataset.focus === focus)?.focus({ preventScroll: true });
}
async function loadChart() {
  const box = document.getElementById('chartcard');
  if (!box || box.hidden) return;
  const name = S.selected, points = name ? await api(`history/${encodeURIComponent(name)}?days=${S.days}`) : [];
  if (name !== S.selected || !box.isConnected) return;
  const change = points.length > 1 ? points.at(-1).y - points[0].y : 0;
  box.replaceChildren(h('header', { class: 'bar' }, h('div', { class: 'title' }, h('h2', { title: name }, name ? `Punkteverlauf: ${name}` : 'Punkteverlauf'), h('p', { class: 'num' }, points.length > 1 ? `${signed(change)} im gewählten Zeitraum` : 'Verlauf eines Kanals')),
    h('div', { class: 'tools' }, name && [
      h('a', { class: 'btn tight quiet', href: `https://www.twitch.tv/${encodeURIComponent(name)}`, target: '_blank', rel: 'noreferrer', title: 'Auf Twitch öffnen' }, 'Twitch'),
      h('button', { class: 'btn tight quiet', title: 'Eigene Regeln für diesen Kanal', onclick: () => customize(name) }, 'Anpassen'),
      S.draft.blacklist.includes(name) ? h('span', { class: 'muted small' }, 'wird ignoriert')
        : h('button', { class: 'btn tight quiet danger', title: 'Diesen Kanal nicht mehr schauen', onclick: () => ignore(name) }, 'Ignorieren')],
    asTable('chart', loadChart), select({ 'aria-label': 'Zeitraum' }, [['1', '24 Std'], ['7', '7 Tage'], ['30', '30 Tage'], ['365', '1 Jahr']], String(S.days), (v) => { S.days = Number(v); loadChart(); }))));
  box.append(points.length < 2 ? h('p', { class: 'pad muted' }, 'Für diesen Zeitraum gibt es noch zu wenige Messwerte.') : S.tables.has('chart') ? fixed(box, ['Zeit', 'Grund', 'Punkte'],
    points.slice(-500).reverse().map((p) => [new Date(p.x).toLocaleString('de-DE'), REASON[p.z] ?? p.z ?? '', nf.format(p.y)]), 2) : chart(box, points));
}
/** Schaltet ein Diagramm auf eine Tabelle um, die denselben Platz einnimmt. */
const asTable = (key, redraw) => h('button', { class: 'btn tight', 'aria-pressed': String(S.tables.has(key)), title: 'Zwischen Diagramm und Tabelle wechseln', onclick: () => { if (!S.tables.delete(key)) S.tables.add(key); redraw(true); } }, S.tables.has(key) ? 'Diagramm' : 'Tabelle');
/** Tabelle in der Höhe des Diagramms; ab Spalte `from` rechtsbündig. */
function fixed(box, head, rows, from) {
  const cells = (tag, row) => h('tr', {}, row.map((v, i) => h(tag, { class: i >= from ? 'r' : '' }, v)));
  const el = h('div', { class: 'scroll' }, h('table', { class: 'dense' }, h('thead', {}, cells('th', head)), h('tbody', {}, rows.map((r) => cells('td', r)))));
  el.style.height = `${frame(box).H + 12}px`;
  return el;
}
const REASON = { Watch: 'Zuschauen', Claim: 'Bonus', Raid: 'Raid', 'Watch Streak': 'Streak', 'Spent': 'Ausgegeben', 'Prediction': 'Wette' };
function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids); return el;
}
/** Maße eines Diagramms. Als Reiter füllt es den Bildschirm, sonst bekommt jede Karte denselben Anteil. */
const gutter = () => (innerWidth < 600 ? 12 : 20);
function frame(box) {
  const under = innerWidth < 600 ? $app.querySelector('.side').offsetHeight + 10 : 18;
  const room = S.tabbed ? innerHeight - box.getBoundingClientRect().top - scrollY - under : innerHeight * (innerWidth >= 900 ? 0.36 : 0.22);
  return { W: Math.max(260, box.clientWidth - 2 * gutter()), H: Math.round(Math.max(130, Math.min(460, room - box.firstElementChild.offsetHeight - 14))), L: 74, R: 12, TOP: 12, B: 28 };
}
function niceStep(range) {
  const raw = Math.max(range, 4) / 3, mag = 10 ** Math.floor(Math.log10(raw));
  return Math.max(1, [1, 2, 5, 10].find((m) => m * mag >= raw) * mag);
}
const drawStats = () => document.querySelector('.stats')?.replaceWith(pageOverview()[0]);
async function loadDaily(force) {
  const span = S.span, data = await api(`daily?days=${span}`);
  if (span !== S.span) return;
  const changed = !same(data, S.daily); S.daily = data;
  if (changed) drawStats();
  const box = document.getElementById('daycard');
  if (box && !box.hidden && (changed || force || !box.firstChild)) drawDaily(box);
}
function drawDaily(box) {
  const last = S.daily.today ? new Date(`${S.daily.today}T12:00`) : null;
  const days = last ? Array.from({ length: S.span }, (_, i) => {
    const d = new Date(last); d.setDate(d.getDate() - (S.span - 1 - i));
    const from = S.daily.days[d.toLocaleDateString('sv-SE')];
    return { d, from: from ?? {}, known: Boolean(from), sum: Object.values(from ?? {}).reduce((a, v) => a + v[0], 0) };
  }) : [];
  const known = days.filter((d) => d.known), used = SOURCES.filter(([k]) => known.some((d) => d.from[k]?.[0]));
  box.replaceChildren(h('header', { class: 'bar' }, h('div', { class: 'title' }, h('h2', {}, 'Punkte pro Tag'), h('p', { class: 'num' }, known.length ? `${signed(known.reduce((a, d) => a + d.sum, 0))} ${known.length > 1 ? `an ${known.length} Tagen` : 'am ersten Tag'}` : 'Beginnt mit den ersten Punkten.')),
    h('ul', { class: 'legend' }, used.map(([k, name]) => h('li', {}, h('i', { class: `key s-${k}` }), name))),
    h('div', { class: 'tools' }, asTable('day', loadDaily), select({ 'aria-label': 'Anzahl der Tage' }, [['7', '7 Tage'], ['14', '14 Tage'], ['30', '30 Tage'], ['90', '90 Tage']], String(S.span), (v) => { S.span = Number(v); loadDaily(true); }))));
  if (known.length) box.append(S.tables.has('day') ? fixed(box, ['Tag', 'Summe', ...used.map(([, name]) => name)],
    [...known].reverse().map((d) => [d.d.toLocaleDateString('de-DE'), signed(d.sum), ...used.map(([k]) => signed(d.from[k]?.[0] ?? 0))]), 1) : dayChart(box, days, used));
}
function dayChart(box, days, used) {
  const { W, H, L, R, TOP, B } = frame(box);
  const height = (d, sign) => used.reduce((a, [k]) => a + Math.max(0, sign * (d.from[k]?.[0] ?? 0)), 0);
  let hi = Math.max(...days.map((d) => height(d, 1))), lo = -Math.max(...days.map((d) => height(d, -1)));
  const step = niceStep(hi - lo);
  hi = Math.max(step, Math.ceil(hi / step) * step); lo = Math.floor(lo / step) * step || 0;
  const Y = (v) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - B), band = (W - L - R) / days.length, bar = Math.max(2, Math.min(28, band * 0.7));
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Punkte pro Tag, zuletzt ${nf.format(days.at(-1).sum)}` });
  root.style.height = `${H}px`;
  for (let v = lo; v <= hi + step / 2; v += step) {
    const t = svg('text', { x: L - 10, y: Y(v) + 4, 'text-anchor': 'end' }); t.textContent = nf.format(v);
    root.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }), t);
  }
  const tip = h('div', { class: 'tip', hidden: true }), wrap = h('div', { class: 'chart' }, root, tip);
  const short = (d) => d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const every = Math.ceil(days.length / Math.max(2, Math.floor((W - L) / 64)));
  days.forEach((day, i) => {
    const x = L + band * i, hover = svg('rect', { class: 'hover', x, y: TOP, width: band, height: H - TOP - B });
    root.append(hover);
    for (const sign of [1, -1]) {
      const parts = used.map(([k]) => [k, sign * (day.from[k]?.[0] ?? 0)]).filter(([, n]) => n > 0);
      let at = 0;
      parts.forEach(([k, n], j) => {
        const from = Y(sign * at), to = Y(sign * (at += n)), end = j === parts.length - 1, gap = j ? 2 * sign : 0;
        const size = Math.max(1, Math.abs(to - from) - (j ? 2 : 0)), r = end ? Math.min(4, bar / 2, size) : 0, x0 = x + (band - bar) / 2, y0 = from - gap, y1 = y0 - sign * size;
        // Nur das freie Ende ist rund
        root.append(svg('path', { class: `s-${k}`, d: `M${x0} ${y0}V${y1 + sign * r}Q${x0} ${y1} ${x0 + r} ${y1}H${x0 + bar - r}Q${x0 + bar} ${y1} ${x0 + bar} ${y1 + sign * r}V${y0}Z` }));
      });
    }
    if ((days.length - 1 - i) % every === 0) { const t = svg('text', { x: x + band / 2, y: H - 6, 'text-anchor': 'middle' }); t.textContent = short(day.d); root.append(t); }
    const hit = svg('rect', { class: 'hit', x, y: 0, width: band, height: H });
    hit.addEventListener('pointerenter', () => {
      root.querySelector('.hover.on')?.classList.remove('on'); hover.classList.add('on'); tip.hidden = false;
      tip.replaceChildren(h('b', { class: 'num' }, day.known ? `${signed(day.sum)} Punkte` : 'Keine Daten'), day.d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }),
        ...SOURCES.filter(([k]) => day.from[k]?.[0]).map(([k, name]) => h('div', { class: 'num' }, h('i', { class: `key s-${k}` }), `${name} ${signed(day.from[k][0])}`)));
      const mid = gutter() + (x + band / 2) * (root.getBoundingClientRect().width / W);
      tip.style.left = `${Math.max(4, mid > wrap.clientWidth / 2 ? mid - tip.offsetWidth - 18 : mid + 18)}px`;
    });
    root.append(hit);
  });
  root.addEventListener('pointerleave', () => { tip.hidden = true; root.querySelector('.hover.on')?.classList.remove('on'); });
  return wrap;
}
function chart(box, points) {
  const { W, H, L, R, TOP, B } = frame(box);
  const x0 = points[0].x, x1 = points.at(-1).x === x0 ? x0 + 1 : points.at(-1).x;
  let lo = Math.min(...points.map((p) => p.y)), hi = Math.max(...points.map((p) => p.y));
  const step = niceStep(hi - lo);
  lo = Math.floor(lo / step) * step; hi = Math.max(lo + step, Math.ceil(hi / step) * step);
  const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R), Y = (v) => TOP + (1 - (v - lo) / (hi - lo)) * (H - TOP - B);
  const long = x1 - x0 > 36 * 3600e3;
  const when = (t) => new Date(t).toLocaleString('de-DE', long ? { day: '2-digit', month: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Punkteverlauf von ${nf.format(points[0].y)} auf ${nf.format(points.at(-1).y)} Punkte` });
  root.style.height = `${H}px`;
  for (let v = lo; v <= hi + step / 2; v += step) {
    const t = svg('text', { x: L - 10, y: Y(v) + 4, 'text-anchor': 'end' }); t.textContent = nf.format(v);
    root.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }), t);
  }
  const ticks = W < 480 ? 2 : 4;
  for (let i = 0; i <= ticks; i++) {
    const v = x0 + ((x1 - x0) * i) / ticks, t = svg('text', { x: X(v), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === ticks ? 'end' : 'middle' });
    t.textContent = when(v); root.append(t);
  }
  root.append(svg('path', { class: 'series', d: points.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join('') }));
  const cross = svg('line', { class: 'cross', y1: TOP, y2: H - B }), dot = svg('circle', { class: 'point', r: 5 });
  const marks = svg('g', { visibility: 'hidden' }, cross, dot); root.append(marks);
  const tip = h('div', { class: 'tip', hidden: true });
  const wrap = h('div', { class: 'chart' }, root, tip);
  const hide = () => { marks.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  root.addEventListener('pointermove', (e) => {
    const box = root.getBoundingClientRect(), scale = Math.min(box.width / W, box.height / H), off = (box.width - W * scale) / 2;
    const at = (e.clientX - box.left - off) / scale;
    const p = points.reduce((a, b) => (Math.abs(X(b.x) - at) < Math.abs(X(a.x) - at) ? b : a));
    marks.setAttribute('visibility', 'visible');
    cross.setAttribute('x1', X(p.x)); cross.setAttribute('x2', X(p.x)); dot.setAttribute('cx', X(p.x)); dot.setAttribute('cy', Y(p.y));
    tip.hidden = false;
    tip.replaceChildren(h('b', { class: 'num' }, `${nf.format(p.y)} Punkte`), `${new Date(p.x).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}${p.z ? ` · ${REASON[p.z] ?? p.z}` : ''}`);
    const left = gutter() + off + X(p.x) * scale;
    tip.style.left = `${left + tip.offsetWidth + 14 > wrap.clientWidth ? left - tip.offsetWidth - 12 : left + 12}px`;
  });
  root.addEventListener('pointerleave', hide);
  return wrap;
}

function pageChannels() {
  const d = S.draft, live = new Map((S.state.streamers ?? []).map((s) => [s.name, s]));
  const clean = (v) => v.trim().toLowerCase().replace(/^https?:\/\/(www\.)?twitch\.tv\//, '').replace(/^@/, '').split(/[/?]/)[0];
  const adder = (label, add) => h('form', { class: 'adder', onsubmit: (e) => {
    e.preventDefault();
    const names = [...new Set(e.target.elements[0].value.split(/[\s,;]+/).map(clean).filter(Boolean))];
    const bad = names.filter((n) => !/^[a-z0-9_]{1,25}$/.test(n)), listed = names.filter((n) => d.streamers.some((s) => s.username === n) || d.blacklist.includes(n));
    const good = names.filter((n) => !bad.includes(n) && !listed.includes(n));
    if (bad.length) toast(`Kein gültiger Kanalname: ${bad.slice(0, 3).join(', ')}`);
    else if (listed.length) toast(`Steht schon in einer der Listen: ${listed.slice(0, 5).join(', ')}`);
    else if (good.length > 1) toast(`${good.length} Kanäle hinzugefügt.`);
    if (!good.length) return;
    good.forEach((n) => add(n, good.length === 1)); render(); document.querySelector(`[data-add="${label}"]`)?.focus();
  } }, h('input', { type: 'text', 'data-add': label, placeholder: 'Kanalnamen oder Links', 'aria-label': label, list: 'known', autocapitalize: 'off',
    onpaste: (e) => { // Zeilenumbrüche würde das Feld sonst verschlucken
      const text = e.clipboardData.getData('text'), at = e.target;
      if (/\s/.test(text.trim())) { e.preventDefault(); at.setRangeText(text.trim().replace(/\s+/g, ' '), at.selectionStart, at.selectionEnd, 'end'); }
    } }), h('button', { class: 'btn' }, 'Hinzufügen'));
  const move = (i, by) => { const [s] = d.streamers.splice(i, 1); d.streamers.splice(i + by, 0, s); S.open.clear(); S.errors = {}; render(); };
  const known = h('datalist', { id: 'known' }, [...live.keys()].sort().map((n) => h('option', { value: n })));

  const item = (s, i) => {
    const base = `streamers.${i}.overrides`, open = S.open.has(s.username);
    const count = Object.keys(s.overrides).filter((k) => k !== 'bet').length + Object.keys(s.overrides.bet ?? {}).length;
    const info = [S.errors[`streamers.${i}.username`], live.has(s.username) && `${nf.format(live.get(s.username).points)} Punkte`, count ? `${count} eigene Einstellung${count > 1 ? 'en' : ''}` : 'Standardeinstellungen'].filter(Boolean).join(' · ');
    return h('li', {},
      h('div', { class: `item ${open ? 'open' : ''}` },
        h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: s.enabled, 'aria-label': `${s.username} aktiv`, onchange: (e) => { s.enabled = e.target.checked; updateSavebar(); } }),
        h('div', { class: 'grow' }, h('b', {}, `${i + 1}. ${s.username}`), h('div', { class: 'muted small' }, info)),
        h('button', { class: 'btn tight', 'aria-expanded': String(open), onclick: () => { open ? S.open.delete(s.username) : S.open.add(s.username); render(); } }, open ? 'Schließen' : 'Anpassen'),
        h('span', { class: 'more' }, i > 1 && h('button', { class: 'btn icon quiet', 'aria-label': `${s.username} ganz nach oben`, title: 'Ganz nach oben', onclick: () => move(i, -i) }, '⤒'),
        h('button', { class: 'btn icon quiet', 'aria-label': `${s.username} nach oben`, title: 'Nach oben', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        h('button', { class: 'btn icon quiet', 'aria-label': `${s.username} nach unten`, title: 'Nach unten', disabled: i === d.streamers.length - 1, onclick: () => move(i, 1) }, '↓'),
        h('button', { class: 'btn icon quiet danger', 'aria-label': `${s.username} entfernen`, title: 'Entfernen', onclick: () => { d.streamers.splice(i, 1); S.errors = {}; render(); } }, '×'))),
      open && h('div', { class: 'sub' }, h('div', { class: 'rows' }, overrideForm(s, base)), count > 0 && h('div', { class: 'pad' }, h('button', { class: 'btn tight', onclick: () => { s.overrides = {}; S.errors = {}; render(); } }, 'Alles auf Standard zurücksetzen'))));
  };
  return [
    part('gefolgt', card('Gefolgte Kanäle', null,
      row('', { key: 'followers', label: 'Alle gefolgten Kanäle laden', hint: 'Aus: Es werden nur die Kanäle aus der eigenen Liste geschaut.', type: 'bool' }),
      row('', { key: 'followers_order', label: 'Reihenfolge', hint: 'Sortiert nach dem Datum, an dem du gefolgt bist.', type: 'select', options: [['ASC', 'Älteste zuerst'], ['DESC', 'Neueste zuerst']] }))),
    part('liste', card('Eigene Liste', 'Stehen vor den gefolgten Kanälen und lassen sich einzeln anpassen. Ausgeschaltete werden ignoriert. Mehrere Namen auf einmal: mit Leerzeichen trennen.',
      adder('Kanal zur eigenen Liste', (name, only) => { d.streamers.push({ username: name, enabled: true, overrides: {} }); if (only) S.open.add(name); }),
      S.errors.streamers && h('p', { class: 'pad error' }, S.errors.streamers),
      h('ul', { class: 'list' }, d.streamers.map(item)))),
    part('ignoriert', card('Ignorierte Kanäle', 'Werden nie geschaut, auch wenn du ihnen folgst.',
      adder('Kanal ignorieren', (name) => d.blacklist.push(name)),
      d.blacklist.length > 0 && h('div', { class: 'pad chips' }, d.blacklist.map((n, i) => h('button', { class: 'chip', 'aria-label': `${n} nicht mehr ignorieren`, title: 'Entfernen', onclick: () => { d.blacklist.splice(i, 1); render(); } }, n, ' ×'))))),
    known,
  ];
}
function overrideForm(s, base) {
  const def = S.draft.defaults, inherit = (v) => ({ value: v });
  const flt = s.overrides.bet?.filter, bet = { ...def.bet, ...s.overrides.bet };
  const setFilter = (v) => { put(s.overrides, 'bet.filter', v === '' ? undefined : { ...clone(flt ?? def.bet.filter), enabled: v === 'on' }); render(); };
  const id = `f${++uid}`;
  return [
    ...SWITCH_FIELDS.map((f) => row(base, { ...f, hint: null }, inherit(def[f.key]))),
    row(base, { ...CHAT_FIELD(), hint: null }, inherit(def.chat)),
    ...BET_FIELDS().filter((f) => !f.only || f.only(bet)).map((f) => row(`${base}.bet`, { ...f, label: `Wetten: ${f.label}`, hint: null }, inherit(def.bet[f.key]))),
    line(h('label', { htmlFor: id }, 'Wetten: Filter'), null, select({ id }, [['', `Standard (${def.bet.filter.enabled ? 'an' : 'aus'})`], ['on', 'Eigener Filter'], ['off', 'Aus']], flt ? (flt.enabled ? 'on' : 'off') : '', setFilter), { cls: '' }),
    ...(flt?.enabled ? FILTER_FIELDS().map((f) => row(`${base}.bet.filter`, f)) : []),
  ];
}

function pageCollect() {
  const d = S.draft, chosen = d.priority, rest = S.meta.priorities.filter((p) => !chosen.includes(p));
  const swap = (i, by) => { [chosen[i], chosen[i + by]] = [chosen[i + by], chosen[i]]; render(); };
  const rule = (p, i) => h('li', {}, h('div', { class: 'item' },
    h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: i >= 0, 'aria-label': T.priority[p][0], onchange: () => { i >= 0 ? chosen.splice(i, 1) : chosen.push(p); delete S.errors.priority; render(); } }),
    h('div', { class: 'grow' }, h('b', {}, i >= 0 ? `${i + 1}. ` : '', T.priority[p][0]), h('div', { class: 'muted small' }, T.priority[p][1])),
    i >= 0 && [h('button', { class: 'btn icon quiet', disabled: i === 0, 'aria-label': `${T.priority[p][0]} nach oben`, onclick: () => swap(i, -1) }, '↑'),
      h('button', { class: 'btn icon quiet', disabled: i === chosen.length - 1, 'aria-label': `${T.priority[p][0]} nach unten`, onclick: () => swap(i, 1) }, '↓')]));
  const fallback = ['ORDER', 'POINTS_ASCENDING', 'POINTS_DESCENDING'].some((p) => chosen.includes(p)), hints = [
    chosen.length && !fallback && 'Ohne „Reihenfolge“ oder eine Punkte-Regel schaut der Miner nichts, wenn gerade keine der gewählten Regeln passt.',
    d.defaults.watch_streak && !chosen.includes('STREAK') && '„Watch-Streaks sichern“ ist an, wirkt aber erst mit der Regel „Watch-Streaks“.',
    !d.defaults.watch_streak && chosen.includes('STREAK') && 'Die Regel „Watch-Streaks“ wirkt nur, wenn „Watch-Streaks sichern“ an ist.',
    !d.defaults.claim_drops && chosen.includes('DROPS') && 'Die Regel „Drops“ wirkt nur, wenn „Drops sammeln“ an ist.',
  ].filter(Boolean);
  return [
    part('was', card('Was gesammelt wird', 'Gilt für alle Kanäle ohne eigene Einstellungen.',
      ...SWITCH_FIELDS.map((f) => row('defaults', { ...f, redraw: true })), row('defaults', CHAT_FIELD()),
      row('', { key: 'claim_drops_startup', label: 'Offene Drops beim Start einlösen', hint: 'Prüft bei jedem Start das Inventar.', type: 'bool' }))),
    part('vorrang', card('Welche Kanäle zuerst', 'Twitch zählt höchstens zwei Kanäle gleichzeitig. Die Regeln werden von oben nach unten geprüft, bis zwei gefunden sind.',
      S.errors.priority && h('p', { class: 'pad error' }, S.errors.priority),
      h('ul', { class: 'list rules' }, chosen.map(rule), rest.map((p) => rule(p, -1))),
      hints.length > 0 && h('div', { class: 'pad' }, hints.map((t) => h('p', { class: 'note warnnote' }, t))))),
  ];
}

function pageBets() {
  const b = S.draft.defaults.bet, base = 'defaults.bet';
  const example = h('p', { class: 'note' });
  const update = () => {
    const stake = (n) => (n <= b.minimum_points ? 'keine Wette' : `höchstens ${nf.format(Math.floor(Math.min(n * (b.percentage / 100), b.max_points)))} Punkte Einsatz`);
    example.textContent = !S.draft.defaults.make_predictions ? 'Automatisches Wetten ist ausgeschaltet.'
      : `Mit diesen Werten: bei 10.000 Punkten ${stake(1e4)}, bei 100.000 Punkten ${stake(1e5)}, bei 1.000.000 Punkten ${stake(1e6)}.`;
  };
  update();
  return [part('einsatz', h('div', { class: 'stack', oninput: update }, card('Einsatz und Zeitpunkt', null,
      row('defaults', { ...SWITCH_FIELDS[0], hint: 'Der Hauptschalter für alle Kanäle ohne eigene Einstellungen.' }),
      ...BET_FIELDS().filter((f) => !f.only || f.only(b)).map((f) => row(base, f)), h('div', { class: 'pad' }, example)))),
    h('div', { class: 'stack' }, part('filter', card('Filter', 'Es wird nur gewettet, wenn diese Bedingung stimmt.',
      row(`${base}.filter`, { key: 'enabled', label: 'Filter verwenden', type: 'bool', redraw: true }),
      ...(b.filter.enabled ? FILTER_FIELDS().map((f) => row(`${base}.filter`, f)) : []))),
      part('bilanz', h('section', { class: 'card', id: 'betcard' }, betBook())))];
}
async function loadBets() {
  const data = await api('bets'), box = document.getElementById('betcard');
  if (same(data, S.bets)) return;
  S.bets = data; box?.replaceChildren(...betBook());
}
const RESULTS = { WIN: ['Gewonnen', 'good'], LOSE: ['Verloren', 'bad'], REFUND: ['Erstattet', ''] };
function betBook() {
  const b = S.bets, head = (text) => h('header', {}, h('h2', {}, 'Wettbilanz'), h('p', {}, text));
  if (!b?.since) return [head('Die Aufzeichnung beginnt gerade.')];
  const n = (k) => b.counts[k] ?? 0, played = n('WIN') + n('LOSE');
  const fact = (label, value, cls = '') => h('div', {}, h('dt', {}, label), h('dd', { class: `num ${cls}` }, value));
  return [head(`Aufgezeichnet seit ${new Date(b.since * 1000).toLocaleDateString('de-DE')}.`),
    h('dl', { class: 'facts' }, fact('Gewinn oder Verlust', `${signed(b.net)} Punkte`, b.net < 0 ? 'neg' : ''), fact('Gewonnen', played ? `${nf.format(n('WIN'))} von ${nf.format(played)} (${Math.round((n('WIN') / played) * 100)} %)` : '0'),
      fact('Erstattet', nf.format(n('REFUND'))), fact('Übersprungen', nf.format(n('SKIPPED'))), fact('Fehlgeschlagen', nf.format(n('FAILED')))),
    b.rows.length ? h('div', { class: 'scroll short' }, h('table', { class: 'dense' }, h('thead', {}, h('tr', {}, ['Zeit', 'Kanal', 'Frage und Wahl', 'Ergebnis'].map((t) => h('th', {}, t)))),
      h('tbody', {}, b.rows.map((r) => h('tr', {}, h('td', { class: 'small muted' }, new Date(r.t * 1000).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })), h('td', {}, r.streamer),
        h('td', { class: 'wrap' }, r.title, h('div', { class: 'muted small' }, `Gesetzt auf ${r.pick}`)), h('td', {}, h('span', { class: `pill ${RESULTS[r.result][1]}` }, RESULTS[r.result][0]), r.result !== 'REFUND' && h('div', { class: 'num small muted' }, short(r.gain))))))))
      : h('p', { class: 'pad muted' }, 'Noch keine Wette abgeschlossen. Ergebnisse erscheinen hier von selbst.')];
}
/** 1.23k → 1,23 Tsd. */
const short = (text) => text.replace('.', ',').replace(/k$/, ' Tsd.').replace(/M$/, ' Mio.');

const SERVICES = [
  ['telegram', 'Telegram', [{ key: 'token', label: 'Bot-Token', hint: 'Von @BotFather', secret: true }, { key: 'chat_id', label: 'Chat-ID', hint: 'Zahl oder @kanalname' }, { key: 'disable_notification', label: 'Lautlos senden', type: 'bool' }]],
  ['discord', 'Discord', [{ key: 'webhook_api', label: 'Webhook-URL', hint: 'Servereinstellungen, Integrationen, Webhooks', secret: true }]],
  ['pushover', 'Pushover', [{ key: 'userkey', label: 'User Key', secret: true }, { key: 'token', label: 'API-Token', secret: true }, { key: 'priority', label: 'Priorität', hint: '-2 bis 1', type: 'number', min: -2, max: 1 }, { key: 'sound', label: 'Ton' }]],
  ['gotify', 'Gotify', [{ key: 'endpoint', label: 'Adresse mit Token', hint: 'https://…/message?token=…', secret: true }, { key: 'priority', label: 'Priorität', hint: '0 bis 10', type: 'number', min: 0, max: 10 }]],
  ['matrix', 'Matrix', [{ key: 'homeserver', label: 'Server' }, { key: 'username', label: 'Benutzername' }, { key: 'password', label: 'Passwort', secret: true }, { key: 'room_id', label: 'Raum-ID' }]],
  ['webhook', 'Eigener Webhook', [{ key: 'endpoint', label: 'Adresse', hint: 'Ohne eigene Parameter; Ereignis und Text werden angehängt.', secret: true }, { key: 'method', label: 'Methode', type: 'select', options: [['GET', 'GET'], ['POST', 'POST']] }]],
];
const USEFUL = ['BET_WIN', 'BET_LOSE', 'BET_FAILED', 'DROP_CLAIM', 'CHAT_MENTION'];
function pageNotify() {
  // Auf kleinen Bildschirmen bleibt die lange Auswahl zugeklappt, bis man sie braucht
  const total = S.state.total ?? 0, wide = S.picker ?? (innerWidth >= 600 && innerHeight >= 500);
  const service = ([key, name, fields]) => {
    const base = `notifications.${key}`, n = S.draft.notifications[key];
    const pick = (list) => { n.events = S.meta.events.filter((e) => list.includes(e)); render(); };
    const flood = n.events.some((e) => /^STREAMER_|_WATCH$|BONUS|_CLAIM$/.test(e) && !/DROP|MOMENT/.test(e));
    const test = async (e) => {
      const button = e.target; button.disabled = true; button.textContent = 'Wird gesendet …';
      try { await api(`notify/${key}/test`, 'POST', n); toast(`Testnachricht an ${name} gesendet.`); } catch (err) {
        toast(err.message);
        if (err.data?.fields) { S.errors = { ...S.errors, ...err.data.fields }; S.later = true; return render(); }
      }
      button.disabled = false; button.textContent = 'Test senden';
    };
    return part(key, card(name, null,
      row(base, { key: 'enabled', label: 'Einschalten', type: 'bool', redraw: true }),
      ...(n.enabled ? [...fields.map((f) => row(base, f)),
        action('Zugang prüfen', 'Geht auch schon vor dem Speichern.', h('button', { class: 'btn', onclick: test }, 'Test senden')),
        h('details', { class: 'events', open: wide, ontoggle: (e) => { if (e.target.open !== wide) S.picker = e.target.open; } },
          h('summary', {}, 'Bei diesen Ereignissen', h('span', { class: 'muted small' }, `${n.events.length} von ${S.meta.events.length}`)),
          h('div', { class: 'pickhead' }, h('button', { class: 'btn tight', title: 'Wetten, Drops und Erwähnungen', onclick: () => pick(USEFUL) }, 'Nur Wichtiges'), h('button', { class: 'btn tight', onclick: () => pick(S.meta.events) }, 'Alle'), h('button', { class: 'btn tight', onclick: () => pick([]) }, 'Keine')),
          h('div', { class: 'picker' }, S.meta.events.map((e) => h('label', { class: 'chip' },
            h('input', { id: `${key}-${e}`, type: 'checkbox', checked: n.events.includes(e), onchange: (ev) => { n.events = S.meta.events.filter((x) => (x === e ? ev.target.checked : n.events.includes(x))); render(); } }), T.event[e]))),
          flood && total > 50 && h('p', { class: 'note warnnote' }, n.events.includes('STREAMER_OFFLINE') || n.events.includes('STREAMER_ONLINE')
            ? `Bei ${nf.format(total)} Kanälen kommen „Kanal geht live“ und „Kanal geht offline“ sehr oft, bei jedem Neustart außerdem einmal für jeden Kanal.`
            : 'Punkte und Boni fallen alle paar Minuten an. Das ergibt sehr viele Nachrichten.'))] : [])));
  };
  return SERVICES.map(service);
}

const noise = (e) => /^STREAMER_/.test(e.event) || /^(Join|Leave) IRC Chat/.test(e.msg);
const LOG_KINDS = {
  main: ['Wichtiges', (e) => !noise(e)], all: ['Alles', () => true], points: ['Punkte', (e) => /^GAIN|BONUS|MOMENT/.test(e.event) || /Reason: \w+\.$/.test(e.msg)], bets: ['Wetten', (e) => /^BET/.test(e.event)],
  drops: ['Drops', (e) => /^DROP/.test(e.event)], raids: ['Raids', (e) => /RAID/.test(e.event)], live: ['Live und offline', (e) => /^STREAMER_/.test(e.event)],
  chat: ['Erwähnungen', (e) => e.event === 'CHAT_MENTION'], problems: ['Probleme', (e) => /WARNING|ERROR|CRITICAL/.test(e.level)],
};
const REASONS = { WATCH: 'fürs Zuschauen', CLAIM: 'aus dem Bonus', WATCH_STREAK: 'für den Streak', RAID: 'für den Raid', PREDICTION: 'aus einer Wette', REFUND: 'zurückerstattet' };
/** Meldung des Miners auf Deutsch; unbekannte bleiben, wie sie sind. */
function say(e) {
  const m = e.msg, at = (re) => m.match(re)?.slice(1), name = at(/username=(\w+),/)?.[0] ?? at(/(?:^|: |→ |for |from )(\w+) \([\d.]+[kMB]? points\)/)?.[0];
  const bet = /EventPrediction/.test(m) ? at(/EventPrediction\(.*?\), title=(.*?)\)(?: - Decision: .*)?$/s)?.[0] ?? at(/EventPrediction: \w+ \(.*?\) - (.*?)(?: - Decision: .*)?$/s)?.[0] : null;
  let r;
  if (name) {
    if ((r = at(/^\+(\d+) .*Reason: (\w+)\.$/s))) return `${name}: +${nf.format(r[0])} Punkte ${REASONS[r[1]] ?? `(${r[1]})`}`;
    if (e.event === 'STREAMER_ONLINE') return `${name} ist live`;
    if (e.event === 'STREAMER_OFFLINE') return `${name} ist offline`;
    if (e.event === 'BONUS_CLAIM') return `${name}: Bonus wird eingesammelt`;
    if (e.event === 'MOMENT_CLAIM') return `${name}: Moment wird eingesammelt`;
    if ((r = at(/^Joining raid from .* to (\w+)!$/s))) return `${name}: Raid zu ${r[0]} mitgemacht`;
    if ((r = at(/have only (\d+) channel points and the minimum for bet is: (\d+)/))) return `${name}: Keine Wette, ${nf.format(r[0])} Punkte sind weniger als das Mindestguthaben von ${nf.format(r[1])}`;
    if (bet) {
      if ((r = at(/^Place the bet after: ([\d.]+)s/))) return `${name}: Wette in ${nf.format(Math.round(r[0]))} Sekunden geplant: ${bet}`;
      if (/^Going to complete bet/.test(m)) return `${name}: Wette wird jetzt entschieden: ${bet}`;
      if (/^Skip betting/.test(m)) return `${name}: Wette übersprungen: ${bet}`;
      if ((r = at(/ - Decision: \w+: (.*) \(\w+\) - Result: (WIN|LOSE|REFUND), \w+: (\S+)$/s))) return `${name}: Wette ${RESULTS[r[1]][0].toLowerCase()}${r[1] === 'REFUND' ? '' : ` (${short(r[2])})`}: ${bet}, gesetzt auf ${r[0]}`;
    }
  }
  if ((r = at(/^Place (\S+) channel points on: (.*?) \(\w+\), Points/s))) return `Einsatz: ${short(r[0])} Punkte auf ${r[1]}`;
  if ((r = at(/^Skip settings FilterCondition\(by=(\w+), where=(\w+), value=([\d.]+)\), current value is: ([\d.]+)/))) return `Grund: Filter „${T.by[r[0].toLowerCase()] ?? r[0]} ${T.where[r[1]] ?? r[1]} ${nf.format(r[2])}“, tatsächlich ${nf.format(r[3])}`;
  if ((r = at(/^Failed to place bet, error: (.*)$/))) return `Wette wurde von Twitch abgelehnt: ${r[0]}`;
  if (e.event === 'CHAT_MENTION' && (r = at(/^(\S+) at #?(\S+) wrote: (.*)$/s))) return `${r[0]} erwähnt dich im Chat von ${r[1]}: ${r[2]}`;
  if (/^DROP/.test(e.event) && (r = at(/^(?:Claim|Drop:) Drop\(id=.*?, name=(.*?), benefit=(.*?), minutes/s) ?? at(/^(?:Claim|Drop:) (.*?) \((.*)\) \d+\/\d+ \([\d.]+%\)$/s))) return `${e.event === 'DROP_CLAIM' ? 'Drop eingesammelt' : 'Drop'}: ${r[0]} (${r[1]})`;
  if (e.event === 'DROP_STATUS') {
    if ((r = at(/\|\s*([\d.]+)% \[(\d+)\/(\d+)\]$/))) return `Fortschritt: ${r[0].replace('.', ',')} % (${r[1]} von ${r[2]} Minuten)`;
    if ((r = at(/^Campaign: Campaign\(id=.*?, name=(.*?), game=/s) ?? at(/^Campaign: (.*?), Game: /s))) return `Kampagne: ${r[0]}`;
    if (name && / is streaming /.test(m)) return `${name}: schaut für einen Drop`;
  }
  if ((r = at(/^(Join|Leave) IRC Chat: (\S+)/))) return `Chat ${r[0] === 'Join' ? 'beigetreten' : 'verlassen'}: ${r[1]}`;
  if ((r = at(/^Load (\d+) followers/))) return `${nf.format(r[0])} gefolgte Kanäle gefunden`;
  if ((r = at(/^Loading data for (\d+) streamers/))) return `Daten für ${nf.format(r[0])} Kanäle werden geladen`;
  if (/^Start session/.test(m)) return 'Miner gestartet';
  return m;
}
const when = (e) => new Date(e.t * 1000).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function logRows() {
  const q = S.logQuery.trim().toLowerCase(), kind = LOG_KINDS[S.logKind][1];
  return S.events.filter((e) => kind(e) && (!q || (e.say ??= say(e)).toLowerCase().includes(q) || e.msg.toLowerCase().includes(q)));
}
function pageLog() {
  return [h('section', { class: 'card grow' },
    h('div', { class: 'tools' },
      h('input', { type: 'search', placeholder: 'Im Protokoll suchen', 'aria-label': 'Im Protokoll suchen', value: S.logQuery, oninput: (e) => { S.logQuery = e.target.value; drawLog(true); } }),
      select({ 'aria-label': 'Art' }, Object.entries(LOG_KINDS).map(([k, v]) => [k, v[0]]), S.logKind, (v) => { S.logKind = v; drawLog(true); }),
      h('span', { class: 'muted small', id: 'logcount' }),
      h('button', { class: 'btn tight end', title: 'Die gefilterten Einträge mit Originaltext', onclick: () => download(`twitch-protokoll-${stamp()}.txt`, logRows().map((e) => `${when(e)}  ${e.level}  ${e.msg}`).join('\n'), 'text/plain') }, h('span', { class: 'txt' }, 'Als '), 'Datei', h('span', { class: 'txt' }, ' speichern'))),
    h('div', { class: 'log', id: 'log', tabIndex: 0, 'aria-label': 'Protokoll' }))];
}
function drawLog(jump) {
  const box = document.getElementById('log');
  if (!box) return;
  const stick = jump || box.scrollTop + box.clientHeight > box.scrollHeight - 40, top = box.scrollTop;
  const all = logRows(), rows = all.slice(-600);
  document.getElementById('logcount').textContent = all.length > rows.length ? `Die neuesten ${rows.length} von ${nf.format(all.length)} Einträgen` : `${nf.format(all.length)} Einträge`;
  box.replaceChildren(...(rows.length ? rows.map((e) => h('div', { class: `${e.level} ${e.event ?? ''}`, title: e.msg }, h('time', {}, when(e)), h('span', {}, e.say ??= say(e)))) : [h('p', { class: 'muted' }, 'Keine passenden Einträge.')]));
  box.scrollTop = stick ? box.scrollHeight : top;
}

/** Was eine Datei mitbringen kann, einzeln abwählbar. */
const AREAS = [
  ['Name und Logo', ['appearance']], ['Twitch-Benutzername', ['username']], ['Kanäle', ['streamers', 'blacklist', 'followers', 'followers_order']],
  ['Sammeln', ['priority', 'claim_drops_startup', ...SWITCH_FIELDS.map((f) => `defaults.${f.key}`), 'defaults.chat']], ['Wetten', ['defaults.bet']],
  ['Meldungen', ['notifications']], ['Protokoll und Sonstiges', ['logger', 'analytics', 'disable_ssl_cert_verification', 'disable_at_in_nickname']],
];
async function importFile(file) {
  if (file.size > 900000) throw new Error('Die Datei ist zu groß.');
  const { settings, notes } = await api('settings/import', 'POST', { text: await file.text() });
  const found = AREAS.filter(([, paths]) => paths.some((p) => !same(get(settings, p), get(S.draft, p))));
  if (!found.length) return toast('Die Datei entspricht den jetzigen Einstellungen.');
  formBox('Einstellungen übernehmen?', 'Das ist in der Datei anders als hier:', [
    h('div', { class: 'picks' }, found.map(([name, paths], i) => h('label', {}, h('input', { type: 'checkbox', name: `a${i}`, checked: paths[0] !== 'username' || !S.saved.username }), paths[0] === 'username' ? `${name}: ${settings.username}` : name))),
    notes.length > 0 && h('p', {}, `Nicht erkannt und ausgelassen: ${notes.join(', ')}`),
  ], 'Übernehmen und speichern', async (fields) => {
    const chosen = found.filter((_, i) => fields[`a${i}`].checked);
    if (!chosen.length) throw new Error('Bitte mindestens einen Bereich wählen.');
    for (const [, paths] of chosen) for (const p of paths) put(S.draft, p, clone(get(settings, p)));
    S.later = true; await save();
  });
}
function pageSystem() {
  const level = options(S.meta.levels, T.level), look = S.draft.appearance;
  const picker = (accept, use) => { const el = h('input', { type: 'file', accept, hidden: true, onchange: async () => { const [file] = el.files; el.value = ''; if (file) await use(file); } }); return el; };
  const logo = picker('image/png,image/jpeg,image/webp,image/gif,image/svg+xml', async (file) => {
    try { look.logo = await readLogo(file); } catch { return toast('Dieses Bild lässt sich nicht lesen. Am besten klappen PNG und JPG.'); }
    delete S.errors['appearance.logo']; render();
  });
  const config = picker('.json,.py,application/json,text/x-python', (file) => importFile(file).catch((err) => toast(err.message)));
  const backup = (share) => {
    const data = clone(S.saved); for (const p of S.meta.secrets) put(data, p, '');
    if (share) { delete data.username; delete data.notifications; }
    download(share ? 'vorlage.json' : `twitch-miner-sicherung-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
  };
  const protect = (on) => formBox(on ? 'Passwort wieder verlangen?' : 'Passwort ausschalten?', on ? 'Es gilt das bisherige Passwort. Gib es zur Bestätigung ein.'
    : 'Dann kann jeder, der die Adresse kennt, alles ansehen und ändern: Kanäle, Wetten, Stopp. Schalte es nur aus, wenn die Seite nicht aus dem Internet erreichbar ist.',
  passField('current', 'Passwort'), on ? 'Einschalten' : 'Trotzdem ausschalten', async (f) => {
    await api('protection', 'POST', { on, current: f.current.value }); S.protected = on; render(); toast(on ? 'Die Oberfläche verlangt wieder ein Passwort.' : 'Die Oberfläche ist jetzt ohne Passwort offen.');
  }, !on);
  const change = () => formBox('Passwort ändern', 'Andere Geräte werden dabei abgemeldet.', [passField('current', 'Aktuelles Passwort'), passField('next', 'Neues Passwort (mindestens 10 Zeichen)', 'new-password'), passField('repeat', 'Neues Passwort wiederholen', 'new-password')], 'Ändern', async (f) => {
    if (f.next.value !== f.repeat.value) throw new Error('Die neuen Passwörter sind nicht gleich.');
    await api('password', 'POST', { current: f.current.value, new: f.next.value }); toast('Passwort geändert.');
  });
  return [h('div', { class: 'stack' },
    part('aussehen', card('Aussehen', null,
      row('appearance', { key: 'name', label: 'Name', hint: 'Steht oben links, auf der Anmeldeseite und im Browser-Tab.' }),
      line(h('b', {}, 'Logo'), 'PNG, JPG, WebP oder SVG. Wird automatisch verkleinert.', h('div', { class: 'chips' }, h('img', { class: 'logo', src: logoOf(look), alt: 'Aktuelles Logo' }),
        h('button', { class: 'btn', onclick: () => logo.click() }, 'Bild wählen'), look.logo && h('button', { class: 'btn quiet', onclick: () => { look.logo = ''; render(); } }, 'Entfernen'), logo), { error: S.errors['appearance.logo'] }),
      line(h('label', { htmlFor: 'theme' }, 'Farbschema'), 'Gilt nur für dieses Gerät.', select({ id: 'theme' }, [['', 'Wie das Gerät'], ['dark', 'Dunkel'], ['light', 'Hell']], localStorage.theme ?? '', (v) => { localStorage.theme = v; theme(); }), { cls: '' }))),
    part('konto', card('Twitch-Konto', null,
      row('', { key: 'username', label: 'Benutzer\u00adname', hint: 'Bei einem anderen Konto fragt der Miner nach einer neuen Anmeldung.' }),
      action('Neu bei Twitch anmelden', 'Verwirft die gespeicherte Anmeldung und zeigt hier einen neuen Code.', h('button', { class: 'btn', onclick: async () => {
        if (await confirmBox('Neu bei Twitch anmelden?', 'Der Miner startet neu und wartet, bis du den Code auf twitch.tv/activate eingegeben hast. Danach lädt er alle Kanäle neu.', 'Neu anmelden')) control('relogin', 'Der Code erscheint gleich oben auf der Seite.');
      } }, 'Neu anmelden')))),
    part('konto', card('Zugang zu dieser Oberfläche', null,
      action('Passwort verlangen', S.protected ? 'Ohne Anmeldung ist nichts zu sehen.' : 'Aus: Jeder mit der Adresse kann alles ändern.', h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: S.protected, 'aria-label': 'Passwort verlangen', onchange: (e) => { const on = e.target.checked; e.target.checked = S.protected; protect(on); } })),
      action('Passwort ändern', 'Andere Geräte werden dabei abgemeldet.', h('button', { class: 'btn', onclick: change }, 'Ändern')),
      S.protected && action('Auf diesem Gerät abmelden', null, h('button', { class: 'btn', onclick: logout }, 'Abmelden'))))),
  h('div', { class: 'stack' },
    part('protokoll', card('Protokoll', null,
      row('logger', { key: 'save', label: 'In Dateien speichern', hint: 'Ordner logs', type: 'bool' }),
      row('logger', { key: 'file_level', label: 'Umfang der Dateien', hint: '„Alles“ füllt bei vielen Kanälen etwa 1 GB am Tag.', type: 'select', options: level }),
      row('logger', { key: 'auto_clear', label: 'Täglich neue Datei', hint: 'Behält die letzten 7 Dateien.', type: 'bool' }),
      row('logger', { key: 'console_level', label: 'Umfang der Konsole', hint: 'Ausgabe von docker logs', type: 'select', options: level }),
      row('logger', { key: 'time_zone', label: 'Zeitzone', list: 'zones' }),
      row('logger', { key: 'less', label: 'Kurze Meldungen', type: 'bool' }),
      row('logger', { key: 'emoji', label: 'Emojis', type: 'bool' }),
      row('logger', { key: 'console_username', label: 'Benutzername in jeder Zeile', type: 'bool' }),
      row('logger', { key: 'colored', label: 'Farbige Konsole', type: 'bool', redraw: true }),
      S.draft.logger.colored && h('div', { class: 'pad' }, h('details', {}, h('summary', {}, 'Farben je Ereignis'), h('div', { class: 'colors' },
        S.meta.events.map((e) => h('label', {}, T.event[e], select({}, options(S.meta.colors, T.color), S.draft.logger.colors[e], (v) => { S.draft.logger.colors[e] = v; updateSavebar(); })))))))),
    h('datalist', { id: 'zones' }, Intl.supportedValuesOf('timeZone').map((z) => h('option', { value: z })))),
  h('div', { class: 'stack' },
    part('sicherung', card('Sichern und übernehmen', null,
      action('Alles sichern', 'Für dich oder einen neuen Server. Passwörter und Tokens fehlen darin.', h('button', { class: 'btn', onclick: () => backup(false) }, 'Sicherung speichern')),
      action('Zum Weitergeben', 'Aussehen, Kanäle und Regeln, ohne deinen Twitch-Namen und ohne Meldungen.', h('button', { class: 'btn', onclick: () => backup(true) }, 'Vorlage speichern')),
      action('Aus einer Datei übernehmen', 'Eine Sicherung, eine Vorlage oder die run.py des normalen Twitch Miners. Du wählst danach aus, was übernommen wird.', h('button', { class: 'btn', onclick: () => config.click() }, 'Datei wählen'), config))),
    part('mehr', card('Statistik und Sonstiges', null,
      row('analytics', { key: 'enabled', label: 'Punkteverlauf aufzeichnen', hint: 'Nötig für die Verläufe in der Übersicht.', type: 'bool' }),
      row('analytics', { key: 'refresh', label: 'Altes Dashboard: Aktualisierung', type: 'number', unit: 'Min', min: 1 }),
      row('analytics', { key: 'days_ago', label: 'Altes Dashboard: Zeitraum', type: 'number', unit: 'Tage', min: 1 }),
      row('', { key: 'disable_at_in_nickname', label: 'Erwähnungen ohne @ erkennen', type: 'bool' }),
      row('', { key: 'disable_ssl_cert_verification', label: 'Zertifikatsprüfung abschalten', hint: 'Unsicher. Nur bei SSL-Fehlern verwenden.', type: 'bool' }))),
    part('mehr', card('Über', null, h('dl', { class: 'facts' }, [['Miner-Version', S.meta.version ?? 'unbekannt'], ['Kanäle', nf.format(S.state.streamers?.length ?? 0)],
      ['Gestartet', S.state.started ? new Date(S.state.started * 1000).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '–']].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', { class: 'num' }, v)))))))];
}
const INTRO = {
  uebersicht: '', kanaele: 'Welche Kanäle der Miner beobachtet.', sammeln: 'Was eingesammelt wird und welche Kanäle Vorrang haben.',
  wetten: 'Regeln für Vorhersagen mit Kanalpunkten.', meldungen: 'Nachrichten aufs Handy oder in den Chat.',
  protokoll: 'Was der Miner gerade tut.', system: 'Aussehen, Zugang und Protokolldateien.',
};

// --- Rahmen ---------------------------------------------------------------
const theme = () => { document.documentElement.dataset.theme = localStorage.theme ?? ''; };
async function logout() { await api('logout', 'POST', {}); showLogin(); }
async function control(action, text) {
  try { await api(`miner/${action}`, 'POST', {}); toast(text); setTimeout(refresh, 1500); } catch (e) { toast(e.message); }
}
async function restart() {
  if (await confirmBox('Miner neu starten?', `Der Miner lädt danach alle Kanäle neu${S.state.total > 100 ? `. Bei ${nf.format(S.state.total)} Kanälen dauert das etwa ${Math.ceil((S.state.total * 2) / 60 / 5) * 5} Minuten` : ''}. In dieser Zeit sammelt er nichts.`, 'Neu starten')) control('restart', 'Der Miner startet neu.');
}
async function stop() {
  if (await confirmBox('Miner stoppen?', 'Er sammelt nichts mehr, bis du ihn wieder startest.', 'Stoppen', true)) control('stop', 'Der Miner wird gestoppt.');
}
const button = (name, sign, cls, onclick) => h('button', { class: `btn ${cls}`, title: name, 'aria-label': name, onclick }, icon(sign), h('span', { class: 'txt' }, name));
function drawStatus() {
  const st = S.state, box = document.getElementById('status'), banners = document.getElementById('banners');
  if (!box) return;
  const [text, tone] = !S.saved.username && st.status === 'error' ? ['Noch nicht eingerichtet', 'warn'] : T.status[st.status] ?? T.status.offline, paused = st.status === 'paused';
  const key = JSON.stringify([S.saved.username, st.status, st.progress, st.status === 'loading' && [loadedCount(), (st.streamers ?? []).length], st.pending, st.waiting, st.login_code, st.error]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(h('span', { class: `pill ${tone}` }, text), h('span', { class: 'actions' },
    paused ? button('Starten', 'play', 'primary', () => control('start', 'Der Miner startet.'))
      : [button('Neu starten', 'restart', '', restart), button('Stoppen', 'stop', 'danger', stop)]));
  banners.replaceChildren(...[
    st.status === 'login' && h('div', { class: 'banner' }, h('div', {}, h('b', {}, 'Bei Twitch anmelden'), h('div', {}, 'Öffne ', h('a', { href: 'https://www.twitch.tv/activate', target: '_blank', rel: 'noreferrer' }, 'twitch.tv/activate'), ' und gib diesen Code ein:')), h('span', { class: 'code' }, st.login_code)),
    st.status === 'loading' && h('div', { class: 'banner' }, h('div', {}, h('b', {}, `Kanäle werden geladen: ${st.progress} %`), h('div', { class: 'muted small' }, loadedCount() ? `${nf.format(loadedCount())} von ${nf.format(st.total)} fertig geladen.` : `Schritt 1 von 2: ${nf.format((st.streamers ?? []).length)} von ${nf.format(st.total)} gefunden, danach kommen Punkte und Status.`, ' Der Miner sammelt erst, wenn alle fertig sind.'))),
    !S.saved.username && h('div', { class: 'banner' }, h('div', {}, h('b', {}, 'Fast fertig'), h('div', {}, 'Trage deinen Twitch-Benutzernamen ein und speichere. Danach erscheint hier ein Code für die Anmeldung bei Twitch.')), h('a', { class: 'btn primary', href: '#system/konto' }, 'Zum Benutzernamen')),
    S.saved.username && st.status === 'error' && h('div', { class: 'banner' }, h('div', {}, h('b', {}, 'Der Miner kann nicht starten'), h('div', {}, st.error))),
    st.status === 'offline' && h('div', { class: 'banner' }, h('div', {}, h('b', {}, 'Der Miner antwortet nicht'), h('div', { class: 'muted small' }, 'Prüfe auf dem Server: docker compose ps'))),
    st.waiting && h('div', { class: 'banner' }, 'Die neuen Einstellungen werden übernommen, sobald alle Kanäle geladen sind.'),
    st.pending?.length > 0 && !paused && h('div', { class: 'banner' }, h('div', {}, h('b', {}, `Erst nach einem Neustart aktiv: ${st.pending.join(', ')}`), h('div', { class: 'muted small' }, 'Alles andere gilt bereits.')), h('button', { class: 'btn', onclick: restart }, 'Neu starten')),
  ].filter(Boolean));
}
/** Pfade aller geänderten Werte; Listen zählen als eine Änderung. */
function changes(a, b, path = '') {
  if (same(a, b)) return [];
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(a) || !plain(b)) return [path];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => changes(a[k], b[k], path ? `${path}.${k}` : k));
}
function updateSavebar(typing) {
  const button = document.getElementById('savebar');
  if (!button) return;
  const n = changes(S.saved, S.draft).length, wrong = Object.keys(S.errors).length;
  if (!n) S.later = false;
  button.hidden = !n || !S.later;
  button.textContent = wrong ? `${wrong} Eingabe${wrong > 1 ? 'n' : ''} prüfen und speichern` : `${n} Änderung${n > 1 ? 'en' : ''} speichern`;
  if (!typing) askSave();
}
/** Popup in der Mitte. "Weiter bearbeiten" lässt es zu, bis der Knopf unten rechts gedrückt wird. */
let saveBox;
function askSave(force) {
  const list = changes(S.saved, S.draft);
  if (saveBox || !list.length || (S.later && !force)) return;
  const areas = [...new Set(list.map((path) => place(path)[0]))].map((k) => PAGES[k][0]).join(', ');
  const close = () => { saveBox?.close(); saveBox?.remove(); saveBox = null; };
  const later = () => { close(); S.later = true; updateSavebar(true); };
  saveBox = h('dialog', { class: 'savepop', 'aria-labelledby': 'savetitle', oncancel: (e) => { e.preventDefault(); later(); } },
    h('h2', { id: 'savetitle' }, 'Änderungen speichern?'), h('p', {}, `${list.length} Änderung${list.length > 1 ? 'en' : ''} in: ${areas}`),
    h('div', { class: 'actions' },
      h('button', { class: 'btn quiet', onclick: later }, 'Weiter bearbeiten'),
      h('button', { class: 'btn', onclick: () => { close(); S.draft = clone(S.saved); S.errors = {}; S.later = false; render(); } }, 'Verwerfen'),
      h('button', { class: 'btn primary', autofocus: true, onclick: async (e) => { e.target.disabled = true; S.later = true; const done = await save(); close(); if (!done) document.querySelector('[aria-invalid=true]')?.focus(); } }, 'Speichern')));
  document.body.append(saveBox); saveBox.showModal();
}
async function save() {
  try {
    const res = await api('settings', 'PUT', { settings: S.draft, rev: S.rev });
    Object.assign(S, { saved: res.settings, draft: clone(res.settings), rev: res.rev, errors: {}, later: false });
    render(); toast('Gespeichert.'); setTimeout(refresh, 2500);
    return true;
  } catch (err) {
    toast(err.message);
    if (err.data?.fields) {
      S.errors = err.data.fields;
      const first = Object.keys(S.errors)[0], m = first.match(/^streamers\.(\d+)\.overrides/);
      if (m) S.open.add(S.draft.streamers[m[1]].username);
      const spots = Object.keys(S.errors).map(place), here = spots.some(([page, tab]) => page === S.page && (!S.tabbed || tab === S.tabs[page]));
      if (here) render(); else location.hash = spots[0].join('/');
    }
    if (S.meta) updateSavebar(true);
    return false;
  }
}
let shown;
function render() {
  uid = 0;
  const names = TABS[S.page], look = S.draft.appearance, tabbed = S.tabbed = Boolean(names) && !fits[S.page](innerWidth, innerHeight);
  const tab = names && (S.tabs[S.page] ??= Object.keys(names)[0]), spot = `${S.page}/${tabbed ? tab : ''}`;
  const y = scrollY, keep = shown === spot, stay = shown?.startsWith(`${S.page}/`), focus = document.activeElement?.id;
  if (tabbed && location.hash !== `#${spot}`) history.replaceState(null, '', `#${spot}`); // damit „Zurück“ zum vorigen Reiter führt
  shown = spot; document.title = S.saved.appearance.name; document.querySelector('link[rel=icon]').href = logoOf(S.saved.appearance);
  const body = h('div', { class: `page p-${S.page} ${tabbed ? 'tabbed' : ''}` }, PAGES[S.page][1]());
  if (tabbed) {
    const parts = [...body.querySelectorAll('[data-tab]')];
    for (const el of parts) el.hidden = el.dataset.tab !== tab;
    body.classList.toggle('solo', parts.filter((el) => !el.hidden).length === 1);
  }
  const wrong = new Set(Object.keys(S.errors).map((path) => place(path).join('/')));
  const mark = (key) => (wrong.has(`${S.page}/${key}`) ? h('i', { class: 'dot bad', title: 'Eingabe prüfen' }) : S.page === 'meldungen' && S.draft.notifications[key].enabled && h('i', { class: 'dot on', title: 'eingeschaltet' }));
  $app.replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'side' }, brand(look),
      h('nav', { class: 'menu', 'aria-label': 'Bereiche' }, Object.entries(PAGES).map(([k, [name]]) => h('a', { id: `nav-${k}`, href: `#${k}`, 'aria-current': k === S.page ? 'page' : undefined }, icon(k), h('span', {}, name)))),
      h('div', { class: 'foot small muted' }, S.saved.username)),
    h('main', {}, h('div', { class: 'top' }, brand(look), h('div', { class: 'headline' }, h('h1', {}, PAGES[S.page][0]), !tabbed && h('p', { class: 'intro' }, INTRO[S.page])),
      tabbed && h('nav', { class: 'tabs', 'aria-label': `Teile von ${PAGES[S.page][0]}` }, Object.entries(names).map(([k, name]) => h('a', { id: `tab-${k}`, href: `#${S.page}/${k}`, 'aria-current': k === tab ? 'true' : undefined }, name, mark(k)))),
      h('div', { class: 'actions', id: 'status' })),
      h('div', { id: 'banners' }), body),
    h('button', { class: 'btn primary savefab', id: 'savebar', hidden: true, onclick: () => askSave(true) })));
  const tabs = $app.querySelector('.tabs'), here = tabs?.querySelector('[aria-current]');
  if (here) tabs.scrollLeft = here.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - here.offsetWidth) / 2;
  drawStatus(); updateSavebar(); drawTable(); drawLog(true);
  if (S.page === 'uebersicht') { loadChart().catch(() => {}); loadPoints().catch(() => {}); loadDaily().catch(() => {}); }
  if (S.page === 'wetten') loadBets().catch(() => {});
  scrollTo(0, keep ? y : 0);
  if (focus && (stay || focus.startsWith('nav-'))) document.getElementById(focus)?.focus({ preventScroll: true });
}
async function refresh() {
  if (!S.meta || document.hidden) return;
  try {
    S.state = await api('state');
    drawStatus();
    if (S.page === 'uebersicht') {
      const before = S.selected; drawStats(); drawTable(); loadPoints().catch(() => {}); loadDaily().catch(() => {});
      if (S.selected !== before || !document.querySelector('#chartcard > *')) loadChart().catch(() => {});
    }
    if (S.page === 'protokoll') await refreshLog();
    if (S.page === 'wetten') await loadBets();
  } catch (e) { if (e.status !== 401 && S.meta) { S.state = { ...S.state, status: 'offline' }; drawStatus(); } }
}
async function refreshLog() {
  // Laufen zwei Abfragen gleichzeitig, kämen Einträge sonst doppelt an
  const rows = (await api(`events?after=${S.lastEvent}`)).filter((e) => e.id > S.lastEvent);
  if (!rows.length) return;
  const first = !S.lastEvent;
  S.events = [...S.events, ...rows].slice(-3000); S.lastEvent = rows.at(-1).id; drawLog(first);
}
function showLogin() {
  S.meta = null; saveBox?.remove(); saveBox = null;
  if ($app.querySelector('.login')) return;
  const error = h('p', { class: 'error', role: 'alert' });
  $app.replaceChildren(h('div', { class: 'login' }, h('form', { onsubmit: async (e) => {
    e.preventDefault(); error.textContent = '';
    try { await api('login', 'POST', { password: e.target.elements.password.value }); await start(); } catch (err) { error.textContent = err.message; }
  } }, h('img', { src: '/logo', alt: '' }), h('h1', {}, S.saved?.appearance.name ?? S.name),
  h('label', { htmlFor: 'password' }, 'Passwort'), h('input', { id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', required: true, autofocus: true }), error,
  h('button', { class: 'btn primary' }, 'Anmelden'))));
  document.getElementById('password').focus();
}
async function start() {
  const [meta, settings, state, me] = await Promise.all([api('meta'), api('settings'), api('state'), api('me')]);
  Object.assign(S, { meta, saved: settings.settings, draft: clone(settings.settings), rev: settings.rev, state, errors: {}, protected: me.protected });
  route();
}
function route() {
  const [page, tab] = location.hash.slice(1).split('/');
  S.page = PAGES[page] ? page : 'uebersicht';
  if (TABS[S.page]?.[tab]) S.tabs[S.page] = tab;
  if (S.meta) { render(); refresh(); }
}

theme();
addEventListener('hashchange', route);
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => {
  if (!S.meta || document.activeElement?.matches('input:not([type=checkbox])')) return; // sonst schlösse sich die Bildschirmtastatur
  if (TABS[S.page] && S.tabbed === fits[S.page](innerWidth, innerHeight)) render();
  else if (S.page === 'uebersicht') { loadChart().catch(() => {}); const box = document.getElementById('daycard'); if (box && !box.hidden && S.daily) drawDaily(box); }
}, 200); });
addEventListener('beforeunload', (e) => { if (S.meta && !same(S.saved, S.draft)) e.preventDefault(); });
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 5000);
api('me').then((r) => { S.name = document.title = r.name; return r.logged_in ? start() : showLogin(); }).catch((e) => toast(e.message));
