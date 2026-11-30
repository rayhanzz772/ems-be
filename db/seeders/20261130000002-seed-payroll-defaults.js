'use strict'

const cuid = require('cuid')

/**
 * Konfigurasi dan komponen default. Regulasi PPh21/BPJS sengaja TIDAK di-seed:
 * tarif tidak boleh dikarang. Admin mengisinya lewat /payroll/regulations
 * dengan sumber dan tanggal berlaku (docs/payroll-regulations.md).
 */
const components = [
  ['POSITION_ALLOWANCE', 'Position Allowance', 'EARNING', 'FIXED', 0],
  ['TRANSPORT_ALLOWANCE', 'Transportation Allowance', 'EARNING', 'FIXED', 0],
  ['MEAL_ALLOWANCE', 'Meal Allowance', 'EARNING', 'FIXED', 0],
  ['FIXED_ALLOWANCE', 'Fixed Allowance', 'EARNING', 'FIXED', 0],
  ['OTHER_EARNING', 'Other Earnings', 'EARNING', 'FIXED', 0],
  ['OVERTIME', 'Overtime', 'EARNING', 'PER_HOUR', 0],
  ['HOLIDAY_OVERTIME', 'Holiday Overtime', 'EARNING', 'PER_HOUR', 0],
  ['UNPAID_LEAVE', 'Unpaid Leave', 'DEDUCTION', 'VARIABLE', 0],
  ['LATE_DEDUCTION', 'Late Attendance', 'DEDUCTION', 'VARIABLE', 0],
  ['PENALTY', 'Penalty', 'DEDUCTION', 'VARIABLE', 0],
  ['OTHER_DEDUCTION', 'Other Deductions', 'DEDUCTION', 'VARIABLE', 0],
  ['PPH21', 'Income Tax (PPh 21)', 'DEDUCTION', 'REGULATED', 0],
  ['BPJS_KESEHATAN', 'BPJS Kesehatan', 'DEDUCTION', 'REGULATED', 0],
  ['BPJS_KETENAGAKERJAAN', 'BPJS Ketenagakerjaan', 'DEDUCTION', 'REGULATED', 0]
]

module.exports = {
  async up(queryInterface, Sequelize) {
    const now = new Date()

    const existingConfig = await queryInterface.sequelize.query(
      `SELECT id FROM payroll_configurations WHERE name = 'DEFAULT' LIMIT 1`,
      { type: Sequelize.QueryTypes.SELECT }
    )
    if (existingConfig.length === 0) {
      await queryInterface.bulkInsert('payroll_configurations', [{
        id: cuid(),
        name: 'DEFAULT',
        pay_frequency: 'MONTHLY',
        cutoff_day: 25,
        currency: 'IDR',
        standard_working_hours: 8,
        working_days: [1, 2, 3, 4, 5],
        overtime_enabled: true,
        overtime_component_code: 'OVERTIME',
        holiday_overtime_component_code: 'HOLIDAY_OVERTIME',
        unpaid_leave_component_code: 'UNPAID_LEAVE',
        unpaid_leave_type_codes: null,
        enable_late_deduction: false,
        late_deduction_per_minute: null,
        rounding_mode: 'HALF_UP',
        status: true,
        created_at: now,
        updated_at: now
      }])
    }

    const existing = await queryInterface.sequelize.query(
      `SELECT code FROM salary_components`,
      { type: Sequelize.QueryTypes.SELECT }
    )
    const known = new Set(existing.map((row) => row.code))
    const rows = []
    components.forEach(([code, name, type, calculationType, value], index) => {
      if (known.has(code)) return
      rows.push({
        id: cuid(),
        code,
        name,
        type,
        calculation_type: calculationType,
        value,
        basis: 'BASE',
        is_taxable: type === 'EARNING',
        bpjs_scheme: null,
        bpjs_borne_by: null,
        bpjs_percentage: null,
        display_order: index + 1,
        status: true,
        created_at: now,
        updated_at: now
      })
    })
    if (rows.length) await queryInterface.bulkInsert('salary_components', rows)

    console.log(`Payroll defaults: configuration ${existingConfig.length ? 'sudah ada' : 'dibuat'}, ${rows.length} komponen dibuat.`)
  },

  async down(queryInterface) {
    const codes = components.map(([code]) => code)
    const placeholders = codes.map((_, index) => `$${index + 1}`).join(', ')
    await queryInterface.sequelize.query(
      `DELETE FROM employee_salary_components WHERE component_id IN (SELECT id FROM salary_components WHERE code IN (${placeholders}))`,
      { bind: codes }
    )
    await queryInterface.sequelize.query(
      `DELETE FROM salary_components WHERE code IN (${placeholders})`,
      { bind: codes }
    )
    await queryInterface.sequelize.query(`DELETE FROM payroll_configurations WHERE name = 'DEFAULT'`)
  }
}
