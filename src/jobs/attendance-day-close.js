'use strict'

const db = require('../../db/models')
const withLock = require('./withLock')
const { toDateOnly } = require('../utils/businessDate')
const { recalculateSummary } = require('../modules/attendance/service')
const { periodOfDate } = require('../modules/attendance/service')

/** Geser periode 'YYYY-MM' sebanyak n bulan. */
const shiftPeriod = (period, deltaMonths) => {
  const [year, month] = period.split('-').map(Number)
  const index = year * 12 + (month - 1) + deltaMonths
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/**
 * Menutup hari absensi (roadmap §5.4).
 *
 * Status harian tidak disimpan per hari — ia diturunkan dari log + shift + libur
 * + cuti + adjustment. Jadi "menandai hari tanpa log dan tanpa cuti sebagai
 * ABSENT" dan "mengisi holiday_worked_hours" keduanya berarti satu hal: hitung
 * ulang rekap bulan berjalan supaya angka itu ada dan siap dipakai payroll.
 *
 * Periode CLOSED tidak disentuh: angka yang sudah jadi input payroll tidak boleh
 * berubah tanpa persetujuan adjustment.
 *
 * Jam 07:00 WIB, bukan tengah malam: shift malam 22:00–06:00 yang dimulai
 * kemarin baru selesai jam 06:00. Jalan jam 01:00 akan menandai karyawan shift
 * malam sebagai ABSENT atau memotong jam kerja mereka jadi setengah.
 */
const runAttendanceDayClose = () => withLock('attendance-day-close', async () => {
  const today = toDateOnly(new Date())
  const currentPeriod = periodOfDate(today)
  // Bulan kemarin ikut dihitung ulang selama masih OPEN: karyawan yang masuk
  // hari terakhir bulan lalu bisa punya check-out tertunda lewat tengah malam.
  const previousPeriod = shiftPeriod(currentPeriod, -1)

  const employees = await db.Employee.findAll({
    where: { status: true, employment_status: 'ACTIVE' },
    attributes: ['id'],
    order: [['id', 'ASC']]
  })

  let updated = 0
  let skippedClosed = 0

  for (const employee of employees) {
    for (const period of [currentPeriod, previousPeriod]) {
      const existing = await db.AttendanceSummary.findOne({
        where: { employee_id: employee.id, period },
        attributes: ['id', 'status']
      })
      if (existing && existing.status === 'CLOSED') {
        skippedClosed += 1
        continue
      }
      await recalculateSummary(employee.id, period)
      updated += 1
    }
  }

  return {
    employees: employees.length,
    updated,
    skipped_closed: skippedClosed,
    period: currentPeriod
  }
})

module.exports = runAttendanceDayClose
