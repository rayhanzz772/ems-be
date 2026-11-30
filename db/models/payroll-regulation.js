'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class PayrollRegulation extends Model {}

  PayrollRegulation.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    kind: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [['PPH21', 'BPJS']] } },
    effective_from: { type: DataTypes.DATEONLY, allowNull: false },
    config: { type: DataTypes.JSONB, allowNull: false },
    source_label: { type: DataTypes.STRING(255), allowNull: false },
    source_url: { type: DataTypes.STRING(1000), allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: true },
    status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayrollRegulation',
    tableName: 'payroll_regulations',
    underscored: true,
    indexes: [{ unique: true, fields: ['kind', 'effective_from'], name: 'payroll_regulations_kind_effective_unique' }]
  })

  return PayrollRegulation
}
