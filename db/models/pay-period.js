'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class PayPeriod extends Model {
    static associate(models) {
      PayPeriod.hasMany(models.PayrollRun, { foreignKey: 'period_id', as: 'runs' })
      PayPeriod.hasMany(models.VariablePay, { foreignKey: 'period_id', as: 'variablePay' })
    }
  }

  PayPeriod.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    name: { type: DataTypes.STRING(100), allowNull: false },
    start_date: { type: DataTypes.DATEONLY, allowNull: false },
    end_date: { type: DataTypes.DATEONLY, allowNull: false },
    pay_date: { type: DataTypes.DATEONLY, allowNull: false },
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'OPEN', validate: { isIn: [['OPEN', 'CLOSED']] } },
    note: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayPeriod',
    tableName: 'pay_periods',
    underscored: true,
    indexes: [{ unique: true, fields: ['start_date', 'end_date'], name: 'pay_periods_dates_unique' }]
  })

  return PayPeriod
}
