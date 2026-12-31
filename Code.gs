/**
 * Iron Log — Google Sheets sync backend (Apps Script)
 *
 * Setup:
 *  1. Extensions → Apps Script (on your "Iron Log Data" sheet) → paste this in, replacing
 *     any sample/placeholder code.
 *  2. Change SECRET below to your own random string.
 *  3. Deploy → New deployment → type: Web app → Execute as: Me → Who has access: Anyone.
 *  4. Copy the URL ending in /exec, paste it (with your secret) into the app's
 *     Data tab → Cloud sync.
 *
 * IMPORTANT: any time you edit this file, you must push a NEW VERSION of the
 * deployment for the change to take effect on the existing /exec URL:
 *   Deploy → Manage deployments → pencil icon → Version: New version → Deploy.
 * Saving the script alone does NOT update a live web app deployment.
 */

const SECRET = 'change-me';

const DATA_SHEET = 'data';
const LOG_SHEET = 'log';
const CHUNK_SIZE = 40000; // stay under Sheets' ~50k char/cell limit

/**
 * Food and health tabs. One row per item, so a workout sync can never erase them.
 * Columns are found by header name: you can add your own columns, but keep these names.
 */
const NUTRIENTS = ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'sat_fat_g', 'fiber_g', 'sugar_g', 'sodium_mg'];
const TABS = {
  food: ['id', 'date', 'time', 'meal', 'name', 'brand', 'amount', 'unit', 'grams']
    .concat(NUTRIENTS, ['source', 'source_id', 'confidence', 'notes', 'updated_at', 'deleted']),
  my_foods: ['id', 'name', 'brand', 'barcode', 'serving_amount', 'serving_unit', 'serving_grams']
    .concat(NUTRIENTS, ['source', 'last_used']),
  health: ['date', 'metric', 'value', 'unit', 'source', 'updated_at'],
  health_test: ['date', 'metric', 'value', 'unit', 'source', 'updated_at'], // the test week of an agent
  targets: ['start_date', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'goal_weight', 'weight_unit'],
  mailbox: ['id', 'from', 'kind', 'note', 'sent_at', 'status', 'answer', 'answered_at'],
  daily: ['date', 'food_items'].concat(NUTRIENTS, [
    'target_kcal', 'target_protein_g', 'target_carbs_g', 'target_fat_g',
    'weight', 'weight_7d_avg', 'weight_unit', 'steps', 'sleep_hours', 'workout_done'])
};

/** The column that names a row in each tab the app can write to. */
const ROW_KEY = { food: 'id', my_foods: 'id', targets: 'start_date' };

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const SOURCES = ['manual', 'usda', 'off', 'ai_label', 'ai_package', 'ai_estimate'];
const CONFIDENCES = ['high', 'medium', 'low'];

/** Number columns and the largest value that makes sense in each. All other columns are text. */
const NUMBER_MAX = {
  amount: 100000, grams: 20000, serving_amount: 100000, serving_grams: 20000,
  kcal: 10000, protein_g: 2000, carbs_g: 2000, fat_g: 2000, sat_fat_g: 2000, fiber_g: 1000, sugar_g: 2000,
  sodium_mg: 100000, goal_weight: 1500
};
const TEXT_MAX = 500;

const DAY_NAMES = { u1: 'Upper #1', l1: 'Lower #1', u2: 'Upper #2', l2: 'Lower #2', ax: 'Arms & Weak Points' };

/**
 * A second key, for AI agents (see FOOD_AGENTS.md). It can add food, delete food that an AI
 * added, set daily targets from today on, and read food and targets. It cannot see or change
 * workouts, weight or other health data.
 * To make a key: pick newFoodKey in the toolbar, click Run, and copy the key from the log.
 * If a key is there already, newFoodKey changes nothing, so a wrong click cannot stop an agent.
 * To replace the key: run removeFoodKey (the old key stops working at once), then newFoodKey.
 */
const AGENT_ACTIONS = ['food.add', 'food.delete', 'targets.set'];
const AGENT_KCAL = { min: 1200, max: 6000 }; // a typo like 250 must not become a target
const AGENT_LIMIT = 'this key can only be used for food and targets: food.add, food.delete, targets.set, or a GET with action=nutrition';

function newFoodKey() {
  makeKey_('FOOD_KEY', 'food_', 'food key', 'removeFoodKey');
}

function removeFoodKey() {
  PropertiesService.getScriptProperties().deleteProperty('FOOD_KEY');
  console.log('The food key does not work any more.');
}

/** Makes and logs a key, but never replaces one. The trailing _ keeps it out of the Run list. */
function makeKey_(prop, prefix, label, remover) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(prop)) {
    console.log('Nothing changed. There is a ' + label + ' already, and it still works. To replace it, run ' + remover + ' first.');
    return;
  }
  const key = prefix + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  props.setProperty(prop, key);
  console.log('Your new ' + label + ': ' + key);
}

/**
 * A key for an AI agent that sends Apple Health numbers (see HEALTH_AGENTS.md). It can only add
 * health numbers. It cannot read anything, and it cannot touch food, targets or workouts.
 * To make a key: pick newHealthKey, click Run, copy the key from the log. removeHealthKey stops it.
 * The numbers go to the "health_test" tab, which nothing else uses, until you run healthGoLive.
 * healthBackToTest turns that around. These two work at once, with no new deployment.
 */
const HEALTH_AGENT = {
  metrics: ['weight', 'sleep_hours', 'steps', 'resting_hr'],
  source: 'muse_apple_health',
  weightDays: 7 // older weights came from the scale's own export and must stay
};
const HEALTH_LIMIT = 'this key can only be used to send health numbers: health.upsert';

function newHealthKey() {
  makeKey_('HEALTH_KEY', 'health_', 'health key', 'removeHealthKey');
}

function removeHealthKey() {
  PropertiesService.getScriptProperties().deleteProperty('HEALTH_KEY');
  console.log('The health key does not work any more.');
}

function healthGoLive() {
  PropertiesService.getScriptProperties().setProperty('HEALTH_MODE', 'live');
  console.log('Numbers from the health key now go to the "health" tab.');
}

function healthBackToTest() {
  PropertiesService.getScriptProperties().deleteProperty('HEALTH_MODE');
  console.log('Numbers from the health key now go to the "health_test" tab.');
}

function healthTabForAgent_() {
  return PropertiesService.getScriptProperties().getProperty('HEALTH_MODE') === 'live' ? 'health' : 'health_test';
}

/**
 * The mailbox (see MAILBOX_AGENTS.md): an AI agent leaves a note, and Claude writes the answer
 * in the same row. Each agent has its own key. The key decides the name in "from", so an agent
 * cannot use another name, and it can read only its own notes. A mailbox key does nothing else.
 * To make a key: put the agent's name in MAIL_AGENT, save, pick newMailKey in the toolbar, click
 * Run, and copy the key from the log. removeMailKey stops it. To replace a key, remove it first.
 */
const MAIL_AGENT = 'muse';
const MAIL_PREFIX = 'MAIL_KEY_';
const MAIL_KINDS = ['question', 'news'];
const MAIL_MAX = { items: 5, note: 2000, waiting: 20, shown: 20 };
const MAIL_LIMIT = 'this key can only be used for the mailbox: mail.send, or a GET with action=mail';

function mailKeyName() {
  if (!/^[a-z0-9-]{1,30}$/.test(MAIL_AGENT)) throw new Error('MAIL_AGENT: use small letters, digits and - only');
  return MAIL_PREFIX + MAIL_AGENT;
}

function newMailKey() {
  makeKey_(mailKeyName(), 'mail_', 'mailbox key for ' + MAIL_AGENT, 'removeMailKey');
}

function removeMailKey() {
  PropertiesService.getScriptProperties().deleteProperty(mailKeyName());
  console.log('The mailbox key for ' + MAIL_AGENT + ' does not work any more.');
}

/** 'app' for the main secret, 'agent' for the food key, 'health' for the health key, 'mail:NAME' for a mailbox key, '' for anything else. */
function whoIs(token) {
  if (typeof token !== 'string' || !token) return '';
  if (token === SECRET) return 'app';
  const props = PropertiesService.getScriptProperties().getProperties();
  if (props.FOOD_KEY && token === props.FOOD_KEY) return 'agent';
  if (props.HEALTH_KEY && token === props.HEALTH_KEY) return 'health';
  const mail = Object.keys(props).filter(k => k.indexOf(MAIL_PREFIX) === 0 && props[k] && props[k] === token)[0];
  return mail ? 'mail:' + mail.slice(MAIL_PREFIX.length) : '';
}

/** The agent's name if this is a mailbox key, else ''. */
function mailName(who) {
  return who.indexOf('mail:') === 0 ? who.slice(5) : '';
}

function doGet(e) {
  return respond(handleGet(e));
}

function doPost(e) {
  return respond(handlePost(e));
}

function respond(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function handleGet(e) {
  const who = whoIs((e && e.parameter && e.parameter.token) || '');
  if (!who) return { error: 'bad token' };
  const action = e.parameter.action;
  if (who === 'agent' && action !== 'nutrition') return { error: AGENT_LIMIT };
  if (who === 'health') return { error: HEALTH_LIMIT };
  if (mailName(who) && action !== 'mail') return { error: MAIL_LIMIT };
  try {
    if (mailName(who)) return getMail(mailName(who), e.parameter.id);
    if (action === 'nutrition') return getNutrition(e.parameter.from, e.parameter.to);
    if (action) return { error: 'unknown action' };
    return { state: readState() };
  } catch (err) {
    return { error: 'read failed: ' + err.message };
  }
}

function handlePost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return { error: 'bad request body' };
  }
  if (!body) return { error: 'bad token' };
  let who = whoIs(body.token);
  if (!who && body.token === undefined) {
    // Some agents can only put a stored key in the link. The main secret never works this way.
    who = whoIs((e.parameter && e.parameter.token) || '');
    if (who === 'app') who = '';
  }
  if (!who) return { error: 'bad token' };
  if (who === 'agent' && AGENT_ACTIONS.indexOf(body.action) < 0) return { error: AGENT_LIMIT };
  if (who === 'health' && body.action !== 'health.upsert') return { error: HEALTH_LIMIT };
  if (mailName(who) && body.action !== 'mail.send') return { error: MAIL_LIMIT };
  if (body.action === 'mail.send' && !mailName(who)) return { error: 'the mailbox needs a mailbox key' };
  // Without this check, a request with no workout data would empty the data tab.
  if (!body.action && !body.state) return { error: 'no workout data sent' };

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (err) {
    return { error: 'server busy, try again' };
  }
  try {
    if (body.action) return handleAction(body, who);
    writeState(body.state);
    rebuildLog(body.state);
    return { ok: true };
  } catch (err) {
    return { error: 'write failed: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateSheet(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function readState() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(DATA_SHEET);
  if (!sh || sh.getLastRow() < 1) return null;
  const chunks = sh.getRange(1, 1, sh.getLastRow(), 1).getValues()
    .map(r => r[0]).filter(v => v !== '' && v != null);
  if (!chunks.length) return null;
  try {
    return JSON.parse(chunks.join(''));
  } catch (err) {
    // Tab has non-JSON content (stray label, partial write, manual edit).
    // Treat as "no data yet" instead of blocking every future sync.
    return null;
  }
}

function writeState(state) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getOrCreateSheet(ss, DATA_SHEET);
  sh.clearContents();
  const raw = JSON.stringify(state);
  const rows = [];
  for (let i = 0; i < raw.length; i += CHUNK_SIZE) rows.push([raw.slice(i, i + CHUNK_SIZE)]);
  if (rows.length) sh.getRange(1, 1, rows.length, 1).setValues(rows);
}

function fmtW(w) {
  return (w === null || w === undefined) ? 'BW' : w;
}

function rebuildLog(state) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getOrCreateSheet(ss, LOG_SHEET);
  sh.clearContents();

  const rows = [['Cycle', 'Week', 'Day', 'Exercise', 'Sets (weight×reps)', 'Top set', 'Notes']];
  const logs = (state && state.logs) || {};
  const keys = Object.keys(logs).sort((a, b) => {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    return pa[0] - pb[0] || pa[1] - pb[1];
  });

  keys.forEach(k => {
    const parts = k.split('.');
    const c = parts[0], w = parts[1], d = parts[2], ex = parts[3];
    const sets = (logs[k].sets || []).filter(s => s.r != null || s.w != null);
    if (!sets.length) return;

    const setsStr = sets.map(s => fmtW(s.w) + '×' + (s.r == null ? '?' : s.r)).join(', ');
    let best = null;
    sets.forEach(s => {
      if (s.w == null || s.r == null) return;
      if (!best || s.w > best.w || (s.w === best.w && s.r > best.r)) best = s;
    });
    const topStr = best ? fmtW(best.w) + '×' + best.r : '';
    const notes = sets.map(s => s.n).filter(Boolean).join('; ');

    rows.push([c, w, DAY_NAMES[d] || d, ex, setsStr, topStr, notes]);
  });

  if (rows.length) sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
}

/* ---------------- food, saved foods, targets ---------------- */

/** Runs inside the script lock (see handlePost). */
function handleAction(body, who) {
  const items = body.action === 'health.upsert' ? healthItems(body)
    : Array.isArray(body.items) ? body.items : [body.item];
  if (items.length > 200) return { error: 'too many items in one request' };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureTabs(ss);
  let result;
  switch (body.action) {
    case 'food.upsert': result = upsertRows(ss, 'food', items, cleanFood); break;
    case 'food.add': result = addFood(ss, items); break;
    case 'food.delete': result = deleteFood(ss, items, who === 'agent'); break;
    case 'myfoods.upsert': result = upsertRows(ss, 'my_foods', items, cleanMyFood); break;
    case 'targets.set': result = who === 'agent' ? setTargets(ss, items) : upsertRows(ss, 'targets', items, cleanTarget); break;
    case 'health.upsert': result = upsertHealth(ss, items, who === 'health'); break;
    case 'mail.send': result = sendMail(ss, items, mailName(who)); break;
    default: return { error: 'unknown action' };
  }
  SpreadsheetApp.flush(); // finish the write before the lock opens
  return result;
}

function getNutrition(from, to) {
  if (!isDate(from) || !isDate(to)) return { error: 'from and to must be dates like 2027-01-31' };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (Object.keys(TABS).some(name => !ss.getSheetByName(name))) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      ensureTabs(ss);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
  const food = readTab(ss, 'food').rows.filter(r =>
    r.id && !isTrue(r.deleted) && isDate(r.date) && r.date >= from && r.date <= to);
  food.forEach(r => {
    delete r.deleted;
    r.meal = r.meal.toLowerCase();
    if (MEALS.indexOf(r.meal) < 0) r.meal = 'snack'; // show an odd row, do not hide it
  });
  return {
    nutrition: {
      food: food,
      my_foods: readTab(ss, 'my_foods').rows.filter(r => r.id),
      targets: readTab(ss, 'targets').rows.filter(r => isDate(r.start_date))
    }
  };
}

/** Creates missing tabs and adds missing columns. Never clears or moves what is there. */
function ensureTabs(ss) {
  Object.keys(TABS).forEach(name => {
    let sh = ss.getSheetByName(name);
    const isNew = !sh;
    if (isNew) sh = ss.insertSheet(name, ss.getSheets().length);
    if (name === 'daily' && !isNew) return;

    const head = isNew ? [] : headerOf(sh);
    const used = head.filter(String).length;
    if (used && head.indexOf(TABS[name][0]) < 0) {
      throw new Error('the "' + name + '" tab has other data in it');
    }
    const missing = TABS[name].filter(col => head.indexOf(col) < 0);
    if (missing.length) {
      const start = head.length + 1;
      const short = start + missing.length - 1 - sh.getMaxColumns();
      if (short > 0) sh.insertColumnsAfter(sh.getMaxColumns(), short);
      sh.getRange(1, start, 1, missing.length).setValues([missing]).setFontWeight('bold');
      // Plain text stops Sheets from changing dates and dropping zeros from barcodes.
      if (name !== 'daily') missing.forEach((col, i) => {
        if (col !== 'value' && col !== 'deleted' && !(col in NUMBER_MAX)) {
          sh.getRange(1, start + i, sh.getMaxRows(), 1).setNumberFormat('@');
        }
      });
    }
    if (isNew) sh.setFrozenRows(1);
    if (name === 'daily') {
      const f = dailyFormulas(ss);
      TABS.daily.forEach((col, i) => { if (f[col]) sh.getRange(2, i + 1).setFormula(f[col]); });
      sh.getRange(1, TABS.daily.indexOf('workout_done') + 1)
        .setNote('Empty for now. The workout log does not store dates yet.');
    }
  });
}

/**
 * One formula per column; each fills the whole column by itself. They read the other tabs
 * live, so a row typed into the food tab by hand or by an AI counts at once.
 * A day with no food stays blank. Blank means "not logged", not zero.
 * SUMIF with a joined key is on purpose: SUMIFS does not fill down inside ARRAYFORMULA.
 */
function dailyFormulas(ss) {
  const L = (tab, col) => { // where the column really is, for example food!K:K
    const sh = ss.getSheetByName(tab);
    const c = sh.getRange(1, headerOf(sh).indexOf(col) + 1).getA1Notation().replace(/\d+/, '');
    return tab + '!' + c + ':' + c;
  };
  const day = 'daily!A2:A';
  const each = inner => '=ARRAYFORMULA(IF(' + day + '="",,' + inner + '))';
  const foodKey = L('food', 'date') + '&IF(UPPER(' + L('food', 'deleted') + '&"")="TRUE","|deleted","|")';
  const target = n => each('IFNA(VLOOKUP(' + day + ',SORT(targets!A:G,1,TRUE),' + n + ',TRUE))');
  const metric = (name, col) => each('IFNA(VLOOKUP(' + day + '&"|' + name + '",{' +
    L('health', 'date') + '&"|"&' + L('health', 'metric') + ',' + L('health', col) + '},2,FALSE))');

  const f = {
    date: '=IFERROR(LET(d,ARRAYFORMULA(IFERROR(DATEVALUE(VSTACK(' + L('food', 'date') + ',' + L('health', 'date') + ')))),' +
      's,MAX(MIN(d),DATE(2020,1,1)),e,MIN(MAX(TODAY(),MAX(d)),TODAY()+30),' +
      'IF(COUNT(d)=0,,ARRAYFORMULA(TEXT(SEQUENCE(e-s+1,1,s),"yyyy-mm-dd")))))',
    food_items: each('COUNTIF(' + foodKey + ',' + day + '&"|")'),
    target_kcal: target(2), target_protein_g: target(3), target_carbs_g: target(4), target_fat_g: target(5),
    weight: metric('weight', 'value'),
    weight_7d_avg: '=MAP(' + day + ',LAMBDA(d,IF(d="",,IFERROR(AVERAGE(FILTER(' + L('health', 'value') + ',' +
      L('health', 'metric') + '="weight",' + L('health', 'date') + '<=d,' +
      L('health', 'date') + '>TEXT(DATEVALUE(d)-7,"yyyy-mm-dd")))))))',
    weight_unit: metric('weight', 'unit'),
    steps: metric('steps', 'value'),
    sleep_hours: metric('sleep_hours', 'value')
  };
  const optional = ['sat_fat_g', 'fiber_g', 'sugar_g', 'sodium_mg']; // often not filled in, so a total of 0 shows as blank
  NUTRIENTS.forEach(n => {
    const sum = 'SUMIF(' + foodKey + ',' + day + '&"|",' + L('food', n) + ')';
    f[n] = each('IF(daily!B2:B=0,,' + (optional.indexOf(n) < 0 ? sum : 'IF(' + sum + '=0,,' + sum + ')') + ')');
  });
  return f;
}

function headerOf(sh) {
  const n = sh.getLastColumn();
  return n ? sh.getRange(1, 1, 1, n).getValues()[0].map(v => String(v).trim()) : [];
}

/** Returns the tab's rows as objects. row._row is the row number in the Sheet. */
function readTab(ss, name) {
  const sh = ss.getSheetByName(name);
  const head = headerOf(sh);
  const last = sh.getLastRow();
  const rows = [];
  if (last > 1) {
    const tz = ss.getSpreadsheetTimeZone();
    sh.getRange(2, 1, last - 1, head.length).getValues().forEach(cells => {
      const o = {};
      TABS[name].forEach(col => {
        const i = head.indexOf(col);
        o[col] = fromCell(col, i < 0 ? '' : cells[i], tz);
      });
      rows.push(o);
    });
  }
  return { sh: sh, head: head, rows: rows };
}

function fromCell(col, v, tz) {
  if (col in NUMBER_MAX) {
    const n = (v === '' || v === null) ? NaN : Number(v);
    return isFinite(n) ? n : null;
  }
  if (v instanceof Date) { // only if a row was added without the plain text format
    if (col === 'time') return Utilities.formatDate(v, tz, 'HH:mm');
    if (col === 'updated_at' || col === 'last_used') return v.toISOString();
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  return String(v === null ? '' : v).replace(/^'(?=[=+'])/, '');
}

/** A leading apostrophe makes Sheets keep the text. "=1+1" must not run as a formula. */
function toCell(v) {
  if (v === null || v === undefined) return '';
  return (typeof v === 'string' && /^[=+']/.test(v)) ? "'" + v : v;
}

/** Writes only our own columns, so extra columns the user added stay as they are. */
function writeRows(sh, name, head, firstRow, objs) {
  const short = firstRow + objs.length - 1 - sh.getMaxRows();
  if (short > 0) sh.insertRowsAfter(sh.getMaxRows(), Math.max(short, 200));
  let c = 0;
  while (c < head.length) {
    if (TABS[name].indexOf(head[c]) < 0) { c++; continue; }
    let end = c;
    while (end < head.length && TABS[name].indexOf(head[end]) >= 0) end++;
    const cols = head.slice(c, end);
    sh.getRange(firstRow, c + 1, objs.length, cols.length)
      .setValues(objs.map(o => cols.map(col => toCell(o[col]))));
    c = end;
  }
}

/**
 * Adds or updates rows by key. Sending the same item again changes nothing, so a retry is safe.
 * If the Sheet has a newer copy of a row, the newer copy stays.
 */
function upsertRows(ss, name, items, clean) {
  const key = ROW_KEY[name];
  const tab = readTab(ss, name);
  const at = {}; // key -> index in tab.rows
  tab.rows.forEach((r, i) => { if (r[key]) at[r[key]] = i; });
  const saved = [], rejected = [], added = [];
  const firstNew = tab.rows.length;

  items.forEach(item => {
    const id = item && typeof item[key] === 'string' ? item[key] : '';
    let row;
    try {
      row = clean(item || {});
    } catch (err) {
      rejected.push({ id: id, error: err.message });
      return;
    }
    const i = Object.prototype.hasOwnProperty.call(at, id) ? at[id] : -1;
    if (i < 0) {
      at[id] = firstNew + added.length;
      added.push(row);
    } else if (i >= firstNew) {
      added[i - firstNew] = row; // same key twice in one request: the last one counts
    } else if (!isNewer(tab.rows[i].updated_at, row.updated_at)) {
      writeRows(tab.sh, name, tab.head, i + 2, [row]);
    }
    saved.push(id);
  });
  if (added.length) writeRows(tab.sh, name, tab.head, firstNew + 2, added);
  return { ok: true, saved: saved, rejected: rejected };
}

function isAi(source) {
  return String(source).indexOf('ai_') === 0;
}

/**
 * Adds food from an AI agent. It fills in what an agent often leaves out, and it never changes
 * a row that is there already, so a retry with the same id is safe and the user's edits stay.
 */
function addFood(ss, items) {
  const tz = ss.getSpreadsheetTimeZone(), now = new Date();
  const today = Utilities.formatDate(now, tz, 'yyyy-MM-dd'), clock = Utilities.formatDate(now, tz, 'HH:mm');
  const there = {};
  readTab(ss, 'food').rows.forEach(r => { if (r.id) there[r.id] = r; });
  const has = id => Object.prototype.hasOwnProperty.call(there, id);
  const fresh = items.filter(x => !(x && has(x.id)));
  const result = upsertRows(ss, 'food', fresh, x => {
    if (!x.id) throw new Error('id is missing: make a new one for each food, and send the same one if you retry');
    const date = x.date || today, time = x.time || (date === today ? clock : '');
    const source = x.source || 'ai_estimate';
    if (!isAi(source)) throw new Error('source must be ai_label, ai_package or ai_estimate');
    return cleanFood(Object.assign({}, x, {
      date: date, time: time, meal: x.meal || mealAt(time), source: source,
      confidence: x.confidence || (source === 'ai_estimate' ? 'low' : 'medium'), updated_at: now.toISOString()
    }));
  });
  result.already_there = items.filter(x => x && has(x.id)).map(x => x.id);
  SpreadsheetApp.flush();
  const days = {};
  readTab(ss, 'food').rows.forEach(r => {
    if (isTrue(r.deleted) || !items.some(x => x && x.id === r.id)) return;
    days[r.date] = true;
  });
  result.day_totals = Object.keys(days).sort().map(d => dayTotal(ss, d)); // so the agent can say what is left
  return result;
}

/**
 * Sets daily targets from an AI agent. Stricter than the app: past days keep the target they had,
 * and the numbers must make sense together. A goal weight that is left out stays as it was.
 */
function setTargets(ss, items) {
  const today = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  const old = readTab(ss, 'targets').rows.filter(r => isDate(r.start_date))
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1)); // newest first
  const result = upsertRows(ss, 'targets', items, x => {
    const row = cleanTarget(x);
    if (row.start_date < today) throw new Error('start_date must be today (' + today + ') or later');
    if (row.kcal < AGENT_KCAL.min || row.kcal > AGENT_KCAL.max) {
      throw new Error('kcal must be ' + AGENT_KCAL.min + ' to ' + AGENT_KCAL.max + '. The user can set other numbers in the app');
    }
    ['protein_g', 'carbs_g', 'fat_g'].forEach(n => need(row[n], n));
    const sum = Math.round(4 * row.protein_g + 4 * row.carbs_g + 9 * row.fat_g);
    if (Math.abs(sum - row.kcal) > row.kcal * 0.1) {
      throw new Error('protein, carbs and fat add up to ' + sum + ' kcal, not ' + row.kcal);
    }
    if (row.goal_weight === null) {
      const before = old.filter(r => r.start_date <= row.start_date)[0];
      if (before && before.goal_weight) {
        row.goal_weight = before.goal_weight;
        row.weight_unit = before.weight_unit || 'lb';
      }
    }
    return row;
  });
  SpreadsheetApp.flush();
  result.targets = readTab(ss, 'targets').rows.filter(r => isDate(r.start_date)); // so the agent can check
  return result;
}

function mealAt(time) {
  if (!time) return 'snack';
  if (time >= '04:00' && time < '11:00') return 'breakfast';
  if (time >= '11:00' && time < '15:00') return 'lunch';
  if (time >= '17:00' && time < '22:00') return 'dinner';
  return 'snack';
}

function dayTotal(ss, date) {
  const cols = ['kcal', 'protein_g', 'carbs_g', 'fat_g'];
  const food = readTab(ss, 'food').rows.filter(r => r.date === date && !isTrue(r.deleted));
  const target = readTab(ss, 'targets').rows.filter(r => isDate(r.start_date) && r.start_date <= date)
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1))[0];
  const out = { date: date, eaten: {}, target: null };
  cols.forEach(c => { out.eaten[c] = Math.round(food.reduce((sum, r) => sum + (r[c] || 0), 0) * 10) / 10; });
  if (target) { out.target = {}; cols.forEach(c => { out.target[c] = target[c]; }); }
  return out;
}

/** The health numbers the Sheet accepts: the usual unit and the values that make sense. */
const HEALTH = {
  weight: { unit: 'lb', min: 1, max: 1500 },
  steps: { unit: 'count', min: 0, max: 200000 },
  active_energy: { unit: 'kcal', min: 0, max: 20000 },
  resting_hr: { unit: 'bpm', min: 20, max: 250 },
  sleep_hours: { unit: 'h', min: 0, max: 24 }
};

/**
 * An iPhone Shortcut makes text more easily than lists, so "text" can hold one item per line:
 *   weight|2027-01-04|154.2|lb
 */
function healthItems(body) {
  if (typeof body.text !== 'string') return Array.isArray(body.items) ? body.items : [body.item];
  return body.text.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const p = line.split('|').map(v => v.trim());
    return { metric: p[0], date: p[1], value: p[2], unit: p[3] };
  });
}

/** Extra rules for the health key. The Shortcut (main secret) does not have them. */
function checkAgentHealth(x, metric, rule, today) {
  if (HEALTH_AGENT.metrics.indexOf(metric) < 0) throw new Error('unknown metric');
  if (!isDate(x.date)) throw new Error('bad date');
  if (x.date > today) throw new Error('the date is in the future. Today is ' + today);
  if (metric !== 'weight' && x.date === today) throw new Error('send ' + metric + ' for finished days only. Today is ' + today);
  if (metric === 'weight') {
    const age = (Date.parse(today) - Date.parse(x.date)) / 864e5;
    if (age > HEALTH_AGENT.weightDays) throw new Error('weight older than ' + HEALTH_AGENT.weightDays + ' days is not accepted');
  }
  if (text(x.unit, 'unit') !== rule.unit) throw new Error('unit must be ' + rule.unit);
  if (Number(x.value) === 0) throw new Error('leave out a missing number, do not send 0');
}

/** One row per day and metric. A new send replaces the old value. */
function upsertHealth(ss, items, isAgent) {
  const name = isAgent ? healthTabForAgent_() : 'health';
  const today = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  const tab = readTab(ss, name);
  const at = {}, saved = [], rejected = [], rows = {};
  tab.rows.forEach((r, i) => { at[r.date + '|' + r.metric] = i; });
  items.forEach(item => {
    const x = item || {}, id = (x.metric || '') + ' ' + (x.date || '');
    try {
      const metric = String(x.metric || '').toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(HEALTH, metric)) throw new Error('unknown metric');
      if (!isDate(x.date)) throw new Error('bad date');
      const rule = HEALTH[metric];
      if (isAgent) checkAgentHealth(x, metric, rule, today);
      const raw = String(x.value === null || x.value === undefined ? '' : x.value).replace(/,(?=\d{3}(\D|$))/g, '');
      const m = /^\s*(\d+(?:\.\d+)?)/.exec(raw); // "154.2 lb" is fine
      if (!m || +m[1] < rule.min || +m[1] > rule.max) throw new Error('bad value');
      // A repeated day in one send: the last line counts.
      rows[x.date + '|' + metric] = {
        date: x.date, metric: metric, value: Math.round(+m[1] * 100) / 100,
        unit: text(x.unit, 'unit') || rule.unit, source: isAgent ? HEALTH_AGENT.source : text(x.source, 'source') || 'apple_health',
        updated_at: new Date().toISOString()
      };
      saved.push(id);
    } catch (err) {
      rejected.push({ id: id, error: err.message });
    }
  });
  const added = [];
  Object.keys(rows).forEach(k => {
    if (Object.prototype.hasOwnProperty.call(at, k)) writeRows(tab.sh, name, tab.head, at[k] + 2, [rows[k]]);
    else added.push(rows[k]);
  });
  if (added.length) writeRows(tab.sh, name, tab.head, tab.rows.length + 2, added);
  return { ok: true, tab: name, saved: saved, rejected: rejected };
}

/** Marks rows as deleted. The rows stay in the Sheet. */
function deleteFood(ss, items, onlyAi) {
  const tab = readTab(ss, 'food');
  const saved = [], rejected = [];
  items.forEach(item => {
    const id = item && item.id;
    if (!isId(id)) { rejected.push({ id: String(id || ''), error: 'bad id' }); return; }
    if (onlyAi && tab.rows.some(r => r.id === id && !isAi(r.source))) {
      rejected.push({ id: id, error: 'the user typed this food, so only the app can delete it' });
      return;
    }
    const when = isStamp(item.updated_at) ? item.updated_at : new Date().toISOString();
    tab.rows.forEach((r, i) => {
      if (r.id !== id || isTrue(r.deleted) || isNewer(r.updated_at, when)) return;
      tab.sh.getRange(i + 2, tab.head.indexOf('deleted') + 1).setValue(true);
      tab.sh.getRange(i + 2, tab.head.indexOf('updated_at') + 1).setValue(when);
    });
    saved.push(id); // not in the Sheet is fine too: there is nothing left to delete
  });
  return { ok: true, saved: saved, rejected: rejected };
}

/* ---------------- mailbox for AI agents ---------------- */

/** Adds notes. It never changes a note that is there already, so a retry with the same id is safe. */
function sendMail(ss, items, from) {
  if (items.length > MAIL_MAX.items) return { error: 'send ' + MAIL_MAX.items + ' notes or fewer at once' };
  const tab = readTab(ss, 'mailbox');
  const mine = tab.rows.filter(r => r.from === from);
  let waiting = mine.filter(r => r.status === 'new').length;
  const saved = [], rejected = [], there = [], added = [];
  items.forEach(item => {
    const x = item || {};
    try {
      if (!isId(x.id)) throw new Error('bad id');
      if (mine.concat(added).some(r => r.id === x.id)) { there.push(x.id); return; }
      const row = {
        id: x.id, from: from, kind: oneOf(x.kind || 'question', MAIL_KINDS, 'kind'),
        note: need(text(x.note, 'note', MAIL_MAX.note), 'note'),
        sent_at: new Date().toISOString(), status: 'new', answer: '', answered_at: ''
      };
      if (hasSecret(row.note)) throw new Error('the note has a key or a private link in it. Take it out');
      if (waiting >= MAIL_MAX.waiting) throw new Error('too many notes wait for an answer. Try again later');
      waiting++;
      added.push(row);
      saved.push(x.id);
    } catch (err) {
      rejected.push({ id: String(x.id || ''), error: err.message });
    }
  });
  if (added.length) writeRows(tab.sh, 'mailbox', tab.head, tab.rows.length + 2, added);
  return { ok: true, saved: saved, rejected: rejected, already_there: there };
}

/** One agent's own notes, newest first. With an id: only that note. */
function getMail(from, id) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('mailbox')) return { mail: [] };
  const mine = readTab(ss, 'mailbox').rows.filter(r => r.from === from && (!id || r.id === id));
  return { mail: mine.reverse().slice(0, MAIL_MAX.shown) };
}

function hasSecret(note) {
  return note.indexOf(SECRET) >= 0 || /(food|mail|health)_[0-9a-f]{16}/i.test(note) || /script\.google\.com\/macros|\/exec\b/i.test(note);
}

/* ---- input checks: each returns a clean row or throws a short message ---- */

function cleanFood(x) {
  if (!isId(x.id)) throw new Error('bad id');
  if (!isDate(x.date)) throw new Error('bad date');
  const time = text(x.time, 'time');
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('bad time');
  if (MEALS.indexOf(x.meal) < 0) throw new Error('unknown meal');
  const row = {
    id: x.id, date: x.date, time: time, meal: x.meal,
    name: need(text(x.name, 'name'), 'name'), brand: text(x.brand, 'brand'),
    amount: num(x, 'amount'), unit: text(x.unit, 'unit'), grams: num(x, 'grams'),
    source: oneOf(x.source || 'manual', SOURCES, 'source'), source_id: text(x.source_id, 'source_id'),
    confidence: oneOf(x.confidence || 'medium', CONFIDENCES, 'confidence'),
    notes: text(x.notes, 'notes'),
    updated_at: isStamp(x.updated_at) ? x.updated_at : new Date().toISOString(),
    deleted: false
  };
  NUTRIENTS.forEach(n => { row[n] = num(x, n); });
  need(row.kcal, 'kcal');
  return row;
}

function cleanMyFood(x) {
  if (!isId(x.id)) throw new Error('bad id');
  const row = {
    id: x.id, name: need(text(x.name, 'name'), 'name'), brand: text(x.brand, 'brand'),
    barcode: text(x.barcode, 'barcode'),
    serving_amount: num(x, 'serving_amount'), serving_unit: text(x.serving_unit, 'serving_unit'),
    serving_grams: num(x, 'serving_grams'),
    source: oneOf(x.source || 'manual', SOURCES, 'source'),
    last_used: isStamp(x.last_used) ? x.last_used : ''
  };
  NUTRIENTS.forEach(n => { row[n] = num(x, n); });
  need(row.kcal, 'kcal');
  return row;
}

function cleanTarget(x) {
  if (!isDate(x.start_date)) throw new Error('bad start_date');
  const row = { start_date: x.start_date, weight_unit: oneOf(x.weight_unit || 'lb', ['lb', 'kg'], 'weight_unit') };
  ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'goal_weight'].forEach(n => { row[n] = num(x, n); });
  if (!row.kcal) throw new Error('kcal is missing');
  return row;
}

function need(v, label) {
  if (v === '' || v === null) throw new Error(label + ' is missing');
  return v;
}

function oneOf(v, list, label) {
  if (list.indexOf(v) < 0) throw new Error('unknown ' + label);
  return v;
}

function text(v, label, max) {
  const t = String(v === null || v === undefined ? '' : v).trim();
  if (t.length > (max || TEXT_MAX)) throw new Error(label + ' is too long');
  return t;
}

/** Blank stays blank: "not known" is not the same as zero. */
function num(x, col) {
  const v = x[col];
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() ? Number(v) : NaN);
  if (!isFinite(n) || n < 0 || n > NUMBER_MAX[col]) throw new Error('bad number for ' + col);
  return n;
}

function isId(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
}

function isDate(v) {
  const m = typeof v === 'string' && /^(20\d\d)-(\d\d)-(\d\d)$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function isStamp(v) {
  return typeof v === 'string' && /^20\d\d-\d\d-\d\dT/.test(v) && !isNaN(Date.parse(v));
}

function isTrue(v) {
  return String(v).toUpperCase() === 'TRUE';
}

function isNewer(a, b) {
  return (Date.parse(a) || 0) > (Date.parse(b) || 0);
}
