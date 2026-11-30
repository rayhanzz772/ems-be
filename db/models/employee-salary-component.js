'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class EmployeeSalaryComponent extends Model {
    static associate(models) {
      EmployeeSalaryComponent.belongsTo(models.SalaryStructure, { foreignKey: 'structure_id', as: 'structure' })
      EmployeeSalaryComponent.belongsTo(models.SalaryComponent, { foreignKey: 'component_id', as: 'component' })
    }
  }

  EmployeeSalaryComponent.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    structure_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'salary_structures', key: 'id' } },
    component_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'salary_components', key: 'id' } },
    value_override: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'EmployeeSalaryComponent',
    tableName: 'employee_salary_components',
    underscored: true,
    indexes: [{ unique: true, fields: ['structure_id', 'component_id'], name: 'employee_salary_components_unique' }]
  })

  return EmployeeSalaryComponent
}
