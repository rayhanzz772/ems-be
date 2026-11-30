'use strict'

/**
 * Patch untuk database yang sudah menjalankan seeder 20261130000004 saat ia
 * masih memfilter role EMPLOYEE. Karyawan tanpa akun (EMP23) terlewat, sehingga
 * payroll scope ALL tetap gagal dengan NO_ACTIVE_SALARY_STRUCTURE.
 *
 * Semua helper idempoten: baris yang sudah ada tidak ditimpa.
 */
const {
  activeEmployees,
  ensureShift,
  ensureAssignment,
  ensureLogs,
  closeSummaries,
  ensureSalaryStructure
} = require('./20261130000004-seed-employee-attendance')

module.exports = {
  async up() {
    const employees = await activeEmployees()
    if (!employees.length) return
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
      `Payroll prerequisites patch: ${employees.length} karyawan dicek, ` +
      `${logs} log baru, ${summaries} summary ditutup, ${structures} struktur gaji baru.`
    )
  },

  async down() {
    // Tidak membalikkan apa pun: seeder 20261130000004 yang memiliki logika
    // penghapusan. Di sini hanya menandai patch sebagai undo.
  }
}
