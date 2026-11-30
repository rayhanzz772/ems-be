'use strict'

const { Model } = require('sequelize')
const cuid = require('cuid')

module.exports = (sequelize, DataTypes) => {
  class PayrollApproval extends Model {
    static associate(models) {
      PayrollApproval.belongsTo(models.PayrollRun, { foreignKey: 'run_id', as: 'run' })
      PayrollApproval.belongsTo(models.User, { foreignKey: 'actor_user_id', as: 'actor' })
    }
  }

  PayrollApproval.init({
    id: { type: DataTypes.STRING, allowNull: false, primaryKey: true, defaultValue: () => cuid() },
    run_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'payroll_runs', key: 'id' } },
    action: { type: DataTypes.STRING(20), allowNull: false },
    from_status: { type: DataTypes.STRING(20), allowNull: true },
    to_status: { type: DataTypes.STRING(20), allowNull: true },
    actor_user_id: { type: DataTypes.STRING, allowNull: false, references: { model: 'users', key: 'id' } },
    note: { type: DataTypes.TEXT, allowNull: true },
    created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
  }, {
    sequelize,
    modelName: 'PayrollApproval',
    tableName: 'payroll_approvals',
    underscored: true,
    timestamps: false,
    indexes: [{ fields: ['run_id', 'created_at'], name: 'payroll_approvals_run_idx' }]
  })

  return PayrollApproval
}
