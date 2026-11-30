'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class EmployeeShift extends Model {
    static associate(models) {
      EmployeeShift.belongsTo(models.Employee, { foreignKey: 'employee_id', as: 'employee' })
      EmployeeShift.belongsTo(models.Shift, { foreignKey: 'shift_id', as: 'shift' })
    }
  }

  EmployeeShift.init(
    {
      id: {
        type: DataTypes.STRING,
        allowNull: false,
        primaryKey: true,
        defaultValue: () => cuid()
      },
      employee_id: {
        type: DataTypes.STRING,
        allowNull: false,
        references: { model: 'employees', key: 'id' }
      },
      shift_id: {
        type: DataTypes.STRING,
        allowNull: false,
        references: { model: 'shifts', key: 'id' }
      },
      // Effective-dated: riwayat shift harus terjaga karena absensi bulan lalu
      // dihitung dengan shift bulan itu, bukan shift hari ini.
      effective_from: { type: DataTypes.DATEONLY, allowNull: false },
      effective_to: { type: DataTypes.DATEONLY, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    {
      sequelize,
      modelName: 'EmployeeShift',
      tableName: 'employee_shifts',
      underscored: true,
      indexes: [{
        fields: ['employee_id', 'effective_from'],
        name: 'employee_shifts_employee_effective_idx'
      }]
    }
  )

  return EmployeeShift
}
