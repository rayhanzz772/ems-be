'use strict'

/**
 * Payroll calculator — fungsi murni. TIDAK BOLEH mengimpor db/model.
 *
 * Semua angka uang memakai integer sen (rupiah * 100). DECIMAL(14,2) di DB
 * dikirim sebagai string dan diurai di sini, jadi tidak ada penjumlahan float.
 * Snapshot dikirim sebagai argumen: calculator tidak pernah membaca data
 * terbaru, sehingga slip lama mustahil ikut berubah.
 */

const MAX_CENTS = Number.MAX_SAFE_INTEGER

const assertSafe = (cents) => {
  if (!Number.isSafeInteger(cents) || Math.abs(cents) > MAX_CENTS) {
    throw new Error(`Amount outside safe integer range: ${cents}`)
  }
  return cents
}

/** '12345.67' | 12345.67 → 1234567 sen. Parsing string menghindari drift float. */
const toCents = (value) => {
  if (value == null || value === '') return 0
  const raw = String(value).trim()
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw)
  if (!match) {
    const numeric = Number(raw)
    if (!Number.isFinite(numeric)) throw new Error(`Invalid amount: ${value}`)
    return assertSafe(Math.round(numeric * 100))
  }
  const sign = match[1] === '-' ? -1 : 1
  const whole = BigInt(match[2])
  const fraction = (match[3] || '').padEnd(3, '0')
  let cents = whole * 100n + BigInt(fraction.slice(0, 2))
  if (Number(fraction[2]) >= 5) cents += 1n
  return assertSafe(sign * Number(cents))
}

/** sen → string DECIMAL(14,2) untuk disimpan. */
const fromCents = (cents) => {
  const safe = assertSafe(cents)
  const sign = safe < 0 ? '-' : ''
  const abs = Math.abs(safe)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

const roundMoney = (value, mode = 'HALF_UP') => {
  if (!Number.isFinite(value)) throw new Error(`Invalid computed amount: ${value}`)
  if (mode === 'HALF_UP') return Math.sign(value) * Math.floor(Math.abs(value) + 0.5)
  if (mode === 'HALF_EVEN') {
    const floor = Math.floor(value)
    const diff = value - floor
    if (diff < 0.5) return floor
    if (diff > 0.5) return floor + 1
    return floor % 2 === 0 ? floor : floor + 1
  }
  throw new Error(`Unsupported rounding mode: ${mode}`)
}

/** porsi sen dari nilai sen, dibulatkan sekali di sini. */
const portion = (cents, numerator, denominator, mode) => {
  if (!denominator || denominator <= 0) return 0
  return assertSafe(roundMoney((cents * numerator) / denominator, mode))
}

const makeLine = ({
  code,
  label,
  side,
  amountCents,
  quantity = null,
  rate = null,
  source = 'STRUCTURE',
  componentId = null,
  taxable = false,
  order = 0
}) => ({
  component_code: code,
  label: label || code,
  side,
  amount_cents: assertSafe(amountCents),
  quantity,
  rate,
  source,
  component_id: componentId,
  is_taxable: Boolean(taxable),
  display_order: order
})

const componentValue = (component, override) =>
  toCents(override != null ? override : component.value)

/**
 * PPh 21 dari konfigurasi regulasi. Tidak ada tarif/PTKP hardcode: kalau
 * konfigurasi tidak lengkap, lempar error — jangan pernah mengarang angka.
 */
const calculateTax = ({ grossBaseCents, pph21, hasNpwp, mode }) => {
  if (!pph21 || !pph21.method) {
    throw new Error('PPh21 regulation is not configured; refusing to guess a tax rate')
  }

  if (pph21.method === 'TER') {
    const tables = Array.isArray(pph21.tables) ? pph21.tables : []
    const table = tables.find((entry) => Boolean(entry.npwp) === Boolean(hasNpwp)) ||
      tables.find((entry) => entry.npwp == null)
    if (!table || !Array.isArray(table.brackets) || table.brackets.length === 0) {
      throw new Error('PPh21 TER brackets are not configured')
    }
    const monthlyGross = roundMoney(grossBaseCents / 100, mode)
    const bracket = table.brackets.find((entry) =>
      entry.up_to == null || monthlyGross <= Number(entry.up_to)
    )
    if (!bracket || bracket.rate == null) {
      throw new Error('PPh21 TER bracket not found for this income')
    }
    return roundMoney((grossBaseCents * Number(bracket.rate)) / 100, mode)
  }

  if (pph21.method === 'GROSS') {
    if (pph21.ptkp_annual == null || !Array.isArray(pph21.progressive) || pph21.progressive.length === 0) {
      throw new Error('PPh21 GROSS method requires ptkp_annual and progressive brackets')
    }
    const annualGrossCents = grossBaseCents * 12
    const ptkpCents = toCents(pph21.ptkp_annual)
    const taxableCents = Math.max(0, annualGrossCents - ptkpCents)
    const multiplier = hasNpwp ? 1 : Number(pph21.no_npwp_multiplier || 1)
    let annualTaxCents = 0
    let lowerCents = 0
    for (const bracket of pph21.progressive) {
      const upperCents = bracket.up_to == null ? Infinity : toCents(bracket.up_to)
      const overlap = Math.max(0, Math.min(taxableCents, upperCents) - lowerCents)
      if (overlap > 0) annualTaxCents += roundMoney((overlap * Number(bracket.rate)) / 100, mode)
      lowerCents = upperCents
      if (taxableCents <= upperCents) break
    }
    return roundMoney((annualTaxCents * multiplier) / 12, mode)
  }

  throw new Error(`Unsupported PPh21 method: ${pph21.method}`)
}

/** BPJS employee + company lines, keduanya disimpan terpisah. */
const calculateBpjsLines = ({ baseCents, bpjs, mode, order }) => {
  const lines = []
  if (!bpjs) return lines
  const schemes = Array.isArray(bpjs.schemes) ? bpjs.schemes : []
  for (const [index, scheme] of schemes.entries()) {
    if (!scheme.code) throw new Error('BPJS scheme requires a code')
    const basisCents = scheme.salary_basis === 'GROSS' ? baseCents : baseCents
    const capped = scheme.cap == null
      ? basisCents
      : Math.min(basisCents, toCents(scheme.cap))
    const employeeRate = Number(scheme.employee_percentage || 0)
    const companyRate = Number(scheme.company_percentage || 0)
    let offset = 0
    if (employeeRate > 0) {
      lines.push(makeLine({
        code: `BPJS_${scheme.code}_EMPLOYEE`,
        label: `BPJS ${scheme.code} (employee)`,
        side: 'DEDUCTION',
        amountCents: roundMoney((capped * employeeRate) / 100, mode),
        rate: employeeRate,
        source: 'REGULATION',
        order: order + index * 2 + offset++
      }))
    }
    if (companyRate > 0) {
      lines.push(makeLine({
        code: `BPJS_${scheme.code}_COMPANY`,
        label: `BPJS ${scheme.code} (company)`,
        side: 'COMPANY',
        amountCents: roundMoney((capped * companyRate) / 100, mode),
        rate: companyRate,
        source: 'REGULATION',
        order: order + index * 2 + offset
      }))
    }
  }
  return lines
}

/**
 * Hitung satu baris gaji.
 *
 * @param {object} input
 * @param {object} input.structure      snapshot struktur (base_salary dll)
 * @param {Array}  input.components     snapshot komponen aktif
 * @param {object} input.attendance     snapshot rekap absensi (sudah CLOSED)
 * @param {Array}  input.variablePay    baris variable_pay APPROVED/INCLUDED
 * @param {object} input.regulations    snapshot { pph21, bpjs }
 * @param {object} input.config         snapshot konfigurasi payroll
 * @param {object} input.employment     { start_date, end_date } masa kerja
 */
const calculatePayrollItem = ({
  structure = {},
  components = [],
  attendance = {},
  variablePay = [],
  regulations = {},
  config = {},
  employment = {}
}) => {
  const mode = config.rounding_mode === 'HALF_EVEN' ? 'HALF_EVEN' : 'HALF_UP'
  const workDays = Number(attendance.work_days || 0)
  if (workDays <= 0) {
    throw new Error('attendance.work_days must be greater than zero; cannot prorate salary')
  }

  const periodStart = String(employment.period_start || '')
  const periodEnd = String(employment.period_end || '')
  const start = employment.start_date ? String(employment.start_date) : periodStart
  const end = employment.end_date ? String(employment.end_date) : periodEnd
  const rawEmployedDays = attendance.employed_work_days
  const employedDays = rawEmployedDays == null ? null : Number(rawEmployedDays)
  const eligibleDays = employedDays == null || !Number.isFinite(employedDays)
    ? workDays
    : Math.min(workDays, Math.max(0, employedDays))
  const ratio = eligibleDays / workDays
  const baseCents = toCents(structure.base_salary)

  const byCode = new Map(components.map((component) => [component.code, component]))
  const earningLines = []
  const deductionLines = []
  const overtimeLines = []
  const companyLines = []
  const warnings = []

  // 1. Gaji pokok (prorata masa kerja, bukan hari kalender).
  earningLines.push(makeLine({
    code: 'BASIC_SALARY',
    label: 'Basic Salary',
    side: 'EARNING',
    amountCents: portion(baseCents, eligibleDays, workDays, mode),
    quantity: eligibleDays,
    rate: fromCents(baseCents),
    source: 'STRUCTURE',
    taxable: true,
    order: 0
  }))

  // 2. Komponen FIXED lebih dulu supaya basis GROSS tersedia untuk PERCENTAGE.
  const deferred = []
  for (const component of components) {
    if (component.status === false) continue
    const override = (structure.overrides || {})[component.code]
    const amount = componentValue(component, override)
    // Persentase adalah angka (5 = 5%), bukan uang: jangan dikonversi ke sen.
    const percentValue = Number(override != null ? override : component.value)
    if (component.type === 'EARNING') {
      if (component.calculation_type === 'FIXED') {
        earningLines.push(makeLine({
          code: component.code, label: component.name, side: 'EARNING',
          amountCents: portion(amount, eligibleDays, workDays, mode),
          source: 'STRUCTURE', componentId: component.id || null,
          taxable: component.is_taxable !== false, order: component.display_order || 0
        }))
      } else {
        deferred.push({ component, amount, percentValue })
      }
    } else if (component.type === 'DEDUCTION') {
      if (component.calculation_type === 'FIXED') {
        deductionLines.push(makeLine({
          code: component.code, label: component.name, side: 'DEDUCTION',
          amountCents: amount, source: 'STRUCTURE', componentId: component.id || null,
          order: component.display_order || 0
        }))
      } else {
        deferred.push({ component, amount, percentValue })
      }
    }
  }

  // 3. Gross sementara = pokok + tunjangan tetap (dipakai basis GROSS).
  const fixedGrossCents = earningLines.reduce((sum, line) => sum + line.amount_cents, 0)
  for (const { component, amount, percentValue } of deferred) {
    const order = component.display_order || 0
    if (component.calculation_type === 'PERCENTAGE_OF_BASE') {
      const basisCents = component.basis === 'GROSS' ? fixedGrossCents : baseCents
      const computed = roundMoney((basisCents * percentValue) / 100, mode)
      const line = makeLine({
        code: component.code, label: component.name, side: component.type,
        // Basis GROSS sudah diprorata; basis BASE baru diprorata di sini.
        amountCents: component.basis === 'GROSS'
          ? computed
          : portion(computed, eligibleDays, workDays, mode),
        rate: percentValue, source: 'STRUCTURE', componentId: component.id || null,
        taxable: component.is_taxable !== false, order
      })
      ;(component.type === 'EARNING' ? earningLines : deductionLines).push(line)
      continue
    }
    if (component.calculation_type === 'PER_HOUR') {
      const hours = component.code === config.holiday_overtime_component_code
        ? Number(attendance.holiday_worked_hours || 0)
        : Number(attendance.overtime_hours || 0)
      const computed = roundMoney(hours * Number(amount), mode)
      overtimeLines.push(makeLine({
        code: component.code, label: component.name, side: 'EARNING',
        amountCents: computed, quantity: hours, rate: fromCents(amount),
        source: 'ATTENDANCE', componentId: component.id || null,
        taxable: component.is_taxable !== false, order
      }))
      continue
    }
    if (component.calculation_type === 'PER_DAY') {
      const days = Number(attendance.present_days || 0)
      earningLines.push(makeLine({
        code: component.code, label: component.name, side: 'EARNING',
        amountCents: roundMoney(days * Number(amount), mode),
        quantity: days, rate: fromCents(amount), source: 'ATTENDANCE',
        componentId: component.id || null, taxable: component.is_taxable !== false, order
      }))
      continue
    }
    if (component.calculation_type === 'VARIABLE') {
      const rows = variablePay.filter((row) =>
        row.component_id === component.id || row.code === component.code
      )
      for (const row of rows) {
        const line = makeLine({
          code: component.code, label: row.note || component.name,
          side: component.type === 'EARNING' ? 'EARNING' : 'DEDUCTION',
          amountCents: toCents(row.amount), quantity: row.quantity || null,
          source: 'VARIABLE', componentId: component.id || null,
          taxable: component.is_taxable !== false, order
        })
        ;(component.type === 'EARNING' ? earningLines : deductionLines).push(line)
      }
      continue
    }
    // REGULATED ditangani engine pajak/BPJS di bawah, bukan di sini.
  }

  // 4. Lembur hanya bila komponen rate tersedia — tidak ada tarif bawaan.
  for (const code of [config.overtime_component_code, config.holiday_overtime_component_code]) {
    if (!code || byCode.has(code)) continue
    const hours = code === config.holiday_overtime_component_code
      ? Number(attendance.holiday_worked_hours || 0)
      : Number(attendance.overtime_hours || 0)
    if (hours > 0) warnings.push(`Overtime rate component ${code} is missing; hours not paid`)
  }

  // 5. Potongan absen dan cuti tidak dibayar: daily rate dari gaji pokok.
  const dailyRateCents = roundMoney(baseCents / workDays, mode)
  const absentDays = Number(attendance.absent_days || 0)
  if (absentDays > 0) {
    deductionLines.push(makeLine({
      code: 'ABSENT_DEDUCTION', label: 'Unpaid absence', side: 'DEDUCTION',
      amountCents: absentDays * dailyRateCents, quantity: absentDays,
      rate: fromCents(dailyRateCents), source: 'ATTENDANCE', order: 90
    }))
  }
  const unpaidDays = Number(attendance.unpaid_leave_days || 0)
  if (unpaidDays > 0) {
    deductionLines.push(makeLine({
      code: config.unpaid_leave_component_code || 'UNPAID_LEAVE',
      label: 'Unpaid leave', side: 'DEDUCTION',
      amountCents: unpaidDays * dailyRateCents, quantity: unpaidDays,
      rate: fromCents(dailyRateCents), source: 'LEAVE', order: 91
    }))
  }
  if (config.enable_late_deduction && Number(attendance.late_minutes || 0) > 0) {
    if (config.late_deduction_per_minute == null) {
      warnings.push('Late deduction enabled but rate is not configured')
    } else {
      const minutes = Number(attendance.late_minutes)
      deductionLines.push(makeLine({
        code: 'LATE_DEDUCTION', label: 'Late attendance', side: 'DEDUCTION',
        amountCents: roundMoney(minutes * toCents(config.late_deduction_per_minute), mode),
        quantity: minutes, rate: config.late_deduction_per_minute,
        source: 'ATTENDANCE', order: 92
      }))
    }
  }

  // 6. Variable pay tanpa komponen master (mis. bonus ad-hoc).
  for (const row of variablePay) {
    if (row.component_id || byCode.has(row.code)) continue
    const isDeduction = ['PENALTY', 'OTHER_DEDUCTION'].includes(row.type)
    const line = makeLine({
      code: row.code || row.type,
      label: row.note || row.type,
      side: isDeduction ? 'DEDUCTION' : 'EARNING',
      amountCents: toCents(row.amount), source: 'VARIABLE',
      order: 93
    })
    ;(isDeduction ? deductionLines : earningLines).push(line)
  }

  const allEarnings = [...earningLines, ...overtimeLines]
  const totalEarningCents = allEarnings.reduce((sum, line) => sum + line.amount_cents, 0)

  // 7. BPJS dua sisi dan PPh 21 dari snapshot regulasi.
  const bpjsLines = calculateBpjsLines({
    baseCents, bpjs: regulations.bpjs, mode, order: 100
  })
  companyLines.push(...bpjsLines.filter((line) => line.side === 'COMPANY'))
  deductionLines.push(...bpjsLines.filter((line) => line.side === 'DEDUCTION'))

  const needsTax = components.some((component) =>
    component.calculation_type === 'REGULATED' &&
    String(component.code).toUpperCase().includes('PPH') &&
    component.status !== false
  )
  let taxCents = 0
  if (needsTax || regulations.pph21?.method) {
    const taxableEarningsCents = allEarnings
      .filter((line) => line.is_taxable)
      .reduce((sum, line) => sum + line.amount_cents, 0)
    const bpjsEmployeeCents = bpjsLines
      .filter((line) => line.side === 'DEDUCTION')
      .reduce((sum, line) => sum + line.amount_cents, 0)
    const taxBaseCents = Math.max(0, taxableEarningsCents - bpjsEmployeeCents)
    taxCents = calculateTax({
      grossBaseCents: taxBaseCents,
      pph21: regulations.pph21,
      hasNpwp: structure.has_npwp !== false,
      mode
    })
    deductionLines.push(makeLine({
      code: 'PPH21',
      label: 'PPh 21',
      side: 'DEDUCTION',
      amountCents: taxCents,
      source: 'REGULATION',
      order: 110
    }))
  }

  const totalDeductionCents = deductionLines.reduce((sum, line) => sum + line.amount_cents, 0)
  const grossCents = totalEarningCents
  const netPayCents = grossCents - totalDeductionCents
  const bpjsEmployeeCents = bpjsLines
    .filter((line) => line.side === 'DEDUCTION')
    .reduce((sum, line) => sum + line.amount_cents, 0)

  const lines = [...allEarnings, ...deductionLines, ...companyLines]
    .sort((a, b) => a.display_order - b.display_order || a.component_code.localeCompare(b.component_code))

  return {
    base_salary_cents: assertSafe(baseCents),
    lines,
    total_earning_cents: assertSafe(totalEarningCents),
    total_deduction_cents: assertSafe(totalDeductionCents),
    total_tax_cents: assertSafe(taxCents),
    total_bpjs_cents: assertSafe(bpjsEmployeeCents),
    gross_cents: assertSafe(grossCents),
    net_pay_cents: assertSafe(netPayCents),
    proration: {
      work_days: workDays,
      employed_work_days: eligibleDays,
      ratio: Math.round(ratio * 10000) / 10000,
      period_start: start,
      period_end: end
    },
    warnings
  }
}

module.exports = {
  calculatePayrollItem,
  toCents,
  fromCents,
  roundMoney,
  portion,
  calculateTax,
  calculateBpjsLines
}
