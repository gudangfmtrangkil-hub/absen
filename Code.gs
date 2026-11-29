/**
 * TAJI ATTEND — Google Apps Script backend
 * Script Properties:
 *   SPREADSHEET_ID = ID Google Spreadsheet
 *   API_TOKEN = token rahasia yang sama dengan konfigurasi aplikasi
 *
 * Deploy as Web App, Execute as Me. Keep the spreadsheet private.
 */
function doGet() {
  return json_({ok:true,service:'Taji Attend API',message:'Google Sheets API aktif.'});
}

function doPost(e) {
  try {
    var body=JSON.parse((e.postData&&e.postData.contents)||'{}');
    var props=PropertiesService.getScriptProperties();
    var token=props.getProperty('API_TOKEN');
    if(!token || body.token!==token) return json_({ok:false,error:'Unauthorized'});
    if(body.action==='ping') return json_({ok:true,message:'Google Apps Script terhubung'});
    if(body.action==='syncAttendance') return syncAttendance_(body.records||[]);
    return json_({ok:false,error:'Unknown action'});
  } catch(err) {
    return json_({ok:false,error:String(err)});
  }
}

function getSpreadsheet_() {
  var id=PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if(!id) throw new Error('SPREADSHEET_ID belum diatur pada Script Properties.');
  return SpreadsheetApp.openById(id);
}

function setupSheets() {
  var ss=getSpreadsheet_();
  var sheet=ss.getSheetByName('ABSENSI')||ss.insertSheet('ABSENSI');
  var expected=['ID Catatan','Tanggal','Jam Kehadiran','ID Santri','Nama Santri','Kelas','Status','Sumber','Waktu Sinkronisasi'];
  if(sheet.getLastRow()===0) {
    sheet.appendRow(expected);
  } else {
    var lastCol=Math.max(sheet.getLastColumn(),8);
    var headers=sheet.getRange(1,1,1,lastCol).getValues()[0];
    if(headers.indexOf('Jam Kehadiran')===-1 && headers.length>=8) {
      sheet.insertColumnBefore(3); // migrate older 8-column layout
    }
    sheet.getRange(1,1,1,expected.length).setValues([expected]);
  }
  var roster=ss.getSheetByName('DATA_SANTRI')||ss.insertSheet('DATA_SANTRI');
  if(roster.getLastRow()===0) roster.appendRow(['ID Santri','Nama Santri','Alamat','Kelas']);
  refreshRecaps_();
  return 'Sheets siap';
}

function syncAttendance_(records) {
  if(!Array.isArray(records)) throw new Error('records harus berupa array.');
  if(records.length>500) throw new Error('Maksimal 500 catatan per pengiriman.');
  var ss=getSpreadsheet_();
  var sheet=ss.getSheetByName('ABSENSI');
  if(!sheet) { setupSheets(); sheet=ss.getSheetByName('ABSENSI'); }
  // Ensure schema also works for spreadsheets created with the previous backend.
  var headers=sheet.getRange(1,1,1,Math.max(sheet.getLastColumn(),8)).getValues()[0];
  if(headers.indexOf('Jam Kehadiran')===-1) {
    sheet.insertColumnBefore(3);
    sheet.getRange(1,1,1,9).setValues([['ID Catatan','Tanggal','Jam Kehadiran','ID Santri','Nama Santri','Kelas','Status','Sumber','Waktu Sinkronisasi']]);
  }
  var existing={};
  if(sheet.getLastRow()>1) {
    sheet.getRange(2,1,sheet.getLastRow()-1,1).getValues().forEach(function(r){existing[String(r[0])]=true;});
  }
  var now=new Date(), rows=[];
  records.forEach(function(r){
    if(!r || !r.id || existing[String(r.id)]) return;
    var created=r.createdAt ? new Date(r.createdAt) : now;
    var time=isNaN(created.getTime()) ? '' : Utilities.formatDate(created, Session.getScriptTimeZone(), 'HH:mm:ss');
    rows.push([
      String(r.id),String(r.date||''),time,String(r.studentId||''),
      String(r.studentName||''),String(r.className||''),String(r.status||''),
      String(r.source||'web'),now
    ]);
    existing[String(r.id)]=true;
  });
  if(rows.length) {
    sheet.getRange(sheet.getLastRow()+1,1,rows.length,9).setValues(rows);
    sheet.getRange(2,9,Math.max(sheet.getLastRow()-1,1),1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  }
  refreshRecaps_();
  return json_({ok:true,saved:rows.length,total:records.length});
}

/**
 * Rebuild daily and monthly summary tabs from the master attendance ledger.
 * Each student/day should have one record; the app and ID guard prevent duplicates.
 */
function refreshRecaps_() {
  var ss=getSpreadsheet_();
  var source=ss.getSheetByName('ABSENSI');
  if(!source) return;
  var daily=ss.getSheetByName('REKAP_HARIAN')||ss.insertSheet('REKAP_HARIAN');
  var monthly=ss.getSheetByName('REKAP_BULANAN')||ss.insertSheet('REKAP_BULANAN');
  var values=source.getLastRow()>1 ? source.getRange(2,1,source.getLastRow()-1,9).getValues() : [];
  var dailyMap={}, monthlyMap={};
  values.forEach(function(r){
    var date=String(r[1]||''), cls=String(r[5]||''), status=String(r[6]||'');
    if(!date || !cls) return;
    var dayKey=date+'|'+cls, monthKey=date.slice(0,7)+'|'+cls;
    [ [dailyMap,dayKey,date,cls], [monthlyMap,monthKey,date.slice(0,7),cls] ].forEach(function(x){
      if(!x[0][x[1]]) x[0][x[1]]={period:x[2],cls:x[3],H:0,S:0,I:0,A:0,total:0};
      if(['H','S','I','A'].indexOf(status)>=0) {x[0][x[1]][status]++;x[0][x[1]].total++;}
    });
  });
  writeRecap_(daily,['Tanggal','Kelas','Hadir','Sakit','Izin','Alfa','Total'],dailyMap);
  writeRecap_(monthly,['Bulan','Kelas','Hadir','Sakit','Izin','Alfa','Total'],monthlyMap);
}

function writeRecap_(sheet,headers,map) {
  sheet.clearContents();
  sheet.getRange(1,1,1,headers.length).setValues([headers]);
  var keys=Object.keys(map).sort();
  if(keys.length) {
    var rows=keys.map(function(k){var x=map[k];return [x.period,x.cls,x.H,x.S,x.I,x.A,x.total];});
    sheet.getRange(2,1,rows.length,headers.length).setValues(rows);
  }
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1,headers.length);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
