'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class SalaryComponent extends Model {
    static associate(models) {
      SalaryComponent.hasMany(models.EmployeeSalaryComponent, { foreignKey: 'component_id', as: 'structureLinks' })
    }
  }

  SalaryComponent.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    code: { type: DataTypes.STRING(50), allowNull: false },
    name: { type: DataTypes.STRING(255), allowNull: false },
    type: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [['EARNING', 'DEDUCTION']] } },
    calculation_type: {
      type: DataTypes.STRING(25),
      allowNull: false,
      validate: { isIn: [['FIXED', 'PERCENTAGE_OF_BASE', 'PER_HOUR', 'PER_DAY', 'VARIABLE', 'REGULATED']] }
    },
    value: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    basis: { type: DataTypes.STRING(20), allowNull: true },
    is_taxable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    bpjs_scheme: { type: DataTypes.STRING(30), allowNull: true },
    bpjs_borne_by: { type: DataTypes.STRING(20), allowNull: true },
    bpjs_percentage: { type: DataTypes.DECIMAL(7, 4), allowNull: true },
    display_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'SalaryComponent',
    tableName: 'salary_components',
    underscored: true,
    indexes: [{ unique: true, fields: ['code'], name: 'salary_components_code_unique' }]
  })

  return SalaryComponent
}
