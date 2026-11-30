'use strict'

/**
 * Fase 4 — konfigurasi payroll, komponen, dan struktur gaji.
 *
 * Regulasi (PPh 21/BPJS) sengaja dipisah dari komponen gaji: tarif berubah
 * menurut waktu dan harus punya sumber. Engine menolak menghitung baris
 * REGULATED bila tidak ada konfigurasi yang berlaku — tidak ada angka
 * yang dikarang di kode.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const timestamps = {
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW }
    }

    await queryInterface.createTable('payroll_configurations', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      name: { type: Sequelize.STRING(100), allowNull: false, defaultValue: 'DEFAULT' },
      pay_frequency: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'MONTHLY' },
      cutoff_day: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 25 },
      currency: { type: Sequelize.STRING(3), allowNull: false, defaultValue: 'IDR' },
      standard_working_hours: { type: Sequelize.DECIMAL(5, 2), allowNull: false, defaultValue: 8 },
      working_days: { type: Sequelize.ARRAY(Sequelize.INTEGER), allowNull: false, defaultValue: [1, 2, 3, 4, 5] },
      overtime_enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      overtime_component_code: { type: Sequelize.STRING(50), allowNull: false, defaultValue: 'OVERTIME' },
      holiday_overtime_component_code: { type: Sequelize.STRING(50), allowNull: false, defaultValue: 'HOLIDAY_OVERTIME' },
      unpaid_leave_component_code: { type: Sequelize.STRING(50), allowNull: false, defaultValue: 'UNPAID_LEAVE' },
      // Kode leave_type yang cutinya tidak dibayar. Kosong = tidak ada potongan.
      unpaid_leave_type_codes: { type: Sequelize.JSONB, allowNull: true },
      enable_late_deduction: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      late_deduction_per_minute: { type: Sequelize.DECIMAL(14, 2), allowNull: true },
      rounding_mode: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'HALF_UP' },
      status: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps
    })

    await queryInterface.createTable('payroll_regulations', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      kind: { type: Sequelize.STRING(20), allowNull: false },
      effective_from: { type: Sequelize.DATEONLY, allowNull: false },
      // Tarif, batas, PTKP, dan tabel TER milik konfigurasi, bukan engine.
      config: { type: Sequelize.JSONB, allowNull: false },
      source_label: { type: Sequelize.STRING(255), allowNull: false },
      source_url: { type: Sequelize.STRING(1000), allowNull: true },
      note: { type: Sequelize.TEXT, allowNull: true },
      status: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps
    })

    await queryInterface.createTable('salary_components', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      code: { type: Sequelize.STRING(50), allowNull: false },
      name: { type: Sequelize.STRING(255), allowNull: false },
      type: { type: Sequelize.STRING(20), allowNull: false },
      calculation_type: { type: Sequelize.STRING(25), allowNull: false },
      value: { type: Sequelize.DECIMAL(14, 2), allowNull: true },
      basis: { type: Sequelize.STRING(20), allowNull: true },
      is_taxable: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      bpjs_scheme: { type: Sequelize.STRING(30), allowNull: true },
      bpjs_borne_by: { type: Sequelize.STRING(20), allowNull: true },
      bpjs_percentage: { type: Sequelize.DECIMAL(7, 4), allowNull: true },
      display_order: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      status: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps
    })

    await queryInterface.createTable('salary_structures', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      employee_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      effective_from: { type: Sequelize.DATEONLY, allowNull: false },
      effective_to: { type: Sequelize.DATEONLY, allowNull: true },
      base_salary: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      currency: { type: Sequelize.STRING(3), allowNull: false, defaultValue: 'IDR' },
      pay_frequency: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'MONTHLY' },
      status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'DRAFT' },
      bank_name: { type: Sequelize.STRING(255), allowNull: true },
      bank_account_number: { type: Sequelize.STRING(255), allowNull: true },
      bank_account_holder: { type: Sequelize.STRING(255), allowNull: true },
      created_by: {
        type: Sequelize.STRING,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      ...timestamps
    })

    await queryInterface.createTable('employee_salary_components', {
      id: { type: Sequelize.STRING, allowNull: false, primaryKey: true },
      structure_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'salary_structures', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      component_id: {
        type: Sequelize.STRING,
        allowNull: false,
        references: { model: 'salary_components', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      value_override: { type: Sequelize.DECIMAL(14, 2), allowNull: true },
      ...timestamps
    })

    await queryInterface.addIndex('payroll_configurations', ['name'], {
      name: 'payroll_configurations_name_unique',
      unique: true
    })
    await queryInterface.addIndex('payroll_regulations', ['kind', 'effective_from'], {
      name: 'payroll_regulations_kind_effective_unique',
      unique: true
    })
    await queryInterface.addIndex('salary_components', ['code'], {
      name: 'salary_components_code_unique',
      unique: true
    })
    await queryInterface.addIndex('salary_structures', ['employee_id', 'effective_from'], {
      name: 'salary_structures_employee_effective_unique',
      unique: true
    })
    await queryInterface.addIndex('salary_structures', ['employee_id', 'status'], {
      name: 'salary_structures_employee_status_idx'
    })
    await queryInterface.addIndex('employee_salary_components', ['structure_id', 'component_id'], {
      name: 'employee_salary_components_unique',
      unique: true
    })
  },

  async down(queryInterface) {
    await queryInterface.dropTable('employee_salary_components')
    await queryInterface.dropTable('salary_structures')
    await queryInterface.dropTable('salary_components')
    await queryInterface.dropTable('payroll_regulations')
    await queryInterface.dropTable('payroll_configurations')
  }
}
