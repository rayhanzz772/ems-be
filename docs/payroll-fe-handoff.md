# Payroll FE handoff — rekening & transfer massal

Dokumen ini untuk tim FE. Backend sudah siap; tidak ada perubahan API lagi untuk fitur ini.

## 1. Endpoint yang dipakai

Semua endpoint di bawah `/api/v1/payroll`, memakai cookie JWT dan envelope `api()` standar.

| Endpoint | Permission | Fungsi |
|---|---|---|
| `GET /runs/:id/items` | `payroll.read` | Breakdown item, sudah termasuk `structure_snapshot` |
| `GET /runs/:id/disbursement` | `payroll.export` | Download CSV transfer massal |
| `PUT /structures/:id/update` | `payroll.structure.manage` | Isi/ubah rekening bank |
| `POST /runs/:id/recalculate` | `payroll.run.create` | Perbarui snapshot setelah rekening diubah |
| `PATCH /runs/:id/reopen` | `payroll.run.reopen` | Buka run yang sudah `FINALIZED`/`PAID` |

## 2. Field rekening

Tersimpan di `salary_structures`, dan ikut ter-snapshot di `payroll_items.structure_snapshot`:

| Field | Contoh | Keterangan |
|---|---|---|
| `bank_name` | `BCA` | Nama bank |
| `bank_account_number` | `1234567890` | Nomor rekening |
| `bank_account_holder` | `John Doe` | Nama pemilik rekening |

`bank_reference` di endpoint `pay` adalah **nomor referensi transaksi transfer**, BUKAN rekening karyawan. Jangan tampilkan sebagai rekening.

## 3. Yang harus dikerjakan FE

### 3.1 Form rekening di halaman Salary Structure

Tambahkan 3 input (`Bank Name`, `Bank Account Number`, `Account Holder`) ke form create/update structure. Field opsional di schema backend, jadi boleh kosong.

Ini prasyarat: tanpa ini HR tidak punya cara mengisi rekening dari UI.

### 3.2 Rekening di breakdown run

Di `GET /runs/:id/items`, tiap row memiliki:

```json
{
  "employee": { "employee_code": "EMP22", "first_name": "John", "last_name": "Doe" },
  "net_pay": "10250000.00",
  "structure_snapshot": {
    "bank_name": "BCA",
    "bank_account_number": "1234567890",
    "bank_account_holder": "John Doe"
  }
}
```

Tampilkan kolom/blok "Rekening tujuan" di tabel breakdown. Kalau null, tampilkan `-`.

### 3.3 Tombol download CSV

Tampilkan tombol **Download Transfer CSV** hanya saat run berstatus `FINALIZED` atau `PAID`.

Klik → `GET /runs/:id/disbursement?` (tanpa query). Backend mengirim file `payroll-disbursement-<runId>.csv`.

Contoh isi file:

```csv
Employee Code,Name,Bank Name,Bank Account Number,Account Holder,Net Pay
EMP22,John Doe,BCA,1234567890,John Doe,10250000
EMP23,Jane Smith,BNI,9876543210,Jane Smith,10250000
```

Nominal sudah rupiah, tanpa pemisah ribuan.

### 3.4 Daftar rekening di modal payment

Sebelum HR mengisi `payment_date`, `payment_method`, `bank_reference`, tampilkan daftar karyawan + rekening + nominal dari endpoint items. Ini membantu HR mencocokkan hasil transfer manual dengan file CSV.

Jangan kirim `amount` atau `employee_id` ke endpoint `pay` — backend mengambil `amount` dari `run.total_net`.

## 4. Penanganan error

| Status | Pesan backend | Tindakan FE |
|---|---|---|
| `409` | `Disbursement CSV requires FINALIZED or PAID run, got ...` | Sembunyikan tombol; tampilkan status run |
| `409` | `Bank account missing for: EMP22, EMP23. Update the salary structure, then reopen and recalculate the run.` | Tampilkan daftar karyawan + tautan ke halaman Salary Structure. Jangan download file |
| `404` | `Payroll run not found` | Kembali ke daftar run |
| `403` | Permission denied | Sembunyikan tombol untuk user tanpa `payroll.export` |

## 5. Alur saat rekening diisi setelah run dihitung

Snapshot tidak berubah dengan sendirinya. Urutan yang benar:

1. HR isi rekening via `PUT /structures/:id/update`.
2. Jika run masih `DRAFT`/`CALCULATED`/`REJECTED`/`REOPENED` → `POST /runs/:id/recalculate`.
3. Jika run sudah `FINALIZED`/`PAID` → `PATCH /runs/:id/reopen` (wajib `reason`) → `POST /runs/:id/recalculate`.
4. Lalu submit → approve → finalize lagi.
5. Baru download CSV.

Tampilkan hint ini di modal CSV ketika menerima `409` rekening kosong.

## 6. Selesai ketika

- HR bisa mengisi rekening tanpa bantuan backend/API manual.
- HR melihat rekening di breakdown tanpa buka halaman Salary Structure.
- Tombol CSV muncul di run `FINALIZED`/`PAID` dan file ter-download.
- `409` rekening kosong menampilkan employee code, bukan error generik.

## 7. Di luar scope

- Kode bank / format khusus per bank (field `bank_code` belum ada di DB).
- Upload CSV ke internet banking otomatis.
- Integrasi payment gateway / disbursement API.
- Notifikasi ke karyawan setelah transfer.
