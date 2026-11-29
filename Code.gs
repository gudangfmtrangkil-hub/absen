/**
 * TAJI ATTEND — Google Apps Script backend (v2: rekap per kelas)
 *
 * Script Properties (Project Settings):
 *   SPREADSHEET_ID = ID Google Spreadsheet
 *   API_TOKEN      = token rahasia yang sama dengan yang diisi di web
 *
 * Deploy as Web App: Execute as Me. Jalankan setupSheets() sekali.
 *
 * TAB YANG DIBUAT OTOMATIS
 *   ABSENSI          catatan mentah (satu baris per catatan)
 *   DATA_SANTRI      daftar santri (dikirim dari web)
 *   REKAP_HARIAN     per kelas, per tanggal
 *   REKAP_MINGGUAN   per kelas, per minggu (Senin–Minggu)
 *   REKAP_BULANAN    per kelas, per bulan
 *   REKAP_TAHUNAN    per kelas, per tahun
 *   KELAS_<kelas>    tabel per santri: kotak H/S/I/A per tanggal + total bulan & tahun
 *
 * ATURAN HITUNG
 *   - Hari efektif = tanggal yang punya minimal 1 catatan absensi di kelas itu.
 *   - Santri yang tidak punya catatan pada hari efektif dihitung ALFA.
 *   - % Hadir = Hadir / (jumlah santri x hari efektif).
 *   - Jika satu santri punya >1 catatan di tanggal yang sama, yang terakhir dipakai.
 */

var STATUS_ = ['H', 'S', 'I', 'A'];
var LEDGER_HEADERS_ = ['ID Catatan', 'Tanggal', 'Jam Kehadiran', 'ID Santri', 'Nama Santri', 'Kelas', 'Status', 'Sumber', 'Waktu Sinkronisasi'];
var MONTHS_ID_ = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
var MON_ABBR_ = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
var DAYS_ID_ = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
var ALL_CLASSES_ = 'SEMUA KELAS';
var COLORS_ = { H: '#d9ead3', S: '#fff2cc', I: '#cfe2f3', A: '#f4cccc' };

/* ---------- Menu di Google Sheets ---------- */
function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('Absensi')
      .addItem('Perbarui rekap', 'perbaruiRekap')
      .addItem('Siapkan sheet', 'setupSheets')
      .addToUi();
  } catch (err) {}
}

function perbaruiRekap() {
  refreshRecaps_();
  getSpreadsheet_().toast('Rekap berhasil diperbarui.', 'Absensi', 5);
}

/* ---------- Web API ---------- */
function doGet() {
  return json_({ ok: true, service: 'Taji Attend API', message: 'Google Sheets API aktif.' });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse((e.postData && e.postData.contents) || '{}');
    var token = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
    if (!token || body.token !== token) return json_({ ok: false, error: 'Unauthorized' });
    if (body.action === 'ping') return json_({ ok: true, message: 'Google Apps Script terhubung (rekap v2)' });
    lock.waitLock(30000);
    if (body.action === 'syncAttendance') return syncAttendance_(body.records || []);
    if (body.action === 'syncRoster') return syncRoster_(body.students || []);
    return json_({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function getSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('SPREADSHEET_ID belum diatur pada Script Properties.');
  return SpreadsheetApp.openById(id);
}

function getOrCreate_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

/* ---------- Setup ---------- */
function setupSheets() {
  var ss = getSpreadsheet_();
  var sheet = getOrCreate_(ss, 'ABSENSI');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(LEDGER_HEADERS_);
  } else {
    var lastCol = Math.max(sheet.getLastColumn(), 8);
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    if (headers.indexOf('Jam Kehadiran') === -1 && headers.length >= 8) sheet.insertColumnBefore(3);
    sheet.getRange(1, 1, 1, LEDGER_HEADERS_.length).setValues([LEDGER_HEADERS_]);
  }
  sheet.getRange(1, 1, 1, LEDGER_HEADERS_.length).setFontWeight('bold').setBackground('#1f4e78').setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  var roster = getOrCreate_(ss, 'DATA_SANTRI');
  if (roster.getLastRow() === 0) roster.appendRow(['ID Santri', 'Nama Santri', 'Alamat', 'Kelas']);
  roster.getRange(1, 1, 1, 4).setFontWeight('bold').setBackground('#1f4e78').setFontColor('#ffffff');
  refreshRecaps_();
  return 'Sheets siap';
}

/* ---------- Terima data ---------- */
function syncAttendance_(records) {
  if (!Array.isArray(records)) throw new Error('records harus berupa array.');
  if (records.length > 500) throw new Error('Maksimal 500 catatan per pengiriman.');
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName('ABSENSI');
  if (!sheet) { setupSheets(); sheet = ss.getSheetByName('ABSENSI'); }
  var headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 8)).getValues()[0];
  if (headers.indexOf('Jam Kehadiran') === -1) {
    sheet.insertColumnBefore(3);
    sheet.getRange(1, 1, 1, 9).setValues([LEDGER_HEADERS_]);
  }
  var existing = {};
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().forEach(function (r) { existing[String(r[0])] = true; });
  }
  var tz = ss.getSpreadsheetTimeZone();
  var now = new Date(), rows = [];
  records.forEach(function (r) {
    if (!r || !r.id || existing[String(r.id)]) return;
    var created = r.createdAt ? new Date(r.createdAt) : now;
    var time = isNaN(created.getTime()) ? '' : Utilities.formatDate(created, tz, 'HH:mm:ss');
    var status = String(r.status || '').trim().toUpperCase();
    rows.push([String(r.id), String(r.date || ''), time, String(r.studentId || ''), String(r.studentName || ''),
      String(r.className || '').trim(), status, String(r.source || 'web'), now]);
    existing[String(r.id)] = true;
  });
  if (rows.length) {
    var start = sheet.getLastRow() + 1;
    var range = sheet.getRange(start, 1, rows.length, 9);
    // Teks murni agar "2026-11-29" tidak diubah Sheets menjadi tanggal.
    range.setNumberFormats(rows.map(function () { return ['@', '@', '@', '@', '@', '@', '@', '@', 'yyyy-mm-dd hh:mm:ss']; }));
    range.setValues(rows);
  }
  refreshRecaps_();
  return json_({ ok: true, saved: rows.length, total: records.length });
}

function syncRoster_(students) {
  if (!Array.isArray(students)) throw new Error('students harus berupa array.');
  if (students.length > 1000) throw new Error('Maksimal 1000 santri.');
  var ss = getSpreadsheet_();
  var sheet = getOrCreate_(ss, 'DATA_SANTRI');
  var rows = [];
  students.forEach(function (s) {
    if (!s || !s.nama || !s.cls) return;
    rows.push([String(s.id || '-'), String(s.nama), String(s.alamat || '-'), String(s.cls).trim()]);
  });
  sheet.clear();
  sheet.getRange(1, 1, 1, 4).setValues([['ID Santri', 'Nama Santri', 'Alamat', 'Kelas']])
    .setFontWeight('bold').setBackground('#1f4e78').setFontColor('#ffffff');
  if (rows.length) {
    var r = sheet.getRange(2, 1, rows.length, 4);
    r.setNumberFormat('@');
    r.setValues(rows);
  }
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, 4);
  refreshRecaps_();
  return json_({ ok: true, saved: rows.length });
}

/* ---------- Utilitas tanggal ---------- */
function pad_(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
function isoDate_(dt) { return dt.getUTCFullYear() + '-' + pad_(dt.getUTCMonth() + 1) + '-' + pad_(dt.getUTCDate()); }
function utc_(key) { var p = key.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
function shortDate_(dt) { return dt.getUTCDate() + ' ' + MON_ABBR_[dt.getUTCMonth()]; }

function dateKey_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(v || '').trim());
  return m ? m[1] + '-' + pad_(m[2]) + '-' + pad_(m[3]) : '';
}

function periodOf_(type, key) {
  var dt = utc_(key);
  if (type === 'day') return { k: key, label: DAYS_ID_[dt.getUTCDay()] + ', ' + shortDate_(dt) + ' ' + dt.getUTCFullYear() };
  if (type === 'week') {
    var dow = (dt.getUTCDay() + 6) % 7;
    var mon = new Date(dt.getTime() - dow * 86400000);
    var sun = new Date(mon.getTime() + 6 * 86400000);
    var thu = new Date(mon.getTime() + 3 * 86400000);
    var y = thu.getUTCFullYear();
    var ord = Math.floor((thu.getTime() - Date.UTC(y, 0, 1)) / 86400000) + 1;
    return { k: isoDate_(mon), label: 'Minggu ke-' + Math.ceil(ord / 7) + ' (' + shortDate_(mon) + ' – ' + shortDate_(sun) + ' ' + sun.getUTCFullYear() + ')' };
  }
  if (type === 'month') return { k: key.slice(0, 7), label: MONTHS_ID_[dt.getUTCMonth()] + ' ' + dt.getUTCFullYear() };
  return { k: key.slice(0, 4), label: 'Tahun ' + key.slice(0, 4) };
}

/* ---------- Baca data & hitung ---------- */
function loadData_(ss) {
  var tz = ss.getSpreadsheetTimeZone();
  var led = {};
  var src = ss.getSheetByName('ABSENSI');
  if (src && src.getLastRow() > 1) {
    src.getRange(2, 1, src.getLastRow() - 1, 9).getValues().forEach(function (r) {
      var date = dateKey_(r[1], tz), id = String(r[3] || '').trim(), cls = String(r[5] || '').trim();
      var st = String(r[6] || '').trim().toUpperCase();
      if (!date || !id || !cls || STATUS_.indexOf(st) < 0) return;
      led[date + '|' + cls + '|' + id] = { date: date, cls: cls, id: id, name: String(r[4] || ''), st: st };
    });
  }
  var students = {};
  function cls_(c) { return students[c] || (students[c] = { order: [], map: {} }); }
  var ros = ss.getSheetByName('DATA_SANTRI');
  if (ros && ros.getLastRow() > 1) {
    ros.getRange(2, 1, ros.getLastRow() - 1, 4).getValues().forEach(function (r) {
      var id = String(r[0] || '').trim(), c = String(r[3] || '').trim();
      if (!c || !r[1]) return;
      var k = cls_(c);
      if (!k.map[id]) { k.order.push(id); k.map[id] = { id: id, nama: String(r[1]) }; }
    });
  }
  var dayStats = {};
  Object.keys(led).forEach(function (key) {
    var r = led[key], k = cls_(r.cls);
    if (!k.map[r.id]) { k.order.push(r.id); k.map[r.id] = { id: r.id, nama: r.name || r.id }; }
    var d = dayStats[r.cls] || (dayStats[r.cls] = {});
    var s = d[r.date] || (d[r.date] = { H: 0, S: 0, I: 0, A: 0, R: 0 });
    s[r.st]++; s.R++;
  });
  var classes = Object.keys(students).sort();
  return { tz: tz, led: led, students: students, dayStats: dayStats, classes: classes };
}

function aggregate_(m, type) {
  var groups = {};
  m.classes.forEach(function (cls) {
    var n = m.students[cls].order.length, days = m.dayStats[cls] || {};
    Object.keys(days).forEach(function (date) {
      var s = days[date], un = Math.max(n - s.R, 0), p = periodOf_(type, date);
      [cls, ALL_CLASSES_].forEach(function (g) {
        var key = g + '|' + p.k;
        var gr = groups[key] || (groups[key] = { cls: g, k: p.k, label: p.label, N: {}, dates: {}, H: 0, S: 0, I: 0, A: 0, slots: 0 });
        gr.N[cls] = n; gr.dates[date] = 1;
        gr.H += s.H; gr.S += s.S; gr.I += s.I; gr.A += s.A + un; gr.slots += n;
      });
    });
  });
  var list = Object.keys(groups).map(function (k) { return groups[k]; });
  list.sort(function (a, b) {
    var ax = a.cls === ALL_CLASSES_ ? 1 : 0, bx = b.cls === ALL_CLASSES_ ? 1 : 0;
    if (ax !== bx) return ax - bx;
    if (a.cls !== b.cls) return a.cls < b.cls ? -1 : 1;
    return a.k < b.k ? 1 : (a.k > b.k ? -1 : 0);
  });
  return list.map(function (g) {
    var total = 0;
    Object.keys(g.N).forEach(function (c) { total += g.N[c]; });
    return [g.cls, g.label, total, Object.keys(g.dates).length, g.H, g.S, g.I, g.A, g.slots ? g.H / g.slots : 0];
  });
}

/* ---------- Tulis rekap ---------- */
function refreshRecaps_() {
  var ss = getSpreadsheet_();
  var m = loadData_(ss);
  var headers = ['Kelas', 'Periode', 'Jumlah Santri', 'Hari Efektif', 'Hadir', 'Sakit', 'Izin', 'Alfa', '% Hadir'];
  var note = 'Hadir/Sakit/Izin/Alfa = jumlah santri-hari. Alfa termasuk santri yang belum tercatat pada hari ada absensi. % Hadir = Hadir ÷ (Jumlah Santri × Hari Efektif).';
  var defs = [
    ['REKAP_HARIAN', 'day', 'REKAP HARIAN PER KELAS'],
    ['REKAP_MINGGUAN', 'week', 'REKAP MINGGUAN PER KELAS (Senin–Minggu)'],
    ['REKAP_BULANAN', 'month', 'REKAP BULANAN PER KELAS'],
    ['REKAP_TAHUNAN', 'year', 'REKAP TAHUNAN PER KELAS']
  ];
  defs.forEach(function (d) {
    writeTable_(getOrCreate_(ss, d[0]), d[2], note, headers, aggregate_(m, d[1]));
  });
  var latest = '';
  m.classes.forEach(function (c) {
    Object.keys(m.dayStats[c] || {}).forEach(function (dt) { if (dt > latest) latest = dt; });
  });
  var defMonth = latest ? latest.slice(0, 7) : Utilities.formatDate(new Date(), m.tz, 'yyyy-MM');
  m.classes.forEach(function (c) { buildClassSheet_(ss, c, m, defMonth); });
}

function writeTable_(sheet, title, note, headers, rows) {
  sheet.clear();
  sheet.getRange(1, 1).setValue(title).setFontWeight('bold').setFontSize(14);
  sheet.getRange(2, 1).setValue(note).setFontColor('#666666');
  sheet.getRange(4, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground('#1f4e78').setFontColor('#ffffff').setHorizontalAlignment('center');
  if (rows.length) {
    var n = rows.length, w = headers.length;
    sheet.getRange(5, 1, n, 2).setNumberFormat('@');
    sheet.getRange(5, 1, n, w).setValues(rows);
    sheet.getRange(5, w, n, 1).setNumberFormat('0.0%');
    var bg = [], fw = [];
    rows.forEach(function (r) {
      var all = r[0] === ALL_CLASSES_;
      bg.push(all ? Array(w).fill('#e8eaf6') : Array(w).fill('#ffffff'));
      fw.push(Array(w).fill(all ? 'bold' : 'normal'));
    });
    sheet.getRange(5, 1, n, w).setBackgrounds(bg).setFontWeights(fw);
    sheet.getRange(5, 3, n, w - 2).setHorizontalAlignment('center');
  } else {
    sheet.getRange(5, 1).setValue('Belum ada data absensi.');
  }
  sheet.setFrozenRows(4);
  sheet.setColumnWidth(1, 120);
  sheet.setColumnWidth(2, 260);
  sheet.setColumnWidths(3, headers.length - 2, 95);
}

function buildClassSheet_(ss, cls, m, defMonth) {
  var name = 'KELAS_' + cls.replace(/[^A-Za-z0-9_-]/g, '');
  var sh = ss.getSheetByName(name), month = defMonth;
  if (sh) {
    var v = sh.getRange('B2').getValue();
    var mv = v instanceof Date ? Utilities.formatDate(v, m.tz, 'yyyy-MM') : String(v || '').trim();
    if (/^\d{4}-\d{2}$/.test(mv)) month = mv;
  } else {
    sh = ss.insertSheet(name);
  }
  var y = +month.slice(0, 4), mo = +month.slice(5, 7);
  var dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  var st = m.students[cls], days = m.dayStats[cls] || {};
  var yearDates = Object.keys(days).filter(function (d) { return d.slice(0, 4) === String(y); });
  var monthDates = yearDates.filter(function (d) { return d.slice(0, 7) === month; });

  function statusOf(date, id) {
    var r = m.led[date + '|' + cls + '|' + id];
    return r ? r.st : 'A';
  }

  var head = ['No', 'ID', 'Nama'], wk = ['', '', ''], i;
  for (i = 1; i <= dim; i++) {
    head.push(i);
    wk.push(DAYS_ID_[new Date(Date.UTC(y, mo - 1, i)).getUTCDay()].slice(0, 3));
  }
  var tail = ['Hadir', 'Sakit', 'Izin', 'Alfa', '% Hadir', 'Hadir (Thn)', 'Sakit (Thn)', 'Izin (Thn)', 'Alfa (Thn)', '% Hadir (Thn)'];
  head = head.concat(tail);
  wk = wk.concat(Array(tail.length).fill(''));
  var cols = head.length, grid = [], bg = [];
  st.order.forEach(function (id, idx) {
    var row = [idx + 1, id, st.map[id].nama], colors = ['', '', ''];
    var c = { H: 0, S: 0, I: 0, A: 0 }, yc = { H: 0, S: 0, I: 0, A: 0 };
    for (var d = 1; d <= dim; d++) {
      var key = y + '-' + pad_(mo) + '-' + pad_(d);
      if (days[key]) {
        var s = statusOf(key, id);
        c[s]++; row.push(s); colors.push(COLORS_[s]);
      } else { row.push(''); colors.push(''); }
    }
    yearDates.forEach(function (dt) { yc[statusOf(dt, id)]++; });
    var mt = c.H + c.S + c.I + c.A, yt = yc.H + yc.S + yc.I + yc.A;
    row.push(c.H, c.S, c.I, c.A, mt ? c.H / mt : 0, yc.H, yc.S, yc.I, yc.A, yt ? yc.H / yt : 0);
    for (var z = 0; z < 10; z++) colors.push('');
    grid.push(row); bg.push(colors);
  });

  sh.clear();
  sh.getRange(1, 1).setValue('REKAP ABSENSI KELAS ' + cls).setFontWeight('bold').setFontSize(14);
  sh.getRange('A2').setValue('Bulan (yyyy-MM):').setFontWeight('bold');
  sh.getRange('B2').setNumberFormat('@').setValue(month).setBackground('#fff2cc');
  sh.getRange('D2').setValue('Hari efektif bulan ini: ' + monthDates.length + '  |  tahun ini: ' + yearDates.length);
  sh.getRange('A3').setValue('Ubah bulan di B2, lalu menu Absensi → Perbarui rekap.  H=Hadir  S=Sakit  I=Izin  A=Alfa (termasuk belum tercatat).  Kotak kosong = bukan hari absensi.').setFontColor('#666666');
  sh.getRange(4, 1, 1, cols).setValues([wk]).setHorizontalAlignment('center').setFontColor('#666666');
  sh.getRange(5, 1, 1, cols).setValues([head])
    .setFontWeight('bold').setBackground('#1f4e78').setFontColor('#ffffff').setHorizontalAlignment('center');
  if (grid.length) {
    var n = grid.length;
    sh.getRange(6, 2, n, 2).setNumberFormat('@');
    sh.getRange(6, 1, n, cols).setValues(grid);
    sh.getRange(6, 1, n, cols).setBackgrounds(bg);
    sh.getRange(6, 4, n, cols - 3).setHorizontalAlignment('center');
    sh.getRange(6, 3 + dim + 5, n, 1).setNumberFormat('0.0%');
    sh.getRange(6, 3 + dim + 10, n, 1).setNumberFormat('0.0%');
    sh.getRange(5, 1, n + 1, cols).setBorder(true, true, true, true, true, true, '#cccccc', SpreadsheetApp.BorderStyle.SOLID);
  }
  sh.setFrozenRows(5);
  sh.setFrozenColumns(3);
  sh.setColumnWidth(1, 40);
  sh.setColumnWidth(2, 70);
  sh.setColumnWidth(3, 220);
  sh.setColumnWidths(4, dim, 30);
  sh.setColumnWidths(4 + dim, tail.length, 80);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
