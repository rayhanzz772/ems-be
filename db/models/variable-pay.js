'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class VariablePay extends Model {
    static associate(models) {
      VariablePay.belongsTo(models.Employee, { foreignKey: 'employee_id', as: 'employee' })
      VariablePay.belongsTo(models.PayPeriod, { foreignKey: 'period_id', as: 'period' })
      VariablePay.belongsTo(models.SalaryComponent, { foreignKey: 'component_id', as: 'component' })
      VariablePay.belongsTo(models.PayrollRun, { foreignKey: 'included_run_id', as: 'includedRun' })
    }
  }

  VariablePay.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    employee_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'employees', key: 'id' } },
    period_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'pay_periods', key: 'id' } },
    component_id: { type: DataTypes.STRING, allowNull: true, references: { model: 'salary_components', key: 'id' } },
    type: { type: DataTypes.STRING(30), allowNull: false },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    quantity: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'PENDING' },
    approved_by: { type: DataTypes.STRING, allowNull: true, references: { model: 'users', key: 'id' } },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    included_run_id: { type: DataTypes.STRING, allowNull: true, references: { model: 'payroll_runs', key: 'id' } },
    created_by: { type: DataTypes.STRING, allowNull: true, references: { model: 'users', key: 'id' } },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'VariablePay',
    tableName: 'variable_pay',
    underscored: true,
    indexes: [
      { fields: ['employee_id', 'period_id', 'status'], name: 'variable_pay_employee_period_status_idx' },
      { fields: ['included_run_id'], name: 'variable_pay_included_run_idx' }
    ]
  })

  return VariablePay
}
