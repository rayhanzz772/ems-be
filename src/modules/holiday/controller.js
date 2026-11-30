'use strict'

const cuid = require('cuid')
const { Op } = require('sequelize')
const { HttpStatusCode } = require('axios')
const db = require('../../../db/models')
const { api } = require('../../utils/api')
const { validateRequest } = require('../../utils/validation')
const { createAuditLog } = require('../../utils/auditLog')
const { createHolidaySchema, updateHolidaySchema } = require('./schema')

const Holiday = db.Holiday

const parsePage = (value, fallback, maximum = Number.MAX_SAFE_INTEGER) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback
}

const branchInclude = { model: db.Branch, as: 'branch', attributes: ['id', 'name'], required: false }

/**
 * Menolak perubahan hari libur yang sudah dipakai rekap beku.
 *
 * Roadmap menaruh ini di risiko "Hari libur salah isi": satu tanggal salah
 * mengubah pembagi prorata dan tuntutan absensi seluruh perusahaan. Bila
 * periode sudah CLOSED, angkanya sudah jadi input payroll — jadi perubahan
 * libur hari itu harus lewat koreksi yang disetujui, bukan sunyi-sunyi.
 */
const assertHolidayPeriodOpen = async (date) => {
  const closedCount = await db.AttendanceSummary.count({
    where: { period: String(date).slice(0, 7), status: 'CLOSED' }
  })
  if (closedCount > 0) {
    throw {
      code: HttpStatusCode.Conflict,
      message: `Holiday falls in a closed period. Close a new payroll period before changing it.`
    }
  }
}

const assertBranch = async (branchId) => {
  if (!branchId) return
  const branch = await db.Branch.findByPk(branchId)
  if (!branch || !branch.status) {
    throw { code: HttpStatusCode.BadRequest, message: 'Branch does not exist or is inactive' }
  }
}

class Controller {
  static async getHolidays(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 20, 100)
      const where = {}

      if (req.query.year !== undefined) {
        const year = Number(req.query.year)
        if (!Number.isInteger(year) || year < 2000 || year > 9999) {
          throw { code: HttpStatusCode.BadRequest, message: 'year must be a 4-digit number' }
        }
        where.date = { [Op.between]: [`${year}-01-01`, `${year}-12-31`] }
      }
      if (req.query.type) where.type = req.query.type
      if (req.query.status !== undefined) where.status = req.query.status === 'true'
      if (req.query.branch_id) {
        where[Op.or] = [{ branch_id: null }, { branch_id: req.query.branch_id }]
      }

      const result = await Holiday.findAndCountAll({
        where,
        include: [branchInclude],
        order: [['date', 'ASC']],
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

  static async getHolidayById(req, res, next) {
    try {
      const holiday = await Holiday.findByPk(req.params.id, { include: [branchInclude] })
      if (!holiday) throw { code: HttpStatusCode.NotFound, message: 'Holiday not found' }
      return res.status(HttpStatusCode.Ok).json(api(holiday, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async createHoliday(req, res, next) {
    try {
      const payload = validateRequest(createHolidaySchema, { body: req.body })
      if (payload.type === 'LOKAL_PER_CABANG' && !payload.branch_id) {
        throw { code: HttpStatusCode.BadRequest, message: 'LOKAL_PER_CABANG requires branch_id' }
      }
      await assertBranch(payload.branch_id || null)

      const duplicate = await Holiday.findOne({ where: { date: payload.date, branch_id: payload.branch_id || null } })
      if (duplicate) {
        throw { code: HttpStatusCode.Conflict, message: 'A holiday already exists for this date and branch' }
      }

      const holiday = await Holiday.create({
        id: cuid(),
        ...payload,
        branch_id: payload.type === 'LOKAL_PER_CABANG' ? payload.branch_id : (payload.branch_id || null)
      })

      await createAuditLog({
        userId: req.user.id, action: 'CREATE', entity: 'Holiday', entityId: holiday.id, newData: holiday.toJSON()
      })
      return res.status(HttpStatusCode.Created).json(api(holiday, HttpStatusCode.Created))
    } catch (err) {
      return next(err)
    }
  }

  static async updateHoliday(req, res, next) {
    try {
      const holiday = await Holiday.findByPk(req.params.id)
      if (!holiday) throw { code: HttpStatusCode.NotFound, message: 'Holiday not found' }
      const payload = validateRequest(updateHolidaySchema, { body: req.body })

      const nextDate = payload.date || holiday.date
      const nextBranchId = payload.branch_id === undefined
        ? holiday.branch_id
        : payload.branch_id
      const nextType = payload.type || holiday.type

      if (nextType === 'LOKAL_PER_CABANG' && !nextBranchId) {
        throw { code: HttpStatusCode.BadRequest, message: 'LOKAL_PER_CABANG requires branch_id' }
      }
      if (nextType !== 'LOKAL_PER_CABANG' && nextBranchId) {
        throw { code: HttpStatusCode.BadRequest, message: 'branch_id is only valid for LOKAL_PER_CABANG' }
      }
      await assertBranch(nextBranchId || null)

      const changedDateOrScope = nextDate !== holiday.date || nextBranchId !== holiday.branch_id
      if (changedDateOrScope) {
        await assertHolidayPeriodOpen(nextDate)
        const duplicate = await Holiday.findOne({
          where: { date: nextDate, branch_id: nextBranchId || null, id: { [Op.ne]: holiday.id } }
        })
        if (duplicate) {
          throw { code: HttpStatusCode.Conflict, message: 'A holiday already exists for this date and branch' }
        }
      } else if (payload.status !== undefined && payload.status !== holiday.status) {
        // Menonaktifkan libur mengubah hari kerja efektif bulan itu.
        await assertHolidayPeriodOpen(holiday.date)
      }

      const oldData = holiday.toJSON()
      await holiday.update({ ...payload, branch_id: nextType === 'LOKAL_PER_CABANG' ? nextBranchId : null })

      await createAuditLog({
        userId: req.user.id, action: 'UPDATE', entity: 'Holiday', entityId: holiday.id,
        oldData, newData: holiday.toJSON()
      })
      return res.status(HttpStatusCode.Ok).json(api(holiday, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }

  static async deleteHoliday(req, res, next) {
    try {
      const holiday = await Holiday.findByPk(req.params.id)
      if (!holiday) throw { code: HttpStatusCode.NotFound, message: 'Holiday not found' }
      await assertHolidayPeriodOpen(holiday.date)

      const oldData = holiday.toJSON()
      await holiday.destroy()
      await createAuditLog({
        userId: req.user.id, action: 'DELETE', entity: 'Holiday', entityId: holiday.id, oldData
      })
      return res.status(HttpStatusCode.Ok).json(api({ id: holiday.id }, HttpStatusCode.Ok))
    } catch (err) {
      return next(err)
    }
  }
}

module.exports = Controller
