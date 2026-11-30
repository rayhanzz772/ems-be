'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const service = require('../src/modules/attendance/service')
const {
  scheduledMinutes,
  punchTotals,
  classifyDay,
  summarizeDays,
  resolveShiftForDate,
  periodRange,
  DAY_STATUS
} = service

const DAY_SHIFT = { id: 's1', start_time: '09:00', end_time: '17:00', grace_minutes: 10, crosses_midnight: false, work_days: [1, 2, 3, 4, 5] }
const NIGHT_SHIFT = { id: 's2', start_time: '22:00', end_time: '06:00', grace_minutes: 0, crosses_midnight: true, work_days: [1, 2, 3, 4, 5] }
const MONDAY = '2026-11-09'

const log = (checkIn, checkOut) => ({ check_in_at: new Date(checkIn), check_out_at: checkOut ? new Date(checkOut) : null })

// --- scheduledMinutes ------------------------------------------------------

test('durasi shift siang dan shift malam sama-sama 8 jam', () => {
  assert.equal(scheduledMinutes(DAY_SHIFT), 480)
  assert.equal(scheduledMinutes(NIGHT_SHIFT), 480)
})

test('shift tanpa jam terbaca menghasilkan null', () => {
  assert.equal(scheduledMinutes({ start_time: '09:00' }), null)
  assert.equal(scheduledMinutes(null), null)
})

// --- punchTotals -----------------------------------------------------------

test('masuk dalam toleransi tidak dihitung telat', () => {
  const totals = punchTotals({
    log: log('2026-11-09T09:08:00+07:00', '2026-11-09T17:00:00+07:00'),
    shift: DAY_SHIFT,
    date: MONDAY
  })
  assert.equal(totals.late_minutes, 0)
  assert.equal(totals.early_leave_minutes, 0)
  assert.equal(totals.overtime_minutes, 0)
  // 09:08 sampai 17:00 = 472 menit, bukan 480: jam kerja dihitung dari punch.
  assert.equal(totals.worked_minutes, 472)
})

test('telat dihitung dari jam mulai, bukan dari akhir toleransi', () => {
  const totals = punchTotals({
    log: log('2026-11-09T09:20:00+07:00', '2026-11-09T17:00:00+07:00'),
    shift: DAY_SHIFT,
    date: MONDAY
  })
  assert.equal(totals.late_minutes, 20)
})

test('pulang cepat dihitung dan lembur tidak ikut terhitung', () => {
  const totals = punchTotals({
    log: log('2026-11-09T09:00:00+07:00', '2026-11-09T16:00:00+07:00'),
    shift: DAY_SHIFT,
    date: MONDAY
  })
  assert.equal(totals.early_leave_minutes, 60)
  assert.equal(totals.overtime_minutes, 0)
})

test('lembur adalah kelebihan dari jam terjadwal', () => {
  const totals = punchTotals({
    log: log('2026-11-09T09:00:00+07:00', '2026-11-09T19:30:00+07:00'),
    shift: DAY_SHIFT,
    date: MONDAY
  })
  assert.equal(totals.overtime_minutes, 150)
  assert.equal(totals.early_leave_minutes, 0)
})

test('shift malam: check-in 22:00 dan check-out 06:00 besok = 8 jam, nol lembur', () => {
  const totals = punchTotals({
    log: log('2026-11-09T22:00:00+07:00', '2026-11-10T06:00:00+07:00'),
    shift: NIGHT_SHIFT,
    date: MONDAY
  })
  assert.equal(totals.worked_minutes, 480)
  assert.equal(totals.overtime_minutes, 0)
  assert.equal(totals.late_minutes, 0)
})

test('kerja di hari libur masuk holiday_worked, bukan overtime', () => {
  const totals = punchTotals({
    log: log('2026-11-09T09:00:00+07:00', '2026-11-09T17:00:00+07:00'),
    shift: DAY_SHIFT,
    date: MONDAY,
    isHolidayDay: true
  })
  assert.equal(totals.holiday_worked_minutes, 480)
  assert.equal(totals.overtime_minutes, 0)
  assert.equal(totals.late_minutes, 0)
  assert.equal(totals.early_leave_minutes, 0)
})

test('tanpa check-in menghasilkan total kosong', () => {
  assert.deepEqual(
    punchTotals({ log: null, shift: DAY_SHIFT, date: MONDAY }),
    { late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0, worked_minutes: 0, holiday_worked_minutes: 0 }
  )
})

// --- classifyDay -----------------------------------------------------------

test('hari libur tanpa log tidak menuntut absensi', () => {
  const day = classifyDay({ date: MONDAY, isWorkDay: true, isHolidayDay: true, onLeave: false, log: null, shift: DAY_SHIFT })
  assert.equal(day.status, DAY_STATUS.HOLIDAY)
})

test('hari libur dengan log tercatat sebagai kerja di hari libur', () => {
  const day = classifyDay({
    date: MONDAY, isWorkDay: true, isHolidayDay: true, onLeave: false,
    log: log('2026-11-09T09:00:00+07:00', '2026-11-09T12:00:00+07:00'), shift: DAY_SHIFT
  })
  assert.equal(day.status, DAY_STATUS.HOLIDAY_WORKED)
  assert.equal(day.holiday_worked_minutes, 180)
})

test('cuti approved mengalahkan tuntutan absensi', () => {
  const day = classifyDay({ date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: true, log: null, shift: DAY_SHIFT })
  assert.equal(day.status, DAY_STATUS.LEAVE)
  assert.equal(day.absent_days, undefined)
})

test('hari istirahat tanpa log bukan absen', () => {
  const day = classifyDay({ date: MONDAY, isWorkDay: false, isHolidayDay: false, onLeave: false, log: null, shift: DAY_SHIFT })
  assert.equal(day.status, DAY_STATUS.REST)
})

test('hari kerja tanpa log adalah absen', () => {
  const day = classifyDay({ date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: false, log: null, shift: DAY_SHIFT })
  assert.equal(day.status, DAY_STATUS.ABSENT)
})

test('MISSING_PUNCH yang disetujui menutup hari tanpa status absen', () => {
  const day = classifyDay({
    date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: false, log: null, shift: DAY_SHIFT,
    adjustments: [{ type: 'MISSING_PUNCH', status: 'APPROVED' }]
  })
  assert.equal(day.status, DAY_STATUS.PRESENT)
  assert.equal(day.late_minutes, 0)
})

test('check-in tanpa check-out belum bisa disebut hadir maupun absen', () => {
  const day = classifyDay({
    date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: false,
    log: log('2026-11-09T09:00:00+07:00', null), shift: DAY_SHIFT
  })
  assert.equal(day.status, DAY_STATUS.INCOMPLETE)
  assert.ok(day.check_in_at)
  assert.equal(day.check_out_at, null)
})

test('WORK_FROM_ANYWHERE dihitung sebagai hari luar kantor', () => {
  const day = classifyDay({
    date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: false,
    log: log('2026-11-09T09:00:00+07:00', '2026-11-09T17:00:00+07:00'), shift: DAY_SHIFT,
    adjustments: [{ type: 'WORK_FROM_ANYWHERE', status: 'APPROVED' }]
  })
  assert.equal(day.status, DAY_STATUS.OUTSIDE)
})

test('LATE_CLEAR menghapus menit telat tetapi tidak mengubah kehadiran', () => {
  const day = classifyDay({
    date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: false,
    log: log('2026-11-09T09:45:00+07:00', '2026-11-09T17:00:00+07:00'), shift: DAY_SHIFT,
    adjustments: [{ type: 'LATE_CLEAR', status: 'APPROVED' }]
  })
  assert.equal(day.status, DAY_STATUS.PRESENT)
  assert.equal(day.late_minutes, 0)
})

test('adjustment OVERTIME menambah jam lembur', () => {
  const day = classifyDay({
    date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: false,
    log: log('2026-11-09T09:00:00+07:00', '2026-11-09T17:00:00+07:00'), shift: DAY_SHIFT,
    adjustments: [{
      type: 'OVERTIME', status: 'APPROVED',
      requested_from: '2026-11-09T17:00:00+07:00', requested_to: '2026-11-09T19:00:00+07:00'
    }]
  })
  assert.equal(day.overtime_minutes, 120)
})

test('adjustment PENDING tidak mengubah apa pun', () => {
  const day = classifyDay({
    date: MONDAY, isWorkDay: true, isHolidayDay: false, onLeave: false, log: null, shift: DAY_SHIFT,
    adjustments: [{ type: 'MISSING_PUNCH', status: 'PENDING' }]
  })
  assert.equal(day.status, DAY_STATUS.ABSENT)
})

// --- summarizeDays ---------------------------------------------------------

test('work_days sudah dikurangi hari libur', () => {
  const days = [
    classifyDay({ date: '2026-11-09', isWorkDay: true, isHolidayDay: false, onLeave: false, log: log('2026-11-09T09:00:00+07:00', '2026-11-09T17:00:00+07:00'), shift: DAY_SHIFT }),
    classifyDay({ date: '2026-11-10', isWorkDay: true, isHolidayDay: true, onLeave: false, log: null, shift: DAY_SHIFT }),
    classifyDay({ date: '2026-11-11', isWorkDay: true, isHolidayDay: false, onLeave: true, log: null, shift: DAY_SHIFT }),
    classifyDay({ date: '2026-11-12', isWorkDay: true, isHolidayDay: false, onLeave: false, log: null, shift: DAY_SHIFT }),
    classifyDay({ date: '2026-11-13', isWorkDay: true, isHolidayDay: false, onLeave: false, log: log('2026-11-13T09:30:00+07:00', '2026-11-13T19:00:00+07:00'), shift: DAY_SHIFT })
  ]

  assert.deepEqual(summarizeDays(days), {
    work_days: 4,
    present_days: 2,
    late_count: 1,
    late_minutes: 30,
    early_leave_count: 0,
    early_leave_minutes: 0,
    absent_days: 1,
    leave_days: 1,
    outside_days: 0,
    // 09:30–19:00 = 570 menit kerja, dikurangi jadwal 480 = 90 menit lembur.
    // Telat 30 menit memakan jam lembur: lembur adalah kelebihan jam terjadwal.
    overtime_hours: 1.5,
    holiday_worked_hours: 0
  })
})

test('jam kerja hari libur dihitung terpisah dari lembur biasa', () => {
  const days = [
    classifyDay({ date: '2026-11-09', isWorkDay: true, isHolidayDay: true, onLeave: false, log: log('2026-11-09T09:00:00+07:00', '2026-11-09T17:00:00+07:00'), shift: DAY_SHIFT })
  ]
  const summary = summarizeDays(days)
  assert.equal(summary.holiday_worked_hours, 8)
  assert.equal(summary.overtime_hours, 0)
  assert.equal(summary.work_days, 0)
})

test('rekap kosong menghasilkan nol semua', () => {
  assert.equal(summarizeDays([]).work_days, 0)
})

// --- resolveShiftForDate ---------------------------------------------------

test('shift yang berlaku adalah effective_from terbesar tidak melampaui tanggal', () => {
  const assignments = [
    { effective_from: '2026-01-01', effective_to: '2026-06-30', shift: { id: 'lama' } },
    { effective_from: '2026-07-01', effective_to: null, shift: { id: 'baru' } }
  ]
  assert.equal(resolveShiftForDate('2026-03-01', assignments).shift.id, 'lama')
  assert.equal(resolveShiftForDate('2026-11-09', assignments).shift.id, 'baru')
})

test('rentang tertutup dan tanggal sebelum mulai tidak menghasilkan shift', () => {
  const assignments = [{ effective_from: '2026-07-01', effective_to: '2026-07-31', shift: { id: 'x' } }]
  assert.equal(resolveShiftForDate('2026-06-30', assignments), null)
  assert.equal(resolveShiftForDate('2026-08-01', assignments), null)
  assert.equal(resolveShiftForDate('2026-11-09', []), null)
})

// --- periodRange -----------------------------------------------------------

test('periode Feb tahun kabisat berakhir 29', () => {
  assert.deepEqual(periodRange('2028-02'), { startDate: '2028-02-01', endDate: '2028-02-29' })
  assert.deepEqual(periodRange('2026-11'), { startDate: '2026-11-01', endDate: '2026-11-30' })
})

// --- buildAdjustmentScope ---------------------------------------------------

test('pemegang attendance.read melihat semua adjustment', () => {
  assert.equal(
    service.buildAdjustmentScope(['attendance.read', 'attendance.adjust.request'], 'emp-1'),
    null,
  )
})

test('pemohon tanpa attendance.read hanya melihat adjustment miliknya', () => {
  assert.deepEqual(
    service.buildAdjustmentScope(['attendance.adjust.request'], 'emp-1'),
    { employee_id: 'emp-1' },
  )
})

test('tanpa attendance.read dan tanpa tautan karyawan ditolak 403', () => {
  assert.throws(
    () => service.buildAdjustmentScope(['attendance.adjust.request'], null),
    (err) => err.code === 403,
  )
})

test('semua fungsi yang di-destructure controller diekspor service', () => {
  for (const name of [
    'assertEmployee',
    'resolveShiftForDate',
    'collectDayRows',
    'summarizeDays',
    'periodRange',
    'periodOfDate',
    'assertPeriodOpen',
    'getAssignments',
    'recalculateSummary',
    'buildAdjustmentScope'
  ]) {
    assert.equal(typeof service[name], 'function', `${name} harus diekspor service`)
  }
})
