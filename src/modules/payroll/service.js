'use strict'

const { HttpStatusCode } = require('axios')
const { Op } = require('sequelize')
const db = require('../../../db/models')
const {
  countWorkDaysForEmployee,
  periodRange
} = require('../attendance/service')

const parsePage = (value, fallback, maximum = Number.MAX_SAFE_INTEGER) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, maximum) : fallback
}

const dateOnly = (value) => {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10)
  return date.toISOString().slice(0, 10)
}

const getActiveConfiguration = async (transaction = null) => {
  const config = await db.PayrollConfiguration.findOne({
    where: { name: 'DEFAULT', status: true },
    transaction
  })
  if (!config) {
    throw {
      code: HttpStatusCode.NotFound,
      message: 'Active payroll configuration not found; seed payroll_configurations first'
    }
  }
  return config.get({ plain: true })
}

/**
 * Regulasi yang berlaku pada tanggalберakhir periode. Engine tidak memilih
 * tarif sendiri: yang dipilih di sini lalu dibekukan sebagai snapshot.
 */
const getRegulationsSnapshot = async (endDate, { transaction = null, required = false } = {}) => {
  const rows = await Promise.all(['PPH21', 'BPJS'].map((kind) =>
    db.PayrollRegulation.findOne({
      where: {
        kind,
        status: true,
        effective_from: { [Op.lte]: dateOnly(endDate) }
      },
      order: [['effective_from', 'DESC']],
      transaction
    })
  ))

  const snapshot = {
    pph21: rows[0] ? rows[0].config : null,
    bpjs: rows[1] ? rows[1].config : null,
    sources: rows.filter(Boolean).map((row) => ({
      kind: row.kind,
      effective_from: row.effective_from,
      source_label: row.source_label,
      source_url: row.source_url
    }))
  }
  if (required && !snapshot.pph21 && !snapshot.bpjs) {
    throw {
      code: HttpStatusCode.Conflict,
      message: 'No PPh21/BPJS regulation is configured; cannot calculate REGULATED components'
    }
  }
  return snapshot
}

/** Struktur aktif yang berlaku untuk rentang periode. Effective-dated. */
const resolveStructure = async (employeeId, period, { transaction = null } = {}) => {
  const { startDate, endDate } = periodRange(period)
  const structure = await db.SalaryStructure.findOne({
    where: {
      employee_id: employeeId,
      status: 'ACTIVE',
      effective_from: { [Op.lte]: endDate },
      [Op.or]: [{ effective_to: null }, { effective_to: { [Op.gte]: startDate } }]
    },
    order: [['effective_from', 'DESC']],
    transaction
  })
  return structure ? structure.get({ plain: true }) : null
}

/**
 * Komponen yang melekat pada struktur. Override per karyawan diubah jadi peta
 `code -> amount` supaya calculator tetap menerima snapshot polos.
 */
const getComponentSnapshot = async (structureId, { transaction = null, components = null } = {}) => {
  const source = components || await db.SalaryComponent.findAll({
    where: components ? {} : { status: true },
    order: [['display_order', 'ASC']],
    transaction
  })
  const all = source.map((row) => (typeof row.get === 'function' ? row.get({ plain: true }) : row))

  const links = structureId
    ? await db.EmployeeSalaryComponent.findAll({ where: { structure_id: structureId }, transaction })
    : []
  const byId = new Map(all.map((row) => [row.id, row]))
  const selected = links.length
    ? links.map((link) => byId.get(link.component_id)).filter(Boolean)
    : all
  const overrides = {}
  for (const link of links) {
    if (link.value_override == null) continue
    const component = byId.get(link.component_id)
    if (component) overrides[component.code] = link.value_override
  }

  return { components: selected, overrides }
}

/**
 * Cuti tidak dibayar: dari leave_requests APPROVED saja. Pending/rejected
 * sengaja diabaikan. Tanpa kode di konfigurasi, leave_type dengan
 * requires_balance = false yang dipakai (artinya tidak memotong saldo).
 */
const countUnpaidLeaveDays = async ({ employee, period, config, transaction = null }) => {
  const configuredCodes = Array.isArray(config.unpaid_leave_type_codes)
    ? config.unpaid_leave_type_codes.map((code) => String(code).trim().toLowerCase())
    : []
  if (configuredCodes.length === 0 && config.unpaid_leave_type_codes != null) return 0

  const { startDate, endDate } = periodRange(period)
  const requests = await db.LeaveRequest.findAll({
    where: {
      employee_id: employee.id,
      status: 'APPROVED',
      start_date: { [Op.lte]: endDate },
      end_date: { [Op.gte]: startDate }
    },
    include: [{ model: db.LeaveType, as: 'leave_type', required: false }],
    transaction
  })

  let days = 0
  for (const request of requests) {
    const type = request.leave_type
    const name = String(type?.name || '').trim().toLowerCase()
    const isUnpaid = configuredCodes.length
      ? configuredCodes.includes(name)
      : type && type.requires_balance === false
    if (!isUnpaid) continue
    const from = String(request.start_date) > startDate ? String(request.start_date) : startDate
    const to = String(request.end_date) < endDate ? String(request.end_date) : endDate
    days += await countWorkDaysForEmployee({ employee, startDate: from, endDate: to })
  }
  return days
}

/** Hari kerja efektif karyawan dalam masa kerja yang overlap dengan periode. */
const countEmployedWorkDays = async ({ employee, structure, period }) => {
  const { startDate, endDate } = periodRange(period)
  const hire = dateOnly(employee.hire_date) || startDate
  let from = hire > startDate ? hire : startDate
  if (structure?.effective_from && String(structure.effective_from) > from) {
    from = String(structure.effective_from)
  }
  let to = endDate
  const contractEnd = dateOnly(employee.contract_end_date)
  if (contractEnd && contractEnd < to) to = contractEnd
  if (structure?.effective_to && String(structure.effective_to) < to) {
    to = String(structure.effective_to)
  }
  if (to < from) return 0
  return countWorkDaysForEmployee({ employee, startDate: from, endDate: to })
}

/**
 * Snapshot absensi yang dibekukan. `CLOSED` wajib untuk generate; preview
 * mengizinkan OPEN tetapi callee harus menandainya sebagai belum final.
 */
const getAttendanceSnapshot = async ({ employee, structure, period, config, allowOpen = false, transaction = null }) => {
  const summary = await db.AttendanceSummary.findOne({
    where: { employee_id: employee.id, period },
    transaction
  })
  if (!summary) {
    throw {
      code: HttpStatusCode.Conflict,
      message: `Attendance summary for ${period} is missing; generate and close it first`
    }
  }
  if (summary.status !== 'CLOSED' && !allowOpen) {
    throw {
      code: HttpStatusCode.Conflict,
      message: `Attendance period ${period} is not closed; close it before generating payroll`
    }
  }
  const plain = summary.get({ plain: true })
  const [unpaidLeaveDays, employedWorkDays] = await Promise.all([
    countUnpaidLeaveDays({ employee, period, config, transaction }),
    countEmployedWorkDays({ employee, structure, period })
  ])
  return {
    ...plain,
    unpaid_leave_days: unpaidLeaveDays,
    employed_work_days: employedWorkDays,
    period
  }
}

/** variable_pay APPROVED yang belum terserap run lain. */
const getVariablePayRows = async ({ employeeId, periodId, transaction = null }) => {
  const rows = await db.VariablePay.findAll({
    where: {
      employee_id: employeeId,
      period_id: periodId,
      status: 'APPROVED',
      included_run_id: null
    },
    transaction
  })
  return rows.map((row) => {
    const plain = row.get({ plain: true })
    return {
      id: plain.id,
      component_id: plain.component_id,
      code: plain.type,
      type: plain.type,
      amount: plain.amount,
      quantity: plain.quantity,
      note: plain.note
    }
  })
}

const employeeScope = async ({ scopeType = 'ALL', scopeValue = null, employeeIds = null }) => {
  const where = { status: true, employment_status: 'ACTIVE' }
  if (scopeType === 'EMPLOYEE_LIST') {
    const ids = employeeIds?.length ? employeeIds : (scopeValue ? [scopeValue] : [])
    if (ids.length === 0) return []
    where.id = { [Op.in]: ids }
  } else if (scopeType === 'BRANCH') {
    where.branch_id = scopeValue
  } else if (scopeType === 'DEPARTMENT') {
    where.department_id = scopeValue
  }
  return db.Employee.findAll({
    where,
    attributes: [
      'id', 'employee_code', 'first_name', 'last_name', 'email',
      'department_id', 'position_id', 'branch_id', 'hire_date', 'contract_end_date'
    ],
    order: [['employee_code', 'ASC']]
  })
}

const employeeInclude = {
  model: db.Employee,
  as: 'employee',
  attributes: ['id', 'employee_code', 'first_name', 'last_name', 'department_id', 'position_id', 'branch_id']
}

module.exports = {
  parsePage,
  getActiveConfiguration,
  getRegulationsSnapshot,
  resolveStructure,
  getComponentSnapshot,
  countUnpaidLeaveDays,
  countEmployedWorkDays,
  getAttendanceSnapshot,
  getVariablePayRows,
  employeeScope,
  employeeInclude,
  periodRange,
  dateOnly
}
