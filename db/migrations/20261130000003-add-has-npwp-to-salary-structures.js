'use strict'

/** Status NPWP menentukan tabel PPh 21 yang dipakai. Default true. */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('salary_structures', 'has_npwp', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: true
    })
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('salary_structures', 'has_npwp')
  }
}
