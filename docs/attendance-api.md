# Kontrak API: Absensi, Shift, Hari Libur (Fase 3)

Dokumen ini adalah kontrak antara BE dan FE untuk modul absensi. Aturan bisnis yang
diuji ada di `test/businessDate.test.js`, `test/attendance-service.test.js`, dan
`test/attendance-schema.test.js`.

Base path: `/api/v1`. Semua respons memakai envelope
`{ success, message, metadata, data }`; paginasi di `metadata` (`per_page`,
`current_page`, `total_row`, `total_page`).

---

## 1. Ringkasan untuk FE

1. **`attendance_date` tidak pernah dikirim klien.** Check-in dan check-out hanya
   menerima `{ note? }`. Tanggal bisnis dihitung server dari tanggal mulai shift.
2. **Satu karyawan satu baris per tanggal.** Check-in kedua pada tanggal yang sama
   → `409`. Check-out tanpa check-in → `400`. Check-out kedua → `409`.
3. **Periode `CLOSED` read-only.** Semua jalur tulis (check-in, check-out, koreksi
   HR, ubah/cancel cuti) menolak `409`. Satu-satunya jalur koreksi setelah closed
   adalah `attendance_adjustments` yang disetujui.
4. **Status harian tidak disimpan per hari.** Ia diturunkan dari log + shift +
   libur + cuti + adjustment. Yang dibekukan hanya rekap bulanan.
5. **Karyawan biasa tidak punya `attendance.read`.** Layar daftar absensi seluruh
   perusahaan hanya untuk HR/ADMIN.

---

## 2. Permission

| Aksi | Permission | Role |
|---|---|---|
| Lihat log/absensi semua karyawan | `attendance.read` | ADMIN, HR |
| Lihat daftar adjustment semua karyawan | `attendance.read` | ADMIN, HR |
| Lihat daftar adjustment sendiri | `attendance.adjust.request` (otomatis dibatasi ke diri sendiri) | EMPLOYEE, ADMIN, HR |
| Lihat absensi sendiri | `attendance.read_self` | EMPLOYEE |
| Check-in / check-out | `attendance.record_self` | EMPLOYEE |
| Koreksi log HR | `attendance.update` | ADMIN, HR |
| Ekspor rekap | `attendance.export` | ADMIN, HR |
| Minta adjustment | `attendance.adjust.request` | EMPLOYEE, ADMIN, HR |
| Putuskan adjustment | `attendance.adjust.decide` | ADMIN, HR |
| Generate / close periode | `attendance.summary.close` | ADMIN, HR |
| Lihat shift + penugasan | `shift.read` | semua role |
| CRUD shift | `shift.create`, `shift.update`, `shift.delete` | ADMIN, HR |
| Pasang shift ke karyawan | `shift.assign` | ADMIN, HR |
| Lihat hari libur | `holiday.read` | semua role |
| Kelola hari libur | `holiday.manage` | ADMIN, HR |

`EMPLOYEE` **tidak boleh** memegang `attendance.read`, `attendance.update`,
`attendance.adjust.decide`, `attendance.summary.close`, `attendance.export`,
`shift.create/update/delete/assign`, `holiday.manage`.

Alasan `attendance.read` dilarang untuk karyawan biasa sama seperti
`employee.read` di Fase 2: endpoint daftar tidak membatasi baris dan mengembalikan
kehadiran seluruh karyawan. Atasan langsung **belum** bisa melihat timnya lewat
absensi — itu butuh scoping seperti `buildListScope` modul cuti dan belum ada
layar yang memintanya.

Sidebar: item Absensi/Shift/Hari libur digerbangi `attendance.read` (atau
`holiday.read` untuk hari libur). Karyawan biasa hanya melihat menu absensi
pribadi bila FE memang punya layarnya.

---

## 3. Absensi diri

### `POST /attendance/check-in` — `attendance.record_self`

Body: `{ note?: string }` (opsional, maks 1000 karakter).

Server menentukan `attendance_date` dari shift yang berlaku hari itu. Shift malam
22:00–06:00 yang di-check-in jam 22:00 milik tanggal hari mulai.

Respons `201` (baru) atau `200` (bila baris hari itu sudah ada tanpa check-in,
misalnya dibuat koreksi HR), body = log dengan `employee` dan `shift`.

| Kondisi | Status |
|---|---|
| Tidak ada shift aktif untuk tanggal itu | `409` `No active shift assigned for this date` |
| Sudah check-in hari itu | `409` `Already checked in for this date` |
| Periode sudah `CLOSED` | `409` |
| User tidak tertaut karyawan | `403` |
| Karyawan tidak ada / tidak aktif | `400` |

### `POST /attendance/check-out` — `attendance.record_self`

Body: `{ note?: string }`.

Check-out **menempel pada log terbuka** yang dicari di tanggal bisnis hari ini dan
kemarin, bukan pada tanggal server hari ini. Karena itu check-out jam 05:00 untuk
shift malam yang mulai kemarin menutup baris kemarin.

| Kondisi | Status |
|---|---|
| Tidak ada check-in terbuka | `400` `No open check-in to close` |
| Periode log itu `CLOSED` | `409` |

### `GET /attendance/my?period=2026-11` — `attendance.read_self`

Tanpa `period` = bulan berjalan. Respons:

```json
{
  "data": {
    "period": "2026-11",
    "summary": { "work_days": 21, "present_days": 19, "late_count": 2, "late_minutes": 35,
                 "early_leave_count": 0, "early_leave_minutes": 0, "absent_days": 1,
                 "leave_days": 1, "outside_days": 0, "overtime_hours": 3.5,
                 "holiday_worked_hours": 0 },
    "days": [{ "date": "2026-11-09", "status": "LATE", "is_work_day": true, "is_holiday": false,
               "shift_id": "…", "check_in_at": "2026-11-09T02:20:00.000Z",
               "check_out_at": "2026-11-09T10:00:00.000Z",
               "late_minutes": 20, "early_leave_minutes": 0,
               "overtime_minutes": 0, "worked_minutes": 470, "holiday_worked_minutes": 0 }],
    "stored_summary": { "…": "baris attendance_summaries bila sudah ada, sonst null" }
  }
}
```

`summary` selalu hasil hitung terbaru; `stored_summary` adalah angka yang sudah
disimpan (dan mungkin `CLOSED`). FE menampilkan `summary`; `stored_summary` hanya
untuk menunjukkan bahwa periode sudah dibekukan.

`check_in_at` dan `check_out_at` adalah waktu asli log hari itu (bukan jam
terjadwal), `null` bila belum ada. Dipakai FE untuk menampilkan jam masuk/pulang
tanpa memanggil endpoint log (yang butuh `attendance.read`).

Status harian: `PRESENT`, `LATE`, `ABSENT`, `LEAVE`, `HOLIDAY`, `HOLIDAY_WORKED`,
`OUTSIDE`, `REST`, `INCOMPLETE`.

---

## 4. Log (HR/ADMIN)

- `GET /attendance/logs` — filter `page`, `per_page` (maks 100), `employee_id`,
  `period` **atau** `start_date`/`end_date`, `status=INCOMPLETE`.
  Baris berisi `employee` (`id`, `employee_code`, `first_name`, `last_name`) dan
  `shift`.
- `GET /attendance/logs/:id/detail` — plus `recorder` (`id`, `email`).
- `PATCH /attendance/logs/:id/correct` — `attendance.update`.
  Body: `{ check_in_at?, check_out_at?, check_in_note?, check_out_note?, reason }`.
  `reason` wajib. Log yang dikoreksi berubah `source` menjadi `HR_CORRECTION` dan
  `recorded_by_user_id` diisi user yang mencatat.

| Kondisi | Status |
|---|---|
| `check_out_at` ≤ `check_in_at` | `400` |
| Periode log itu `CLOSED` | `409` |

`check_out_at: null` secara eksplisit menghapus check-out.

---

## 5. Adjustment

Satu-satunya jalur koreksi yang sah setelah periode `CLOSED`.

- `POST /attendance/adjustments` — `attendance.adjust.request`.
  Body: `{ attendance_date, type, reason, employee_id?, requested_from?, requested_to? }`.
  Tanpa `employee_id` = untuk diri sendiri (butuh tautan karyawan).
  Dengan `employee_id` orang lain = wajib `attendance.adjust.decide`.
  Tipe `OVERTIME` wajib `requested_from` + `requested_to`, dan `requested_to` harus
  setelah `requested_from`.
- `GET /attendance/adjustments` — filter `status`, `employee_id`, `period`, paginasi.
  Pemegang `attendance.read` melihat semua. Pemegang `attendance.adjust.request`
  tanpa `attendance.read` hanya melihat **miliknya sendiri**; parameter
  `employee_id` diabaikan untuk mereka, dan `403` bila user tidak tertaut
  karyawan.
- `PATCH /attendance/adjustments/:id/decision` — `attendance.adjust.decide`.
  Body: `{ status: 'APPROVED'|'REJECTED', decision_note? }`.

| Kondisi | Status |
|---|---|
| Sudah diputuskan | `409` `Adjustment already decided` |
| Peminta memutuskan miliknya sendiri | `403` `Cannot decide your own adjustment` |
| Tidak ditemukan | `404` |

Bila `APPROVED` dan periode sudah `CLOSED`, rekap periode itu dihitung ulang dan
**tetap `CLOSED`** (nilainya berubah, status tidak). Perubahan tercatat di audit
log dengan `summary_recomputed: true`.

---

## 6. Rekap dan periode

- `GET /attendance/summaries?period=2026-11` — filter `period`, `employee_id`, `status`.
- `GET /attendance/summaries/:id/detail` — mengembalikan `{ summary, calculated, days }`;
  `calculated` adalah hitungan terbaru, `summary` yang tersimpan. Bedanya bukan nol
  bila ada log/adjustment baru setelah close.
- `POST /attendance/summaries/generate` — `attendance.summary.close`.
  Body: `{ period, employee_id? }`. Semua karyawan aktif tanpa `employee_id`.
  Respons `{ period, generated, skipped: [{ employee_id, reason: 'PERIOD_CLOSED' }] }`.
  Periode `CLOSED` tidak pernah ditimpa.
- `PATCH /attendance/summaries/:id/close` — body `{ note? }`.
  Menghitung ulang sekali lalu membekukan. `409` bila sudah `CLOSED`.

Setelah `CLOSED`: `PATCH /logs/:id/correct`, check-in/check-out pada tanggal periode
itu, dan `cancel` cuti yang mencakup periode itu semuanya `409`.

Job `attendance-day-close` jalan harian jam 07:00 WIB dan hanya menyentuh periode
`OPEN`. FE tidak perlu memanggil generate.

---

## 7. Laporan

- `GET /attendance/reports/late?period=2026-11` — `attendance.read`.
  On-demand, tanpa precompute. Respons:

  ```json
  { "data": { "period": "2026-11", "count": 3,
    "rows": [{ "employee_id": "…", "employee_code": "EMP22", "name": "John Doe",
               "late_count": 2, "late_minutes": 35,
               "late_dates": [{ "date": "2026-11-09", "late_minutes": 20 }] }] } }
  ```

  Urut menurun menurut `late_minutes`.
- `GET /attendance/reports/summary-export?period=2026-11` — `attendance.export`.
  Mengembalikan **CSV** (`text/csv; charset=utf-8`, `Content-Disposition: attachment`,
  filename `attendance-2026-11.csv`), bukan envelope JSON. FE mengunduhnya lewat
  tautan/blob, tidak melewati parser envelope.

---

## 8. Shift

- `GET /attendance/shifts` — filter `status`, `branch_id`, paginasi.
- `POST /attendance/shifts/create` — body `{ name, code, start_time, end_time, branch_id?, grace_minutes?, crosses_midnight?, work_days?, status? }`.
- `PUT /attendance/shifts/:id/update` — parsial, minimal satu field.
- `DELETE /attendance/shifts/:id/delete` — `409` bila dipakai penugasan atau log.
- `GET /attendance/employee-shifts` — filter `employee_id`.
- `POST /attendance/employee-shifts/assign` — body `{ employee_id, shift_id, effective_from, effective_to? }`.
  `409` bila ada penugasan lain yang tumpang tindih.

Aturan:
- `start_time` ≠ `end_time`. Shift 24 jam tidak didukung → `400`.
- `crosses_midnight` dihitung otomatis bila tidak dikirim (`end_time <= start_time`).
  FE boleh mengirim, tapi tidak wajib.
- `work_days` = nomor hari ISO, 1 = Senin … 7 = Minggu. Minimum satu, maksimum tujuh.
- Penugasan bersifat effective-dated. Mengubah shift hari ini **tidak** mengubah
  rekap bulan lalu — itu sebabnya FE menampilkan `effective_from`/`effective_to`,
  bukan hanya nama shift.

---

## 9. Hari libur

- `GET /api/v1/holidays?year=2026` — filter `year`, `type`, `status`, `branch_id`.
  Dengan `branch_id`, hasilnya = libur global **plus** libur cabang itu.
- `GET /api/v1/holidays/:id/detail`
- `POST /api/v1/holidays/create` — body `{ date, name, type?, branch_id?, status? }`
- `PUT /api/v1/holidays/:id/update`
- `DELETE /api/v1/holidays/:id/delete`

Tipe: `NASIONAL`, `CUTI_BERSAMA`, `KEAGAMAAN`, `LOKAL_PER_CABANG`.

| Kondisi | Status |
|---|---|
| `LOKAL_PER_CABANG` tanpa `branch_id` | `400` |
| Tipe bukan `LOKAL_PER_CABANG` tapi `branch_id` diisi | `400` |
| Tanggal + cabang sudah punya libur | `409` |
| Cabang tidak aktif | `400` |
| Tanggal jatuh di periode yang sudah `CLOSED` | `409` |

Aturan yang harus dipahami FE:
- Hari libur **bukan** hari kerja: ia mengurangi `work_days` rekap dan menghapus
  tuntutan absensi hari itu.
- Kerja pada hari libur → `holiday_worked_hours`, **terpisah** dari `overtime_hours`,
  karena tarifnya berbeda. Jangan dijumlahkan di tampilan.
- `CUTI_BERSAMA` tidak memotong saldo cuti. Cuti yang mencakup hari cuti bersama
  tidak menghitung hari itu sebagai hari kerja, jadi `duration_days` sendiri sudah
  mengecilkannya.
- Libur `LOKAL_PER_CABANG` hanya berlaku untuk cabangnya; karyawan cabang lain
  tetap bekerja hari itu.

---

## 10. Integrasi cuti ↔ absensi

- Cuti `APPROVED` menandai hari cakupannya `LEAVE` di rekap, bukan `ABSENT`.
  Penandaan ini diturunkan saat rekap dihitung — tidak ada baris duplikat.
- Membatalkan cuti yang sudah `APPROVED` melepas tanda `LEAVE`. Bila salah satu
  periode yang tercakup sudah `CLOSED`, `PATCH /leaves/requests/:id/cancel`
  mengembalikan `409` dengan pesan yang menyebut periode dan arahannya memakai
  adjustment. FE menampilkan pesan itu apa adanya.
- `duration_days` cuti kini memakai **shift karyawan + tabel libur**, bukan lagi
  Senin–Jumat polos. Artinya angka yang dilihat FE saat membuat permohonan bisa
  berbeda dari Fase 2 bila karyawan punya shift 6 hari atau ada libur di
  rentangnya.

---

## 11. Checklist FE layar absensi

Implementasi: `ems-fe/app/attendance/page.tsx`, `app/shifts/page.tsx`, `app/holidays/page.tsx`.

- [x] Check-in/check-out hanya mengirim `{ note? }`; tidak ada `attendance_date` dari klien. — FE mengirim `{}`.
- [ ] Tombol check-out mati bila tidak ada check-in terbuka; `400` server tetap ditampilkan. — tombol sengaja **tidak** dimatikan: `GET /attendance/my` tidak mengekspos log terbuka, dan shift malam bisa milik bulan lalu. `400` ditampilkan apa adanya.
- [x] `409` check-in ganda dan check-out ganda ditampilkan sebagai pesan, bukan error misterius.
- [x] Status harian memakai 9 nilai; `INCOMPLETE` dan `REST` tidak ditampilkan sebagai absen.
- [x] `holiday_worked_hours` dan `overtime_hours` ditampilkan di kolom terpisah.
- [x] Periode `CLOSED` → semua tombol koreksi disabled dan alasannya dijelaskan (banner + tooltip + tombol Close hilang).
- [x] Export memakai unduhan blob CSV, bukan parser envelope.
- [x] Karyawan tanpa tautan `employee_id` dapat alert `role="alert"`, bukan tombol mati senyap.
- [x] Gerbang tombol memakai `can()` dari salinan permission di `/auth/get-me`;
      perubahan permission di layar Roles baru terasa setelah FE memuat ulang sesi.

Catatan implementasi lain:

- Tab **Logs/Summaries** hanya muncul dengan `attendance.read`. Tab **Adjustments**
  terbuka untuk `attendance.adjust.request`; daftar yang dimuat otomatis dibatasi
  ke adjustment milik user itu (filter karyawan hanya tersedia dengan
  `attendance.read`).
- Penugasan shift belum bisa diakhiri/diubah dari FE karena BE belum punya
  endpoint update/delete `employee-shifts`. Saat ini hanya bisa membuat penugasan
  baru pada rentang yang belum terpakai.


---

## 12. Yang belum ada

- GPS/device: kolom `latitude`, `longitude`, `device_info` dibuat dan tetap `NULL`.
- Kiosk dan aplikasi mobile.
- Atasan melihat absensi timnya (butuh scoping seperti cuti).
- Reset saldo cuti tahunan otomatis.
- Tarif lembur hari libur (angka) — itu komponen payroll Fase 4, diisi HR lewat layar.
