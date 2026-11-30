'use strict'

const cuid = require('cuid')
const { Op } = require('sequelize')
const { HttpStatusCode } = require('axios')
const db = require('../../../db/models')
const { api } = require('../../utils/api')
const { validateRequest } = require('../../utils/validation')
const { createAuditLog } = require('../../utils/auditLog')
const { requireEmployeeId } = require('../../utils/employeeContext')
const { createTabularCsv } = require('../../utils/excel')
const { calculatePayrollItem, fromCents } = require('./calculator')
const { assertRunTransition, assertPayslipOwnership, RUN_STATUS, isEditable } = require('./state')
const { buildPayslipPdf } = require('./payslip')
const {
  parsePage,
  getActiveConfiguration,
  getRegulationsSnapshot,
  resolveStructure,
  getComponentSnapshot,
  getAttendanceSnapshot,
  getVariablePayRows,
  employeeScope,
  employeeInclude,
  periodRange,
  dateOnly
} = require('./service')
const {
  updateConfigurationSchema,
  createRegulationSchema,
  updateRegulationSchema,
  createComponentSchema,
  updateComponentSchema,
  createStructureSchema,
  updateStructureSchema,
  assignComponentsSchema,
  createPeriodSchema,
  updatePeriodSchema,
  createRunSchema,
  submitSchema,
  approveSchema,
  decisionSchema,
  finalizeSchema,
  paySchema,
  recalculateSchema,
  variablePaySchema,
  variableDecisionSchema
} = require('./schema')

const json = (res, code, data, req) => res.status(code).json(api(data, code, { req }))

const fail = (code, message) => { throw { code, message } }

const findOr404 = async (model, id, label, transaction = null) => {
  const row = await model.findByPk(id, { transaction })
  if (!row) fail(HttpStatusCode.NotFound, `${label} not found`)
  return row
}

const audit = (req, action, entity, entityId, oldData = null, newData = null, transaction = null) =>
  createAuditLog({
    userId: req.user.id,
    action,
    entity,
    entityId,
    oldData,
    newData,
    transaction
  })

const recordApproval = (run, action, from, to, req, note = null, transaction = null) =>
  db.PayrollApproval.create({
    id: cuid(),
    run_id: run.id,
    action,
    from_status: from,
    to_status: to,
    actor_user_id: req.user.id,
    note: note || null
  }, { transaction })

const runInclude = () => [
  { model: db.PayPeriod, as: 'period' },
  { model: db.User, as: 'creator', attributes: ['id', 'email'], required: false },
  { model: db.User, as: 'approver', attributes: ['id', 'email'], required: false }
]

const itemInclude = () => [
  employeeInclude,
  { model: db.PayPeriod, as: 'period' },
  { model: db.PayrollRun, as: 'run', attributes: ['id', 'status', 'approved_by', 'paid_at'] },
  { model: db.SalaryStructure, as: 'structure', required: false }
]

/** Hitung semua karyawan; tidak menulis apa pun (dipakai preview dan generate). */
const computeItems = async ({ period, employees, config, transaction = null, preview = false }) => {
  const periodLabel = String(period.start_date).slice(0, 7)
  const results = []
  const errors = []

  for (const employee of employees) {
    try {
      const structure = await resolveStructure(employee.id, periodLabel, { transaction })
      if (!structure) {
        errors.push({ employee_id: employee.id, reason: 'NO_ACTIVE_SALARY_STRUCTURE' })
        continue
      }
      const { components, overrides } = await getComponentSnapshot(structure.id, { transaction })
      const regulated = components.some((component) => component.calculation_type === 'REGULATED')
      const regulations = await getRegulationsSnapshot(period.end_date, {
        transaction,
        required: regulated
      })
      const attendance = await getAttendanceSnapshot({
        employee,
        structure,
        period: periodLabel,
        config,
        allowOpen: preview,
        transaction
      })
      const variableRows = await getVariablePayRows({
        employeeId: employee.id,
        periodId: period.id,
        transaction
      })
      const computed = calculatePayrollItem({
        structure: { ...structure, overrides },
        components,
        attendance,
        variablePay: variableRows,
        regulations,
        config,
        employment: {
          period_start: dateOnly(period.start_date),
          period_end: dateOnly(period.end_date),
          start_date: dateOnly(structure.effective_from),
          end_date: dateOnly(structure.effective_to)
        }
      })
      results.push({ employee, structure, attendance, regulations, computed, variableRows })
    } catch (err) {
      errors.push({
        employee_id: employee.id,
        employee_code: employee.employee_code,
        reason: err.message || 'CALCULATION_ERROR'
      })
    }
  }
  return { results, errors }
}

/** Kolom DB sudah DECIMAL rupiah (dari fromCents), bukan sen. */
const centsOf = (value) => Number(value == null ? 0 : String(value))

const lineValues = (itemId, line) => ({
  id: cuid(),
  item_id: itemId,
  component_id: line.component_id,
  component_code_snapshot: line.component_code,
  label_snapshot: line.label,
  side: line.side,
  amount: fromCents(line.amount_cents),
  quantity: line.quantity == null ? null : String(line.quantity),
  rate: line.rate == null ? null : String(line.rate),
  source: line.source,
  display_order: line.display_order
})

/** Satu tempat pembentuk baris agar item_id tidak pernah terlewat. */
const buildLineRows = (itemId, lines = []) => lines.map((line) => lineValues(itemId, line))

/**
 * Baris transfer massal. Rekening dibaca dari snapshot struktur pada item,
 * bukan struktur aktif: file harus sesuai data saat run dihitung.
 */
const buildDisbursementRows = (items = []) => {
  const rows = []
  const missing = []
  for (const item of items) {
    const snapshot = item.structure_snapshot || {}
    const employeeCode = item.employee?.employee_code || item.employee_id
    if (!snapshot.bank_name || !snapshot.bank_account_number || !snapshot.bank_account_holder) {
      missing.push(employeeCode)
      continue
    }
    rows.push({
      employee_code: employeeCode,
      name: `${item.employee?.first_name || ''} ${item.employee?.last_name || ''}`.trim(),
      bank_name: snapshot.bank_name,
      bank_account_number: snapshot.bank_account_number,
      bank_account_holder: snapshot.bank_account_holder,
      net: centsOf(item.net_pay)
    })
  }
  return { rows, missing }
}

const sumTotals = (results) => results.reduce((acc, entry) => {
  const value = entry.computed
  acc.total_earning += value.total_earning_cents
  acc.total_deduction += value.total_deduction_cents
  acc.total_gross += value.gross_cents
  acc.total_tax += value.total_tax_cents
  acc.total_bpjs += value.total_bpjs_cents
  acc.total_net += value.net_pay_cents
  return acc
}, {
  total_earning: 0, total_deduction: 0, total_gross: 0,
  total_tax: 0, total_bpjs: 0, total_net: 0
})

class Controller {
  // --- konfigurasi ----------------------------------------------------------

  static async getConfigurations(req, res, next) {
    try {
      const rows = await db.PayrollConfiguration.findAll({ order: [['name', 'ASC']] })
      return json(res, HttpStatusCode.Ok, rows)
    } catch (err) { return next(err) }
  }

  static async getConfigurationById(req, res, next) {
    try {
      const row = await findOr404(db.PayrollConfiguration, req.params.id, 'Payroll configuration')
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async updateConfiguration(req, res, next) {
    try {
      const payload = validateRequest(updateConfigurationSchema, req)
      const row = await findOr404(db.PayrollConfiguration, req.params.id, 'Payroll configuration')
      const oldData = row.toJSON()
      await row.update(payload)
      await audit(req, 'UPDATE', 'PayrollConfiguration', row.id, oldData, row.toJSON())
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  // --- regulasi pajak / BPJS ------------------------------------------------

  static async getRegulations(req, res, next) {
    try {
      const where = {}
      if (req.query.kind) where.kind = req.query.kind
      const rows = await db.PayrollRegulation.findAll({
        where,
        order: [['kind', 'ASC'], ['effective_from', 'DESC']]
      })
      return json(res, HttpStatusCode.Ok, rows)
    } catch (err) { return next(err) }
  }

  static async createRegulation(req, res, next) {
    try {
      const payload = validateRequest(createRegulationSchema, req)
      const row = await db.PayrollRegulation.create({ id: cuid(), ...payload })
      await audit(req, 'CREATE', 'PayrollRegulation', row.id, null, row.toJSON())
      return json(res, HttpStatusCode.Created, row)
    } catch (err) { return next(err) }
  }

  static async updateRegulation(req, res, next) {
    try {
      const payload = validateRequest(updateRegulationSchema, req)
      const row = await findOr404(db.PayrollRegulation, req.params.id, 'Payroll regulation')
      const oldData = row.toJSON()
      await row.update(payload)
      await audit(req, 'UPDATE', 'PayrollRegulation', row.id, oldData, row.toJSON())
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async deleteRegulation(req, res, next) {
    try {
      const row = await findOr404(db.PayrollRegulation, req.params.id, 'Payroll regulation')
      const oldData = row.toJSON()
      await row.destroy()
      await audit(req, 'DELETE', 'PayrollRegulation', row.id, oldData)
      return json(res, HttpStatusCode.Ok, { id: row.id })
    } catch (err) { return next(err) }
  }

  // --- komponen gaji --------------------------------------------------------

  static async getComponents(req, res, next) {
    try {
      const where = {}
      if (req.query.type) where.type = req.query.type
      if (req.query.status !== undefined) where.status = req.query.status === 'true'
      const rows = await db.SalaryComponent.findAll({ where, order: [['display_order', 'ASC'], ['code', 'ASC']] })
      return json(res, HttpStatusCode.Ok, rows)
    } catch (err) { return next(err) }
  }

  static async getComponentById(req, res, next) {
    try {
      const row = await findOr404(db.SalaryComponent, req.params.id, 'Salary component')
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async createComponent(req, res, next) {
    try {
      const payload = validateRequest(createComponentSchema, req)
      const row = await db.SalaryComponent.create({ id: cuid(), ...payload })
      await audit(req, 'CREATE', 'SalaryComponent', row.id, null, row.toJSON())
      return json(res, HttpStatusCode.Created, row)
    } catch (err) { return next(err) }
  }

  static async updateComponent(req, res, next) {
    try {
      const payload = validateRequest(updateComponentSchema, req)
      const row = await findOr404(db.SalaryComponent, req.params.id, 'Salary component')
      const oldData = row.toJSON()
      await row.update(payload)
      await audit(req, 'UPDATE', 'SalaryComponent', row.id, oldData, row.toJSON())
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async deleteComponent(req, res, next) {
    try {
      const row = await findOr404(db.SalaryComponent, req.params.id, 'Salary component')
      const used = await db.EmployeeSalaryComponent.count({ where: { component_id: row.id } })
      if (used > 0) {
        fail(HttpStatusCode.Conflict, 'Component is used by a salary structure; deactivate it instead')
      }
      const oldData = row.toJSON()
      await row.destroy()
      await audit(req, 'DELETE', 'SalaryComponent', row.id, oldData)
      return json(res, HttpStatusCode.Ok, { id: row.id })
    } catch (err) { return next(err) }
  }

  // --- struktur gaji --------------------------------------------------------

  static async getStructures(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.employee_id) where.employee_id = req.query.employee_id
      if (req.query.status) where.status = req.query.status
      const result = await db.SalaryStructure.findAndCountAll({
        where,
        include: [employeeInclude, {
          model: db.EmployeeSalaryComponent,
          as: 'components',
          include: [{ model: db.SalaryComponent, as: 'component' }]
        }],
        order: [['effective_from', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })
      return json(res, HttpStatusCode.Ok, {
        count: result.count, rows: result.rows, per_page: perPage, page
      }, req)
    } catch (err) { return next(err) }
  }

  static async getStructureById(req, res, next) {
    try {
      const row = await findOr404(db.SalaryStructure, req.params.id, 'Salary structure')
      const components = await db.EmployeeSalaryComponent.findAll({
        where: { structure_id: row.id },
        include: [{ model: db.SalaryComponent, as: 'component' }]
      })
      return json(res, HttpStatusCode.Ok, { data: { structure: row, components } })
    } catch (err) { return next(err) }
  }

  static async getStructureHistory(req, res, next) {
    try {
      const employeeId = req.params.id
      const rows = await db.SalaryStructure.findAll({
        where: { employee_id: employeeId },
        include: [employeeInclude],
        order: [['effective_from', 'DESC']]
      })
      return json(res, HttpStatusCode.Ok, rows)
    } catch (err) { return next(err) }
  }

  static async createStructure(req, res, next) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = validateRequest(createStructureSchema, req)
      await findOr404(db.Employee, payload.employee_id, 'Employee', transaction)
      const overlap = await db.SalaryStructure.findOne({
        where: {
          employee_id: payload.employee_id,
          effective_from: { [Op.lte]: payload.effective_to || '9999-12-31' },
          [Op.or]: [
            { effective_to: null },
            { effective_to: { [Op.gte]: payload.effective_from } }
          ]
        },
        transaction
      })
      if (overlap) {
        fail(HttpStatusCode.Conflict, 'Another salary structure overlaps this effective date range')
      }
      const row = await db.SalaryStructure.create({
        id: cuid(),
        ...payload,
        created_by: req.user.id
      }, { transaction })
      await audit(req, 'CREATE', 'SalaryStructure', row.id, null, row.toJSON(), transaction)
      await transaction.commit()
      return json(res, HttpStatusCode.Created, row)
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  static async updateStructure(req, res, next) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = validateRequest(updateStructureSchema, req)
      const row = await findOr404(db.SalaryStructure, req.params.id, 'Salary structure', transaction)
      const from = payload.effective_from || row.effective_from
      const to = payload.effective_to === undefined ? row.effective_to : payload.effective_to
      if (to && to < from) fail(HttpStatusCode.BadRequest, 'effective_to must be on or after effective_from')
      const overlap = await db.SalaryStructure.findOne({
        where: {
          id: { [Op.ne]: row.id },
          employee_id: row.employee_id,
          effective_from: { [Op.lte]: to || '9999-12-31' },
          [Op.or]: [{ effective_to: null }, { effective_to: { [Op.gte]: from } }]
        },
        transaction
      })
      if (overlap) fail(HttpStatusCode.Conflict, 'Another salary structure overlaps this effective date range')
      const oldData = row.toJSON()
      await row.update(payload, { transaction })
      await audit(req, 'UPDATE', 'SalaryStructure', row.id, oldData, row.toJSON(), transaction)
      await transaction.commit()
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  static async assignStructureComponents(req, res, next) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = validateRequest(assignComponentsSchema, req)
      const structure = await findOr404(db.SalaryStructure, req.params.id, 'Salary structure', transaction)
      for (const row of payload.components) {
        await findOr404(db.SalaryComponent, row.component_id, 'Salary component', transaction)
      }
      const oldRows = await db.EmployeeSalaryComponent.findAll({
        where: { structure_id: structure.id }, transaction
      })
      const oldData = oldRows.map((row) => row.toJSON())
      await db.EmployeeSalaryComponent.destroy({ where: { structure_id: structure.id }, transaction })
      const created = await db.EmployeeSalaryComponent.bulkCreate(payload.components.map((row) => ({
        id: cuid(),
        structure_id: structure.id,
        component_id: row.component_id,
        value_override: row.value_override == null ? null : String(row.value_override)
      })), { transaction })
      await audit(req, 'UPDATE', 'SalaryStructureComponents', structure.id, oldData,
        created.map((row) => row.toJSON()), transaction)
      await transaction.commit()
      return json(res, HttpStatusCode.Ok, created)
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  // --- periode --------------------------------------------------------------

  static async getPeriods(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.status) where.status = req.query.status
      if (req.query.year) {
        where.start_date = { [Op.between]: [`${req.query.year}-01-01`, `${req.query.year}-12-31`] }
      }
      const result = await db.PayPeriod.findAndCountAll({
        where,
        order: [['start_date', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })
      return json(res, HttpStatusCode.Ok, {
        count: result.count, rows: result.rows, per_page: perPage, page
      }, req)
    } catch (err) { return next(err) }
  }

  static async getPeriodById(req, res, next) {
    try {
      const row = await findOr404(db.PayPeriod, req.params.id, 'Payroll period')
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async createPeriod(req, res, next) {
    try {
      const payload = validateRequest(createPeriodSchema, req)
      const row = await db.PayPeriod.create({ id: cuid(), ...payload })
      await audit(req, 'CREATE', 'PayPeriod', row.id, null, row.toJSON())
      return json(res, HttpStatusCode.Created, row)
    } catch (err) { return next(err) }
  }

  static async updatePeriod(req, res, next) {
    try {
      const payload = validateRequest(updatePeriodSchema, req)
      const row = await findOr404(db.PayPeriod, req.params.id, 'Payroll period')
      const oldData = row.toJSON()
      await row.update(payload)
      await audit(req, 'UPDATE', 'PayPeriod', row.id, oldData, row.toJSON())
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async updatePeriodStatus(req, res, next) {
    try {
      const status = String(req.body?.status || '').toUpperCase()
      if (!['OPEN', 'CLOSED'].includes(status)) {
        fail(HttpStatusCode.BadRequest, 'status must be OPEN or CLOSED')
      }
      const row = await findOr404(db.PayPeriod, req.params.id, 'Payroll period')
      const oldData = row.toJSON()
      await row.update({ status })
      await audit(req, 'UPDATE', 'PayPeriod', row.id, oldData, row.toJSON())
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  // --- variable pay ---------------------------------------------------------

  static async getVariablePay(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.employee_id) where.employee_id = req.query.employee_id
      if (req.query.period_id) where.period_id = req.query.period_id
      if (req.query.status) where.status = req.query.status
      const result = await db.VariablePay.findAndCountAll({
        where,
        include: [employeeInclude, { model: db.PayPeriod, as: 'period' }],
        order: [['created_at', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })
      return json(res, HttpStatusCode.Ok, {
        count: result.count, rows: result.rows, per_page: perPage, page
      }, req)
    } catch (err) { return next(err) }
  }

  static async createVariablePay(req, res, next) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = validateRequest(variablePaySchema, req)
      await findOr404(db.Employee, payload.employee_id, 'Employee', transaction)
      await findOr404(db.PayPeriod, payload.period_id, 'Payroll period', transaction)
      if (payload.component_id) {
        await findOr404(db.SalaryComponent, payload.component_id, 'Salary component', transaction)
      }
      const row = await db.VariablePay.create({
        id: cuid(),
        ...payload,
        amount: String(payload.amount),
        quantity: payload.quantity == null ? null : String(payload.quantity),
        status: 'APPROVED',
        approved_by: req.user.id,
        approved_at: new Date(),
        created_by: req.user.id
      }, { transaction })
      await audit(req, 'CREATE', 'VariablePay', row.id, null, row.toJSON(), transaction)
      await transaction.commit()
      return json(res, HttpStatusCode.Created, row)
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  static async decideVariablePay(req, res, next) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = validateRequest(variableDecisionSchema, req)
      const row = await findOr404(db.VariablePay, req.params.id, 'Variable pay', transaction)
      if (row.status !== 'PENDING') {
        fail(HttpStatusCode.Conflict, `Cannot decide variable pay in status ${row.status}`)
      }
      if (row.created_by === req.user.id) {
        fail(HttpStatusCode.Forbidden, 'Requester cannot decide their own variable pay')
      }
      const oldData = row.toJSON()
      await row.update({
        status: payload.status,
        approved_by: req.user.id,
        approved_at: new Date()
      }, { transaction })
      await audit(req, 'UPDATE', 'VariablePay', row.id, oldData, row.toJSON(), transaction)
      await transaction.commit()
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  // --- run ------------------------------------------------------------------

  static async previewRun(req, res, next) {
    try {
      const payload = validateRequest(createRunSchema, req)
      const period = await findOr404(db.PayPeriod, payload.period_id, 'Payroll period')
      const config = await getActiveConfiguration()
      const employees = await employeeScope(payload)
      const { results, errors } = await computeItems({ period, employees, config, preview: true })
      const totals = sumTotals(results)
      return json(res, HttpStatusCode.Ok, {
        data: {
          period,
          employee_count: employees.length,
          calculated_count: results.length,
          errors,
          totals: {
            total_earning: fromCents(totals.total_earning),
            total_deduction: fromCents(totals.total_deduction),
            total_gross: fromCents(totals.total_gross),
            total_tax: fromCents(totals.total_tax),
            total_bpjs: fromCents(totals.total_bpjs),
            total_net: fromCents(totals.total_net)
          },
          rows: results.map((entry) => ({
            employee: entry.employee,
            structure_id: entry.structure.id,
            attendance: entry.attendance,
            lines: entry.computed.lines,
            gross: fromCents(entry.computed.gross_cents),
            total_deduction: fromCents(entry.computed.total_deduction_cents),
            net_pay: fromCents(entry.computed.net_pay_cents),
            warnings: entry.computed.warnings,
            proration: entry.computed.proration
          }))
        }
      })
    } catch (err) { return next(err) }
  }

  static async calculateRun(req, res, next) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = validateRequest(createRunSchema, req)
      const period = await findOr404(db.PayPeriod, payload.period_id, 'Payroll period', transaction)
      const existing = await db.PayrollRun.findOne({
        where: {
          period_id: period.id,
          status: { [Op.notIn]: [RUN_STATUS.VOIDED, RUN_STATUS.PAID, RUN_STATUS.REJECTED] }
        },
        transaction
      })
      if (existing) {
        fail(HttpStatusCode.Conflict,
          `An active payroll run already exists for this period (${existing.id}); use recalculate or void it`)
      }

      const config = await getActiveConfiguration(transaction)
      const employees = await employeeScope(payload)
      const run = await db.PayrollRun.create({
        id: cuid(),
        period_id: period.id,
        scope_type: payload.scope_type || 'ALL',
        scope_value: payload.scope_value || null,
        status: RUN_STATUS.DRAFT,
        created_by: req.user.id,
        notes: payload.notes || null
      }, { transaction })

      // variable_pay yang sudah diserap run ini dilepas dulu saat recalculate.
      await db.VariablePay.update(
        { status: 'APPROVED', included_run_id: null },
        { where: { included_run_id: run.id }, transaction }
      )

      const { results, errors } = await computeItems({ period, employees, config, transaction })
      if (results.length === 0 && errors.length > 0) {
        fail(HttpStatusCode.Conflict, `No payroll could be calculated: ${errors[0].reason}`)
      }
      for (const entry of results) {
        const previous = await db.PayrollItem.findOne({
          where: { run_id: run.id, employee_id: entry.employee.id }, transaction
        })
        if (previous) await previous.destroy({ transaction })
        const value = entry.computed
        const item = await db.PayrollItem.create({
          id: cuid(),
          run_id: run.id,
          period_id: period.id,
          employee_id: entry.employee.id,
          structure_id: entry.structure.id,
          base_salary_snapshot: fromCents(value.base_salary_cents),
          structure_snapshot: entry.structure,
          attendance_snapshot: entry.attendance,
          regulations_snapshot: entry.regulations,
          total_earning: fromCents(value.total_earning_cents),
          total_deduction: fromCents(value.total_deduction_cents),
          total_tax: fromCents(value.total_tax_cents),
          total_bpjs: fromCents(value.total_bpjs_cents),
          gross: fromCents(value.gross_cents),
          net_pay: fromCents(value.net_pay_cents),
          notes: value.warnings.length ? value.warnings.join('; ') : null
        }, { transaction })
        await db.PayrollItemLine.bulkCreate(buildLineRows(item.id, value.lines), { transaction })
        for (const row of entry.variableRows) {
          await db.VariablePay.update(
            { status: 'INCLUDED', included_run_id: run.id },
            { where: { id: row.id, status: 'APPROVED', included_run_id: null }, transaction }
          )
        }
      }

      const totals = sumTotals(results)
      const nextStatus = assertRunTransition({
        from: run.status, action: 'calculate', actorUserId: req.user.id,
        createdBy: run.created_by, approvedBy: run.approved_by
      })
      const oldData = run.toJSON()
      await run.update({
        status: nextStatus,
        item_count: results.length,
        total_earning: fromCents(totals.total_earning),
        total_deduction: fromCents(totals.total_deduction),
        total_gross: fromCents(totals.total_gross),
        total_tax: fromCents(totals.total_tax),
        total_bpjs: fromCents(totals.total_bpjs),
        total_net: fromCents(totals.total_net),
        calculation_snapshot: { config, period: period.toJSON(), errors },
        calculated_at: new Date()
      }, { transaction })
      await recordApproval(run, 'CALCULATE', RUN_STATUS.DRAFT, nextStatus, req, null, transaction)
      await audit(req, 'UPDATE', 'PayrollRun', run.id, oldData, run.toJSON(), transaction)
      await transaction.commit()

      return json(res, HttpStatusCode.Created, { data: { run, errors } })
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  static async getRuns(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.period_id) where.period_id = req.query.period_id
      if (req.query.status) where.status = req.query.status
      const result = await db.PayrollRun.findAndCountAll({
        where,
        include: runInclude(),
        order: [['created_at', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })
      return json(res, HttpStatusCode.Ok, {
        count: result.count, rows: result.rows, per_page: perPage, page
      }, req)
    } catch (err) { return next(err) }
  }

  static async getRunById(req, res, next) {
    try {
      const row = await db.PayrollRun.findOne({
        where: { id: req.params.id },
        include: [...runInclude(), {
          model: db.PayrollApproval,
          as: 'approvals',
          order: [['created_at', 'ASC']]
        }, {
          model: db.PayrollPayment,
          as: 'payments',
          order: [['created_at', 'ASC']]
        }]
      })
      if (!row) fail(HttpStatusCode.NotFound, 'Payroll run not found')
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async getRunItems(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const run = await findOr404(db.PayrollRun, req.params.id, 'Payroll run')
      const where = { run_id: run.id }
      if (req.query.employee_id) where.employee_id = req.query.employee_id
      const result = await db.PayrollItem.findAndCountAll({
        where,
        include: [...itemInclude(), {
          model: db.PayrollItemLine,
          as: 'lines',
          order: [['display_order', 'ASC']]
        }],
        limit: perPage,
        offset: (page - 1) * perPage,
        order: [['created_at', 'DESC']]
      })
      return json(res, HttpStatusCode.Ok, {
        count: result.count, rows: result.rows, per_page: perPage, page
      }, req)
    } catch (err) { return next(err) }
  }

  static async recalculateRun(req, res, next) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = validateRequest(recalculateSchema, req)
      const run = await findOr404(db.PayrollRun, req.params.id, 'Payroll run', transaction)
      if (!isEditable(run.status)) {
        fail(HttpStatusCode.Conflict, `Run in status ${run.status} cannot be recalculated`)
      }
      assertRunTransition({
        from: run.status, action: 'calculate', actorUserId: req.user.id,
        createdBy: run.created_by, approvedBy: run.approved_by
      })
      const period = await findOr404(db.PayPeriod, run.period_id, 'Payroll period', transaction)
      const config = await getActiveConfiguration(transaction)
      const employees = payload.employee_ids?.length
        ? await employeeScope({ scopeType: 'EMPLOYEE_LIST', employeeIds: payload.employee_ids })
        : await employeeScope({ scopeType: run.scope_type, scopeValue: run.scope_value })
      await db.VariablePay.update(
        { status: 'APPROVED', included_run_id: null },
        { where: { included_run_id: run.id }, transaction }
      )
      const { results, errors } = await computeItems({ period, employees, config, transaction })
      if (results.length === 0 && errors.length > 0) {
        fail(HttpStatusCode.Conflict, `No payroll could be calculated: ${errors[0].reason}`)
      }

      for (const entry of results) {
        const previous = await db.PayrollItem.findOne({
          where: { run_id: run.id, employee_id: entry.employee.id }, transaction
        })
        if (previous) await previous.destroy({ transaction })
        const value = entry.computed
        const item = await db.PayrollItem.create({
          id: cuid(),
          run_id: run.id,
          period_id: period.id,
          employee_id: entry.employee.id,
          structure_id: entry.structure.id,
          base_salary_snapshot: fromCents(value.base_salary_cents),
          structure_snapshot: entry.structure,
          attendance_snapshot: entry.attendance,
          regulations_snapshot: entry.regulations,
          total_earning: fromCents(value.total_earning_cents),
          total_deduction: fromCents(value.total_deduction_cents),
          total_tax: fromCents(value.total_tax_cents),
          total_bpjs: fromCents(value.total_bpjs_cents),
          gross: fromCents(value.gross_cents),
          net_pay: fromCents(value.net_pay_cents),
          notes: value.warnings.length ? value.warnings.join('; ') : null
        }, { transaction })
        await db.PayrollItemLine.bulkCreate(buildLineRows(item.id, value.lines), { transaction })
        for (const row of entry.variableRows) {
          await db.VariablePay.update(
            { status: 'INCLUDED', included_run_id: run.id },
            { where: { id: row.id, status: 'APPROVED', included_run_id: null }, transaction }
          )
        }
      }

      const totals = sumTotals(results)
      const oldData = run.toJSON()
      await run.update({
        status: RUN_STATUS.CALCULATED,
        item_count: results.length,
        total_earning: fromCents(totals.total_earning),
        total_deduction: fromCents(totals.total_deduction),
        total_gross: fromCents(totals.total_gross),
        total_tax: fromCents(totals.total_tax),
        total_bpjs: fromCents(totals.total_bpjs),
        total_net: fromCents(totals.total_net),
        calculated_at: new Date(),
        notes: payload.note || run.notes
      }, { transaction })
      await recordApproval(run, 'RECALCULATE', oldData.status, RUN_STATUS.CALCULATED, req, payload.note, transaction)
      await audit(req, 'UPDATE', 'PayrollRun', run.id, oldData, run.toJSON(), transaction)
      await transaction.commit()
      return json(res, HttpStatusCode.Ok, { data: { run, errors } })
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  /** Satu gerbang untuk semua transisi status run. */
  static async transition(req, res, next, { action, schema }) {
    const transaction = await db.sequelize.transaction()
    try {
      const payload = schema ? validateRequest(schema, req) : {}
      const run = await findOr404(db.PayrollRun, req.params.id, 'Payroll run', transaction)
      const reason = payload.reason || payload.note || null
      const nextStatus = assertRunTransition({
        from: run.status,
        action,
        actorUserId: req.user.id,
        createdBy: run.created_by,
        approvedBy: run.approved_by,
        reason
      })
      const oldData = run.toJSON()
      const patch = { status: nextStatus }
      const now = new Date()
      if (action === 'submit') { patch.submitted_at = now; patch.submitted_by = req.user.id }
      if (action === 'approve') { patch.approved_at = now; patch.approved_by = req.user.id }
      if (action === 'reject') patch.rejected_by = req.user.id
      if (action === 'finalize') { patch.finalized_at = now; patch.finalized_by = req.user.id }
      if (action === 'void') {
        patch.voided_at = now
        patch.voided_by = req.user.id
        patch.voided_reason = reason
      }
      if (action === 'reopen') {
        patch.reopened_at = now
        patch.reopened_by = req.user.id
        patch.reopened_reason = reason
      }
      if (payload.note && !patch.notes) patch.notes = payload.note

      if (action === 'void') {
        await db.VariablePay.update(
          { status: 'APPROVED', included_run_id: null },
          { where: { included_run_id: run.id }, transaction }
        )
      }

      await run.update(patch, { transaction })
      await recordApproval(run, action.toUpperCase(), oldData.status, nextStatus, req, reason, transaction)
      await audit(req, 'UPDATE', 'PayrollRun', run.id, oldData, run.toJSON(), transaction)

      let payment = null
      if (action === 'pay') {
        payment = await db.PayrollPayment.create({
          id: cuid(),
          run_id: run.id,
          payment_date: payload.payment_date,
          payment_method: payload.payment_method,
          bank_reference: payload.bank_reference || null,
          status: 'PAID',
          amount: run.total_net,
          note: payload.note || null,
          recorded_by: req.user.id
        }, { transaction })
        patch.paid_at = now
        patch.paid_by = req.user.id
        await run.update({ paid_at: now, paid_by: req.user.id }, { transaction })
      }

      await transaction.commit()
      return json(res, HttpStatusCode.Ok, { data: { run, payment } })
    } catch (err) {
      await transaction.rollback()
      return next(err)
    }
  }

  static submitRun(req, res, next) { return Controller.transition(req, res, next, { action: 'submit', schema: submitSchema }) }
  static approveRun(req, res, next) { return Controller.transition(req, res, next, { action: 'approve', schema: approveSchema }) }
  static rejectRun(req, res, next) { return Controller.transition(req, res, next, { action: 'reject', schema: decisionSchema }) }
  static finalizeRun(req, res, next) { return Controller.transition(req, res, next, { action: 'finalize', schema: finalizeSchema }) }
  static payRun(req, res, next) { return Controller.transition(req, res, next, { action: 'pay', schema: paySchema }) }
  static voidRun(req, res, next) { return Controller.transition(req, res, next, { action: 'void', schema: decisionSchema }) }
  static reopenRun(req, res, next) { return Controller.transition(req, res, next, { action: 'reopen', schema: decisionSchema }) }

  static async getApprovals(req, res, next) {
    try {
      const where = {}
      if (req.query.run_id) where.run_id = req.query.run_id
      const rows = await db.PayrollApproval.findAll({
        where,
        include: [{ model: db.User, as: 'actor', attributes: ['id', 'email'] }],
        order: [['created_at', 'ASC']]
      })
      return json(res, HttpStatusCode.Ok, rows)
    } catch (err) { return next(err) }
  }

  static async getPayments(req, res, next) {
    try {
      const where = {}
      if (req.query.run_id) where.run_id = req.query.run_id
      const rows = await db.PayrollPayment.findAll({
        where,
        include: [
          { model: db.PayrollRun, as: 'run', include: [{ model: db.PayPeriod, as: 'period' }] },
          { model: db.User, as: 'recorder', attributes: ['id', 'email'] }
        ],
        order: [['created_at', 'DESC']]
      })
      return json(res, HttpStatusCode.Ok, rows)
    } catch (err) { return next(err) }
  }

  // --- records & payslip ----------------------------------------------------

  static async getRecords(req, res, next) {
    try {
      const page = parsePage(req.query.page, 1)
      const perPage = parsePage(req.query.per_page, 10, 100)
      const where = {}
      if (req.query.run_id) where.run_id = req.query.run_id
      if (req.query.employee_id) where.employee_id = req.query.employee_id
      if (req.query.period_id) where.period_id = req.query.period_id
      const include = itemInclude()
      if (req.query.status) {
        include[2].where = { status: req.query.status }
        include[2].required = true
      }
      const result = await db.PayrollItem.findAndCountAll({
        where,
        include,
        order: [['created_at', 'DESC']],
        limit: perPage,
        offset: (page - 1) * perPage
      })
      return json(res, HttpStatusCode.Ok, {
        count: result.count, rows: result.rows, per_page: perPage, page
      }, req)
    } catch (err) { return next(err) }
  }

  static async getRecordById(req, res, next) {
    try {
      const row = await db.PayrollItem.findOne({
        where: { id: req.params.id },
        include: [...itemInclude(), {
          model: db.PayrollItemLine,
          as: 'lines',
          order: [['display_order', 'ASC']]
        }]
      })
      if (!row) fail(HttpStatusCode.NotFound, 'Payroll record not found')
      return json(res, HttpStatusCode.Ok, row)
    } catch (err) { return next(err) }
  }

  static async getMyPayslips(req, res, next) {
    try {
      const employeeId = await requireEmployeeId(req)
      const where = { employee_id: employeeId }
      if (req.query.period_id) where.period_id = req.query.period_id
      const result = await db.PayrollItem.findAndCountAll({
        where,
        include: [
          {
            model: db.PayrollRun,
            as: 'run',
            where: { status: { [Op.in]: [RUN_STATUS.FINALIZED, RUN_STATUS.PAID] } },
            required: true
          },
          { model: db.PayPeriod, as: 'period' }
        ],
        order: [['created_at', 'DESC']]
      })
      return json(res, HttpStatusCode.Ok, result.rows)
    } catch (err) { return next(err) }
  }

  /** Cek kepemilikan sebelum membaca baris gaji — gerbang anti-IDOR. */
  static async ownPayslip(req, employeeId) {
    const employee = await requireEmployeeId(req)
    assertPayslipOwnership(employee, employeeId)
    return employee
  }

  static async getPayslipById(req, res, next) {
    try {
      const item = await db.PayrollItem.findOne({
        where: { id: req.params.id },
        include: [
          { model: db.PayrollRun, as: 'run', attributes: ['id', 'status'] },
          { model: db.PayPeriod, as: 'period' },
          { model: db.PayrollItemLine, as: 'lines', order: [['display_order', 'ASC']] }
        ]
      })
      if (!item) fail(HttpStatusCode.NotFound, 'Payslip not found')
      await Controller.ownPayslip(req, item.employee_id)
      if (![RUN_STATUS.FINALIZED, RUN_STATUS.PAID].includes(item.run?.status)) {
        fail(HttpStatusCode.NotFound, 'Payslip not found')
      }
      return json(res, HttpStatusCode.Ok, item)
    } catch (err) { return next(err) }
  }

  static async exportPayslip(req, res, next) {
    try {
      const item = await db.PayrollItem.findOne({
        where: { id: req.params.id },
        include: [
          employeeInclude,
          { model: db.PayrollRun, as: 'run' },
          { model: db.PayPeriod, as: 'period' },
          {
            model: db.PayrollItemLine,
            as: 'lines',
            order: [['display_order', 'ASC']]
          }
        ]
      })
      if (!item) fail(HttpStatusCode.NotFound, 'Payslip not found')
      await Controller.ownPayslip(req, item.employee_id)
      if (![RUN_STATUS.FINALIZED, RUN_STATUS.PAID].includes(item.run?.status)) {
        fail(HttpStatusCode.NotFound, 'Payslip not found')
      }
      const format = String(req.query.format || 'pdf').toLowerCase()
      if (format === 'csv') {
        const csv = await createTabularCsv({
          sheetName: 'Payslip',
          columns: [
            { header: 'Component', key: 'label', width: 28 },
            { header: 'Side', key: 'side', width: 14 },
            { header: 'Amount', key: 'amount', width: 18 }
          ],
          rows: item.lines.map((line) => ({
            label: line.label_snapshot,
            side: line.side,
            amount: fromCents(line.amount)
          }))
        })
        res.setHeader('Content-Type', 'text/csv; charset=utf-8')
        res.setHeader('Content-Disposition', `attachment; filename="payslip-${item.id}.csv"`)
        return res.status(HttpStatusCode.Ok).send(csv)
      }
      const config = await getActiveConfiguration()
      const plain = item.toJSON()
      res.setHeader('Content-Type', 'application/pdf')
      res.setHeader('Content-Disposition', `attachment; filename="payslip-${plain.employee?.employee_code || item.id}.pdf"`)
      return buildPayslipPdf(res, {
        item: plain,
        lines: plain.lines || [],
        config,
        period: plain.period || {}
      })
    } catch (err) { return next(err) }
  }

  // --- laporan --------------------------------------------------------------

  static async getSummaryReport(req, res, next) {
    try {
      const where = {}
      if (req.query.period_id) where.period_id = req.query.period_id
      if (req.query.status) where.status = req.query.status
      const runs = await db.PayrollRun.findAll({
        where,
        include: [{ model: db.PayPeriod, as: 'period', required: true }],
        order: [['created_at', 'DESC']]
      })
      let rows = runs.map((run) => run.toJSON())
      if (req.query.period) {
        rows = rows.filter((row) => String(row.period?.start_date || '').slice(0, 7) === req.query.period)
      }
      const totals = rows.reduce((acc, row) => {
        for (const key of ['item_count', 'total_earning', 'total_deduction', 'total_gross', 'total_tax', 'total_bpjs', 'total_net']) {
          acc[key] += Number(row[key] || 0)
        }
        return acc
      }, {
        item_count: 0, total_earning: 0, total_deduction: 0,
        total_gross: 0, total_tax: 0, total_bpjs: 0, total_net: 0
      })
      return json(res, HttpStatusCode.Ok, {
        data: { rows, totals, count: rows.length }
      })
    } catch (err) { return next(err) }
  }

  static async getEmployeeHistory(req, res, next) {
    try {
      const employeeId = req.query.employee_id
      if (!employeeId) fail(HttpStatusCode.BadRequest, 'employee_id is required')
      if (!(req.user.permissions || []).includes('payroll.read')) {
        const own = await requireEmployeeId(req)
        if (own !== employeeId) fail(HttpStatusCode.Forbidden, 'Cannot view another employee payroll history')
      }
      const rows = await db.PayrollItem.findAll({
        where: { employee_id: employeeId },
        include: [itemInclude()[1], {
          model: db.PayrollRun,
          as: 'run',
          attributes: ['id', 'status', 'approved_at', 'paid_at']
        }],
        order: [['created_at', 'DESC']]
      })
      return json(res, HttpStatusCode.Ok, rows)
    } catch (err) { return next(err) }
  }

  static async getMyHistory(req, res, next) {
    try {
      req.query.employee_id = await requireEmployeeId(req)
      return await Controller.getEmployeeHistory(req, res, next)
    } catch (err) { return next(err) }
  }

  static async exportReport(req, res, next) {
    try {
      const type = String(req.query.type || 'gross').toLowerCase()
      const allowed = ['gross', 'net', 'tax', 'bpjs', 'overtime', 'payment']
      if (!allowed.includes(type)) {
        fail(HttpStatusCode.BadRequest, `type must be one of ${allowed.join(', ')}`)
      }
      const where = {}
      if (req.query.period_id) where.period_id = req.query.period_id
      if (req.query.employee_id) where.employee_id = req.query.employee_id
      const employeeFilter = { ...employeeInclude }
      if (req.query.department_id) employeeFilter.where = { department_id: req.query.department_id }
      const periodFilter = { model: db.PayPeriod, as: 'period' }
      if (req.query.period && /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.period))) {
        const { startDate, endDate } = periodRange(req.query.period)
        periodFilter.where = { start_date: { [Op.between]: [startDate, endDate] } }
      }
      const runFilter = { model: db.PayrollRun, as: 'run', attributes: ['id', 'status'] }
      if (req.query.status) runFilter.where = { status: req.query.status }
      const items = await db.PayrollItem.findAll({
        where,
        include: [employeeFilter, periodFilter, runFilter, { model: db.PayrollItemLine, as: 'lines' }],
        order: [['created_at', 'DESC']]
      })
      let rows = []
      if (type === 'gross' || type === 'net') {
        rows = items.map((item) => ({
          employee_code: item.employee?.employee_code,
          name: `${item.employee?.first_name || ''} ${item.employee?.last_name || ''}`.trim(),
          period: String(item.period?.start_date || '').slice(0, 7),
          status: item.run?.status,
          amount: type === 'gross' ? centsOf(item.gross) : centsOf(item.net_pay)
        }))
      } else {
        for (const item of items) {
          for (const line of item.lines || []) {
            const matches = type === 'tax'
              ? line.component_code_snapshot === 'PPH21'
              : type === 'bpjs'
                ? line.component_code_snapshot.startsWith('BPJS_')
                : line.source === 'ATTENDANCE' && String(line.component_code_snapshot).includes('OVERTIME')
            if (!matches) continue
            rows.push({
              employee_code: item.employee?.employee_code,
              name: `${item.employee?.first_name || ''} ${item.employee?.last_name || ''}`.trim(),
              period: String(item.period?.start_date || '').slice(0, 7),
              component: line.label_snapshot,
              amount: centsOf(line.amount)
            })
          }
        }
      }
      if (type === 'payment') {
        const payments = await db.PayrollPayment.findAll({
          include: [{ model: db.PayrollRun, as: 'run', include: [{ model: db.PayPeriod, as: 'period' }] }],
          order: [['created_at', 'DESC']]
        })
        rows = payments.map((payment) => ({
          employee_code: '-',
          name: payment.run?.period?.name || payment.run_id,
          period: String(payment.run?.period?.start_date || '').slice(0, 7),
          component: payment.payment_method,
          amount: centsOf(payment.amount)
        }))
      }

      const csv = await createTabularCsv({
        sheetName: `Payroll ${type}`,
        columns: [
          { header: 'Employee Code', key: 'employee_code', width: 20 },
          { header: 'Name', key: 'name', width: 28 },
          { header: 'Period', key: 'period', width: 12 },
          { header: 'Component', key: 'component', width: 28 },
          { header: 'Amount', key: 'amount', width: 18 }
        ],
        rows
      })
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="payroll-${type}.csv"`)
      return res.status(HttpStatusCode.Ok).send(csv)
    } catch (err) { return next(err) }
  }

  static async exportRun(req, res, next) {
    try {
      const run = await findOr404(db.PayrollRun, req.params.id, 'Payroll run')
      const items = await db.PayrollItem.findAll({
        where: { run_id: run.id },
        include: [employeeInclude],
        order: [['created_at', 'ASC']]
      })
      const csv = await createTabularCsv({
        sheetName: 'Payroll',
        columns: [
          { header: 'Employee Code', key: 'employee_code', width: 20 },
          { header: 'Name', key: 'name', width: 28 },
          { header: 'Gross', key: 'gross', width: 16 },
          { header: 'Earnings', key: 'earning', width: 16 },
          { header: 'Deductions', key: 'deduction', width: 16 },
          { header: 'Tax', key: 'tax', width: 16 },
          { header: 'BPJS', key: 'bpjs', width: 16 },
          { header: 'Net Pay', key: 'net', width: 16 }
        ],
        rows: items.map((item) => ({
          employee_code: item.employee?.employee_code,
          name: `${item.employee?.first_name || ''} ${item.employee?.last_name || ''}`.trim(),
          gross: centsOf(item.gross),
          earning: centsOf(item.total_earning),
          deduction: centsOf(item.total_deduction),
          tax: centsOf(item.total_tax),
          bpjs: centsOf(item.total_bpjs),
          net: centsOf(item.net_pay)
        }))
      })
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="payroll-run-${run.id}.csv"`)
      return res.status(HttpStatusCode.Ok).send(csv)
    } catch (err) { return next(err) }
  }

  /** CSV rekening + nominal net pay untuk transfer massal lewat bank. */
  static async exportDisbursement(req, res, next) {
    try {
      const run = await findOr404(db.PayrollRun, req.params.id, 'Payroll run')
      if (![RUN_STATUS.FINALIZED, RUN_STATUS.PAID].includes(run.status)) {
        fail(HttpStatusCode.Conflict,
          `Disbursement CSV requires FINALIZED or PAID run, got ${run.status}`)
      }
      const items = await db.PayrollItem.findAll({
        where: { run_id: run.id },
        include: [employeeInclude],
        order: [['created_at', 'ASC']]
      })
      const { rows, missing } = buildDisbursementRows(items)
      if (missing.length) {
        fail(HttpStatusCode.Conflict,
          `Bank account missing for: ${missing.join(', ')}. Update the salary structure, then reopen and recalculate the run.`)
      }
      const csv = await createTabularCsv({
        sheetName: 'Disbursement',
        columns: [
          { header: 'Employee Code', key: 'employee_code', width: 20 },
          { header: 'Name', key: 'name', width: 28 },
          { header: 'Bank Name', key: 'bank_name', width: 24 },
          { header: 'Bank Account Number', key: 'bank_account_number', width: 26 },
          { header: 'Account Holder', key: 'bank_account_holder', width: 28 },
          { header: 'Net Pay', key: 'net', width: 16 }
        ],
        rows
      })
      await audit(req, 'UPDATE', 'PayrollRun', run.id, null, { type: 'DISBURSEMENT_EXPORT' })
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="payroll-disbursement-${run.id}.csv"`)
      return res.status(HttpStatusCode.Ok).send(csv)
    } catch (err) { return next(err) }
  }
}

module.exports = Controller
module.exports.buildLineRows = buildLineRows
module.exports.buildDisbursementRows = buildDisbursementRows
