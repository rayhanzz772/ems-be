'use strict'

const { Op } = require('sequelize')

/**
 * Fase 3 — absensi, shift, hari libur (roadmap §3).
 *
 * Dua koreksi terhadap roadmap, keduanya karena roadmap bertabrakan dengan
 * aturannya sendiri:
 *
 * 1. `attendance_logs.created_by` dipecah jadi dua kolom. Roadmap §3 menulis satu
 *    kolom, tapi baris absensi merujuk karyawan sementara `audit_logs.user_id`
 *    merujuk user. Menyimpan ID karyawan di kolom bernama `created_by` adalah
 *    cara tautan user/employee rusak lagi (pelajaran Fase 0):
 *    - `employee_id`        → siapa yang absen
 *    - `recorded_by_user_id`→ siapa yang mencatat (NULL untuk jalur scheduler)
 *
 * 2. `holidays.date` tidak bisa unique tunggal. Aturan 4 roadmap mengizinkan
 *    tipe LOKAL_PER_CABANG punya branch_id, jadi tanggal yang sama sah ada dua
 *    baris (berbeda cabang). Unique dipecah dua, partial.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('shifts', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      name: { type: Sequelize.STRING, allowNull: false },
      code: { type: Sequelize.STRING, allowNull: false },
      branch_id: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'branches', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      start_time: { type: Sequelize.TIME, allowNull: false },
      end_time: { type: Sequelize.TIME, allowNull: false },
      grace_minutes: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      crosses_midnight: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      // Nomor hari ISO: 1 = Senin ... 7 = Minggu.
      work_days: {
        type: Sequelize.ARRAY(Sequelize.INTEGER),
        allowNull: false,
        defaultValue: [1, 2, 3, 4, 5]
      },
      status: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    // Effective-dated: absensi bulan lalu dihitung dengan shift bulan itu, bukan
    // shift hari ini (roadmap §3).
    await queryInterface.createTable('employee_shifts', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      employee_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      shift_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'shifts', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      effective_from: { type: Sequelize.DATEONLY, allowNull: false },
      effective_to: { type: Sequelize.DATEONLY, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.createTable('holidays', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      date: { type: Sequelize.DATEONLY, allowNull: false },
      name: { type: Sequelize.STRING, allowNull: false },
      type: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'NASIONAL' },
      branch_id: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'branches', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      status: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.createTable('attendance_logs', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      employee_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      // Disimpan eksplisit dari tanggal mulai shift, JANGAN diturunkan dari
      // timestamp server (risiko roadmap: absensi midnight salah tanggal).
      attendance_date: { type: Sequelize.DATEONLY, allowNull: false },
      shift_id: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'shifts', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      check_in_at: { type: Sequelize.DATE, allowNull: true },
      check_out_at: { type: Sequelize.DATE, allowNull: true },
      check_in_note: { type: Sequelize.TEXT, allowNull: true },
      check_out_note: { type: Sequelize.TEXT, allowNull: true },
      source: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'WEB' },
      // Sengaja NULL di v1 (absensi web saja). Ada supaya kiosk/mobile nanti
      // tidak butuh migrasi.
      latitude: { type: Sequelize.DECIMAL(10, 7), allowNull: true },
      longitude: { type: Sequelize.DECIMAL(10, 7), allowNull: true },
      device_info: { type: Sequelize.STRING, allowNull: true },
      recorded_by_user_id: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.createTable('attendance_adjustments', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      employee_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      attendance_date: { type: Sequelize.DATEONLY, allowNull: false },
      type: { type: Sequelize.STRING(30), allowNull: false },
      requested_from: { type: Sequelize.DATE, allowNull: true },
      requested_to: { type: Sequelize.DATE, allowNull: true },
      reason: { type: Sequelize.TEXT, allowNull: false },
      status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'PENDING' },
      requested_by: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      decided_by: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      decided_at: { type: Sequelize.DATE, allowNull: true },
      decision_note: { type: Sequelize.TEXT, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.createTable('attendance_summaries', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      employee_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      period: { type: Sequelize.STRING(7), allowNull: false },
      work_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      present_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      late_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      late_minutes: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      early_leave_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      early_leave_minutes: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      absent_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      leave_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      outside_days: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      overtime_hours: { type: Sequelize.DECIMAL(7, 2), allowNull: false, defaultValue: 0 },
      // Terpisah dari overtime_hours karena tarifnya berbeda (roadmap §3 aturan 2).
      holiday_worked_hours: { type: Sequelize.DECIMAL(7, 2), allowNull: false, defaultValue: 0 },
      status: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'OPEN' },
      closed_at: { type: Sequelize.DATE, allowNull: true },
      closed_by: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    // Satu baris per karyawan per tanggal bisnis.
    await queryInterface.addIndex('attendance_logs', ['employee_id', 'attendance_date'], {
      name: 'attendance_logs_employee_date_unique',
      unique: true
    })
    await queryInterface.addIndex('attendance_logs', ['attendance_date'], {
      name: 'attendance_logs_date_idx'
    })
    await queryInterface.addIndex('employee_shifts', ['employee_id', 'effective_from'], {
      name: 'employee_shifts_employee_effective_idx'
    })
    await queryInterface.addIndex('attendance_adjustments', ['employee_id', 'status'], {
      name: 'attendance_adjustments_employee_status_idx'
    })
    await queryInterface.addIndex('attendance_summaries', ['employee_id', 'period'], {
      name: 'attendance_summaries_employee_period_unique',
      unique: true
    })

    // Dua unique partial, bukan satu unique pada date: lihat catatan di atas.
    await queryInterface.addIndex('holidays', ['date'], {
      name: 'holidays_date_global_unique',
      unique: true,
      where: { branch_id: { [Op.eq]: null } }
    })
    await queryInterface.addIndex('holidays', ['date', 'branch_id'], {
      name: 'holidays_date_branch_unique',
      unique: true,
      where: { branch_id: { [Op.ne]: null } }
    })
  },

  async down(queryInterface) {
    await queryInterface.dropTable('attendance_summaries')
    await queryInterface.dropTable('attendance_adjustments')
    await queryInterface.dropTable('attendance_logs')
    await queryInterface.dropTable('holidays')
    await queryInterface.dropTable('employee_shifts')
    await queryInterface.dropTable('shifts')
  }
}
