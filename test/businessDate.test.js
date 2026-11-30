'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  toBusinessDate,
  isHoliday,
  holidayDates,
  countWorkDays,
  eachDate,
  toDateOnly,
  parseTimeToMinutes,
  minutesOfDay,
  isoWeekday
} = require('../src/utils/businessDate')

// Senin 9 Nov 2026 s/d Minggu 15 Nov 2026.
const MONDAY = '2026-11-09'
const WEEK = [MONDAY, '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15']

const DAY_SHIFT = { start_time: '09:00', end_time: '17:00', crosses_midnight: false }
const NIGHT_SHIFT = { start_time: '22:00', end_time: '06:00', crosses_midnight: true }

// --- 1. shift normal -------------------------------------------------------

test('shift normal: check-in pagi milik tanggal hari itu', () => {
  assert.equal(toBusinessDate('2026-11-09T09:05:00+07:00', DAY_SHIFT), MONDAY)
  assert.equal(toBusinessDate('2026-11-09T16:59:00+07:00', DAY_SHIFT), MONDAY)
})

test('shift normal: batas hari memakai WIB, bukan tanggal server UTC', () => {
  // 2026-11-10T17:05Z = 2026-11-11 00:05 WIB. Tanggal server masih 10, tanggal bisnis 11.
  assert.equal(toDateOnly('2026-11-10T17:05:00.000Z'), '2026-11-11')
  assert.equal(toBusinessDate('2026-11-10T17:05:00.000Z', DAY_SHIFT), '2026-11-11')
})

// --- 2 & 3. shift midnight --------------------------------------------------

test('shift midnight: check-in 22:00 milik tanggal hari mulai', () => {
  assert.equal(toBusinessDate('2026-11-09T22:00:00+07:00', NIGHT_SHIFT), MONDAY)
})

test('shift midnight: check-out 05:00 tetap milik tanggal hari mulai', () => {
  // Jebakan paling mahal di roadmap §3 aturan 1.
  assert.equal(toBusinessDate('2026-11-10T05:00:00+07:00', NIGHT_SHIFT), MONDAY)
})

// --- 4. check-out lewat tengah malam ---------------------------------------

test('shift midnight: check-out 06:30 (lewat end_time) milik tanggal berikutnya', () => {
  assert.equal(toBusinessDate('2026-11-10T06:30:00+07:00', NIGHT_SHIFT), '2026-11-10')
  // 06:00 tepat = shift sudah selesai, bukan lagi bagian hari mulai.
  assert.equal(toBusinessDate('2026-11-10T06:00:00+07:00', NIGHT_SHIFT), '2026-11-10')
})

test('shift tanpa end_time yang terbaca tidak mengubah tanggal', () => {
  assert.equal(toBusinessDate('2026-11-10T05:00:00+07:00', { crosses_midnight: true }), '2026-11-10')
  assert.equal(toBusinessDate('2026-11-10T05:00:00+07:00', null), '2026-11-10')
})

test('timestamp tidak valid menghasilkan null, bukan tanggal palsu', () => {
  assert.equal(toBusinessDate('bukan-tanggal', DAY_SHIFT), null)
  assert.equal(toDateOnly('bukan-tanggal'), null)
})

// --- 5 & 6. libur nasional, cuti bersama, panjang pekan ---------------------

test('countWorkDays: pekan 5 hari tanpa libur', () => {
  assert.equal(countWorkDays(MONDAY, WEEK[6]), 5)
})

test('countWorkDays: pekan 6 hari menghitung Sabtu', () => {
  assert.equal(countWorkDays(MONDAY, WEEK[6], { workDays: [1, 2, 3, 4, 5, 6] }), 6)
})

test('countWorkDays: libur nasional mengurangi hari kerja', () => {
  assert.equal(countWorkDays(MONDAY, WEEK[6], { holidays: ['2026-11-11'] }), 4)
})

test('countWorkDays: cuti bersama juga bukan hari kerja', () => {
  // Tidak memotong saldo cuti ditegakkan di controller leave, bukan di sini.
  const holidays = [
    { date: '2026-11-11', branch_id: null },
    { date: '2026-11-12', branch_id: null }
  ]
  assert.equal(countWorkDays(MONDAY, WEEK[6], { holidays }), 3)
})

test('countWorkDays: libur lokal hanya berlaku untuk cabangnya', () => {
  const holidays = [{ date: '2026-11-11', branch_id: 'branch-a' }]
  assert.equal(countWorkDays(MONDAY, WEEK[6], { holidays, branchId: 'branch-a' }), 4)
  assert.equal(countWorkDays(MONDAY, WEEK[6], { holidays, branchId: 'branch-b' }), 5)
  assert.equal(countWorkDays(MONDAY, WEEK[6], { holidays }), 5)
})

test('countWorkDays: rentang terbalik atau tidak valid menghasilkan 0', () => {
  assert.equal(countWorkDays(WEEK[6], MONDAY), 0)
  assert.equal(countWorkDays('salah', MONDAY), 0)
})

test('countWorkDays: satu hari kerja di tengah pekan', () => {
  assert.equal(countWorkDays('2026-11-11', '2026-11-11'), 1)
  assert.equal(countWorkDays('2026-11-14', '2026-11-14'), 0)
})

// --- holidayDates / isHoliday ----------------------------------------------

test('holidayDates menerima string dan objek sekaligus', () => {
  const dates = holidayDates(['2026-11-11', { date: '2026-11-12' }, null])
  assert.deepEqual([...dates].sort(), ['2026-11-11', '2026-11-12'])
})

test('isHoliday membaca tanggal libur yang berlaku', () => {
  assert.equal(isHoliday('2026-11-11', ['2026-11-11']), true)
  assert.equal(isHoliday('2026-11-11', []), false)
  assert.equal(isHoliday('2026-11-11', [{ date: '2026-11-11', branch_id: 'x' }], 'y'), false)
})

// --- util pendukung --------------------------------------------------------

test('parseTimeToMinutes menerima string TIME Postgres dan Date', () => {
  assert.equal(parseTimeToMinutes('22:00'), 22 * 60)
  assert.equal(parseTimeToMinutes('06:00:00'), 360)
  assert.equal(parseTimeToMinutes('23:59:59'), 23 * 60 + 59)
  assert.equal(parseTimeToMinutes('25:00'), null)
  assert.equal(parseTimeToMinutes(undefined), null)
  // Sequelize TIME untuk Postgres mengembalikan string; Date datang dari jalur lain.
  assert.equal(parseTimeToMinutes(new Date('2026-11-09T22:00:00+07:00')), 22 * 60)
})

test('minutesOfDay dan isoWeekday memakai WIB', () => {
  assert.equal(minutesOfDay('2026-11-09T09:05:00+07:00'), 9 * 60 + 5)
  assert.equal(minutesOfDay('2026-11-10T00:05:00+07:00'), 5)
  assert.equal(isoWeekday(MONDAY), 1)
  assert.equal(isoWeekday('2026-11-15'), 7)
})

test('eachDate menghasilkan rentang inklusif', () => {
  assert.deepEqual(eachDate('2026-11-09', '2026-11-11'), ['2026-11-09', '2026-11-10', '2026-11-11'])
  assert.deepEqual(eachDate('2026-11-11', '2026-11-09'), [])
})
