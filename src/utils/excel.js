const ExcelJS = require('exceljs')

const getEmployeeColumns = () => [
	{ header: 'ID', key: 'id', width: 24 },
	{ header: 'Employee Code', key: 'employee_code', width: 20 },
	{ header: 'First Name', key: 'first_name', width: 20 },
	{ header: 'Last Name', key: 'last_name', width: 20 },
	{ header: 'Email', key: 'email', width: 32 },
	{ header: 'Phone Number', key: 'phone_number', width: 20 },
	{ header: 'Department', key: 'department', width: 24 },
	{ header: 'Position', key: 'position', width: 24 },
	{ header: 'Branch', key: 'branch', width: 24 },
	{ header: 'Manager', key: 'manager', width: 24 },
	{ header: 'Employment Type', key: 'employment_type', width: 20 },
	{ header: 'Employment Status', key: 'employment_status', width: 20 },
	{ header: 'Contract Start Date', key: 'contract_start_date', width: 20 },
	{ header: 'Contract End Date', key: 'contract_end_date', width: 20 },
	{ header: 'Status', key: 'status', width: 14 },
	{ header: 'Hire Date', key: 'hire_date', width: 18 },
	{ header: 'Address', key: 'address', width: 36 },
	{ header: 'Created At', key: 'created_at', width: 22 },
	{ header: 'Updated At', key: 'updated_at', width: 22 }
]

const createEmployeeWorksheet = (workbook, employees, escapeFormulas = false) => {
	const worksheet = workbook.addWorksheet('Employees')
	worksheet.columns = getEmployeeColumns()

	worksheet.addRows(
		employees.map((employee) => {
			const data = typeof employee.toJSON === 'function' ? employee.toJSON() : employee
			const row = {
				id: data.id,
				employee_code: data.employee_code,
				first_name: data.first_name,
				last_name: data.last_name,
				email: data.email,
				phone_number: data.phone_number,
				department: data.department?.name || data.department_name || '',
				position: data.position?.name || data.position || '',
				branch: data.branch?.name || data.branch_name || '',
				manager: data.manager
					? `${data.manager.first_name} ${data.manager.last_name}`
					: [data.manager_first_name, data.manager_last_name].filter(Boolean).join(' '),
				employment_type: data.employment_type,
				employment_status: data.employment_status,
				contract_start_date: data.contract_start_date || '',
				contract_end_date: data.contract_end_date || '',
				status: data.status ? 'Active' : 'Inactive',
				hire_date: data.hire_date,
				address: data.address,
				created_at: data.created_at,
				updated_at: data.updated_at
			}

			if (escapeFormulas) {
				for (const [key, value] of Object.entries(row)) {
					if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) {
						row[key] = `'${value}`
					}
				}
			}

			return row
		})
	)

	return worksheet
}

const createEmployeeWorkbook = async (employees) => {
	const workbook = new ExcelJS.Workbook()
	const worksheet = createEmployeeWorksheet(workbook, employees)
	const header = worksheet.getRow(1)

	header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
	header.fill = {
		type: 'pattern',
		pattern: 'solid',
		fgColor: { argb: 'FF1F4E78' }
	}
	worksheet.views = [{ state: 'frozen', ySplit: 1 }]
	worksheet.autoFilter = {
		from: 'A1',
		to: `${worksheet.getColumn(worksheet.columnCount).letter}1`
	}

	return workbook.xlsx.writeBuffer()
}

const createEmployeeCsv = async (employees) => {
	const workbook = new ExcelJS.Workbook()
	createEmployeeWorksheet(workbook, employees, true)

	const csv = await workbook.csv.writeBuffer({
		sheetName: 'Employees',
		dateFormat: 'YYYY-MM-DD'
	})

	return Buffer.concat([Buffer.from('\uFEFF'), csv])
}

const auditLogCsv = async (logs) => {
    const workbook = new ExcelJS.Workbook()
    const worksheet = workbook.addWorksheet('Audit Logs')

    worksheet.columns = [
        { header: 'ID', key: 'id', width: 24 },
        { header: 'User ID', key: 'user_id', width: 24 },
        { header: 'User Email', key: 'user_email', width: 32 },
        { header: 'Actor Type', key: 'actor_type', width: 14 },
        { header: 'Actor Label', key: 'actor_label', width: 32 },
        { header: 'Action', key: 'action', width: 14 },
        { header: 'Entity', key: 'entity', width: 20 },
        { header: 'Entity ID', key: 'entity_id', width: 24 },
        { header: 'Old Data', key: 'old_data', width: 48 },
        { header: 'New Data', key: 'new_data', width: 48 },
        { header: 'Created At', key: 'created_at', width: 24 }
    ]

    worksheet.addRows(
        logs.map((log) => {
            const row = {
                ...log,
                old_data: log.old_data == null ? '' : JSON.stringify(log.old_data),
                new_data: log.new_data == null ? '' : JSON.stringify(log.new_data)
            }

            for (const [key, value] of Object.entries(row)) {
                if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) {
                    row[key] = `'${value}`
                }
            }

            return row
        })
    )

    return Buffer.concat([
        Buffer.from('\uFEFF'),
        await workbook.csv.writeBuffer({ sheetName: 'Audit Logs' })
    ])
}

/**
 * Ekspor tabel generik. Dipakai attendance, payroll, dan dokumen — jadi kolom
 * tidak lagi keras-code milik employee (catatan roadmap §5.5).
 *
 * Escape formula selalu aktif: berkas ini diunduh dan dibuka di Excel, jadi
 * sel yang diawali `=`, `+`, `-`, `@`, tab atau CR tetap ancaman yang sama
 * seperti di auditLogCsv.
 */
const createTabularCsv = async ({ sheetName, columns, rows }) => {
	const workbook = new ExcelJS.Workbook()
	const worksheet = workbook.addWorksheet(sheetName)
	worksheet.columns = columns

	worksheet.addRows(
		rows.map((row) => {
			const data = {}
			for (const column of columns) {
				const value = row[column.key]
				if (typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) {
					data[column.key] = `'${value}`
				} else if (value == null) {
					data[column.key] = ''
				} else {
					data[column.key] = value
				}
			}
			return data
		})
	)

	return Buffer.concat([
		Buffer.from('\uFEFF'),
		await workbook.csv.writeBuffer({ sheetName })
	])
}

module.exports = {
	createEmployeeWorkbook,
	createEmployeeCsv,
	auditLogCsv,
	createTabularCsv
}
