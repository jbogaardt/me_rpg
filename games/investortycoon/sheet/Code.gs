// Investor Tycoon: the quest book. A Google Apps Script bound to a Google Sheet, which is the game's only "database".
// The page (index.html) posts a row here when a player passes a quiz, and reads the rows back to show progress on
// every device. Only the owner, editing the sheet by hand, can turn a row from "pending" into "paid" or "recorded",
// so nothing a stranger posts is ever worth anything. Setup steps are in README.md beside this file.
//
// Tabs (made by setup()):
//   Quests: When | Player | Quest | Title | Status | Amount | Paid on | Note
//           Status is pending, paid, recorded (counts, no money) or rejected (the player may try again).
//   Requests: When | Player | Kind | Request | Status | Note     trade tickets (buy, sell, add money, take money out);
//           Status is new, done or declined. The owner places the real trade; this tab is only the inbox.
//   Pins:   Player | PIN     one row per player; the PIN is typed once on each device and never leaves this sheet.
//
// The web app's address is public (the site's source is public), so every write needs the player's PIN, wrong PINs
// lock a player out for an hour after a few tries, and the answer to a read never includes a PIN.

var NOTIFY = true; // email the sheet's owner when a quiz is passed (uses the owner's own address; none is stored here)
var STATUSES = ['pending', 'paid', 'recorded', 'rejected'];
var MAX_FAILS = 8; // wrong PINs allowed per player per hour
var KINDS = ['buy', 'sell', 'add', 'out'];
var REQUEST_STATUSES = ['new', 'done', 'declined'];
var MAX_ROWS = 2000; // a full book refuses new rows rather than growing without end

/** Run once from the script editor: makes the two tabs with their headings and the status drop-down. */
function setup() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var quests = book.getSheetByName('Quests') || book.insertSheet('Quests');
  if (quests.getLastRow() === 0)
    quests.appendRow(['When', 'Player', 'Quest', 'Title', 'Status', 'Amount', 'Paid on', 'Note']);
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).build();
  quests.getRange('E2:E').setDataValidation(rule);
  quests.setFrozenRows(1);
  var requests = book.getSheetByName('Requests') || book.insertSheet('Requests');
  if (requests.getLastRow() === 0) requests.appendRow(['When', 'Player', 'Kind', 'Request', 'Status', 'Note']);
  requests
    .getRange('E2:E')
    .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(REQUEST_STATUSES, true).build());
  requests.setFrozenRows(1);
  var pins = book.getSheetByName('Pins') || book.insertSheet('Pins');
  pins.getRange('B:B').setNumberFormat('@'); // plain text, so a PIN such as 0421 keeps its leading zero
  if (pins.getLastRow() === 0) {
    pins.appendRow(['Player', 'PIN']);
    pins.appendRow(['robert', '']);
    pins.appendRow(['charles', '']);
    pins.appendRow(['elisabeth', '']);
  }
}

function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

/** Text from a stranger, made safe for a cell: one line, a length limit, and never read as a formula. */
function safe(value, max) {
  var text = String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

/** Mail the owner, if there is mail left today. Mail can never fail a submission: the row is what matters. */
function tell(subject, body) {
  if (!NOTIFY) return;
  try {
    if (MailApp.getRemainingDailyQuota() > 0) MailApp.sendEmail(Session.getEffectiveUser().getEmail(), subject, body);
  } catch (err) {
    // no mail permission or quota
  }
}

function day(value) {
  if (!value) return '';
  if (Object.prototype.toString.call(value) === '[object Date]')
    return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(value).slice(0, 10);
}

/** Every row that counts, without anything private: { p: player, q: quest, s: status, a: amount, d: day }. */
function listRows() {
  var values = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Quests').getDataRange().getValues();
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    var status = String(r[4]).trim().toLowerCase();
    if (!r[1] || !r[2] || status === 'rejected' || STATUSES.indexOf(status) < 0) continue;
    var done = status !== 'pending';
    rows.push({
      p: String(r[1]).trim().toLowerCase(),
      q: String(r[2]).trim(),
      s: status,
      a: done ? Number(r[5]) || 0 : 0,
      d: day(done ? r[6] || r[0] : r[0]),
    });
  }
  return rows;
}

/** 'ok', 'pin' (wrong), 'locked' (too many wrong tries this hour) or 'player' (no such player, or no PIN set). */
function checkPin(player, pin) {
  var values = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Pins').getDataRange().getDisplayValues();
  var real = null;
  for (var i = 1; i < values.length; i++)
    if (String(values[i][0]).trim().toLowerCase() === player) real = String(values[i][1]).trim();
  if (!real) return 'player';
  var props = PropertiesService.getScriptProperties();
  var key = 'fails:' + player;
  var now = Date.now();
  var fails = JSON.parse(props.getProperty(key) || '{"n":0,"t":0}');
  if (now - fails.t > 3600000) fails = { n: 0, t: now };
  if (fails.n >= MAX_FAILS) return 'locked';
  if (String(pin == null ? '' : pin).trim() !== real) {
    props.setProperty(key, JSON.stringify({ n: fails.n + 1, t: fails.t || now }));
    return 'pin';
  }
  if (fails.n) props.deleteProperty(key);
  return 'ok';
}

function doGet() {
  return reply({ ok: true, rows: listRows() });
}

/** Body (sent as plain text so the browser needs no preflight): { action: 'pass', player, pin, quest, title }, { action: 'request', player, pin, kind, text } or { action: 'check', player, pin }. */
function doPost(e) {
  var body;
  try {
    body = JSON.parse(e && e.postData && e.postData.contents);
    if (!body || typeof body !== 'object') throw new Error('not an object');
  } catch (err) {
    return reply({ ok: false, error: 'bad' });
  }
  var player = String(body.player || '')
    .trim()
    .toLowerCase();
  var quest = String(body.quest || '');
  var title = safe(body.title, 80);
  if (!/^[a-z]{1,24}$/.test(player)) return reply({ ok: false, error: 'bad' });
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000); // one submission at a time: the wrong-PIN counter and the new row must not race
  } catch (err) {
    return reply({ ok: false, error: 'busy' });
  }
  try {
    var pin = checkPin(player, body.pin);
    if (pin !== 'ok') return reply({ ok: false, error: pin });
    if (body.action === 'check') return reply({ ok: true });
    if (body.action === 'request') {
      var text = safe(body.text, 500);
      if (KINDS.indexOf(body.kind) < 0 || !text) return reply({ ok: false, error: 'bad' });
      var inbox = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Requests');
      if (!inbox) return reply({ ok: false, error: 'bad' }); // setup() has not been run since requests were added
      if (inbox.getLastRow() > MAX_ROWS) return reply({ ok: false, error: 'full' });
      inbox.appendRow([new Date(), player, body.kind, text, 'new', '']);
      tell('Investor Tycoon: trade ticket from ' + player, player + ' asks: ' + text);
      return reply({ ok: true });
    }
    if (body.action !== 'pass' || !/^[a-z0-9]{1,24}$/.test(quest)) return reply({ ok: false, error: 'bad' });
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Quests');
    var values = sheet.getDataRange().getValues();
    for (var i = 1; i < values.length; i++) {
      var status = String(values[i][4]).trim().toLowerCase();
      if (
        String(values[i][1]).trim().toLowerCase() === player &&
        String(values[i][2]).trim() === quest &&
        status !== 'rejected'
      )
        return reply({ ok: true, status: status || 'pending', already: true }); // one live row per player and quest
    }
    if (values.length > MAX_ROWS) return reply({ ok: false, error: 'full' });
    sheet.appendRow([new Date(), player, quest, title, 'pending', '', '', '']);
    tell(
      'Investor Tycoon: ' + player + ' passed "' + title + '"',
      player +
        ' passed "' +
        title +
        '" (' +
        quest +
        '). Set its Status to paid (with an Amount) or recorded in Quests.',
    );
    return reply({ ok: true, status: 'pending' });
  } finally {
    lock.releaseLock();
  }
}
