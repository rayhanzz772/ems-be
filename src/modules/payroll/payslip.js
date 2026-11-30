'use strict'

const PDFDocument = require('pdfkit')
const { fromCents } = require('./calculator')

const rupiah = (amount) =>
  new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(Number(fromCents(amount)))

/**
 * Slip gaji dialirkan langsung ke response. Tidak ada berkas yang disimpan:
 * Salary data adalah data sensitif, jadi tidak boleh menulis PDF ke disk.
 */
const buildPayslipPdf = (res, { item, lines = [], config = {}, period = {} }) => {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'Payslip' } })
  doc.pipe(res)

  const employee = item.employee || {}
  const fullName = [employee.first_name, employee.last_name].filter(Boolean).join(' ')
  const money = (value) => rupiah(value == null ? 0 : String(value))

  doc.fontSize(18).text('PAYSLIP', { align: 'center' })
  doc.fontSize(10).text(String(config.name || 'PAYROLL'), { align: 'center' })
  doc.moveDown()

  doc.fontSize(10)
  doc.text(`Employee: ${fullName} (${employee.employee_code || '-'})`)
  doc.text(`Department: ${employee.department?.name || '-'}    Position: ${employee.position?.name || '-'}`)
  doc.text(`Period: ${period.name || item.period_id || '-'}    Pay Date: ${period.pay_date || '-'}`)
  doc.text(`Status: ${item.run?.status || '-'}`)
  doc.moveDown()

  const column = (label, value, x, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(label, x, doc.y, { continued: false })
    doc.font('Helvetica').text(value, x + 120, doc.y - 12)
  }

  doc.font('Helvetica-Bold').text('Earnings', 48)
  for (const line of lines.filter((row) => row.side === 'EARNING')) {
    column(line.label_snapshot, money(line.amount), 48)
  }
  doc.moveDown()

  doc.font('Helvetica-Bold').text('Deductions', 48)
  for (const line of lines.filter((row) => row.side === 'DEDUCTION')) {
    column(line.label_snapshot, money(line.amount), 48)
  }
  doc.moveDown()

  doc.font('Helvetica-Bold')
  column('Gross Salary', money(item.gross), 48, true)
  column('Total Deductions', money(item.total_deduction), 48, true)
  column('Net Salary', money(item.net_pay), 48, true)
  doc.moveDown()

  doc.font('Helvetica').fontSize(8).text(
    'Generated from the frozen payroll snapshot. This document is confidential.',
    48
  )
  doc.end()
  return doc
}

module.exports = { buildPayslipPdf }
