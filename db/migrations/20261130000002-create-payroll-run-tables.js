'use strict'

const { Op } = require('sequelize')

/**
 * Fase 4 — periode, run, baris gaji, approval, pembayaran, dan variabel pay.
 *
 * `payroll_items` dan `payroll_item_lines` sengaja tanpa updated_at: baris yang
 * sudah dihitung adalah bukti bayar dan tidak pernah ditulis ulang. Koreksi
 * lewat void + run baru, bukan update.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const timestamps = {
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    }
    const userRef = {
      type: Sequelize.STRING,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onUpdate: 'CASCADE',
      onDelete: 'SET NULL'
    }
    const money = () => ({ type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 })

    await queryInterface.createTable('pay_periods', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      end_date: { type: Sequelize.DATEONLY, allowNull: false },
      pay_date: { type: Sequelize.DATEONLY, allowNull: false },
      status: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'OPEN' },
      note: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps
    })

    await queryInterface.createTable('payroll_runs', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      period_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'pay_periods', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      scope_type: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'ALL' },
      scope_value: { type: Sequelize.STRING(255), allowNull: true },
      status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'DRAFT' },
      item_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      total_earning: money(),
      total_deduction: money(),
      total_gross: money(),
      total_tax: money(),
      total_bpjs: money(),
      total_net: money(),
      // Snapshot konfigurasi dan regulasi yang dipakai saat hitung.
      calculation_snapshot: { type: Sequelize.JSONB, allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      calculated_at: { type: Sequelize.DATE, allowNull: true },
      submitted_at: { type: Sequelize.DATE, allowNull: true },
      approved_at: { type: Sequelize.DATE, allowNull: true },
      finalized_at: { type: Sequelize.DATE, allowNull: true },
      paid_at: { type: Sequelize.DATE, allowNull: true },
      voided_at: { type: Sequelize.DATE, allowNull: true },
      reopened_at: { type: Sequelize.DATE, allowNull: true },
      created_by: userRef,
      submitted_by: userRef,
      approved_by: userRef,
      rejected_by: userRef,
      finalized_by: userRef,
      paid_by: userRef,
      voided_by: userRef,
      reopened_by: userRef,
      voided_reason: { type: Sequelize.TEXT, allowNull: true },
      reopened_reason: { type: Sequelize.TEXT, allowNull: true },
      ...timestamps
    })

    await queryInterface.createTable('payroll_items', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      run_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'payroll_runs', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      period_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'pay_periods', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      employee_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      structure_id: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'salary_structures', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      base_salary_snapshot: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      structure_snapshot: { type: Sequelize.JSONB, allowNull: false },
      attendance_snapshot: { type: Sequelize.JSONB, allowNull: false },
      regulations_snapshot: { type: Sequelize.JSONB, allowNull: false },
      total_earning: money(),
      total_deduction: money(),
      total_tax: money(),
      total_bpjs: money(),
      gross: money(),
      net_pay: money(),
      notes: { type: Sequelize.TEXT, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.createTable('payroll_item_lines', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      item_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'payroll_items', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      component_id: { type: Sequelize.STRING, allowNull: true },
      component_code_snapshot: { type: Sequelize.STRING(50), allowNull: false },
      label_snapshot: { type: Sequelize.STRING(255), allowNull: false },
      side: { type: Sequelize.STRING(20), allowNull: false },
      amount: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      quantity: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      rate: { type: Sequelize.DECIMAL(14, 4), allowNull: true },
      source: { type: Sequelize.STRING(30), allowNull: false },
      display_order: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.createTable('variable_pay', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      employee_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      period_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'pay_periods', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      component_id: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'salary_components', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      type: { type: Sequelize.STRING(30), allowNull: false },
      amount: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      quantity: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      note: { type: Sequelize.TEXT, allowNull: true },
      status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'PENDING' },
      approved_by: userRef,
      approved_at: { type: Sequelize.DATE, allowNull: true },
      included_run_id: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'payroll_runs', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      created_by: userRef,
      ...timestamps
    })

    await queryInterface.createTable('payroll_approvals', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      run_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'payroll_runs', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      action: { type: Sequelize.STRING(20), allowNull: false },
      from_status: { type: Sequelize.STRING(20), allowNull: true },
      to_status: { type: Sequelize.STRING(20), allowNull: true },
      actor_user_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      note: { type: Sequelize.TEXT, allowNull: true },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.createTable('payroll_payments', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      run_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'payroll_runs', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      payment_date: { type: Sequelize.DATEONLY, allowNull: false },
      payment_method: { type: Sequelize.STRING(50), allowNull: false },
      bank_reference: { type: Sequelize.STRING(255), allowNull: true },
      status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'PAID' },
      amount: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      note: { type: Sequelize.TEXT, allowNull: true },
      recorded_by: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    })

    await queryInterface.addIndex('pay_periods', ['start_date', 'end_date'], {
      name: 'pay_periods_dates_unique',
      unique: true
    })
    await queryInterface.addIndex('payroll_runs', ['period_id', 'scope_type', 'status'], {
      name: 'payroll_runs_period_scope_status_idx'
    })
    await queryInterface.addIndex('payroll_items', ['run_id', 'employee_id'], {
      name: 'payroll_items_run_employee_unique',
      unique: true
    })
    await queryInterface.addIndex('payroll_items', ['employee_id', 'period_id'], {
      name: 'payroll_items_employee_period_idx'
    })
    await queryInterface.addIndex('payroll_item_lines', ['item_id'], {
      name: 'payroll_item_lines_item_idx'
    })
    await queryInterface.addIndex('variable_pay', ['employee_id', 'period_id', 'status'], {
      name: 'variable_pay_employee_period_status_idx'
    })
    // Satu baris variable_pay hanya boleh diserap satu run. Ini dijaga service
    // lewat status INCLUDED; index bukan unique karena satu run menyerap banyak baris.
    await queryInterface.addIndex('variable_pay', ['included_run_id'], {
      name: 'variable_pay_included_run_idx',
      where: { included_run_id: { [Op.ne]: null } }
    })
    await queryInterface.addIndex('payroll_approvals', ['run_id', 'created_at'], {
      name: 'payroll_approvals_run_idx'
    })
    await queryInterface.addIndex('payroll_payments', ['run_id', 'created_at'], {
      name: 'payroll_payments_run_idx'
    })
  },

  async down(queryInterface) {
    await queryInterface.dropTable('payroll_payments')
    await queryInterface.dropTable('payroll_approvals')
    await queryInterface.dropTable('variable_pay')
    await queryInterface.dropTable('payroll_item_lines')
    await queryInterface.dropTable('payroll_items')
    await queryInterface.dropTable('payroll_runs')
    await queryInterface.dropTable('pay_periods')
  }
}
