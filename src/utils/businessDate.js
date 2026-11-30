'use strict'

/**
 * Satu sumber kebenaran untuk tanggal bisnis, hari kerja, dan hari libur.
 *
 * Dipakai modul leave (hitung durasi) dan attendance (tentukan attendance_date,
 * tutup hari, isi rekap). Kalau dua modul ini punya implementasi sendiri, angka
 * cuti dan angka absensi perlahan berbeda dan tidak ada yang tahu kapan.
 *
 * Semua fungsi di sini murni: tanpa DB, tanpa `new Date()` telanjang, tanpa
 * membaca zona waktu server. Test-nya di test/businessDate.test.js.
 */

// Asia/Jakarta (WIB) = UTC+7 dan tidak memakai DST, jadi offset ini tetap benar
// sepanjang tahun. Harus sama dengan `timezone: '+07:00'` di config/config.js.
// shortcut: satu zona waktu untuk semua cabang (roadmap §9.1 poin 8). Kalau nanti
// ada cabang WIB+lain, ganti konstanta ini dengan lookup per branch_id.
const TIMEZONE_OFFSET_MINUTES = 7 * 60

const MS_PER_DAY = 24 * 60 * 60 * 1000
const DEFAULT_WORK_DAYS = [1, 2, 3, 4, 5]

/** Date UTC yang sudah digeser ke waktu lokal WIB. Fields-nya dibaca UTC. */
const toLocal = (value) => {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Date(date.getTime() + TIMEZONE_OFFSET_MINUTES * 60 * 1000)
}

/** 'YYYY-MM-DD' dari tanggal apa pun, dihitung dalam waktu lokal WIB. */
const toDateOnly = (value) => {
  const local = toLocal(value)
  return local ? local.toISOString().slice(0, 10) : null
}

/** Nomor hari ISO: 1 = Senin ... 7 = Minggu. Terima 'YYYY-MM-DD' atau Date. */
const isoWeekday = (value) => {
  const date = typeof value === 'string' ? new Date(`${value}T00:00:00.000Z`) : value
  if (Number.isNaN(date.getTime())) return null
  const day = date.getUTCDay()
  return day === 0 ? 7 : day
}

/**
 * 'HH:MM' / 'HH:MM:SS' / Date (bentuk TIME Postgres dan Sequelize) → menit
 * sejak tengah hari lokal. Null kalau tidak bisa dibaca, supaya pemanggil
 * jatuh ke perilaku default dan bukan salah hitung.
 */
const parseTimeToMinutes = (value) => {
  if (value == null) return null
  if (value instanceof Date) {
    const local = toLocal(value)
    return local ? minutesOfLocal(local) : null
  }
  const match = /^(\d{1,2}):(\d{2})(:\d{2})?$/.exec(String(value).trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return null
  return hours * 60 + minutes
}

/** Menit sejak tengah hari dari Date yang SUDAH digeser ke lokal. */
const minutesOfLocal = (local) => local.getUTCHours() * 60 + local.getUTCMinutes()

/** Menit sejak tengah hari lokal, dari timestamp yang belum digeser. */
const minutesOfDay = (value) => {
  const local = toLocal(value)
  return local ? minutesOfLocal(local) : null
}

/**
 * Tanggal bisnis sebuah timestamp. Aturan roadmap §3 aturan 1: tanggal absensi
 * mengikuti tanggal mulai shift, bukan tanggal server.
 *
 * Shift malam 22:00–06:00 yang check-out jam 05:00 tetap milik hari shift
 * mulai. Karena itu: untuk shift yang melewati tengah malam, timestamp yang
 * waktu lokalnya masih sebelum `end_time` adalah bagian dari shift yang dimulai
 * sehari sebelumnya.
 *
 * `shift` boleh null — tanpa informasi shift, tanggal lokal dipakai apa adanya.
 */
const toBusinessDate = (timestamp, shift = null) => {
  const local = toLocal(timestamp)
  if (!local) return null

  const dateOnly = local.toISOString().slice(0, 10)
  if (!shift?.crosses_midnight) return dateOnly

  const endMinutes = parseTimeToMinutes(shift.end_time)
  if (endMinutes === null) return dateOnly

  if (minutesOfLocal(local) < endMinutes) {
    return new Date(local.getTime() - MS_PER_DAY).toISOString().slice(0, 10)
  }
  return dateOnly
}

/**
 * Normalisasi daftar libur menjadi Set 'YYYY-MM-DD'.
 *
 * Terima string tanggal (hasil query DATEONLY) atau objek `{ date, branch_id }`
 * (hasil model Holiday). `branchId` membuat tipe LOKAL_PER_CABANG hanya berlaku
 * untuk cabangnya sendiri (roadmap §3 aturan 4); cabang lain tetap menghitung
 * hari itu sebagai hari kerja.
 */
const holidayDates = (holidays = [], branchId = null) => {
  const dates = new Set()
  for (const item of holidays || []) {
    const isString = typeof item === 'string'
    const date = isString ? item : item?.date
    if (!date) continue
    const applies = isString || !item.branch_id || item.branch_id === branchId
    if (applies) dates.add(date)
  }
  return dates
}

/** Apakah tanggal ini hari libur yang berlaku untuk cabang ini. */
const isHoliday = (date, holidays = [], branchId = null) =>
  holidayDates(holidays, branchId).has(date)

/**
 * Jumlah hari kerja dalam rentang tanggal, inklusif. Hari libur dan hari di
 * luar `workDays` tidak dihitung. Murni supaya bisa diuji tanpa DB.
 *
 * Dipakai leave untuk `duration_days` (nilai klien diabaikan) dan akan dipakai
 * payroll untuk pembagi prorata (roadmap §9.1 poin 7).
 */
const countWorkDays = (
  startDate,
  endDate,
  { workDays = DEFAULT_WORK_DAYS, holidays = [], branchId = null } = {}
) => {
  const start = new Date(`${startDate}T00:00:00.000Z`)
  const end = new Date(`${endDate}T00:00:00.000Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0

  const holidaySet = holidayDates(holidays, branchId)
  let days = 0
  for (let cursor = start; cursor <= end; cursor = new Date(cursor.getTime() + MS_PER_DAY)) {
    const key = cursor.toISOString().slice(0, 10)
    if (!workDays.includes(isoWeekday(key)) || holidaySet.has(key)) continue
    days += 1
  }
  return days
}

/**
 * Momen absolut dari 'YYYY-MM-DD' + menit sejak tengah hari lokal WIB.
 * Dipakai untuk membandingkan jam check-in dengan jam mulai shift.
 */
const atTimeOn = (date, minutes) => {
  const base = Date.parse(`${date}T00:00:00.000Z`)
  if (Number.isNaN(base) || !Number.isFinite(minutes)) return null
  return new Date(base + minutes * 60000 - TIMEZONE_OFFSET_MINUTES * 60000)
}

/** Rentang tanggal inklusif sebagai array 'YYYY-MM-DD'. */
const eachDate = (startDate, endDate) => {
  const start = new Date(`${startDate}T00:00:00.000Z`)
  const end = new Date(`${endDate}T00:00:00.000Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return []

  const dates = []
  for (let cursor = start; cursor <= end; cursor = new Date(cursor.getTime() + MS_PER_DAY)) {
    dates.push(cursor.toISOString().slice(0, 10))
  }
  return dates
}

module.exports = {
  TIMEZONE_OFFSET_MINUTES,
  DEFAULT_WORK_DAYS,
  toLocal,
  toDateOnly,
  toBusinessDate,
  isoWeekday,
  minutesOfDay,
  parseTimeToMinutes,
  holidayDates,
  isHoliday,
  countWorkDays,
  atTimeOn,
  eachDate
}
