'use strict'

const cuid = require('cuid')
const { HttpStatusCode } = require('axios')
const db = require('../../../db/models')
const {
  eachDate,
  isoWeekday,
  parseTimeToMinutes,
  atTimeOn,
  DEFAULT_WORK_DAYS
} = require('../../utils/businessDate')

const DAY_STATUS = {
  PRESENT: 'PRESENT',
  LATE: 'LATE',
  ABSENT: 'ABSENT',
  LEAVE: 'LEAVE',
  HOLIDAY: 'HOLIDAY',
  HOLIDAY_WORKED: 'HOLIDAY_WORKED',
  OUTSIDE: 'OUTSIDE',
  REST: 'REST',
  INCOMPLETE: 'INCOMPLETE'
}

const EMPTY_TOTALS = {
  late_minutes: 0,
  early_leave_minutes: 0,
  overtime_minutes: 0,
  worked_minutes: 0,
  holiday_worked_minutes: 0
}

/**
 * Durasi terjadwal sebuah shift dalam menit. Diturunkan dari jam mulai/selesai,
 * bukan dari flag `crosses_midnight`: shift 22:00–06:00 menghasilkan selisih
 * negatif yang setelah ditambah 24 jam menjadi 8 jam.
 */
const scheduledMinutes = (shift) => {
  const start = parseTimeToMinutes(shift?.start_time)
  const end = parseTimeToMinutes(shift?.end_time)
  if (start === null || end === null) return null
  const minutes = end - start
  return minutes <= 0 ? minutes + 1440 : minutes
}

/**
 * Total pukulan sebuah log terhadap shift-nya. Murni.
 *
 * Late dihitung dari jam mulai (bukan dari akhir toleransi): grace_minutes hanya
 * menentukan apakah keterlambatan itu dihitung, bukan seberapa besar angkanya.
 * Hari libur tidak menuntut absensi, jadi late/early dipaksa nol dan seluruh jam
 * kerja menjadi holiday_worked_minutes — terpisah dari overtime karena tarifnya
 * berbeda (roadmap §3 aturan 2).
 */
const punchTotals = ({ log, shift, date, isHolidayDay = false }) => {
  const totals = { ...EMPTY_TOTALS }
  if (!log?.check_in_at) return totals

  const checkIn = new Date(log.check_in_at)
  const checkOut = log.check_out_at ? new Date(log.check_out_at) : null
  if (Number.isNaN(checkIn.getTime())) return totals

  totals.worked_minutes = checkOut && !Number.isNaN(checkOut.getTime())
    ? Math.max(0, Math.floor((checkOut.getTime() - checkIn.getTime()) / 60000))
    : 0

  if (isHolidayDay) {
    totals.holiday_worked_minutes = totals.worked_minutes
    return totals
  }

  const scheduled = scheduledMinutes(shift)
  const startMinutes = parseTimeToMinutes(shift?.start_time)
  if (scheduled === null || startMinutes === null) return totals

  const startAt = atTimeOn(date, startMinutes)
  if (!startAt) return totals
  const endAt = new Date(startAt.getTime() + scheduled * 60000)
  const grace = Number(shift?.grace_minutes) || 0

  if (checkIn.getTime() > startAt.getTime() + grace * 60000) {
    totals.late_minutes = Math.max(0, Math.floor((checkIn.getTime() - startAt.getTime()) / 60000))
  }
  if (checkOut && checkOut.getTime() < endAt.getTime()) {
    totals.early_leave_minutes = Math.max(0, Math.floor((endAt.getTime() - checkOut.getTime()) / 60000))
  }
  totals.overtime_minutes = Math.max(0, totals.worked_minutes - scheduled)

  return totals
}

/**
 * Status satu hari. Murni: semua sumber data sudah dibaca pemanggil.
 *
 * Urutan penilaian penting. Hari libur diperiksa lebih dulu karena hari libur
 * menghapus tuntutan absensi (roadmap §3 aturan 1); cuti sesudahnya karena cuti
 * yang sudah approved juga menghapus tuntutan absensi.
 *
 * `adjustments` adalah penyesuaian yang sudah APPROVED untuk tanggal itu.
 * shortcut: hari istirahat (!isWorkDay) yang tetap diisi log tidak otomatis
 * menghasilkan lembur — koreksi masuk lewat adjustment OVERTIME. Upgrade bila
 * HR mulai menuntut jam lembur hari istirahat.
 */
const classifyDay = ({
  date,
  isWorkDay,
  isHolidayDay,
  onLeave,
  log,
  shift,
  adjustments = []
}) => {
  const approved = adjustments.filter((a) => a.status === 'APPROVED')
  const has = (type) => approved.some((a) => a.type === type)

  const base = {
    date,
    is_work_day: Boolean(isWorkDay),
    is_holiday: Boolean(isHolidayDay),
    shift_id: log?.shift_id || shift?.id || null,
    check_in_at: log?.check_in_at || null,
    check_out_at: log?.check_out_at || null
  }

  if (isHolidayDay) {
    const totals = punchTotals({ log, shift, date, isHolidayDay: true })
    return {
      ...base,
      status: totals.worked_minutes > 0 ? DAY_STATUS.HOLIDAY_WORKED : DAY_STATUS.HOLIDAY,
      ...totals
    }
  }

  if (onLeave) {
    return { ...base, status: DAY_STATUS.LEAVE, ...EMPTY_TOTALS }
  }

  if (!isWorkDay) {
    return { ...base, status: DAY_STATUS.REST, ...EMPTY_TOTALS }
  }

  // Adjustment WORK_FROM_ANYWHERE menggantikan tuntutan hadir di lokasi.
  if (has('WORK_FROM_ANYWHERE') && log?.check_in_at) {
    const totals = punchTotals({ log, shift, date })
    return { ...base, status: DAY_STATUS.OUTSIDE, ...totals }
  }

  if (!log?.check_in_at) {
    // MISSING_PUNCH yang disetujui menutup hari tanpa jejak telat.
    if (has('MISSING_PUNCH')) {
      return { ...base, status: DAY_STATUS.PRESENT, ...EMPTY_TOTALS }
    }
    return { ...base, status: DAY_STATUS.ABSENT, ...EMPTY_TOTALS }
  }

  if (!log.check_out_at) {
    // Check-in tanpa check-out: belum bisa dinyatakan hadir penuh maupun absen.
    // HR menutupnya lewat adjustment MISSING_PUNCH.
    return { ...base, status: DAY_STATUS.INCOMPLETE, ...punchTotals({ log, shift, date }) }
  }

  const totals = punchTotals({ log, shift, date })
  if (has('LATE_CLEAR')) totals.late_minutes = 0
  if (has('EARLY_LEAVE_CLEAR')) totals.early_leave_minutes = 0

  for (const adjustment of approved) {
    if (adjustment.type !== 'OVERTIME') continue
    const from = new Date(adjustment.requested_from)
    const to = new Date(adjustment.requested_to)
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) continue
    totals.overtime_minutes += Math.floor((to.getTime() - from.getTime()) / 60000)
  }

  const status = totals.late_minutes > 0 ? DAY_STATUS.LATE : DAY_STATUS.PRESENT
  return { ...base, status, ...totals }
}

const toHours = (minutes) => Math.round((minutes / 60) * 100) / 100

/**
 * Agregat harian menjadi nilai kolom attendance_summaries. Murni.
 *
 * `work_days` adalah hari kerja efektif (jadwal shift dikurangi hari libur),
 * sesuai roadmap §9.1 poin 7. Hadir + telat + luar + cuti + absen + belum
 * lengkap menutupi seluruh hari kerja, jadi angka itu bisa diaudit.
 */
const summarizeDays = (days) => {
  const totals = {
    work_days: 0,
    present_days: 0,
    late_count: 0,
    late_minutes: 0,
    early_leave_count: 0,
    early_leave_minutes: 0,
    absent_days: 0,
    leave_days: 0,
    outside_days: 0,
    overtime_minutes: 0,
    holiday_worked_minutes: 0
  }

  for (const day of days) {
    if (day.is_work_day && !day.is_holiday) totals.work_days += 1

    switch (day.status) {
      case DAY_STATUS.PRESENT:
      case DAY_STATUS.LATE:
        totals.present_days += 1
        break
      case DAY_STATUS.OUTSIDE:
        totals.outside_days += 1
        break
      case DAY_STATUS.ABSENT:
        totals.absent_days += 1
        break
      case DAY_STATUS.LEAVE:
        totals.leave_days += 1
        break
      default:
        break
    }

    totals.late_minutes += day.late_minutes || 0
    if ((day.late_minutes || 0) > 0) totals.late_count += 1
    totals.early_leave_minutes += day.early_leave_minutes || 0
    if ((day.early_leave_minutes || 0) > 0) totals.early_leave_count += 1
    totals.overtime_minutes += day.overtime_minutes || 0
    totals.holiday_worked_minutes += day.holiday_worked_minutes || 0
  }

  return {
    work_days: totals.work_days,
    present_days: totals.present_days,
    late_count: totals.late_count,
    late_minutes: totals.late_minutes,
    early_leave_count: totals.early_leave_count,
    early_leave_minutes: totals.early_leave_minutes,
    absent_days: totals.absent_days,
    leave_days: totals.leave_days,
    outside_days: totals.outside_days,
    overtime_hours: toHours(totals.overtime_minutes),
    holiday_worked_hours: toHours(totals.holiday_worked_minutes)
  }
}

/**
 * Assignment shift mana yang berlaku pada satu tanggal. Effective-dated:
 * absensi bulan lalu dihitung dengan shift bulan itu (roadmap §3).
 * Yang menang adalah effective_from paling besar yang masih <= date.
 */
const resolveShiftForDate = (date, assignments = []) => {
  let chosen = null
  for (const assignment of assignments) {
    if (assignment.effective_from > date) continue
    if (assignment.effective_to && assignment.effective_to < date) continue
    if (!chosen || assignment.effective_from > chosen.effective_from) chosen = assignment
  }
  return chosen || null
}

// --- sisi DB -----------------------------------------------------------------

const assertEmployee = async (employeeId) => {
  const employee = await db.Employee.findByPk(employeeId)
  if (!employee || !employee.status || employee.employment_status !== 'ACTIVE') {
    throw { code: HttpStatusCode.BadRequest, message: 'Employee does not exist or is inactive' }
  }
  return employee
}

/** Hari libur aktif dalam rentang yang berlaku untuk cabang ini. */
const getHolidays = async ({ branchId }) => {
  const rows = await db.Holiday.findAll({
    where: { status: true },
    attributes: ['id', 'date', 'type', 'branch_id'],
    order: [['date', 'ASC']]
  })
  const applicable = rows.filter((row) => !row.branch_id || row.branch_id === branchId)
  return new Map(applicable.map((row) => [String(row.date), row.get({ plain: true })]))
}

/** Tanggal yang dicakup permohonan cuti APPROVED. */
const getLeaveDates = async (employeeId, startDate, endDate) => {
  const requests = await db.LeaveRequest.findAll({
    where: { employee_id: employeeId, status: 'APPROVED', start_date: { [db.Sequelize.Op.lte]: endDate }, end_date: { [db.Sequelize.Op.gte]: startDate } },
    attributes: ['id', 'start_date', 'end_date']
  })

  const dates = new Set()
  for (const request of requests) {
    for (const date of eachDate(String(request.start_date), String(request.end_date))) {
      dates.add(date)
    }
  }
  return dates
}

const getAssignments = async (employeeId) => {
  const rows = await db.EmployeeShift.findAll({
    where: { employee_id: employeeId },
    include: [{ model: db.Shift, as: 'shift' }],
    order: [['effective_from', 'ASC']]
  })
  return rows.map((row) => row.get({ plain: true }))
}

const getLogs = async (employeeId, startDate, endDate) => {
  const rows = await db.AttendanceLog.findAll({
    where: {
      employee_id: employeeId,
      attendance_date: { [db.Sequelize.Op.between]: [startDate, endDate] }
    },
    include: [{ model: db.Shift, as: 'shift' }]
  })
  return new Map(rows.map((row) => {
    const plain = row.get({ plain: true })
    return [String(plain.attendance_date), plain]
  }))
}

const getApprovedAdjustments = async (employeeId, startDate, endDate) => {
  const rows = await db.AttendanceAdjustment.findAll({
    where: {
      employee_id: employeeId,
      status: 'APPROVED',
      attendance_date: { [db.Sequelize.Op.between]: [startDate, endDate] }
    }
  })
  const byDate = new Map()
  for (const row of rows) {
    const key = String(row.attendance_date)
    if (!byDate.has(key)) byDate.set(key, [])
    byDate.get(key).push(row.get({ plain: true }))
  }
  return byDate
}

/**
 * Susun baris harian untuk satu karyawan dalam rentang. Satu-satunya tempat
 * absensi menggabungkan shift, libur, cuti, log, dan adjustment.
 *
 * Hari cuti tidak perlu "ditandai" di tabel absensi: ia diturunkan dari
 * leave_requests saat rekap dihitung. Tidak ada salinan data yang bisa basi, dan
 * membatalkan cuti otomatis melepas status LEAVE selama periode belum CLOSED.
 */
const collectDayRows = async ({ employee, startDate, endDate }) => {
  const [holidayByDate, leaveDates, assignments, logs, adjustments] = await Promise.all([
    getHolidays({ branchId: employee.branch_id }),
    getLeaveDates(employee.id, startDate, endDate),
    getAssignments(employee.id),
    getLogs(employee.id, startDate, endDate),
    getApprovedAdjustments(employee.id, startDate, endDate)
  ])

  return eachDate(startDate, endDate).map((date) => {
    const assignment = resolveShiftForDate(date, assignments)
    const shift = logs.get(date)?.shift || assignment?.shift || null
    const workDays = shift?.work_days || []

    return classifyDay({
      date,
      isWorkDay: workDays.length > 0 && workDays.includes(isoWeekday(date)),
      isHolidayDay: holidayByDate.has(date),
      onLeave: leaveDates.has(date),
      log: logs.get(date) || null,
      shift,
      adjustments: adjustments.get(date) || []
    })
  })
}

/** Periode 'YYYY-MM' → rentang tanggal pertama..akhir. */
const periodRange = (period) => {
  const [year, month] = period.split('-').map(Number)
  const startDate = `${period}-01`
  const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  return { startDate, endDate: lastDay }
}

/**
 * Periode mana log ini berada. Dipakai untuk menolak perubahan pada periode
 * CLOSED (roadmap §3 aturan 4).
 */
const periodOfDate = (date) => String(date).slice(0, 7)

const assertPeriodOpen = async (employeeId, date, { transaction } = {}) => {
  const summary = await db.AttendanceSummary.findOne({
    where: { employee_id: employeeId, period: periodOfDate(date) },
    transaction
  })
  if (summary && summary.status === 'CLOSED') {
    throw {
      code: HttpStatusCode.Conflict,
      message: `Period ${summary.period} is closed. Use an attendance adjustment instead.`
    }
  }
}

/**
 * Hitung ulang satu rekap bulanan.
 *
 * Mengembalikan null bila periode sudah CLOSED dan `forceOpen` tidak dipasang.
 * Pemanggil memakai null itu untuk menolak perubahan: angka yang sudah jadi
 * input payroll tidak boleh berubah tanpa persetujuan adjustment (roadmap §5.4).
 */
const recalculateSummary = async (employeeId, period, { forceOpen = false, transaction } = {}) => {
  const employee = await db.Employee.findByPk(employeeId, { transaction })
  if (!employee) return null

  const existing = await db.AttendanceSummary.findOne({
    where: { employee_id: employeeId, period },
    transaction
  })
  if (existing && existing.status === 'CLOSED' && !forceOpen) return null

  const { startDate, endDate } = periodRange(period)
  const days = await collectDayRows({ employee, startDate, endDate })
  const values = summarizeDays(days)

  if (existing) {
    return existing.update(values, { transaction })
  }
  return db.AttendanceSummary.create({ id: cuid(), employee_id: employeeId, period, ...values }, { transaction })
}

/**
 * Hari kerja efektif seorang karyawan dalam rentang: jadwal shift-nya, dikurangi
 * hari libur yang berlaku untuk cabangnya.
 *
 * Ini pengganti `countWorkDays` polos yang dipakai leave sebelum Fase 3. Tanpa
 * ini, cuti yang mencakup libur nasional tetap memotong saldo dan prorata payroll
 * memakai pembagi hari kalender (roadmap §3 aturan 1 dan §9.1 poin 7).
 *
 * Karyawan tanpa penugasan shift jatuh ke Senin–Jumat, bukan ke 0 hari: menolak
 * seluruh permohonan cuti karyawan yang belum dipasangi shift bukan maksud fase.
 */
const countWorkDaysForEmployee = async ({ employee, startDate, endDate }) => {
  const [holidayByDate, assignments] = await Promise.all([
    getHolidays({ branchId: employee.branch_id }),
    getAssignments(employee.id)
  ])

  let days = 0
  for (const date of eachDate(startDate, endDate)) {
    if (holidayByDate.has(date)) continue
    const workDays = resolveShiftForDate(date, assignments)?.shift?.work_days || DEFAULT_WORK_DAYS
    if (workDays.includes(isoWeekday(date))) days += 1
  }
  return days
}

/**
 * Batas daftar adjustment. Pemegang `attendance.read` (HR/ADMIN) melihat semua;
 * pemohon hanya miliknya sendiri. null berarti tanpa batasan.
 *
 * Urutan cek penting: ADMIN/HR juga memegang `attendance.adjust.request`, jadi
 * `attendance.read` harus diperiksa lebih dulu atau mereka ikut terkurung.
 */
const buildAdjustmentScope = (permissions = [], employeeId) => {
  if (permissions.includes('attendance.read')) return null
  if (!employeeId) {
    throw { code: HttpStatusCode.Forbidden, message: 'User is not linked to an employee record' }
  }
  return { employee_id: employeeId }
}

module.exports = {
  DAY_STATUS,
  scheduledMinutes,
  punchTotals,
  classifyDay,
  summarizeDays,
  resolveShiftForDate,
  toHours,
  assertEmployee,
  getHolidays,
  getLeaveDates,
  getAssignments,
  collectDayRows,
  periodRange,
  periodOfDate,
  assertPeriodOpen,
  recalculateSummary,
  countWorkDaysForEmployee,
  buildAdjustmentScope
}
