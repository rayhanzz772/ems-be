'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class PayrollConfiguration extends Model {}

  PayrollConfiguration.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    name: { type: DataTypes.STRING(100), allowNull: false, defaultValue: 'DEFAULT' },
    pay_frequency: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'MONTHLY' },
    cutoff_day: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 25 },
    currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: 'IDR' },
    standard_working_hours: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 8 },
    working_days: { type: DataTypes.ARRAY(DataTypes.INTEGER), allowNull: false, defaultValue: [1, 2, 3, 4, 5] },
    overtime_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    overtime_component_code: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'OVERTIME' },
    holiday_overtime_component_code: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'HOLIDAY_OVERTIME' },
    unpaid_leave_component_code: { type: DataTypes.STRING(50), allowNull: false, defaultValue: 'UNPAID_LEAVE' },
    unpaid_leave_type_codes: { type: DataTypes.JSONB, allowNull: true },
    enable_late_deduction: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    late_deduction_per_minute: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    rounding_mode: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'HALF_UP' },
    status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayrollConfiguration',
    tableName: 'payroll_configurations',
    underscored: true,
    indexes: [{ unique: true, fields: ['name'], name: 'payroll_configurations_name_unique' }]
  })

  return PayrollConfiguration
}
