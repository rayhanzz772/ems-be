'use strict'

const cuid = require('cuid')

// [key, resource, action, description]
const attendancePermissions = [
  ['attendance.read', 'attendance', 'read', 'View attendance logs and summaries of all employees'],
  ['attendance.read_self', 'attendance', 'read_self', 'View own attendance record'],
  ['attendance.record_self', 'attendance', 'record_self', 'Check in and check out for oneself'],
  ['attendance.update', 'attendance', 'update', 'Correct an attendance log'],
  ['attendance.export', 'attendance', 'export', 'Export attendance summary'],
  ['attendance.adjust.request', 'attendance', 'adjust_request', 'Request an attendance adjustment'],
  ['attendance.adjust.decide', 'attendance', 'adjust_decide', 'Approve or reject an attendance adjustment'],
  ['attendance.summary.close', 'attendance', 'summary_close', 'Generate and close attendance periods'],
  ['shift.read', 'shift', 'read', 'View shifts and employee shift assignments'],
  ['shift.create', 'shift', 'create', 'Create shifts'],
  ['shift.update', 'shift', 'update', 'Update shifts'],
  ['shift.delete', 'shift', 'delete', 'Delete shifts'],
  ['shift.assign', 'shift', 'assign', 'Assign a shift to an employee'],
  ['holiday.read', 'holiday', 'read', 'View holidays'],
  ['holiday.manage', 'holiday', 'manage', 'Create, update and delete holidays']
]

/**
 * Karyawan biasa hanya dapat jalur self-service.
 *
 * `attendance.read` sengaja TIDAK diberikan: seperti `employee.read` di Fase 2,
 * endpoint log absensi mengembalikan catatan kehadiran seluruh perusahaan tanpa
 * scoping. Atasan langsung belum bisa melihat timnya lewat absensi — itu butuh
 * scoping seperti buildListScope modul leave, dan belum ada permintaannya.
 *
 * `attendance.adjust.decide` juga tidak diberikan: ia hak memutuskan adjustment
 * orang lain, sama seperti leave_request.decide.
 */
const roleKeys = {
  ADMIN: attendancePermissions.map(([key]) => key),
  HR: attendancePermissions.map(([key]) => key),
  EMPLOYEE: [
    'attendance.read_self',
    'attendance.record_self',
    'attendance.adjust.request',
    'holiday.read',
    'shift.read'
  ]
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
    for (const [key, resource, action, description] of attendancePermissions) {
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
      const allowedKeys = roleKeys[role.name]
      if (!allowedKeys) continue
      for (const key of allowedKeys) {
        const permissionId = permissionIds.get(key)
        if (!permissionId) continue
        const compositeKey = `${role.id}:${permissionId}`
        if (assigned.has(compositeKey)) continue
        assigned.add(compositeKey)
        assignments.push({ id: cuid(), role_id: role.id, permission_id: permissionId, created_at: now, updated_at: now })
      }
    }
    if (assignments.length) await queryInterface.bulkInsert('role_permissions', assignments)

    console.log(
      `Attendance permissions: ${rows.length} dibuat, ${assignments.length} diberikan ke role. ` +
      `${attendancePermissions.length} key total.`
    )
  },

  async down(queryInterface, Sequelize) {
    const keys = attendancePermissions.map(([key]) => key)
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
