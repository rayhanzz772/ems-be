'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class PayrollItemLine extends Model {
    static associate(models) {
      PayrollItemLine.belongsTo(models.PayrollItem, { foreignKey: 'item_id', as: 'item' })
    }
  }

  PayrollItemLine.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    item_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'payroll_items', key: 'id' } },
    component_id: { type: DataTypes.STRING, allowNull: true },
    component_code_snapshot: { type: DataTypes.STRING(50), allowNull: false },
    label_snapshot: { type: DataTypes.STRING(255), allowNull: false },
    side: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [['EARNING', 'DEDUCTION', 'COMPANY']] } },
    amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    quantity: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    rate: { type: DataTypes.DECIMAL(14, 4), allowNull: true },
    source: { type: DataTypes.STRING(30), allowNull: false },
    display_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayrollItemLine',
    tableName: 'payroll_item_lines',
    underscored: true,
    timestamps: false,
    indexes: [{ fields: ['item_id'], name: 'payroll_item_lines_item_idx' }]
  })

  return PayrollItemLine
}
