'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  calculatePayrollItem,
  toCents,
  fromCents,
  calculateTax
} = require('../src/modules/payroll/calculator')

const config = {
  rounding_mode: 'HALF_UP',
  overtime_component_code: 'OVERTIME',
  holiday_overtime_component_code: 'HOLIDAY_OVERTIME',
  unpaid_leave_component_code: 'UNPAID_LEAVE',
  enable_late_deduction: false
}

const structure = { base_salary: '10000000', effective_from: '2026-11-01', effective_to: null }
const employment = { period_start: '2026-11-01', period_end: '2026-11-30' }

const components = [
  { id: 'c1', code: 'POSITION_ALLOWANCE', type: 'EARNING', calculation_type: 'FIXED', value: '1000000', display_order: 1, is_taxable: true },
  { id: 'c2', code: 'TRANSPORT_ALLOWANCE', type: 'EARNING', calculation_type: 'FIXED', value: '500000', display_order: 2, is_taxable: true },
  { id: 'c3', code: 'OTHER_DEDUCTION', type: 'DEDUCTION', calculation_type: 'PERCENTAGE_OF_BASE', value: '5', basis: 'BASE', display_order: 3 },
  { id: 'c4', code: 'OVERTIME', type: 'EARNING', calculation_type: 'PER_HOUR', value: '50000', display_order: 4, is_taxable: true }
]

const attendance = (extra = {}) => ({
  work_days: 22,
  present_days: 22,
  late_minutes: 0,
  absent_days: 0,
  unpaid_leave_days: 0,
  overtime_hours: 0,
  holiday_worked_hours: 0,
  ...extra
})

const calculate = (overrides = {}) => calculatePayrollItem({
  structure,
  components,
  attendance: attendance(),
  variablePay: [],
  regulations: {},
  config,
  employment,
  ...overrides
})

// --- konversi uang ----------------------------------------------------------

test('toCents mengurai string desimal tanpa drift float', () => {
  assert.equal(toCents('12345.67'), 1234567)
  assert.equal(toCents('0.005'), 1)
  assert.equal(toCents(1000), 100000)
  assert.equal(toCents(null), 0)
  assert.equal(fromCents(1234567), '12345.67')
})

// --- perhitungan dasar ------------------------------------------------------

test('gaji bulanan normal: pokok + tunjangan tetap, dikurangi persentase', () => {
  const result = calculate()
  assert.equal(result.gross_cents, toCents('11500000'))
  assert.equal(result.total_deduction_cents, toCents('500000'))
  assert.equal(result.net_pay_cents, toCents('11000000'))
  assert.equal(result.proration.ratio, 1)
})

test('jumlah baris persis sama dengan gross, potongan, dan net pay', () => {
  const result = calculate()
  const earning = result.lines.filter((line) => line.side === 'EARNING')
    .reduce((sum, line) => sum + line.amount_cents, 0)
  const deduction = result.lines.filter((line) => line.side === 'DEDUCTION')
    .reduce((sum, line) => sum + line.amount_cents, 0)
  assert.equal(earning, result.gross_cents)
  assert.equal(deduction, result.total_deduction_cents)
  assert.equal(earning - deduction, result.net_pay_cents)
})

test('perhitungan deterministik: dua panggilan sama persis', () => {
  assert.deepEqual(calculate(), calculate())
})

// --- prorata ----------------------------------------------------------------

test('karyawan masuk di tengah bulan: prorata memakai hari kerja efektif', () => {
  const result = calculate({ attendance: attendance({ employed_work_days: 11 }) })
  // Pokok 5jt + setengah tunjangan 750rb.
  assert.equal(result.gross_cents, toCents('5750000'))
  assert.equal(result.total_deduction_cents, toCents('250000'))
  assert.equal(result.net_pay_cents, toCents('5500000'))
  assert.equal(result.proration.ratio, 0.5)
})

test('karyawan keluar di tengah bulan memakai batas struktur', () => {
  const result = calculate({
    attendance: attendance({ employed_work_days: 11 }),
    employment: { ...employment, end_date: '2026-11-15' }
  })
  assert.equal(result.gross_cents, toCents('5750000'))
  assert.equal(result.proration.period_end, '2026-11-15')
})

// --- absensi, cuti, lembur --------------------------------------------------

test('cuti tidak dibayar memotong berdasarkan tarif harian', () => {
  const result = calculate({ attendance: attendance({ unpaid_leave_days: 2 }) })
  const line = result.lines.find((row) => row.component_code === 'UNPAID_LEAVE')
  assert.ok(line)
  assert.equal(line.quantity, 2)
  assert.equal(line.amount_cents, 2 * Math.round(toCents('10000000') / 22))
})

test('ketidakhadiran tanpa alasan dipotong terpisah dari prorata', () => {
  const result = calculate({ attendance: attendance({ absent_days: 3, employed_work_days: 22 }) })
  const line = result.lines.find((row) => row.component_code === 'ABSENT_DEDUCTION')
  assert.equal(line.quantity, 3)
  assert.equal(result.gross_cents, toCents('11500000'))
})

test('lembur dibayar dari jam yang disetujui absensi', () => {
  const result = calculate({ attendance: attendance({ overtime_hours: 2 }) })
  const line = result.lines.find((row) => row.component_code === 'OVERTIME')
  assert.equal(line.quantity, 2)
  assert.equal(line.amount_cents, toCents('100000'))
  assert.equal(result.gross_cents, toCents('11600000'))
})

test('lembur hari libur memakai rate terpisah', () => {
  const holidayComponent = {
    id: 'c6', code: 'HOLIDAY_OVERTIME', type: 'EARNING',
    calculation_type: 'PER_HOUR', value: '100000', display_order: 6
  }
  const result = calculate({
    components: [...components, holidayComponent],
    attendance: attendance({ holiday_worked_hours: 3 })
  })
  assert.equal(result.lines.find((row) => row.component_code === 'HOLIDAY_OVERTIME').amount_cents, toCents('300000'))
  assert.equal(result.lines.find((row) => row.component_code === 'OVERTIME').amount_cents, 0)
})

test('potongan keterlambatan hanya bila diaktifkan dan tarif tersedia', () => {
  const active = { ...config, enable_late_deduction: true, late_deduction_per_minute: '1000' }
  const result = calculate({ config: active, attendance: attendance({ late_minutes: 15 }) })
  assert.equal(result.lines.find((row) => row.component_code === 'LATE_DEDUCTION').amount_cents, toCents('15000'))
  const noRate = calculate({ config: { ...active, late_deduction_per_minute: null }, attendance: attendance({ late_minutes: 15 }) })
  assert.ok(noRate.warnings.some((message) => message.includes('Late deduction')))
})

test('variable pay terserap sekali dan mengikuti tipe komponen', () => {
  const bonus = { id: 'v1', code: 'BONUS', type: 'BONUS', amount: '250000', note: 'Bonus' }
  const penalty = { id: 'v2', code: 'PENALTY', type: 'PENALTY', amount: '50000', note: 'Denda' }
  const result = calculate({ variablePay: [bonus, penalty] })
  assert.equal(result.lines.find((row) => row.component_code === 'BONUS').side, 'EARNING')
  assert.equal(result.lines.find((row) => row.component_code === 'PENALTY').side, 'DEDUCTION')
  assert.equal(result.net_pay_cents, toCents('11200000'))
})

// --- regulasi ---------------------------------------------------------------

const regulationComponents = [
  ...components,
  { id: 'c7', code: 'PPH21', type: 'DEDUCTION', calculation_type: 'REGULATED', value: '0', display_order: 7 }
]
const pph21 = { method: 'TER', tables: [{ npwp: true, brackets: [{ up_to: null, rate: 5 }] }] }
const bpjs = { schemes: [{ code: 'KESEHATAN', employee_percentage: 1, company_percentage: 2, salary_basis: 'BASE' }] }

test('PPh21 dan BPJS dihitung dari konfigurasi, sisi company tidak masuk net pay', () => {
  const result = calculate({
    components: regulationComponents,
    regulations: { pph21, bpjs }
  })
  assert.equal(result.total_bpjs_cents, toCents('100000'))
  assert.equal(result.total_tax_cents, toCents('570000'))
  assert.equal(result.total_deduction_cents, toCents('1170000'))
  assert.equal(result.net_pay_cents, toCents('10330000'))
  const company = result.lines.find((row) => row.component_code === 'BPJS_KESEHATAN_COMPANY')
  assert.equal(company.side, 'COMPANY')
  assert.equal(company.amount_cents, toCents('200000'))
})

test('tanpa konfigurasi regulasi, engine menolak menebak tarif', () => {
  assert.throws(() => calculate({ components: regulationComponents }), /PPh21 regulation is not configured/)
})

test('metode GROSS memakai PTKP dan bracket progresif dari konfigurasi', () => {
  const value = calculateTax({
    grossBaseCents: toCents('10000000'),
    pph21: {
      method: 'GROSS',
      ptkp_annual: '54000000',
      progressive: [{ up_to: '60000000', rate: 0 }, { up_to: null, rate: 5 }]
    },
    hasNpwp: true,
    mode: 'HALF_UP'
  })
  // (120jt - 54jt); 60jt pertama 0%, 6jt berikutnya 5% = 300rb/tahun → 25rb/bulan.
  assert.equal(value, toCents('25000'))
})

test('tanpa NPWP memakai pengali dari konfigurasi metode GROSS', () => {
  const grossConfig = {
    method: 'GROSS',
    ptkp_annual: '54000000',
    no_npwp_multiplier: 2,
    progressive: [{ up_to: '60000000', rate: 0 }, { up_to: null, rate: 5 }]
  }
  const withNpwp = calculateTax({
    grossBaseCents: toCents('10000000'), pph21: grossConfig, hasNpwp: true, mode: 'HALF_UP'
  })
  const without = calculateTax({
    grossBaseCents: toCents('10000000'), pph21: grossConfig, hasNpwp: false, mode: 'HALF_UP'
  })
  assert.equal(without, withNpwp * 2)
})

test('tanpa work_days yang valid, calculator menolak', () => {
  assert.throws(() => calculate({ attendance: attendance({ work_days: 0 }) }), /work_days/)
})
