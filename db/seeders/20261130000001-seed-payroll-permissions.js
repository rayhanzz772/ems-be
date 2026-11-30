'use strict'

const cuid = require('cuid')

// [key, resource, action, description]
const payrollPermissions = [
  ['payroll.read', 'payroll', 'read', 'View payroll configurations, runs and records'],
  ['payroll.export', 'payroll', 'export', 'Export payroll runs and reports'],
  ['payroll.config.manage', 'payroll', 'config_manage', 'Manage payroll configuration and tax/BPJS regulations'],
  ['payroll.component.manage', 'payroll', 'component_manage', 'Manage salary components'],
  ['payroll.structure.manage', 'payroll', 'structure_manage', 'Manage employee salary structures'],
  ['payroll.period.manage', 'payroll', 'period_manage', 'Manage payroll periods'],
  ['payroll.run.create', 'payroll', 'run_create', 'Generate, preview, recalculate and submit payroll runs'],
  ['payroll.run.approve', 'payroll', 'run_approve', 'Approve or reject payroll runs'],
  ['payroll.run.finalize', 'payroll', 'run_finalize', 'Finalize approved payroll runs'],
  ['payroll.run.pay', 'payroll', 'run_pay', 'Mark finalized payroll runs as paid'],
  ['payroll.run.void', 'payroll', 'run_void', 'Void payroll runs and reopen finalized runs'],
  ['payroll.variable.manage', 'payroll', 'variable_manage', 'Create variable pay entries'],
  ['payroll.variable.approve', 'payroll', 'variable_approve', 'Approve or reject variable pay entries'],
  ['payroll.payslip.read_self', 'payroll', 'payslip_read_self', 'View and download own payslips']
]

const managementKeys = payrollPermissions.map(([key]) => key)
const roleKeys = {
  ADMIN: managementKeys,
  HR: [
    'payroll.read', 'payroll.export', 'payroll.component.manage', 'payroll.structure.manage',
    'payroll.period.manage', 'payroll.run.create', 'payroll.run.approve',
    'payroll.run.finalize', 'payroll.run.pay', 'payroll.run.void',
    'payroll.variable.manage', 'payroll.variable.approve', 'payroll.payslip.read_self'
  ],
  EMPLOYEE: ['payroll.payslip.read_self']
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const now = new Date()
    const existingPermissions = await queryInterface.sequelize.query(
      `SELECT id, key FROM permissions`,
      { type: Sequelize.QueryTypes.SELECT }
    )
    const permissionIds = new Map(existingPermissions.map((row) => [row.key, row.id]))

    const rows = []
    for (const [key, resource, action, description] of payrollPermissions) {
      if (permissionIds.has(key)) continue
      const id = cuid()
      permissionIds.set(key, id)
      rows.push({ id, key, resource, action, description, created_at: now, updated_at: now })
    }
    if (rows.length) await queryInterface.bulkInsert('permissions', rows)

    const roles = await queryInterface.sequelize.query(
      `SELECT id, name FROM roles`,
      { type: Sequelize.QueryTypes.SELECT }
    )
    const existingAssignments = await queryInterface.sequelize.query(
      `SELECT role_id, permission_id FROM role_permissions`,
      { type: Sequelize.QueryTypes.SELECT }
    )
    const assigned = new Set(existingAssignments.map((row) => `${row.role_id}:${row.permission_id}`))

    const assignments = []
    for (const role of roles) {
      for (const key of roleKeys[role.name] || []) {
        const permissionId = permissionIds.get(key)
        if (!permissionId) continue
        const composite = `${role.id}:${permissionId}`
        if (assigned.has(composite)) continue
        assigned.add(composite)
        assignments.push({
          id: cuid(), role_id: role.id, permission_id: permissionId,
          created_at: now, updated_at: now
        })
      }
    }
    if (assignments.length) await queryInterface.bulkInsert('role_permissions', assignments)

    console.log(
      `Payroll permissions: ${rows.length} dibuat, ${assignments.length} diberikan ke role.`
    )
  },

  async down(queryInterface, Sequelize) {
    const keys = payrollPermissions.map(([key]) => key)
    const placeholders = keys.map((_, index) => `$${index + 1}`).join(', ')
    await queryInterface.sequelize.query(
      `DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE key IN (${placeholders}))`,
      { bind: keys }
    )
    await queryInterface.sequelize.query(
      `DELETE FROM permissions WHERE key IN (${placeholders})`,
      { bind: keys }
    )
  }
}
