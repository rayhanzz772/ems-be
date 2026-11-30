'use strict'

const cuid = require('cuid')
const { Op } = require('sequelize')
const db = require('../../db/models')
const { eachDate, isoWeekday, holidayDates } = require('../../src/utils/businessDate')
const { periodRange, recalculateSummary } = require('../../src/modules/attendance/service')

const PERIODS = ['2026-08', '2026-11']
const SHIFT_CODE = 'DEFAULT_WIB'
const STRUCTURE_START = '2026-01-01'
const BASE_SALARY = '10000000'
// Komponen tanpa REGULATED: seeder ini tidak mengarang tarif PPh21/BPJS.
const COMPONENT_CODES = [
  'POSITION_ALLOWANCE', 'TRANSPORT_ALLOWANCE', 'MEAL_ALLOWANCE',
  'FIXED_ALLOWANCE', 'OTHER_EARNING', 'OVERTIME', 'HOLIDAY_OVERTIME'
]

const dateOnly = (value) => {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10)
  return date.toISOString().slice(0, 10)
}
const atWib = (date, time) => new Date(`${date}T${time}:00+07:00`)

/**
 * Semua karyawan aktif, BUKAN hanya yang tertaut user role EMPLOYEE.
 *
 * Payroll `scope_type = ALL` memakai employees aktif, termasuk karyawan yang
 * belum punya akun (EMP23 di database demo). Filter role membuat mereka tetap
 * gagal dengan NO_ACTIVE_SALARY_STRUCTURE meski seeder sudah dijalankan.
 */
const activeEmployees = async () => db.Employee.findAll({
  where: { status: true, employment_status: 'ACTIVE' },
  attributes: [
    'id', 'employee_code', 'first_name', 'last_name',
    'branch_id', 'department_id', 'hire_date', 'contract_end_date'
  ],
  order: [['employee_code', 'ASC']]
})

/** Tanpa shift, collectDayRows menganggap setiap hari bukan hari kerja. */
const ensureShift = async () => {
  const [shift] = await db.Shift.findOrCreate({
    where: { code: SHIFT_CODE },
    defaults: {
      id: cuid(),
      name: 'Default WIB',
      code: SHIFT_CODE,
      branch_id: null,
      start_time: '09:00',
      end_time: '17:00',
      grace_minutes: 0,
      crosses_midnight: false,
      work_days: [1, 2, 3, 4, 5],
      status: true
    }
  })
  return shift
}

const ensureAssignment = async (employee, shift) => {
  const existing = await db.EmployeeShift.count({ where: { employee_id: employee.id } })
  if (existing > 0) return
  const hire = dateOnly(employee.hire_date)
  await db.EmployeeShift.create({
    id: cuid(),
    employee_id: employee.id,
    shift_id: shift.id,
    effective_from: hire && hire > STRUCTURE_START ? hire : STRUCTURE_START,
    effective_to: null
  })
}

/** Isi log hanya pada hari kerja efektif (weekday dikurangi libur cabang). */
const ensureLogs = async (employee, shift) => {
  const holidays = await db.Holiday.findAll({
    where: { status: true },
    attributes: ['date', 'branch_id']
  })
  const holidaySet = holidayDates(holidays, employee.branch_id)
  let created = 0

  for (const period of PERIODS) {
    const { startDate, endDate } = periodRange(period)
    for (const date of eachDate(startDate, endDate)) {
      if (!shift.work_days.includes(isoWeekday(date))) continue
      if (holidaySet.has(date)) continue
      const [log, wasCreated] = await db.AttendanceLog.findOrCreate({
        where: { employee_id: employee.id, attendance_date: date },
        defaults: {
          id: cuid(),
          employee_id: employee.id,
          attendance_date: date,
          shift_id: shift.id,
          check_in_at: atWib(date, '09:00'),
          check_out_at: atWib(date, '17:00'),
          source: 'API',
          recorded_by_user_id: null
        }
      })
      if (wasCreated) created += 1
    }
  }
  return created
}

/** Hitung ulang dengan logika attendance yang sama, lalu bekukan periodenya. */
const closeSummaries = async (employee) => {
  let closed = 0
  for (const period of PERIODS) {
    const summary = await recalculateSummary(employee.id, period)
    if (!summary) continue // sudah CLOSED: jangan diubah
    if (summary.status === 'OPEN') {
      await summary.update({ status: 'CLOSED', closed_at: new Date(), closed_by: null })
      closed += 1
    }
  }
  return closed
}

/** Error NO_ACTIVE_SALARY_STRUCTURE tidak selesai hanya dengan absensi. */
const ensureSalaryStructure = async (employee) => {
  const existing = await db.SalaryStructure.findOne({
    where: {
      employee_id: employee.id,
      status: 'ACTIVE',
      effective_from: { [Op.lte]: '2026-08-01' },
      [Op.or]: [{ effective_to: null }, { effective_to: { [Op.gte]: '2026-11-30' } }]
    }
  })
  if (existing) return false

  const structure = await db.SalaryStructure.create({
    id: cuid(),
    employee_id: employee.id,
    effective_from: STRUCTURE_START,
    effective_to: null,
    base_salary: BASE_SALARY,
    currency: 'IDR',
    pay_frequency: 'MONTHLY',
    has_npwp: true,
    status: 'ACTIVE',
    created_by: null
  })
  const components = await db.SalaryComponent.findAll({
    where: { code: { [Op.in]: COMPONENT_CODES } },
    attributes: ['id']
  })
  if (components.length) {
    await db.EmployeeSalaryComponent.bulkCreate(components.map((component) => ({
      id: cuid(),
      structure_id: structure.id,
      component_id: component.id,
      value_override: null
    })))
  }
  return true
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const employees = await activeEmployees()
    if (!employees.length) {
      console.log('Attendance seeder: tidak ada karyawan aktif, dilewati.')
      return
    }
    const shift = await ensureShift()
    let logs = 0
    let summaries = 0
    let structures = 0

    for (const employee of employees) {
      await ensureAssignment(employee, shift)
      logs += await ensureLogs(employee, shift)
      summaries += await closeSummaries(employee)
      if (await ensureSalaryStructure(employee)) structures += 1
    }

    console.log(
      `Attendance seeder: ${employees.length} karyawan aktif, ${logs} log dibuat, ` +
      `${summaries} summary ditutup, ${structures} struktur gaji dibuat.`
    )
  },

  async down(queryInterface, Sequelize) {
    const employees = await activeEmployees()
    const ids = employees.map((employee) => employee.id)
    if (!ids.length) return

    const dates = PERIODS.flatMap((period) => {
      const { startDate, endDate } = periodRange(period)
      return eachDate(startDate, endDate)
    })
    await db.AttendanceLog.destroy({
      where: {
        employee_id: { [Op.in]: ids },
        attendance_date: { [Op.in]: dates },
        source: 'API'
      }
    })
    await db.AttendanceSummary.destroy({
      where: { employee_id: { [Op.in]: ids }, period: { [Op.in]: PERIODS } }
    })
    const structures = await db.SalaryStructure.findAll({
      where: {
        employee_id: { [Op.in]: ids },
        created_by: null,
        effective_from: STRUCTURE_START
      },
      attributes: ['id']
    })
    const structureIds = structures.map((structure) => structure.id)
    if (structureIds.length) {
      await db.EmployeeSalaryComponent.destroy({
        where: { structure_id: { [Op.in]: structureIds } }
      })
    }
    await db.SalaryStructure.destroy({
      where: {
        employee_id: { [Op.in]: ids },
        created_by: null,
        effective_from: STRUCTURE_START
      }
    })
  }
}

// Dipakai seeder patch 20261130000005 untuk melengkapi data yang terlewat.
module.exports.activeEmployees = activeEmployees
module.exports.ensureShift = ensureShift
module.exports.ensureAssignment = ensureAssignment
module.exports.ensureLogs = ensureLogs
module.exports.closeSummaries = closeSummaries
module.exports.ensureSalaryStructure = ensureSalaryStructure
