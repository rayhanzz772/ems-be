'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

const money = (DataTypes) => ({ type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 })

module.exports = (sequelize, DataTypes) => {
  class PayrollItem extends Model {
    static associate(models) {
      PayrollItem.belongsTo(models.PayrollRun, { foreignKey: 'run_id', as: 'run' })
      PayrollItem.belongsTo(models.PayPeriod, { foreignKey: 'period_id', as: 'period' })
      PayrollItem.belongsTo(models.Employee, { foreignKey: 'employee_id', as: 'employee' })
      PayrollItem.belongsTo(models.SalaryStructure, { foreignKey: 'structure_id', as: 'structure' })
      PayrollItem.hasMany(models.PayrollItemLine, { foreignKey: 'item_id', as: 'lines' })
    }
  }

  PayrollItem.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    run_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'payroll_runs', key: 'id' } },
    period_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'pay_periods', key: 'id' } },
    employee_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'employees', key: 'id' } },
    structure_id: { type: DataTypes.STRING, allowNull: true, references: { model: 'salary_structures', key: 'id' } },
    base_salary_snapshot: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    structure_snapshot: { type: DataTypes.JSONB, allowNull: false },
    attendance_snapshot: { type: DataTypes.JSONB, allowNull: false },
    regulations_snapshot: { type: DataTypes.JSONB, allowNull: false },
    total_earning: money(DataTypes),
    total_deduction: money(DataTypes),
    total_tax: money(DataTypes),
    total_bpjs: money(DataTypes),
    gross: money(DataTypes),
    net_pay: money(DataTypes),
    notes: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayrollItem',
    tableName: 'payroll_items',
    underscored: true,
    timestamps: false,
    indexes: [
      { unique: true, fields: ['run_id', 'employee_id'], name: 'payroll_items_run_employee_unique' },
      { fields: ['employee_id', 'period_id'], name: 'payroll_items_employee_period_idx' }
    ]
  })

  return PayrollItem
}
