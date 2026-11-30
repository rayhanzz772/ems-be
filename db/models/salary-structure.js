'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class SalaryStructure extends Model {
    static associate(models) {
      SalaryStructure.belongsTo(models.Employee, { foreignKey: 'employee_id', as: 'employee' })
      SalaryStructure.belongsTo(models.User, { foreignKey: 'created_by', as: 'creator' })
      SalaryStructure.hasMany(models.EmployeeSalaryComponent, { foreignKey: 'structure_id', as: 'components' })
      SalaryStructure.hasMany(models.PayrollItem, { foreignKey: 'structure_id', as: 'payrollItems' })
    }
  }

  SalaryStructure.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    employee_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'employees', key: 'id' } },
    effective_from: { type: DataTypes.DATEONLY, allowNull: false },
    effective_to: { type: DataTypes.DATEONLY, allowNull: true },
    base_salary: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: 'IDR' },
    pay_frequency: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'MONTHLY' },
    has_npwp: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'DRAFT' },
    bank_name: { type: DataTypes.STRING(255), allowNull: true },
    bank_account_number: { type: DataTypes.STRING(255), allowNull: true },
    bank_account_holder: { type: DataTypes.STRING(255), allowNull: true },
    created_by: { type: DataTypes.STRING, allowNull: true, references: { model: 'users', key: 'id' } },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'SalaryStructure',
    tableName: 'salary_structures',
    underscored: true,
    indexes: [
      { unique: true, fields: ['employee_id', 'effective_from'], name: 'salary_structures_employee_effective_unique' },
      { fields: ['employee_id', 'status'], name: 'salary_structures_employee_status_idx' }
    ]
  })

  return SalaryStructure
}
