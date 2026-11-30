'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class Shift extends Model {
    static associate(models) {
      Shift.belongsTo(models.Branch, { foreignKey: 'branch_id', as: 'branch' })
      Shift.hasMany(models.EmployeeShift, { foreignKey: 'shift_id', as: 'assignments' })
      Shift.hasMany(models.AttendanceLog, { foreignKey: 'shift_id', as: 'logs' })
    }
  }

  Shift.init(
    {
      id: {
        type: DataTypes.STRING,
        allowNull: false,
        primaryKey: true,
        defaultValue: () => cuid()
      },
      name: { type: DataTypes.STRING, allowNull: false },
      code: { type: DataTypes.STRING, allowNull: false },
      // null = berlaku untuk semua cabang.
      branch_id: {
        type: DataTypes.STRING,
        allowNull: true,
        references: { model: 'branches', key: 'id' }
      },
      start_time: { type: DataTypes.TIME, allowNull: false },
      end_time: { type: DataTypes.TIME, allowNull: false },
      grace_minutes: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        validate: { min: 0 }
      },
      crosses_midnight: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      // Nomor hari ISO: 1 = Senin ... 7 = Minggu.
      work_days: {
        type: DataTypes.ARRAY(DataTypes.INTEGER),
        allowNull: false,
        defaultValue: [1, 2, 3, 4, 5],
        validate: {
          notEmpty(value) {
            if (!Array.isArray(value) || value.length === 0) {
              throw new Error('work_days must contain at least one day')
            }
          }
        }
      },
      status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    {
      sequelize,
      modelName: 'Shift',
      tableName: 'shifts',
      underscored: true
    }
  )

  return Shift
}
