'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class AttendanceSummary extends Model {
    static associate(models) {
      AttendanceSummary.belongsTo(models.Employee, { foreignKey: 'employee_id', as: 'employee' })
      AttendanceSummary.belongsTo(models.User, { foreignKey: 'closed_by', as: 'closer' })
    }
  }

  AttendanceSummary.init(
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
      // 'YYYY-MM'
      period: { type: DataTypes.STRING(7), allowNull: false },
      // work_days sudah dikurangi hari libur dari tabel holidays.
      work_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, validate: { min: 0 } },
      present_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      late_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      late_minutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      early_leave_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      early_leave_minutes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      absent_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      leave_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      outside_days: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      overtime_hours: { type: DataTypes.DECIMAL(7, 2), allowNull: false, defaultValue: 0 },
      // Terpisah dari overtime_hours karena tarif libur berbeda dan payroll
      // membutuhkan keduanya sebagai baris berbeda (roadmap §3).
      holiday_worked_hours: { type: DataTypes.DECIMAL(7, 2), allowNull: false, defaultValue: 0 },
      status: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: 'OPEN',
        validate: { isIn: [['OPEN', 'CLOSED']] }
      },
      closed_at: { type: DataTypes.DATE, allowNull: true },
      closed_by: {
        type: DataTypes.STRING,
        allowNull: true,
        references: { model: 'users', key: 'id' }
      },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    {
      sequelize,
      modelName: 'AttendanceSummary',
      tableName: 'attendance_summaries',
      underscored: true,
      indexes: [{
        unique: true,
        fields: ['employee_id', 'period'],
        name: 'attendance_summaries_employee_period_unique'
      }]
    }
  )

  return AttendanceSummary
}
