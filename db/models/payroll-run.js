'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

const userRef = (DataTypes) => ({
  type: DataTypes.STRING,
  allowNull: true,
  references: { model: 'users', key: 'id' }
})
const money = (DataTypes) => ({ type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 })

module.exports = (sequelize, DataTypes) => {
  class PayrollRun extends Model {
    static associate(models) {
      PayrollRun.belongsTo(models.PayPeriod, { foreignKey: 'period_id', as: 'period' })
      PayrollRun.belongsTo(models.User, { foreignKey: 'created_by', as: 'creator' })
      PayrollRun.belongsTo(models.User, { foreignKey: 'approved_by', as: 'approver' })
      PayrollRun.hasMany(models.PayrollItem, { foreignKey: 'run_id', as: 'items' })
      PayrollRun.hasMany(models.PayrollApproval, { foreignKey: 'run_id', as: 'approvals' })
      PayrollRun.hasMany(models.PayrollPayment, { foreignKey: 'run_id', as: 'payments' })
    }
  }

  PayrollRun.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    period_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'pay_periods', key: 'id' } },
    scope_type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'ALL' },
    scope_value: { type: DataTypes.STRING(255), allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'DRAFT' },
    item_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    total_earning: money(DataTypes),
    total_deduction: money(DataTypes),
    total_gross: money(DataTypes),
    total_tax: money(DataTypes),
    total_bpjs: money(DataTypes),
    total_net: money(DataTypes),
    calculation_snapshot: { type: DataTypes.JSONB, allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },
    calculated_at: { type: DataTypes.DATE, allowNull: true },
    submitted_at: { type: DataTypes.DATE, allowNull: true },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    finalized_at: { type: DataTypes.DATE, allowNull: true },
    paid_at: { type: DataTypes.DATE, allowNull: true },
    voided_at: { type: DataTypes.DATE, allowNull: true },
    reopened_at: { type: DataTypes.DATE, allowNull: true },
    created_by: userRef(DataTypes),
    submitted_by: userRef(DataTypes),
    approved_by: userRef(DataTypes),
    rejected_by: userRef(DataTypes),
    finalized_by: userRef(DataTypes),
    paid_by: userRef(DataTypes),
    voided_by: userRef(DataTypes),
    reopened_by: userRef(DataTypes),
    voided_reason: { type: DataTypes.TEXT, allowNull: true },
    reopened_reason: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayrollRun',
    tableName: 'payroll_runs',
    underscored: true,
    indexes: [{ fields: ['period_id', 'scope_type', 'status'], name: 'payroll_runs_period_scope_status_idx' }]
  })

  return PayrollRun
}
