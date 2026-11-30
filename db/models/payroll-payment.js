'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class PayrollPayment extends Model {
    static associate(models) {
      PayrollPayment.belongsTo(models.PayrollRun, { foreignKey: 'run_id', as: 'run' })
      PayrollPayment.belongsTo(models.User, { foreignKey: 'recorded_by', as: 'recorder' })
    }
  }

  PayrollPayment.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    run_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'payroll_runs', key: 'id' } },
    payment_date: { type: DataTypes.DATEONLY, allowNull: false },
    payment_method: { type: DataTypes.STRING(50), allowNull: false },
    bank_reference: { type: DataTypes.STRING(255), allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'PAID' },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    note: { type: DataTypes.TEXT, allowNull: true },
    recorded_by: { type: DataTypes.STRING, allowNull: false, references: { model: 'users', key: 'id' } },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayrollPayment',
    tableName: 'payroll_payments',
    underscored: true,
    timestamps: false,
    indexes: [{ fields: ['run_id', 'created_at'], name: 'payroll_payments_run_idx' }]
  })

  return PayrollPayment
}
