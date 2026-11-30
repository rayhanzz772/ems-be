'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

const LOG_SOURCES = ['WEB', 'API', 'HR_CORRECTION']

module.exports = (sequelize, DataTypes) => {
  class AttendanceLog extends Model {
    static associate(models) {
      AttendanceLog.belongsTo(models.Employee, { foreignKey: 'employee_id', as: 'employee' })
      AttendanceLog.belongsTo(models.Shift, { foreignKey: 'shift_id', as: 'shift' })
      // Siapa yang mencatat, bukan siapa yang absen. Beda tipe ID dengan sengaja.
      AttendanceLog.belongsTo(models.User, { foreignKey: 'recorded_by_user_id', as: 'recorder' })
    }
  }

  AttendanceLog.init(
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
      // Tanggal bisnis, diambil dari tanggal mulai shift (roadmap §3 aturan 1).
      // Jangan pernah menurunkan ini dari tanggal server.
      attendance_date: { type: DataTypes.DATEONLY, allowNull: false },
      shift_id: {
        type: DataTypes.STRING,
        allowNull: true,
        references: { model: 'shifts', key: 'id' }
      },
      check_in_at: { type: DataTypes.DATE, allowNull: true },
      check_out_at: { type: DataTypes.DATE, allowNull: true },
      check_in_note: { type: DataTypes.TEXT, allowNull: true },
      check_out_note: { type: DataTypes.TEXT, allowNull: true },
      source: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'WEB',
        validate: { isIn: [LOG_SOURCES] }
      },
      // v1 absensi web saja: ketiganya tetap NULL. Ada supaya kiosk/mobile nanti
      // tidak butuh migrasi.
      latitude: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
      longitude: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
      device_info: { type: DataTypes.STRING, allowNull: true },
      recorded_by_user_id: {
        type: DataTypes.STRING,
        allowNull: true,
        references: { model: 'users', key: 'id' }
      },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    {
      sequelize,
      modelName: 'AttendanceLog',
      tableName: 'attendance_logs',
      underscored: true,
      indexes: [{
        unique: true,
        fields: ['employee_id', 'attendance_date'],
        name: 'attendance_logs_employee_date_unique'
      }]
    }
  )

  return AttendanceLog
}

module.exports.LOG_SOURCES = LOG_SOURCES
