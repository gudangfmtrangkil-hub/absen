const STORAGE_KEY = 'taji_attend_v2';
const ATTENDANCE_KEY = 'taji_attend_records_v1';
const GOOGLE_KEY = 'taji_google_config_v1';
let studentsByClass = {};
let attendance = JSON.parse(localStorage.getItem(ATTENDANCE_KEY) || '[]');
let activeClass = 'ALL';
let cameraStream = null;
let capturedPhoto = '';
let deferredInstall = null;
const FACE_KEY = 'taji_face_templates_v1';
const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model';
let faceModelsReady = false;
let recognitionTimer = null;
let recognitionBusy = false;
let enrollmentSamples = [];
let lastRecognitionAt = {};

const $ = (id) => document.getElementById(id);
const todayISO = () => new Date().toLocaleDateString('en-CA');
const allStudents = () => Object.entries(studentsByClass).flatMap(([cls,list]) => list.map((s,index)=>({...s,cls,index})));
const saveAttendance = () => {try{localStorage.setItem(ATTENDANCE_KEY, JSON.stringify(attendance))}catch(e){toast('Penyimpanan perangkat penuh. Sinkronkan lalu kosongkan data lama.')}};
let syncInProgress = false;
let syncRetryTimer = null;
function queueGoogleSync(){
  if(syncRetryTimer) clearTimeout(syncRetryTimer);
  syncRetryTimer=setTimeout(()=>{ if(navigator.onLine) syncGoogle(true); },900);
}
const statusLabel = s => ({H:'Hadir',A:'Alfa',S:'Sakit',I:'Izin'}[s] || s);
const statusPill = s => `<span class="status status-${s.toLowerCase()}">${statusLabel(s)}</span>`;
function toast(message){const el=$('toast');el.textContent=message;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2600)}
function statsForStudent(student){const eff=new Set(attendance.filter(a=>a.className===student.cls).map(a=>a.date)),mine={};attendance.filter(a=>a.studentId===student.id&&a.className===student.cls).forEach(a=>{mine[a.date]=a.status});let a=0,s=0,i=0;eff.forEach(d=>{const x=mine[d]||'A';if(x==='S')s++;else if(x==='I')i++;else if(x==='A')a++});return {a,s,i}}
function dateRecords(date){return attendance.filter(a=>a.date===date)}
function showView(name){
 document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===`view-${name}`));
 document.querySelectorAll('.nav-link').forEach(b=>b.classList.toggle('active',b.dataset.view===name));
 const title={dashboard:'Dashboard',camera:'Absensi Kamera',students:'Data Santri',reports:'Rekap & Laporan',roll:'Absen Kelas',google:'Ekosistem Google',settings:'Pengaturan'}[name]||'Dashboard';
 $('pageTitle').textContent=title;$('pageCrumb').textContent=title;
 $('sidebar').classList.remove('open');
 if(name==='students')renderStudents();if(name==='reports')renderReports();if(name==='roll')renderRoll();
}
function renderStudents(){
 const q=$('studentSearch').value.trim().toLowerCase();
 const list=allStudents().filter(st=>(activeClass==='ALL'||st.cls===activeClass)&&[st.nama,st.id,st.alamat,st.cls].some(v=>String(v).toLowerCase().includes(q)));
 $('studentRows').innerHTML=list.map((st,n)=>{const x=statsForStudent(st),total=x.a+x.s+x.i;return `<tr><td>${n+1}</td><td>${escapeHtml(st.id)}</td><td><b>${escapeHtml(st.nama)}</b></td><td>${escapeHtml(st.alamat)}</td><td>${st.cls}</td><td>${x.a}</td><td>${x.s}</td><td>${x.i}</td><td><b>${total}</b></td></tr>`}).join('')||'<tr><td colspan="9" class="empty">Data tidak ditemukan.</td></tr>';
}
let lastReport={headers:[],rows:[]};
const pad2=n=>String(n).padStart(2,'0');
const isoUTC=dt=>`${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth()+1)}-${pad2(dt.getUTCDate())}`;
function renderAll(){renderDashboard();renderStudents();renderReports();renderRoll()}
function setStatus(student,cls,date,status,source){
 attendance=attendance.filter(a=>!(a.studentId===student.id&&a.className===cls&&a.date===date));
 attendance.push({id:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),studentId:student.id,studentName:student.nama,className:cls,date,status,source,photo:'',synced:false,createdAt:new Date().toISOString()});
}
function periodRange(type,dateStr){
 const [y,m,d]=dateStr.split('-').map(Number);
 if(type==='day')return [dateStr,dateStr];
 if(type==='week'){const dt=new Date(Date.UTC(y,m-1,d)),dow=(dt.getUTCDay()+6)%7,mon=new Date(dt.getTime()-dow*864e5),sun=new Date(mon.getTime()+6*864e5);return [isoUTC(mon),isoUTC(sun)]}
 if(type==='month')return [`${y}-${pad2(m)}-01`,`${y}-${pad2(m)}-31`];
 return [`${y}-01-01`,`${y}-12-31`];
}
function classRecap(cls,start,end){
 const recs=attendance.filter(a=>a.className===cls&&a.date>=start&&a.date<=end);
 const eff=[...new Set(recs.map(a=>a.date))].sort();
 const byKey={};recs.forEach(a=>{byKey[a.studentId+'|'+a.date]=a.status});
 const rows=(studentsByClass[cls]||[]).map(st=>{const c={H:0,S:0,I:0,A:0};eff.forEach(d=>{const s=byKey[st.id+'|'+d];c[c[s]!==undefined?s:'A']++});const t=eff.length;return {nama:st.nama,cls,H:c.H,S:c.S,I:c.I,A:c.A,pct:t?c.H/t:0}});
 return {cls,eff,rows};
}
function dayCounts(date){
 const o={H:0,S:0,I:0,A:0,total:0,slots:0};
 Object.entries(studentsByClass).forEach(([c,list])=>{
  o.total+=list.length;const recs=attendance.filter(a=>a.date===date&&a.className===c);if(!recs.length)return;
  recs.forEach(r=>{if(o[r.status]!==undefined)o[r.status]++});
  o.A+=Math.max(list.length-recs.length,0);o.slots+=list.length;
 });
 return o;
}
function renderDashboard(){
 const date=$('dashboardDate').value||todayISO(),k=dayCounts(date);
 const present=k.H,a=k.A,s=k.S,i=k.I,total=k.total,slots=k.slots;
 $('statTotal').textContent=total;$('statPresent').textContent=present;$('statA').textContent=a;$('statSI').textContent=s+i;
 $('legendPresent').textContent=present;$('legendA').textContent=a;$('legendS').textContent=s;$('legendI').textContent=i;
 const pct=slots?Math.round(present/slots*100):0;$('attendancePercent').textContent=pct+'%';
 const deg=slots?present/slots*360:0,red=slots?a/slots*360:0,amber=slots?s/slots*360:0,blue=slots?i/slots*360:0;
 $('attendanceDonut').style.background=`conic-gradient(#39bd91 0deg ${deg}deg,#e87979 ${deg}deg ${deg+red}deg,#e7ae56 ${deg+red}deg ${deg+red+amber}deg,#6c9fe8 ${deg+red+amber}deg ${deg+red+amber+blue}deg,#e9edf5 ${deg+red+amber+blue}deg 360deg)`;
 const recent=[...attendance].sort((x,y)=>(y.createdAt||'').localeCompare(x.createdAt||'')).slice(0,7);
 $('recentRows').innerHTML=recent.length?recent.map(r=>`<tr><td><b>${escapeHtml(r.studentName)}</b></td><td>${escapeHtml(r.className)}</td><td>${r.date}</td><td>${statusPill(r.status)}</td><td>${r.source==='face-recognition'?'Wajah':(r.source==='camera'?'Kamera':'Manual')}</td></tr>`).join(''):'<tr><td colspan="5" class="empty">Belum ada aktivitas absensi.</td></tr>';
}
function renderReports(){
 const type=$('reportType').value||'month',date=$('reportDate').value||todayISO(),scope=$('reportClass').value||'ALL';
 const [start,end]=periodRange(type,date);
 const label=type==='day'?date:type==='week'?`${start} s/d ${end}`:type==='month'?date.slice(0,7):date.slice(0,4);
 const parts=(scope==='ALL'?Object.keys(studentsByClass):[scope]).map(c=>classRecap(c,start,end));
 const rows=[];parts.filter(p=>p.eff.length).forEach(p=>p.rows.forEach(r=>rows.push(r)));
 const t={H:0,S:0,I:0,A:0};rows.forEach(r=>{t.H+=r.H;t.S+=r.S;t.I+=r.I;t.A+=r.A});
 const slots=t.H+t.S+t.I+t.A,fmt=p=>(p*100).toFixed(1)+'%';
 const eff=parts.filter(p=>p.eff.length).map(p=>`${p.cls}: ${p.eff.length} hari`);
 $('reportInfo').textContent=eff.length?`Periode ${label}. Hari efektif — ${eff.join(', ')}. Santri yang belum tercatat pada hari efektif dihitung Alfa (sama dengan rekap Google Sheets).`:`Periode ${label}. Belum ada catatan absensi pada periode ini.`;
 $('reportRows').innerHTML=rows.length&&slots?rows.map((x,n)=>`<tr><td>${n+1}</td><td><b>${escapeHtml(x.nama)}</b></td><td>${x.cls}</td><td>${x.H}</td><td>${x.S}</td><td>${x.I}</td><td>${x.A}</td><td><b>${fmt(x.pct)}</b></td></tr>`).join('')+`<tr><td></td><td><b>TOTAL</b></td><td>${scope==='ALL'?'Semua':scope}</td><td><b>${t.H}</b></td><td><b>${t.S}</b></td><td><b>${t.I}</b></td><td><b>${t.A}</b></td><td><b>${fmt(slots?t.H/slots:0)}</b></td></tr>`:'<tr><td colspan="8" class="empty">Belum ada data absensi pada periode ini.</td></tr>';
 lastReport={headers:['Nama Santri','Kelas','Hadir','Sakit','Izin','Alfa','% Hadir'],rows:slots?rows.map(r=>[r.nama,r.cls,r.H,r.S,r.I,r.A,fmt(r.pct)]):[]};
}
function renderRoll(){
 const cls=$('rollClass').value,date=$('rollDate').value||todayISO(),list=studentsByClass[cls]||[];
 const map={};attendance.filter(a=>a.className===cls&&a.date===date).forEach(a=>{map[a.studentId]=a.status});
 const c={H:0,S:0,I:0,A:0,N:0};
 $('rollRows').innerHTML=list.map((st,i)=>{const cur=map[st.id];if(cur&&c[cur]!==undefined)c[cur]++;else c.N++;
  return `<tr><td>${i+1}</td><td><b>${escapeHtml(st.nama)}</b></td><td class="roll-actions">${['H','S','I','A'].map(s=>`<button class="roll-btn roll-${s.toLowerCase()}${cur===s?' active':''}" data-i="${i}" data-s="${s}">${statusLabel(s)}</button>`).join('')}</td></tr>`}).join('')||'<tr><td colspan="3" class="empty">Daftar santri kelas ini kosong. Impor Excel di menu Data Santri.</td></tr>';
 $('rollSummary').textContent=`Hadir ${c.H} • Sakit ${c.S} • Izin ${c.I} • Alfa ${c.A} • Belum tercatat ${c.N} (dihitung Alfa di rekap bila hari itu ada absensi).`;
}
function rollClick(e){
 const b=e.target.closest('.roll-btn');if(!b)return;
 const cls=$('rollClass').value,date=$('rollDate').value||todayISO(),st=(studentsByClass[cls]||[])[Number(b.dataset.i)];if(!st)return;
 setStatus(st,cls,date,b.dataset.s,'manual-kelas');saveAttendance();renderAll();queueGoogleSync();
}
function rollAllPresent(){
 const cls=$('rollClass').value,date=$('rollDate').value||todayISO(),list=studentsByClass[cls]||[];
 const done=new Set(attendance.filter(a=>a.className===cls&&a.date===date).map(a=>a.studentId));let n=0;
 list.forEach(st=>{if(!done.has(st.id)){setStatus(st,cls,date,'H','manual-kelas');n++}});
 saveAttendance();renderAll();queueGoogleSync();toast(n?`${n} santri ditandai Hadir.`:'Semua santri sudah punya status.');
}
function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function fillCameraStudents(){const cls=$('cameraClass').value;const list=studentsByClass[cls]||[];$('cameraStudent').innerHTML=list.map((s,i)=>`<option value="${i}">${escapeHtml(s.nama)} (${escapeHtml(s.id)})</option>`).join('')}
function addAttendance(){
 const cls=$('cameraClass').value, idx=Number($('cameraStudent').value), student=(studentsByClass[cls]||[])[idx], date=$('attendanceDate').value,status=$('cameraStatus').value;
 if(!student||!date){toast('Pilih santri dan tanggal terlebih dahulu.');return}
 attendance=attendance.filter(a=>!(a.studentId===student.id&&a.className===cls&&a.date===date));
 attendance.push({id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),studentId:student.id,studentName:student.nama,className:cls,date,status,source:cameraStream?'camera':'manual',photo:capturedPhoto||'',synced:false,createdAt:new Date().toISOString()});
 saveAttendance();renderAll();queueGoogleSync();toast(`Absensi ${student.nama} berhasil disimpan.`);
 $('cameraMessage').textContent=`Tersimpan: ${student.nama} — ${statusLabel(status)} (${date}).`;
}
async function startCamera(){
 if(!navigator.mediaDevices?.getUserMedia){$('cameraMessage').textContent='Browser tidak mendukung akses kamera. Gunakan browser modern melalui HTTPS.';return}
 try{
   cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:480}},audio:false});
   $('cameraVideo').srcObject=cameraStream;await $('cameraVideo').play();
   $('cameraVideo').style.display='block';$('cameraEmpty').hidden=true;$('startCamera').disabled=true;$('stopCamera').disabled=false;
   $('cameraState').textContent='Kamera aktif';$('cameraState').className='pill';
   await loadFaceModels();
   $('cameraMessage').textContent='Kamera dan model AI siap. Daftarkan wajah santri, lalu mulai absensi otomatis.';
   $('startRecognition').disabled=false;updateFaceCount();
 }catch(e){$('cameraMessage').textContent='Kamera/model AI gagal diaktifkan: '+e.message;if(cameraStream){cameraStream.getTracks().forEach(t=>t.stop());cameraStream=null}}
}
function stopCamera(){
 stopRecognition();
 if(cameraStream)cameraStream.getTracks().forEach(t=>t.stop());cameraStream=null;
 $('cameraVideo').srcObject=null;$('cameraVideo').style.display='none';$('cameraEmpty').hidden=false;$('startCamera').disabled=false;$('startRecognition').disabled=true;$('stopCamera').disabled=true;
 $('cameraState').textContent='Kamera nonaktif';$('cameraState').className='pill warning';$('faceStatus').textContent='AI belum aktif';updateFaceCount();
}
function capturePhoto(){
 const video=$('cameraVideo'),canvas=$('photoCanvas');if(!video.videoWidth)return;
 canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.getContext('2d').drawImage(video,0,0);
 capturedPhoto=canvas.toDataURL('image/jpeg',.72);$('photoPreview').innerHTML=`<img alt="Foto bukti absensi" src="${capturedPhoto}">`;$('cameraMessage').textContent='Foto bukti diambil. Foto akan disimpan pada perangkat ini bersama catatan absensi.';
}

function loadFaceTemplates(){try{return JSON.parse(localStorage.getItem(FACE_KEY)||'{}')}catch{return {}}}
function saveFaceTemplates(data){localStorage.setItem(FACE_KEY,JSON.stringify(data));updateFaceCount()}
function faceKey(student,cls){return `${cls}::${student.id}`}
function updateFaceCount(){
 const count=Object.keys(loadFaceTemplates()).length;
 $('enrolledCount').textContent=`${count} wajah terdaftar`;
 const cls=$('cameraClass').value, idx=Number($('cameraStudent').value), student=(studentsByClass[cls]||[])[idx];
 const template=student?loadFaceTemplates()[faceKey(student,cls)]:null;
 $('enrollStatus').textContent=template?'Wajah santri ini sudah terdaftar di perangkat ini.':'Belum ada template wajah untuk santri terpilih.';
 $('enrollFace').disabled=!cameraStream || !student || !faceModelsReady;
}
async function loadFaceModels(){
 if(faceModelsReady)return;
 if(!window.faceapi)throw new Error('Pustaka pengenalan wajah gagal dimuat. Periksa koneksi internet lalu muat ulang halaman.');
 $('cameraMessage').textContent='Memuat model AI pengenalan wajah... (perlu koneksi internet pertama kali)';
 await Promise.all([
   faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),
   faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_URL),
   faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL)
 ]);
 faceModelsReady=true;
 $('faceStatus').textContent='Model AI siap';
 updateFaceCount();
}
async function getFaceDescriptor(){
 const video=$('cameraVideo');
 const result=await faceapi.detectSingleFace(video,new faceapi.TinyFaceDetectorOptions({inputSize:320,scoreThreshold:.55})).withFaceLandmarks().withFaceDescriptor();
 if(!result)throw new Error('Wajah belum terdeteksi. Hadapkan wajah ke kamera dengan pencahayaan cukup.');
 return Array.from(result.descriptor);
}
function averageDescriptors(samples){
 return samples[0].map((_,i)=>samples.reduce((sum,row)=>sum+row[i],0)/samples.length);
}
async function enrollSelectedFace(){
 const cls=$('cameraClass').value, idx=Number($('cameraStudent').value), student=(studentsByClass[cls]||[])[idx];
 if(!student)return;
 if(!$('faceConsent').checked){toast('Centang persetujuan yang diperlukan sebelum mendaftarkan wajah.');return}
 if(!cameraStream||!faceModelsReady){toast('Aktifkan kamera dan tunggu model AI siap.');return}
 const btn=$('enrollFace');btn.disabled=true;
 try{
   const samples=[];
   for(let i=0;i<3;i++){
     $('enrollStatus').textContent=`Mengambil sampel wajah ${i+1} dari 3...`;
     await new Promise(resolve=>setTimeout(resolve,700));
     samples.push(await getFaceDescriptor());
   }
   const templates=loadFaceTemplates();
   templates[faceKey(student,cls)]={studentId:student.id,studentName:student.nama,className:cls,descriptor:averageDescriptors(samples),createdAt:new Date().toISOString()};
   saveFaceTemplates(templates);
   $('enrollStatus').textContent=`Wajah ${student.nama} berhasil didaftarkan.`;
   $('faceConsent').checked=false;
   toast(`Template wajah ${student.nama} disimpan di perangkat ini.`);
 }catch(e){$('enrollStatus').textContent=e.message}
 finally{updateFaceCount()}
}
function euclideanDistance(a,b){return Math.sqrt(a.reduce((sum,v,i)=>sum+(v-b[i])**2,0))}
function addRecognizedAttendance(template){
 const date=$('attendanceDate').value||todayISO();
 const already=attendance.some(a=>a.studentId===template.studentId&&a.className===template.className&&a.date===date);
 if(already)return false;
 const record={id:crypto.randomUUID?crypto.randomUUID():String(Date.now()),studentId:template.studentId,studentName:template.studentName,className:template.className,date,status:'H',source:'face-recognition',photo:'',synced:false,createdAt:new Date().toISOString()};
 attendance.push(record);saveAttendance();renderAll();queueGoogleSync();
 return true;
}
function logRecognition(message,kind=''){const log=$('recognitionLog');const item=document.createElement('div');item.className=`recognition-entry ${kind}`;item.textContent=`${new Date().toLocaleTimeString('id-ID')} — ${message}`;log.prepend(item);while(log.children.length>8)log.lastChild.remove()}
async function recognizeFrame(){
 if(recognitionBusy||!cameraStream||!faceModelsReady)return;
 recognitionBusy=true;
 try{
   const result=await faceapi.detectSingleFace($('cameraVideo'),new faceapi.TinyFaceDetectorOptions({inputSize:320,scoreThreshold:.55})).withFaceLandmarks().withFaceDescriptor();
   if(!result){$('faceStatus').textContent='Mencari wajah...';return}
   const templates=Object.values(loadFaceTemplates());
   if(!templates.length){$('faceStatus').textContent='Belum ada wajah terdaftar. Daftarkan santri terlebih dahulu.';return}
   const descriptor=Array.from(result.descriptor);
   const matches=templates.map(t=>({...t,distance:euclideanDistance(descriptor,t.descriptor)})).sort((a,b)=>a.distance-b.distance);
   const best=matches[0];
   if(best && best.distance < .48){
     $('faceStatus').textContent=`Dikenali: ${best.studentName} • ${best.className} • kecocokan ${(100-best.distance*100).toFixed(1)}%`;
     const key=faceKey({id:best.studentId},best.className), now=Date.now();
     if(!lastRecognitionAt[key]||now-lastRecognitionAt[key]>15000){
       lastRecognitionAt[key]=now;
       if(addRecognizedAttendance(best)){
         logRecognition(`HADIR otomatis: ${best.studentName} (${best.className})`,'success');
         toast(`${best.studentName} dikenali. Absensi HADIR tercatat.`);
       }else{
         logRecognition(`${best.studentName} sudah tercatat hadir hari ini.`,'muted');
       }
     }
   }else{$('faceStatus').textContent='Wajah terdeteksi, tetapi belum cocok dengan data terdaftar.'}
 }catch(e){$('faceStatus').textContent=`Pengenalan gagal: ${e.message}`}
 finally{recognitionBusy=false}
}
function startRecognition(){
 if(!cameraStream||!faceModelsReady){toast('Aktifkan kamera dan tunggu AI siap.');return}
 if(!Object.keys(loadFaceTemplates()).length){toast('Daftarkan wajah santri terlebih dahulu.');return}
 if(recognitionTimer)clearInterval(recognitionTimer);
 $('faceStatus').textContent='Pemindaian aktif — arahkan wajah ke kamera';
 $('startRecognition').textContent='Pemindaian aktif';
 recognitionTimer=setInterval(recognizeFrame,1200);
}
function stopRecognition(){
 if(recognitionTimer)clearInterval(recognitionTimer);
 recognitionTimer=null;
 if($('startRecognition'))$('startRecognition').textContent='Mulai absensi otomatis';
}
function deleteSelectedFace(){
 const cls=$('cameraClass').value,idx=Number($('cameraStudent').value),student=(studentsByClass[cls]||[])[idx];
 if(!student)return;
 const templates=loadFaceTemplates();delete templates[faceKey(student,cls)];saveFaceTemplates(templates);toast('Template wajah santri terpilih dihapus.');
}
function clearAllFaces(){
 if(!confirm('Hapus semua template wajah dari browser/perangkat ini?'))return;
 localStorage.removeItem(FACE_KEY);updateFaceCount();toast('Semua template wajah dihapus dari perangkat ini.');
}

function exportExcel(){
 if(!window.XLSX){toast('Pustaka Excel belum termuat. Periksa koneksi internet.');return}
 const rows=[['Tanggal','ID Santri','Nama Santri','Kelas','Status','Sumber'],...attendance.map(a=>[a.date,a.studentId,a.studentName,a.className,statusLabel(a.status),a.source])];
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'ABSENSI');if(lastReport.rows.length)XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([lastReport.headers,...lastReport.rows]),'REKAP');
 const roster=[['ID','Nama','Alamat','Kelas'],...allStudents().map(s=>[s.id,s.nama,s.alamat,s.cls])];XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(roster),'DATA_SANTRI');
 XLSX.writeFile(wb,'Taji_Attend_Rekap.xlsx');
}
function importExcel(file){
 if(!file||!window.XLSX){toast('File tidak dapat dibaca.');return}
 const reader=new FileReader();reader.onload=e=>{try{const wb=XLSX.read(e.target.result,{type:'array'});let changed=0;
 ['5A1','5A2','6A1','6A2'].forEach(cls=>{const ws=wb.Sheets[cls];if(!ws)return;const rows=XLSX.utils.sheet_to_json(ws,{header:1});const header=rows.findIndex(r=>r?.some(c=>String(c).trim().toUpperCase()==='NAMA'));if(header<0)return;
 const parsed=[];for(let r=header+1;r<rows.length;r++){const row=rows[r];if(!row||!row[2])continue;parsed.push({id:String(row[1]||`${cls}-${String(parsed.length+1).padStart(3,'0')}`),nama:String(row[2]),alamat:String(row[3]||'-'),din:cls,days:{}})}if(parsed.length){studentsByClass[cls]=parsed;changed++}});
 if(changed){localStorage.setItem(STORAGE_KEY,JSON.stringify(studentsByClass));refreshAll();syncRoster(true,true);toast('Data santri berhasil diimpor.')}else toast('Sheet kelas tidak ditemukan atau format tidak sesuai.');
 }catch(err){toast('Gagal membaca file Excel.')}};reader.readAsArrayBuffer(file)
}
function refreshAll(){fillCameraStudents();renderAll()}
function loadGoogleConfig(){try{return JSON.parse(localStorage.getItem(GOOGLE_KEY)||'{}')}catch{return {}}}
function saveGoogleConfig(){const config={url:$('googleUrl').value.trim(),token:$('googleToken').value.trim()};localStorage.setItem(GOOGLE_KEY,JSON.stringify(config));localStorage.removeItem('taji_roster_hash');updateGoogleStatus();toast('Konfigurasi Google disimpan di browser ini.')}
function updateGoogleStatus(){const c=loadGoogleConfig(),ok=!!(c.url&&c.token);$('syncLabel').textContent=ok?'Google dikonfigurasi':'Mode lokal';$('syncDescription').textContent=ok?'Siap diuji / sinkronisasi':'Belum terhubung ke Google';$('syncDot').style.background=ok?'#39bd91':'#e5ae59';$('appsScriptStatus').textContent=ok?'URL tersimpan':'URL belum diatur';$('googleState').textContent=ok?'Konfigurasi tersedia':'Belum terhubung';$('googleUrl').value=c.url||'';$('googleToken').value=c.token||''}
async function googleRequest(action,payload={}){
 const c=loadGoogleConfig();if(!c.url||!c.token)throw new Error('Isi URL Web App dan kunci API terlebih dahulu.');
 const response=await fetch(c.url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action,token:c.token,...payload})});
 const result=await response.json();if(!result.ok)throw new Error(result.error||'Permintaan gagal');return result;
}
async function testGoogle(){const msg=$('googleMessage');msg.textContent='Menguji koneksi...';try{const r=await googleRequest('ping');msg.textContent='Terhubung ke Google Apps Script. '+(r.message||'API siap.');$('googleState').textContent='Terhubung';syncRoster(true);}catch(e){msg.textContent='Koneksi gagal: '+e.message}}
async function syncGoogle(silent=false){
 if(syncInProgress)return;
 syncRoster(true);
 const pending=attendance.filter(a=>!a.synced);
 if(!pending.length){if(!silent)$('googleMessage').textContent='Semua catatan sudah tersinkron.';return}
 if(!navigator.onLine){if(!silent)$('googleMessage').textContent='Offline. Catatan disimpan sementara dan akan dikirim saat internet kembali.';return}
 syncInProgress=true;
 if(!silent)$('googleMessage').textContent=`Mengirim ${pending.length} catatan...`;
 try{
   const r=await googleRequest('syncAttendance',{records:pending.slice(0,500).map(({photo,...a})=>a)});
   const ids=new Set(pending.slice(0,500).map(a=>a.id));
   attendance=attendance.map(a=>ids.has(a.id)?{...a,synced:true}:a);saveAttendance();
   const remaining=attendance.some(a=>!a.synced);
   $('googleMessage').textContent=`Berhasil mengirim ${r.saved??0} catatan ke Google Sheets.${remaining?' Masih ada catatan lain dalam antrean.':''}`;
   if(!silent)toast('Sinkronisasi Google Sheets selesai.');
   if(remaining)queueGoogleSync();
 }catch(e){
   $('googleMessage').textContent='Belum tersinkron: '+e.message+'. Data tetap tersimpan di perangkat dan akan dicoba lagi saat koneksi tersedia.';
 }finally{syncInProgress=false}
}
function rosterHash(s){const t=JSON.stringify(s);let h=0;for(let i=0;i<t.length;i++)h=(h*31+t.charCodeAt(i))|0;return h+':'+t.length}
async function syncRoster(silent=false,force=false){
 const c=loadGoogleConfig();if(!c.url||!c.token||!navigator.onLine){if(!silent)$('googleMessage').textContent='Isi URL dan kunci API, serta pastikan online.';return}
 const students=allStudents().map(s=>({id:s.id,nama:s.nama,alamat:s.alamat,cls:s.cls}));
 if(!students.length){if(!silent)$('googleMessage').textContent='Daftar santri kosong. Impor Excel dulu di menu Data Santri.';return}
 const hash=rosterHash(students);
 if(!force&&localStorage.getItem('taji_roster_hash')===hash)return;
 try{const r=await googleRequest('syncRoster',{students});localStorage.setItem('taji_roster_hash',hash);if(!silent)$('googleMessage').textContent=`Daftar santri terkirim: ${r.saved} santri. Tab DATA_SANTRI dan semua rekap diperbarui.`}
 catch(e){if(!silent)$('googleMessage').textContent='Daftar santri belum terkirim: '+e.message}
}
async function resyncAll(){
 if(!attendance.length){$('googleMessage').textContent='Belum ada catatan absensi di perangkat ini.';return}
 attendance=attendance.map(a=>({...a,synced:false}));saveAttendance();
 await syncRoster(true,true);await syncGoogle();
}
function setupPWA(){
 if('serviceWorker'in navigator){navigator.serviceWorker.register('./sw.js').then(()=>$('pwaStatus').textContent='Aktif').catch(()=>$('pwaStatus').textContent='Gagal mendaftar')}
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;$('installBtn').hidden=false});
 const install=async()=>{if(!deferredInstall){toast('Gunakan menu browser “Install app” atau “Tambahkan ke layar utama”.');return}deferredInstall.prompt();await deferredInstall.userChoice;deferredInstall=null;$('installBtn').hidden=true};
 $('installBtn').addEventListener('click',install);$('installSettings').addEventListener('click',install);
}
async function init(){
 try{const response=await fetch('./data/students.json');studentsByClass=await response.json()}catch(e){studentsByClass={}} try{const saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||'{}');if(Object.values(saved).some(l=>Array.isArray(l)&&l.length))studentsByClass=saved}catch(e){}
 if(!Object.keys(studentsByClass).length){toast('Data santri belum berhasil dimuat.')}
 $('todayLabel').textContent=new Date().toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short',year:'numeric'});
 $('bannerDate').textContent=new Date().toLocaleDateString('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
 $('dashboardDate').value=todayISO();$('attendanceDate').value=todayISO();$('reportDate').value=todayISO();$('rollDate').value=todayISO();
 document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.view)));
 document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.go)));
 $('mobileMenu').addEventListener('click',()=>$('sidebar').classList.toggle('open'));
 $('dashboardDate').addEventListener('change',renderDashboard);$('studentSearch').addEventListener('input',renderStudents);['reportDate','reportType','reportClass'].forEach(i=>$(i).addEventListener('change',renderReports));['rollClass','rollDate'].forEach(i=>$(i).addEventListener('change',renderRoll));$('rollRows').addEventListener('click',rollClick);$('rollAllPresent').addEventListener('click',rollAllPresent);
 document.querySelectorAll('[data-class]').forEach(b=>b.addEventListener('click',()=>{activeClass=b.dataset.class;document.querySelectorAll('[data-class]').forEach(x=>x.classList.toggle('active',x===b));renderStudents()}));
 $('cameraClass').addEventListener('change',()=>{fillCameraStudents();updateFaceCount()});
 $('cameraStudent').addEventListener('change',updateFaceCount);
 $('startCamera').addEventListener('click',startCamera);$('stopCamera').addEventListener('click',stopCamera);
 $('startRecognition').addEventListener('click',startRecognition);
 $('enrollFace').addEventListener('click',enrollSelectedFace);
 $('deleteFace').addEventListener('click',deleteSelectedFace);
 $('clearFaces').addEventListener('click',clearAllFaces);
 $('saveAttendance').addEventListener('click',addAttendance);
 $('exportButton').addEventListener('click',exportExcel);$('printButton').addEventListener('click',()=>window.print());$('importButton').addEventListener('click',()=>$('importFile').click());$('importFile').addEventListener('change',e=>{importExcel(e.target.files[0]);e.target.value=''});
 $('saveGoogleConfig').addEventListener('click',saveGoogleConfig);$('testGoogle').addEventListener('click',testGoogle);$('syncGoogle').addEventListener('click',()=>syncGoogle());$('syncRosterBtn').addEventListener('click',()=>syncRoster(false,true));$('resyncAllBtn').addEventListener('click',resyncAll);
 refreshAll();updateGoogleStatus();setupPWA();
 window.addEventListener('online',()=>syncGoogle(true));
 window.addEventListener('offline',()=>{$('googleMessage').textContent='Offline — catatan absensi akan disinkronkan saat internet kembali.'});
 // Retry any unsent attendance after the app starts; manual sync remains available.
 setTimeout(()=>syncGoogle(true),1800);
 setInterval(()=>{if(navigator.onLine&&attendance.some(a=>!a.synced))syncGoogle(true)},60000);
}
document.addEventListener('DOMContentLoaded',init);
