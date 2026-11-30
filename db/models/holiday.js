'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

const HOLIDAY_TYPES = ['NASIONAL', 'CUTI_BERSAMA', 'KEAGAMAAN', 'LOKAL_PER_CABANG']

module.exports = (sequelize, DataTypes) => {
  class Holiday extends Model {
    static associate(models) {
      Holiday.belongsTo(models.Branch, { foreignKey: 'branch_id', as: 'branch' })
    }
  }

  Holiday.init(
    {
      id: {
        type: DataTypes.STRING,
        allowNull: false,
        primaryKey: true,
        defaultValue: () => cuid()
      },
      date: { type: DataTypes.DATEONLY, allowNull: false },
      name: { type: DataTypes.STRING, allowNull: false },
      type: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: 'NASIONAL',
        validate: { isIn: [HOLIDAY_TYPES] }
      },
      // Hanya berarti untuk tipe LOKAL_PER_CABANG; null = berlaku semua cabang.
      branch_id: {
        type: DataTypes.STRING,
        allowNull: true,
        references: { model: 'branches', key: 'id' }
      },
      status: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
    },
    {
      sequelize,
      modelName: 'Holiday',
      tableName: 'holidays',
      underscored: true,
      indexes: [
        { unique: true, fields: ['date'], name: 'holidays_date_global_unique', where: { branch_id: null } },
        { unique: true, fields: ['date', 'branch_id'], name: 'holidays_date_branch_unique' }
      ]
    }
  )

  return Holiday
}

module.exports.HOLIDAY_TYPES = HOLIDAY_TYPES