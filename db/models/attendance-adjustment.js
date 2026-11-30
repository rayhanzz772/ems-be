'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

const ADJUSTMENT_TYPES = [
  'MISSING_PUNCH',
  'LATE_CLEAR',
  'EARLY_LEAVE_CLEAR',
  'OVERTIME',
  'WORK_FROM_ANYWHERE'
]

module.exports = (sequelize, DataTypes) => {
  class AttendanceAdjustment extends Model {
    static associate(models) {
      AttendanceAdjustment.belongsTo(models.Employee, { foreignKey: 'employee_id', as: 'employee' })
      AttendanceAdjustment.belongsTo(models.User, { foreignKey: 'requested_by', as: 'requester' })
      AttendanceAdjustment.belongsTo(models.User, { foreignKey: 'decided_by', as: 'decider' })
    }
  }

  AttendanceAdjustment.init(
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
      attendance_date: { type: DataTypes.DATEONLY, allowNull: false },
      type: {
        type: DataTypes.STRING(30),
        allowNull: false,
        validate: { isIn: [ADJUSTMENT_TYPES] }
      },
      // Hanya untuk tipe OVERTIME; yang lain memakai attendance_date saja.
      requested_from: { type: DataTypes.DATE, allowNull: true },
      requested_to: { type: DataTypes.DATE, allowNull: true },
      reason: { type: DataTypes.TEXT, allowNull: false },
      status: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'PENDING',
        validate: { isIn: [['PENDING', 'APPROVED', 'REJECTED']] }
      },
      requested_by: {
        type: DataTypes.STRING,
        allowNull: false,
        references: { model: 'users', key: 'id' }
      },
      decided_by: {
        type: DataTypes.STRING,
        allowNull: true,
        references: { model: 'users', key: 'id' }
      },
      decided_at: { type: DataTypes.DATE, allowNull: true },
      decision_note: { type: DataTypes.TEXT, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    {
      sequelize,
      modelName: 'AttendanceAdjustment',
      tableName: 'attendance_adjustments',
      underscored: true,
      indexes: [{
        fields: ['employee_id', 'status'],
        name: 'attendance_adjustments_employee_status_idx'
      }]
    }
  )

  return AttendanceAdjustment
}

module.exports.ADJUSTMENT_TYPES = ADJUSTMENT_TYPES
