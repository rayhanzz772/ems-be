'use strict'

const cuid = require('cuid')
const { Op } = require('sequelize')
const { HttpStatusCode } = require('axios')
const db = require('../../../db/models')
const { api } = require('../../utils/api')
const { validateRequest } = require('../../utils/validation')
const { createAuditLog } = require('../../utils/auditLog')
const { toDateOnly, toBusinessDate, parseTimeToMinutes } = require('../../utils/businessDate')
const { createTabularCsv } = require('../../utils/excel')
const {
  assertEmployee,
  resolveShiftForDate,
  collectDayRows,
  summarizeDays,
  periodRange,
  periodOfDate,
  assertPeriodOpen,
  getAssignments,
  recalculateSummary,
  buildAdjustmentScope
} = require('./service')
const {
  createShiftSchema,
  updateShiftSchema,
  assignShiftSchema,
  checkSchema,
  correctLogSchema,
  createAdjustmentSchema,
  decideAdjustmentSchema,
  generateSummarySchema,
  closeSummarySchema,
  periodSchema
} = require('./schema')

const AttendanceLog = db.AttendanceLog
const AttendanceSummary = db.AttendanceSummary
const AttendanceAdjustment = db.AttendanceAdjustment

const parsePage = (value, fallback, maximum = Number.MAX_SAFE_INTEGER) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback
}

/** Query `period` dipakai banyak endpoint; salah satu bentuknya harus 400. */
const parsePeriod = (value) => {
  const result = periodSchema.safeParse(value)
  if (!result.success) {
    throw { code: HttpStatusCode.BadRequest, message: 'period must be YYYY-MM' }
  }
  return result.data
}

// Sama permissionnya dengan hak memutuskan cuti: penanda siapa HR/ADMIN.
const ADJUST_DECIDE_PERMISSION = 'attendance.adjust.decide'

const employeeInclude = {
  model: db.Employee,
  as: 'employee',
  attributes: ['id', 'employee_code', 'first_name', 'last_name']
}
const shiftInclude = { model: db.Shift, as: 'shift', attributes: ['id', 'name', 'code', 'start_time', 'end_time'] }

const selfEmployeeId = (req) => {
  const employeeId = req.user?.employeeId
  if (!employeeId) {
    throw { code: HttpStatusCode.Forbidden, message: 'User is not linked to an employee record' }
  }
  return employeeId
}

/**
 * Tentukan tanggal bisnis dan shift untuk punch yang sedang terjadi.
 *
 * Dua langkah karena ayam-dulu-telur: tanggal bisnis butuh shift, dan shift
 * butuh tanggal. Mulai dari tanggal lokal hari ini, lalu geser mundur satu hari
 * bila shift-nya melewati tengah malam dan jam sekarang masih sebelum jam selesai.
 *
 * `attendance_date` TIDAK pernah diambil dari body klien.
 */
const resolvePunchContext = async (employeeId, now) => {
  const assignments = await getAssignments(employeeId)
  const localToday = toDateOnly(now)

  let date = toBusinessDate(now, resolveShiftForDate(localToday, assignments)?.shift)
  let shift = resolveShiftForDate(date, assignments)?.shift || null

  if (!shift && date !== localToday) {
    date = localToday
    shift = resolveShiftForDate(date, assignments)?.shift || null
  }

  return { date, shift, assignments }
}

const activeEmployees = async () => db.Employee.findAll({
  where: { status: true, employment_status: 'ACTIVE' },
  attributes: ['id', 'employee_code', 'first_name', 'last_name', 'branch_id'],
  order: [['employee_code', 'ASC']]
})

class Controller {
  // --- absensi diri ---------------------------------------------------------

  static async checkIn(req, res, next) {
    try {
      const payload = validateRequest(checkSchema, { body: req.body || {} })
      const employeeId = selfEmployeeId(req)
      const employee = await assertEmployee(employeeId)

      const now = new Date()
      const { date, shift } = await resolvePunchContext(employeeId, now)
      if (!shift) {
        throw { code: HttpStatusCode.Conflict, message: 'No active shift assigned for this date' }
      }
      await assertPeriodOpen(employeeId, date)

      const existing = await AttendanceLog.findOne({
        where: { employee_id: employeeId, attendance_date: date },
        attributes: ['id', 'check_in_at', 'check_out_at']
      })
      if (existing?.check_in_at) {
        throw { code: HttpStatusCode.Conflict, message: 'Already checked in for this date' }
      }

      const values = {
        employee_id: employeeId,
        attendance_date: date,
        shift_id: shift.id,
        check_in_at: now,
        check_in_note: payload.note || null,
        source: 'WEB',
        recorded_by_user_id: req.user.id
      }

      // update() mengubah baris di tempat, jadi data lama harus disalin dulu.
      const oldData = existing ? existing.toJSON() : null
      const log = existing
        ? await existing.update({
          shift_id: shift.id,
          check_in_at: now,
          check_in_note: payload.note || null,
          source: 'WEB',
          recorded_by_user_id: req.user.id
        })
        : await AttendanceLog.create({ id: cuid(), ...values })

      await createAuditLog({
        userId: req.user.id,
        action: existing ? 'UPDATE' : 'CREATE',
        entity: 'AttendanceLog',
        entityId: log.id,
        oldData,
        newData: log.toJSON()
      })

      const code = existing ? HttpStatusCode.Ok : HttpStatusCode.Created
      return res.status(code).json(api(log, code))
    } catch (err) {
      return next(err)
    }
  }

  static async checkOut(req, res, next) {
    try {
      const payload = validateRequest(checkSchema, { body: req.body || {} })
      const employeeId = selfEmployeeId(req)
      await assertEmployee(employeeId)

      const now = new Date()
      // Check-out menempel pada log yang sudah ada, bukan pada tanggal server
      // hari ini: shift malam check-out jam 05:00 milik hari sebelumnya.
      const yesterday = toDateOnly(new Date(now.getTime() - 24 * 60 * 60 * 1000))
      const openLog = await AttendanceLog.findOne({
        where: {
          employee_id: employeeId,
          attendance_date: { [Op.in]: [yesterday, toDateOnly(now)] },
          check_in_at: { [Op.ne]: null },
          check_out_at: null
        },
        include: [shiftInclude],
        order: [['attendance_date', 'DESC']]
      })

      if (!openLog) {
        throw { code: HttpStatusCode.BadRequest, message: 'No open check-in to close' }
      }
      await assertPeriodOpen(employeeId, openLog.attendance_date)

      const oldData = openLog.toJSON()
      await openLog.update({
        check_out_at: now,
        check_out_note: payload.note || null,
        recorded_by_user_id: req.user.id
      })

      await createAuditLog({
        userId: req.user.id,
        action: 'UPDATE',
        entity: 'AttendanceLog',
        entityId: openLog.id,
        oldData,
        newData: openLog.toJSON()
      })

      return res.status(HttpStatusCode.Ok).json(api(openLog, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async getMyAttendance(req, res, next) {
    try {
      const employeeId = selfEmployeeId(req)
      const period = req.query.period
        ? parsePeriod(req.query.period)
        : periodOfDate(toDateOnly(new Date()))

      const { startDate, endDate } = periodRange(period)
      const employee = await assertEmployee(employeeId)
      const [days, summary] = await Promise.all([
        collectDayRows({ employee, startDate, endDate }),
        AttendanceSummary.findOne({ where: { employee_id: employeeId, period } })
      ])

      return res.status(HttpStatusCode.Ok).json(api({
        data: { period, summary: summarizeDays(days), days, stored_summary: summary || null }
      }, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  // --- log ------------------------------------------------------------------

  static async getAttendanceLogs(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}

      if (req.query.employee_id) where.employee_id = String(req.query.employee_id)
      if (req.query.period) {
        const { startDate, endDate } = periodRange(parsePeriod(req.query.period))
        where.attendance_date = { [Op.between]: [startDate, endDate] }
      } else if (req.query.start_date || req.query.end_date) {
        const range = {}
        if (req.query.start_date) range[Op.gte] = String(req.query.start_date)
        if (req.query.end_date) range[Op.lte] = String(req.query.end_date)
        where.attendance_date = range
      }
      if (req.query.status === 'INCOMPLETE') {
        where.check_in_at = { [Op.ne]: null }
        where.check_out_at = null
      }

      const result = await AttendanceLog.findAndCountAll({
        where,
        include: [employeeInclude, shiftInclude],
        order: [['attendance_date', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })

      return res.status(HttpStatusCode.Ok).json(api({
        count: result.count,
        rows: result.rows,
        per_page: perPage,
        page
      }, HttpStatusCode.Ok, { req }))
    } catch (err) {
      return next(err)
    }
  }

  static async getAttendanceLogById(req, res, next) {
    try {
      const log = await AttendanceLog.findOne({
        where: { id: req.params.id },
        include: [employeeInclude, shiftInclude, {
          model: db.User, as: 'recorder', attributes: ['id', 'email'], required: false
        }]
      })
      if (!log) throw { code: HttpStatusCode.NotFound, message: 'Attendance log not found' }
      return res.status(HttpStatusCode.Ok).json(api(log, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async correctAttendanceLog(req, res, next) {
    try {
      const payload = validateRequest(correctLogSchema, { body: req.body })
      const log = await AttendanceLog.findByPk(req.params.id)
      if (!log) throw { code: HttpStatusCode.NotFound, message: 'Attendance log not found' }

      await assertPeriodOpen(log.employee_id, log.attendance_date)

      if (payload.check_out_at && log.check_in_at && new Date(payload.check_out_at) <= new Date(log.check_in_at)) {
        throw { code: HttpStatusCode.BadRequest, message: 'check_out_at must be after check_in_at' }
      }

      const oldData = log.toJSON()
      await log.update({
        check_in_at: payload.check_in_at ? new Date(payload.check_in_at) : log.check_in_at,
        check_out_at: payload.check_out_at === undefined ? log.check_out_at
          : payload.check_out_at ? new Date(payload.check_out_at) : null,
        check_in_note: payload.check_in_note === undefined ? log.check_in_note : payload.check_in_note,
        check_out_note: payload.check_out_note === undefined ? log.check_out_note : payload.check_out_note,
        source: 'HR_CORRECTION',
        recorded_by_user_id: req.user.id
      })

      await createAuditLog({
        userId: req.user.id,
        action: 'UPDATE',
        entity: 'AttendanceLog',
        entityId: log.id,
        oldData,
        newData: { ...log.toJSON(), correction_reason: payload.reason }
      })

      return res.status(HttpStatusCode.Ok).json(api(log, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  // --- adjustment -----------------------------------------------------------

  static async createAttendanceAdjustment(req, res, next) {
    try {
      const payload = validateRequest(createAdjustmentSchema, { body: req.body })
      const employeeId = payload.employee_id || selfEmployeeId(req)

      if (payload.employee_id && payload.employee_id !== req.user.employeeId) {
        if (!(req.user.permissions || []).includes(ADJUST_DECIDE_PERMISSION)) {
          throw { code: HttpStatusCode.Forbidden, message: `Permission required: ${ADJUST_DECIDE_PERMISSION}` }
        }
      }
      await assertEmployee(employeeId)
      // Periode CLOSED sengaja tidak ditolak di sini: adjustment adalah satu-satunya
      // jalur koreksi setelah periode dibekukan (roadmap §3 aturan 4).

      const adjustment = await AttendanceAdjustment.create({
        id: cuid(),
        employee_id: employeeId,
        attendance_date: payload.attendance_date,
        type: payload.type,
        requested_from: payload.requested_from ? new Date(payload.requested_from) : null,
        requested_to: payload.requested_to ? new Date(payload.requested_to) : null,
        reason: payload.reason,
        status: 'PENDING',
        requested_by: req.user.id
      })

      await createAuditLog({
        userId: req.user.id,
        action: 'CREATE',
        entity: 'AttendanceAdjustment',
        entityId: adjustment.id,
        newData: adjustment.toJSON()
      })

      return res.status(HttpStatusCode.Created).json(api(adjustment, HttpStatusCode.Created))
    } catch (err) {
      return next(err)
    }
  }

  static async getAttendanceAdjustments(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      // Karyawan biasa hanya melihat adjustment miliknya; `where.employee_id`
      // dari query tidak boleh melebarkan batas itu.
      const scope = buildAdjustmentScope(req.user.permissions || [], req.user.employeeId)
      const where = { ...(scope || {}) }
      if (req.query.status) where.status = req.query.status
      if (req.query.employee_id && !scope) where.employee_id = req.query.employee_id
      if (req.query.period) {
        const { startDate, endDate } = periodRange(parsePeriod(req.query.period))
        where.attendance_date = { [Op.between]: [startDate, endDate] }
      }

      const result = await AttendanceAdjustment.findAndCountAll({
        where,
        include: [employeeInclude, { model: db.User, as: 'requester', attributes: ['id', 'email'], required: false }],
        order: [['created_at', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })

      return res.status(HttpStatusCode.Ok).json(api({
        count: result.count,
        rows: result.rows,
        per_page: perPage,
        page
      }, HttpStatusCode.Ok, { req }))
    } catch (err) {
      return next(err)
    }
  }

  static async decideAttendanceAdjustment(req, res, next) {
    try {
      const payload = validateRequest(decideAdjustmentSchema, { body: req.body })
      const adjustment = await AttendanceAdjustment.findByPk(req.params.id)
      if (!adjustment) throw { code: HttpStatusCode.NotFound, message: 'Attendance adjustment not found' }
      if (adjustment.status !== 'PENDING') {
        throw { code: HttpStatusCode.Conflict, message: 'Adjustment already decided' }
      }
      // Pemisahan tugas: peminta tidak boleh memutuskan sendiri.
      if (adjustment.requested_by === req.user.id) {
        throw { code: HttpStatusCode.Forbidden, message: 'Cannot decide your own adjustment' }
      }

      const oldData = adjustment.toJSON()
      await adjustment.update({
        status: payload.status,
        decided_by: req.user.id,
        decided_at: new Date(),
        decision_note: payload.decision_note || null
      })

      // Periode CLOSED dihitung ulang menjadi CLOSED baru hanya bila ada
      // persetujuan (roadmap §5.4) — bukan edit diam-diam.
      let recomputed = null
      if (payload.status === 'APPROVED') {
        // forceOpen: persetujuan adjustment adalah satu-satunya alasan angka
        // periode CLOSED dihitung ulang (roadmap §5.4), bukan edit diam-diam.
        recomputed = await recalculateSummary(
          adjustment.employee_id,
          periodOfDate(adjustment.attendance_date),
          { forceOpen: true }
        )
      }

      await createAuditLog({
        userId: req.user.id,
        action: 'UPDATE',
        entity: 'AttendanceAdjustment',
        entityId: adjustment.id,
        oldData,
        newData: { ...adjustment.toJSON(), summary_recomputed: !!recomputed }
      })

      return res.status(HttpStatusCode.Ok).json(api(adjustment, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  // --- rekap ----------------------------------------------------------------

  static async getAttendanceSummaries(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.period) where.period = parsePeriod(req.query.period)
      if (req.query.employee_id) where.employee_id = req.query.employee_id
      if (req.query.status) where.status = req.query.status

      const result = await AttendanceSummary.findAndCountAll({
        where,
        include: [employeeInclude],
        order: [['period', 'DESC'], ['employee_id', 'ASC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })

      return res.status(HttpStatusCode.Ok).json(api({
        count: result.count,
        rows: result.rows,
        per_page: perPage,
        page
      }, HttpStatusCode.Ok, { req }))
    } catch (err) {
      return next(err)
    }
  }

  static async getAttendanceSummaryById(req, res, next) {
    try {
      const summary = await AttendanceSummary.findOne({
        where: { id: req.params.id },
        include: [employeeInclude, { model: db.User, as: 'closer', attributes: ['id', 'email'], required: false }]
      })
      if (!summary) throw { code: HttpStatusCode.NotFound, message: 'Attendance summary not found' }
      const { startDate, endDate } = periodRange(summary.period)
      const days = await collectDayRows({
        employee: await db.Employee.findByPk(summary.employee_id),
        startDate,
        endDate
      })
      return res.status(HttpStatusCode.Ok).json(api({
        data: { summary, calculated: summarizeDays(days), days }
      }, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async generateAttendanceSummaries(req, res, next) {
    try {
      const payload = validateRequest(generateSummarySchema, { body: req.body })
      const employees = payload.employee_id
        ? [await db.Employee.findByPk(payload.employee_id)]
        : await activeEmployees()

      if (payload.employee_id && !employees[0]) {
        throw { code: HttpStatusCode.NotFound, message: 'Employee not found' }
      }

      let generated = 0
      const skipped = []
      for (const employee of employees) {
        if (!employee) continue
        const outcome = await recalculateSummary(employee.id, payload.period)
        if (outcome) generated += 1
        else skipped.push({ employee_id: employee.id, reason: 'PERIOD_CLOSED' })
      }

      return res.status(HttpStatusCode.Ok).json(api({
        data: { period: payload.period, generated, skipped }
      }, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async closeAttendanceSummary(req, res, next) {
    try {
      const payload = validateRequest(closeSummarySchema, { body: req.body || {} })
      const summary = await AttendanceSummary.findByPk(req.params.id)
      if (!summary) throw { code: HttpStatusCode.NotFound, message: 'Attendance summary not found' }
      if (summary.status === 'CLOSED') {
        throw { code: HttpStatusCode.Conflict, message: 'Period already closed' }
      }

      // Bekukan angka terbaru, bukan angka lama saat baris dibuat.
      await recalculateSummary(summary.employee_id, summary.period, { forceOpen: true })
      const refreshed = await AttendanceSummary.findByPk(summary.id)
      const oldData = refreshed.toJSON()

      await refreshed.update({
        status: 'CLOSED',
        closed_at: new Date(),
        closed_by: req.user.id
      })

      await createAuditLog({
        userId: req.user.id,
        action: 'UPDATE',
        entity: 'AttendanceSummary',
        entityId: refreshed.id,
        oldData,
        newData: { ...refreshed.toJSON(), close_note: payload.note || null }
      })

      return res.status(HttpStatusCode.Ok).json(api(refreshed, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  // --- laporan --------------------------------------------------------------

  /**
   * On-demand, tanpa precompute (roadmap §5.5). Skala <50 karyawan: satu
   * agregasi per karyawan selesai cepat dan memakai logika yang sudah diuji.
   * shortcut: jadi lambat di atas ~200 karyawan; upgrade ke query agregat SQL
   * bulk seperti src/modules/dashboard/controller.js.
   */
  static async reportLate(req, res, next) {
    try {
      const period = parsePeriod(req.query.period)
      const rows = await buildPeriodRows(period)

      const late = rows
        .filter((row) => row.summary.late_count > 0)
        .map((row) => ({
          employee_id: row.employee.id,
          employee_code: row.employee.employee_code,
          name: `${row.employee.first_name} ${row.employee.last_name}`,
          late_count: row.summary.late_count,
          late_minutes: row.summary.late_minutes,
          late_dates: row.days.filter((day) => day.late_minutes > 0)
            .map((day) => ({ date: day.date, late_minutes: day.late_minutes }))
        }))
        .sort((a, b) => b.late_minutes - a.late_minutes)

      return res.status(HttpStatusCode.Ok).json(api({ data: { period, count: late.length, rows: late } }, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async exportSummary(req, res, next) {
    try {
      const period = parsePeriod(req.query.period)
      const rows = await buildPeriodRows(period)

      const csv = await createTabularCsv({
        sheetName: `Attendance ${period}`,
        columns: [
          { header: 'Employee Code', key: 'employee_code', width: 18 },
          { header: 'Name', key: 'name', width: 28 },
          { header: 'Work Days', key: 'work_days', width: 12 },
          { header: 'Present', key: 'present_days', width: 10 },
          { header: 'Late Count', key: 'late_count', width: 12 },
          { header: 'Late Minutes', key: 'late_minutes', width: 14 },
          { header: 'Early Leave Count', key: 'early_leave_count', width: 20 },
          { header: 'Absent Days', key: 'absent_days', width: 13 },
          { header: 'Leave Days', key: 'leave_days', width: 12 },
          { header: 'Outside Days', key: 'outside_days', width: 13 },
          { header: 'Overtime Hours', key: 'overtime_hours', width: 15 },
          { header: 'Holiday Worked Hours', key: 'holiday_worked_hours', width: 21 }
        ],
        rows: rows.map((row) => ({
          employee_code: row.employee.employee_code,
          name: `${row.employee.first_name} ${row.employee.last_name}`,
          ...row.summary
        }))
      })

      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="attendance-${period}.csv"`)
      return res.status(HttpStatusCode.Ok).send(csv)
    } catch (err) {
      return next(err)
    }
  }

  // --- shift ----------------------------------------------------------------

  static async getShifts(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.status !== undefined) where.status = req.query.status === 'true'
      if (req.query.branch_id) where.branch_id = req.query.branch_id

      const result = await db.Shift.findAndCountAll({
        where,
        include: [{ model: db.Branch, as: 'branch', attributes: ['id', 'name'], required: false }],
        order: [['name', 'ASC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })

      return res.status(HttpStatusCode.Ok).json(api({
        count: result.count,
        rows: result.rows,
        per_page: perPage,
        page
      }, HttpStatusCode.Ok, { req }))
    } catch (err) {
      return next(err)
    }
  }

  static async createShift(req, res, next) {
    try {
      const payload = validateRequest(createShiftSchema, { body: req.body })
      const shift = await db.Shift.create({
        id: cuid(),
        ...payload,
        crosses_midnight: payload.crosses_midnight ?? isCrossing(payload.start_time, payload.end_time),
        work_days: payload.work_days || [1, 2, 3, 4, 5]
      })
      await createAuditLog({
        userId: req.user.id, action: 'CREATE', entity: 'Shift', entityId: shift.id, newData: shift.toJSON()
      })
      return res.status(HttpStatusCode.Created).json(api(shift, HttpStatusCode.Created))
    } catch (err) {
      return next(err)
    }
  }

  static async updateShift(req, res, next) {
    try {
      const shift = await db.Shift.findByPk(req.params.id)
      if (!shift) throw { code: HttpStatusCode.NotFound, message: 'Shift not found' }
      const payload = validateRequest(updateShiftSchema, { body: req.body })

      const startTime = payload.start_time || shift.start_time
      const endTime = payload.end_time || shift.end_time
      if (startTime !== endTime) {
        payload.crosses_midnight = payload.crosses_midnight ?? isCrossing(startTime, endTime)
      }

      const oldData = shift.toJSON()
      await shift.update(payload)
      await createAuditLog({
        userId: req.user.id, action: 'UPDATE', entity: 'Shift', entityId: shift.id,
        oldData, newData: shift.toJSON()
      })
      return res.status(HttpStatusCode.Ok).json(api(shift, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async deleteShift(req, res, next) {
    try {
      const shift = await db.Shift.findByPk(req.params.id)
      if (!shift) throw { code: HttpStatusCode.NotFound, message: 'Shift not found' }

      const [assignmentCount, logCount] = await Promise.all([
        db.EmployeeShift.count({ where: { shift_id: shift.id } }),
        AttendanceLog.count({ where: { shift_id: shift.id } })
      ])
      if (assignmentCount > 0 || logCount > 0) {
        throw {
          code: HttpStatusCode.Conflict,
          message: 'Cannot delete a shift used by employee assignments or attendance logs'
        }
      }

      const oldData = shift.toJSON()
      await shift.destroy()
      await createAuditLog({
        userId: req.user.id, action: 'DELETE', entity: 'Shift', entityId: shift.id, oldData
      })
      return res.status(HttpStatusCode.Ok).json(api({ id: shift.id }, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async getEmployeeShifts(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.employee_id) where.employee_id = req.query.employee_id

      const result = await db.EmployeeShift.findAndCountAll({
        where,
        include: [employeeInclude, shiftInclude],
        order: [['employee_id', 'ASC'], ['effective_from', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })

      return res.status(HttpStatusCode.Ok).json(api({
        count: result.count,
        rows: result.rows,
        per_page: perPage,
        page
      }, HttpStatusCode.Ok, { req }))
    } catch (err) {
      return next(err)
    }
  }

  static async assignEmployeeShift(req, res, next) {
    try {
      const payload = validateRequest(assignShiftSchema, { body: req.body })
      await assertEmployee(payload.employee_id)

      const shift = await db.Shift.findByPk(payload.shift_id)
      if (!shift || !shift.status) {
        throw { code: HttpStatusCode.BadRequest, message: 'Shift does not exist or is inactive' }
      }

      // Tumpang tindih rentang membuat tanggal mana yang berlaku jadi tebakan.
      const overlapping = await db.EmployeeShift.findOne({
        where: {
          employee_id: payload.employee_id,
          effective_from: { [Op.lte]: payload.effective_to || '9999-12-31' },
          [Op.or]: [{ effective_to: null }, { effective_to: { [Op.gte]: payload.effective_from } }]
        },
        attributes: ['id', 'effective_from', 'effective_to']
      })
      if (overlapping) {
        throw {
          code: HttpStatusCode.Conflict,
          message: 'Another shift is already assigned for part of this period'
        }
      }

      const assignment = await db.EmployeeShift.create({
        id: cuid(),
        employee_id: payload.employee_id,
        shift_id: payload.shift_id,
        effective_from: payload.effective_from,
        effective_to: payload.effective_to || null
      })

      await createAuditLog({
        userId: req.user.id, action: 'CREATE', entity: 'EmployeeShift',
        entityId: assignment.id, newData: assignment.toJSON()
      })
      return res.status(HttpStatusCode.Created).json(api(assignment, HttpStatusCode.Created))
    } catch (err) {
      return next(err)
    }
  }
}

// --- pembantu internal -------------------------------------------------------

/** end_time <= start_time berarti shift melewati tengah malam. */
const isCrossing = (startTime, endTime) => {
  const start = parseTimeToMinutes(startTime)
  const end = parseTimeToMinutes(endTime)
  if (start === null || end === null) return false
  return end <= start
}

/** Semua baris harian + rekap untuk satu periode, semua karyawan aktif. */
const buildPeriodRows = async (period) => {
  const { startDate, endDate } = periodRange(period)
  const employees = await activeEmployees()
  const rows = []
  for (const employee of employees) {
    const days = await collectDayRows({ employee, startDate, endDate })
    rows.push({ employee, days, summary: summarizeDays(days) })
  }
  return rows
}

module.exports = Controller
// Dipakai job attendance-day-close lewat src/modules/attendance/service.js.
module.exports.buildPeriodRows = buildPeriodRows
