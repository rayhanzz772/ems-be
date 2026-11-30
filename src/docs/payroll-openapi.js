'use strict'

/** Path OpenAPI modul payroll. Dipisah supaya openapi.js tetap terbaca. */

const jsonResponse = (description) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiResponse' } } }
})
const csvResponse = {
  description: 'CSV file download',
  content: { 'text/csv': { schema: { type: 'string', format: 'binary' } } }
}
const pdfResponse = {
  description: 'Payslip PDF',
  content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } }
}
const query = (name, description) => ({
  name, in: 'query', required: false, description, schema: { type: 'string' }
})
const idParameter = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
const paging = [
  { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
  { name: 'per_page', in: 'query', schema: { type: 'integer', default: 10, maximum: 100 } }
]
const body = (properties, required = []) => ({
  required: true,
  content: {
    'application/json': { schema: { type: 'object', required, properties } }
  }
})

const money = { type: 'number', format: 'decimal', minimum: 0 }
const date = { type: 'string', format: 'date' }
const id = { type: 'string' }

const routes = [
  ['/api/v1/payroll/configurations', 'get', 'List payroll configurations', 'payroll.read | payroll.config.manage'],
  ['/api/v1/payroll/configurations/{id}/detail', 'get', 'Get payroll configuration', 'payroll.read | payroll.config.manage', [idParameter]],
  ['/api/v1/payroll/configurations/{id}/update', 'put', 'Update payroll configuration', 'payroll.config.manage', [idParameter], body({
    cutoff_day: { type: 'integer', minimum: 1, maximum: 31 },
    currency: { type: 'string', example: 'IDR' },
    standard_working_hours: { type: 'number' },
    working_days: { type: 'array', items: { type: 'integer' } },
    overtime_enabled: { type: 'boolean' },
    enable_late_deduction: { type: 'boolean' },
    late_deduction_per_minute: money,
    rounding_mode: { type: 'string', enum: ['HALF_UP', 'HALF_EVEN'] }
  })],
  ['/api/v1/payroll/regulations', 'get', 'List PPh21/BPJS regulation versions', 'payroll.read | payroll.config.manage', [query('kind', 'PPH21 or BPJS')]],
  ['/api/v1/payroll/regulations/create', 'post', 'Create a regulation version', 'payroll.config.manage', null, body({
    kind: { type: 'string', enum: ['PPH21', 'BPJS'] },
    effective_from: date,
    config: { type: 'object', description: 'Regulatory rates and tables. See docs/payroll-regulations.md.' },
    source_label: { type: 'string' },
    source_url: { type: 'string', nullable: true }
  }, ['kind', 'effective_from', 'config', 'source_label'])],
  ['/api/v1/payroll/regulations/{id}/update', 'put', 'Update a regulation version', 'payroll.config.manage', [idParameter]],
  ['/api/v1/payroll/regulations/{id}/delete', 'delete', 'Delete a regulation version', 'payroll.config.manage', [idParameter]],

  ['/api/v1/payroll/components', 'get', 'List salary components', 'payroll.read', [query('type', 'EARNING or DEDuction')]],
  ['/api/v1/payroll/components/{id}/detail', 'get', 'Get salary component', 'payroll.read', [idParameter]],
  ['/api/v1/payroll/components/create', 'post', 'Create salary component', 'payroll.component.manage', null, body({
    code: { type: 'string' }, name: { type: 'string' },
    type: { type: 'string', enum: ['EARNING', 'DEDUCTION'] },
    calculation_type: { type: 'string', enum: ['FIXED', 'PERCENTAGE_OF_BASE', 'PER_HOUR', 'PER_DAY', 'VARIABLE', 'REGULATED'] },
    value: money, basis: { type: 'string', enum: ['BASE', 'GROSS'] },
    is_taxable: { type: 'boolean' }, display_order: { type: 'integer' }
  }, ['code', 'name', 'type', 'calculation_type'])],
  ['/api/v1/payroll/components/{id}/update', 'put', 'Update salary component', 'payroll.component.manage', [idParameter]],
  ['/api/v1/payroll/components/{id}/delete', 'delete', 'Delete salary component', 'payroll.component.manage', [idParameter]],

  ['/api/v1/payroll/structures', 'get', 'List salary structures', 'payroll.read', [...paging, query('employee_id', 'Employee ID')]],
  ['/api/v1/payroll/structures/{id}/detail', 'get', 'Get salary structure with components', 'payroll.read', [idParameter]],
  ['/api/v1/payroll/structures/{id}/history', 'get', 'Get salary history of an employee', 'payroll.read', [idParameter]],
  ['/api/v1/payroll/structures/create', 'post', 'Create salary structure', 'payroll.structure.manage', null, body({
    employee_id: id, effective_from: date, effective_to: { ...date, nullable: true },
    base_salary: money, currency: { type: 'string', default: 'IDR' },
    status: { type: 'string', enum: ['DRAFT', 'ACTIVE', 'ARCHIVED'] }
  }, ['employee_id', 'effective_from', 'base_salary'])],
  ['/api/v1/payroll/structures/{id}/update', 'put', 'Update salary structure', 'payroll.structure.manage', [idParameter]],
  ['/api/v1/payroll/structures/{id}/components', 'post', 'Assign components to a structure', 'payroll.structure.manage', [idParameter], body({
    components: { type: 'array', items: { type: 'object', properties: { component_id: id, value_override: money } } }
  }, ['components'])],

  ['/api/v1/payroll/periods', 'get', 'List payroll periods', 'payroll.read', [...paging, query('year', 'YYYY')]],
  ['/api/v1/payroll/periods/{id}/detail', 'get', 'Get payroll period', 'payroll.read', [idParameter]],
  ['/api/v1/payroll/periods/create', 'post', 'Create payroll period', 'payroll.period.manage', null, body({
    name: { type: 'string' }, start_date: date, end_date: date, pay_date: date
  }, ['name', 'start_date', 'end_date', 'pay_date'])],
  ['/api/v1/payroll/periods/{id}/update', 'put', 'Update payroll period', 'payroll.period.manage', [idParameter]],
  ['/api/v1/payroll/periods/{id}/status', 'patch', 'Open or close a payroll period', 'payroll.period.manage', [idParameter], body({
    status: { type: 'string', enum: ['OPEN', 'CLOSED'] }
  }, ['status'])],

  ['/api/v1/payroll/variable-pay', 'get', 'List variable pay entries', 'payroll.read', [...paging, query('employee_id'), query('period_id'), query('status')]],
  ['/api/v1/payroll/variable-pay/create', 'post', 'Create variable pay', 'payroll.variable.manage', null, body({
    employee_id: id, period_id: id, type: { type: 'string' }, amount: money, note: { type: 'string' }
  }, ['employee_id', 'period_id', 'type', 'amount'])],
  ['/api/v1/payroll/variable-pay/{id}/decision', 'patch', 'Approve or reject variable pay', 'payroll.variable.approve', [idParameter], body({
    status: { type: 'string', enum: ['APPROVED', 'REJECTED'] }, note: { type: 'string' }
  }, ['status'])],

  ['/api/v1/payroll/runs/preview', 'post', 'Preview payroll without writing', 'payroll.run.create', null, body({
    period_id: id, scope_type: { type: 'string', enum: ['ALL', 'BRANCH', 'DEPARTMENT', 'EMPLOYEE_LIST'] },
    scope_value: { type: 'string' }, employee_ids: { type: 'array', items: id }
  }, ['period_id'])],
  ['/api/v1/payroll/runs/calculate', 'post', 'Generate a payroll run', 'payroll.run.create', null, body({
    period_id: id, scope_type: { type: 'string' }, scope_value: { type: 'string' }, employee_ids: { type: 'array', items: id }
  }, ['period_id'])],
  ['/api/v1/payroll/runs', 'get', 'List payroll runs', 'payroll.read', [...paging, query('period_id'), query('status')]],
  ['/api/v1/payroll/runs/{id}/detail', 'get', 'Get payroll run with approvals and payments', 'payroll.read', [idParameter]],
  ['/api/v1/payroll/runs/{id}/items', 'get', 'List frozen payroll items', 'payroll.read', [...paging, idParameter]],
  ['/api/v1/payroll/runs/{id}/export', 'get', 'Export payroll run to CSV', 'payroll.export', [idParameter], null, csvResponse],
  ['/api/v1/payroll/runs/{id}/disbursement', 'get', 'Export bank transfer CSV (rekening + net pay) for a finalized run', 'payroll.export', [idParameter], null, csvResponse],
  ['/api/v1/payroll/runs/{id}/recalculate', 'post', 'Recalculate before approval', 'payroll.run.create', [idParameter]],
  ['/api/v1/payroll/runs/{id}/submit', 'patch', 'Submit payroll for approval', 'payroll.run.create', [idParameter]],
  ['/api/v1/payroll/runs/{id}/approve', 'patch', 'Approve submitted payroll', 'payroll.run.approve', [idParameter], body({ note: { type: 'string' } })],
  ['/api/v1/payroll/runs/{id}/reject', 'patch', 'Reject submitted payroll', 'payroll.run.approve', [idParameter], body({ reason: { type: 'string' } }, ['reason'])],
  ['/api/v1/payroll/runs/{id}/finalize', 'patch', 'Finalize approved payroll', 'payroll.run.finalize', [idParameter]],
  ['/api/v1/payroll/runs/{id}/pay', 'patch', 'Record manual payment confirmation', 'payroll.run.pay', [idParameter], body({
    payment_date: date, payment_method: { type: 'string' }, bank_reference: { type: 'string' }
  }, ['payment_date', 'payment_method'])],
  ['/api/v1/payroll/runs/{id}/void', 'patch', 'Void a run, preserving its rows', 'payroll.run.void', [idParameter], body({ reason: { type: 'string' } }, ['reason'])],
  ['/api/v1/payroll/runs/{id}/reopen', 'patch', 'Reopen an approved/finalized run', 'payroll.run.reopen', [idParameter], body({ reason: { type: 'string' } }, ['reason'])],

  ['/api/v1/payroll/approvals', 'get', 'List payroll approval history', 'payroll.read', [query('run_id')]],
  ['/api/v1/payroll/payments', 'get', 'List payroll payment history', 'payroll.read', [query('run_id')]],
  ['/api/v1/payroll/records', 'get', 'List payroll records', 'payroll.read', [...paging, query('run_id'), query('employee_id'), query('period_id')]],
  ['/api/v1/payroll/records/{id}/detail', 'get', 'Get payroll record with lines', 'payroll.read', [idParameter]],

  ['/api/v1/payroll/my-history', 'get', 'List own payroll history', 'payroll.payslip.read_self'],
  ['/api/v1/payroll/my-payslips', 'get', 'List own finalized payslips', 'payroll.payslip.read_self'],
  ['/api/v1/payroll/payslips/{id}/detail', 'get', 'Get own payslip (IDOR-checked)', 'payroll.payslip.read_self', [idParameter]],
  ['/api/v1/payroll/payslips/{id}/export', 'get', 'Download own payslip as PDF or CSV', 'payroll.payslip.read_self', [idParameter, query('format', 'pdf or csv')], null, pdfResponse],

  ['/api/v1/payroll/reports/summary', 'get', 'Payroll summary report', 'payroll.read', [query('period', 'YYYY-MM'), query('period_id'), query('status')]],
  ['/api/v1/payroll/reports/employee-history', 'get', 'Employee payroll history report', 'payroll.read | payroll.payslip.read_self', [query('employee_id')]],
  ['/api/v1/payroll/reports/export', 'get', 'Export payroll report to CSV', 'payroll.export', [query('type', 'gross|net|tax|bpjs|overtime|payment'), query('period_id')], null, csvResponse]
]

const paths = {}
for (const [path, method, summary, permission, parameters = null, requestBody = null, successResponse] of routes) {
  const responses = {
    200: successResponse || jsonResponse(summary),
    400: jsonResponse('Invalid request'),
    401: jsonResponse('Authentication required'),
    403: jsonResponse(`Permission required: ${permission}`),
    409: jsonResponse('State conflict or duplicate processing'),
    500: jsonResponse('Internal server error')
  }
  if (method === 'post' && path.includes('/create')) responses[201] = jsonResponse('Created')
  paths[path] = paths[path] || {}
  paths[path][method] = {
    tags: ['Payroll'],
    summary,
    description: `Required permission: ${permission}. All financial values are calculated server-side.`,
    security: [{ BearerAuth: [] }],
    ...(parameters ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses
  }
}

module.exports = paths
