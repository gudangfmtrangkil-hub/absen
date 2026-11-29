# TAJI ATTEND — Sistem Absensi Santri

Aplikasi absensi web responsif bergaya iOS Glassmorphism, siap dipublikasikan ke GitHub Pages dan dipasang sebagai PWA.

## Isi proyek

- `index.html` — struktur halaman aplikasi.
- `styles.css` — desain responsif dan glassmorphism.
- `app.js` — logika dashboard, kamera, pencatatan, rekap, impor/ekspor Excel, dan sinkronisasi.
- `data/students.json` — data awal 101 santri kelas 5A1, 5A2, 6A1, 6A2 dari file sumber.
- `manifest.webmanifest` — metadata PWA.
- `sw.js` — service worker dan cache shell offline.
- `assets/icon.svg` — ikon aplikasi.
- `Code.gs` — backend Google Apps Script untuk sinkronisasi Google Sheets.
- `config.js` — konfigurasi awal opsional.

## Jalankan lokal

PWA dan kamera membutuhkan origin aman. Jalankan server lokal, jangan membuka `index.html` langsung dari `file://`.

```bash
python -m http.server 8000
```

Buka `http://localhost:8000`.

## Publikasikan ke GitHub Pages

1. Buat repository baru di GitHub, misalnya `taji-attend`.
2. Unggah seluruh isi folder proyek ini (bukan hanya file HTML).
3. Buka **Settings → Pages**.
4. Pada **Build and deployment**, pilih **Deploy from a branch**.
5. Pilih branch `main`, folder `/ (root)`, lalu **Save**.
6. Tunggu proses selesai. Aplikasi tersedia di alamat GitHub Pages repository tersebut.

GitHub Pages menggunakan HTTPS sehingga fitur kamera dan instalasi PWA dapat digunakan.

## Aktifkan Google Sheets

1. Buat Google Spreadsheet baru.
2. Buka **Extensions → Apps Script**.
3. Salin isi `Code.gs` ke editor Apps Script dan simpan.
4. Buka **Project Settings → Script Properties**, tambahkan:
   - `SPREADSHEET_ID` = ID spreadsheet (bagian antara `/d/` dan `/edit` pada URL).
   - `API_TOKEN` = token acak panjang yang kamu buat sendiri.
5. Jalankan `setupSheets()` satu kali dari editor dan setujui izin.
6. Klik **Deploy → New deployment → Web app**.
7. Pilih **Execute as: Me**. Atur akses sesuai kebutuhan deployment. Jika memilih akses publik, token API tetap wajib; untuk data santri sensitif, pertimbangkan lapisan autentikasi yang lebih kuat.
8. Salin URL `/exec`.
9. Buka aplikasi → **Ekosistem Google**, tempel URL dan token, simpan, lalu tes koneksi.
10. Tekan **Tes koneksi**. Jika berhasil, aplikasi akan mengirim antrean absensi otomatis setiap kali catatan baru dibuat (termasuk saat wajah dikenali), saat aplikasi dibuka, dan saat internet kembali. Tombol **Sinkronkan antrean** tetap tersedia untuk pengiriman manual.
11. Setelah menerima data, Apps Script memperbarui tab `REKAP_HARIAN` dan `REKAP_BULANAN` secara otomatis.

`Code.gs` menyimpan catatan absensi ke `ABSENSI` (termasuk jam kehadiran), mencegah duplikasi berdasarkan ID catatan, dan membangun ulang tab `REKAP_HARIAN` serta `REKAP_BULANAN` setiap kali data masuk. `DATA_SANTRI` disiapkan sebagai tempat roster; sinkronisasi roster belum dibuat.

## Fitur saat ini

- Dashboard ringkasan kehadiran per tanggal.
- Data santri 4 kelas, pencarian, impor Excel.
- Absensi kamera dengan pengenalan wajah otomatis berbasis face-api.js (TinyFaceDetector + Face Recognition).
- Pendaftaran template wajah per santri dengan 3 sampel kamera.
- Pencocokan wajah langsung; jika cocok, status HADIR otomatis disimpan satu kali per tanggal.
- Template numerik wajah disimpan lokal di browser; tidak mengunggah foto wajah ke Google.
- Rekap bulanan dan ekspor Excel.
- Sinkronisasi otomatis antrean ke Google Sheets saat catatan baru tercipta, saat aplikasi dibuka, dan saat internet pulih; tersedia juga sinkronisasi manual.
- Rekap Google Sheets otomatis pada tab `REKAP_HARIAN` dan `REKAP_BULANAN`.
- PWA: manifest, service worker, instalasi, cache shell dasar.
- Layout desktop, tablet, dan ponsel.

## Batasan yang perlu diketahui

- **Pengenalan wajah otomatis sudah ditambahkan sebagai prototipe browser.** Model AI diunduh dari CDN saat pertama kali mengaktifkan kamera, sehingga koneksi internet diperlukan untuk memuat model. Pengenalan berjalan di perangkat/browser; jika wajah cocok dengan template yang terdaftar, status HADIR otomatis dicatat.
- **Pendaftaran wajah wajib dilakukan satu per satu** dari kamera untuk setiap santri. Pilih nama dan kelas, pastikan persetujuan santri dan wali/orang tua sudah diperoleh, lalu tekan Daftarkan wajah. Sistem mengambil 3 sampel.
- Template numerik wajah tersimpan di localStorage browser/perangkat yang digunakan. Data tersebut termasuk data biometrik sensitif: batasi akses perangkat, jangan gunakan perangkat bersama tanpa perlindungan, dan hapus template jika tidak lagi diperlukan.
- Ambang pencocokan adalah nilai awal prototipe, bukan jaminan akurasi. Uji dengan pencahayaan, kamera, jarak, dan seluruh santri sebelum dipakai operasional. Siapkan verifikasi petugas dan absensi manual; sistem ini belum memiliki anti-spoofing/liveness detection sehingga foto/video dapat berisiko disalahgunakan.
- Data wajah tidak ikut tersinkron ke Google Sheets. Sinkronisasi yang tersedia hanya mengirim catatan absensi.
- Foto bukti tersimpan di browser/perangkat untuk sesi aplikasi; versi ini tidak mengunggah foto ke Google Drive.
- Google Sheets adalah integrasi Google yang aktif melalui Apps Script. Drive, Gmail, Calendar, dan Forms masih berupa rancangan integrasi, belum tersambung.
- Data awal absensi disimpan di `localStorage`. Untuk penggunaan banyak perangkat/admin, perlu autentikasi dan backend database yang lebih lengkap.
- Token yang dimasukkan dari UI browser dapat dilihat oleh pengguna yang memiliki akses ke browser. Untuk produksi dengan banyak pengguna, gunakan backend proxy dan autentikasi pengguna, bukan token admin bersama di frontend.
- Service worker menyimpan shell aplikasi. Data yang disimpan di `localStorage` tetap hanya ada di browser/perangkat tersebut sampai berhasil disinkronkan.

## Cara menggunakan pengenalan wajah

1. Buka aplikasi melalui HTTPS (misalnya GitHub Pages) dan pastikan koneksi internet tersedia untuk mengunduh model AI.
2. Buka menu **Absensi Kamera**, lalu tekan **Aktifkan kamera** dan izinkan browser mengakses kamera.
3. Pilih kelas dan nama santri yang akan didaftarkan.
4. Pastikan persetujuan santri dan wali/orang tua telah diperoleh, lalu centang kotak persetujuan di aplikasi.
5. Tekan **Daftarkan wajah terpilih**. Santri menghadap kamera; aplikasi mengambil tiga sampel dan menyimpan template wajah numerik di browser.
6. Ulangi untuk semua santri. Template hanya ada pada browser/perangkat tempat pendaftaran dilakukan.
7. Tekan **Mulai absensi otomatis**. Ketika wajah terdaftar dikenali, sistem otomatis mencatat status HADIR untuk tanggal yang dipilih. Jika sudah tercatat hari itu, sistem tidak membuat catatan kedua.
8. Gunakan **Hapus wajah santri terpilih** atau **Hapus semua template wajah** untuk menghapus data biometrik lokal.

Catatan: untuk penggunaan lintas komputer/perangkat, diperlukan backend biometrik yang aman dan autentikasi. Jangan menyalin template wajah melalui repo publik atau menyimpan data biometrik di GitHub.

## Privasi

Data nama santri dan data kehadiran merupakan data pribadi. Batasi akses repository dan spreadsheet, jangan publikasikan data nyata ke repository publik, dan tetapkan prosedur akses, koreksi, retensi, serta penghapusan data. Jangan menerapkan biometrik tanpa penilaian dan persetujuan yang memadai.


## Rekap Google Sheets (v2)

Perbarui `Code.gs` di Apps Script dengan versi ini, jalankan `setupSheets()` sekali, lalu **Deploy → Manage deployments → pensil → New version → Deploy**.

Tab yang dibuat otomatis:

- `ABSENSI` — catatan mentah.
- `DATA_SANTRI` — daftar santri; dikirim otomatis dari web (tombol **Kirim daftar santri** untuk manual).
- `REKAP_HARIAN`, `REKAP_MINGGUAN`, `REKAP_BULANAN`, `REKAP_TAHUNAN` — per kelas, plus baris `SEMUA KELAS`.
- `KELAS_5A1`, `KELAS_5A2`, ... — tabel per santri berisi kotak H/S/I/A tiap tanggal, total bulan, dan total tahun. Ubah bulan di sel `B2`, lalu menu **Absensi → Perbarui rekap**.

Aturan hitung: hari efektif = tanggal yang punya minimal satu catatan di kelas itu; santri tanpa catatan pada hari efektif dihitung Alfa; % Hadir = Hadir ÷ (jumlah santri × hari efektif).


## Perubahan terbaru (cek menyeluruh)

- **Absen Kelas** (menu baru): tandai Hadir/Sakit/Izin/Alfa seluruh santri satu kelas dengan satu klik per santri. Hasil absensi wajah ikut tampil di sini.
- **Rekap & Laporan** kini per kelas dengan pilihan Harian / Mingguan / Bulanan / Tahunan, memakai aturan hitung yang sama dengan Google Sheets (santri belum tercatat pada hari efektif = Alfa).
- **Dashboard** dan tabel **Data Santri** memakai aturan hitung yang sama, sehingga angkanya tidak lagi berbeda dengan rekap.
- Impor Excel tanpa kolom ID kini membuat ID otomatis (mis. `5A1-001`), bukan `-` yang membuat catatan santri saling menimpa.
- Service worker kini mengambil versi terbaru lebih dulu (network-first), sehingga unggahan baru tidak tertahan cache lama.
- Penyimpanan perangkat penuh tidak lagi menghentikan proses penyimpanan secara diam-diam.
