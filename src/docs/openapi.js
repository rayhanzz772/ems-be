const payrollPaths = require('./payroll-openapi')

const jsonResponse = (description) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ApiResponse' }
    }
  }
})

const csvResponse = {
  description: 'CSV file download',
  content: {
    'text/csv': {
      schema: { type: 'string', format: 'binary' }
    }
  }
}

const operation = (tag, summary, responses, options = {}) => ({
  tags: [tag],
  summary,
  responses,
  ...options
})

const secured = (tag, summary, responses, options = {}) =>
  operation(tag, summary, responses, {
    security: [{ BearerAuth: [] }],
    ...options
  })

const body = (schema, required = true) => ({
  required,
  content: {
    'application/json': {
      schema: { $ref: `#/components/schemas/${schema}` }
    }
  }
})

// Untuk request body yang belum perlu jadi komponen skema bersama.
const inlineBody = (properties, required = []) => ({
  required: true,
  content: {
    'application/json': {
      schema: { type: 'object', required, properties }
    }
  }
})

const idParameter = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string' }
}

const query = (name, schema, description) => ({
  name,
  in: 'query',
  required: false,
  description,
  schema
})

const paginationParameters = [
  query('page', { type: 'integer', minimum: 1, default: 1 }),
  query('per_page', { type: 'integer', minimum: 1, maximum: 100, default: 10 }),
  query('q', { type: 'string' }, 'Free-text search')
]

const sortParameters = (fields) => [
  query('sort_by', { type: 'string', enum: fields }),
  query('sort_order', { type: 'string', enum: ['ASC', 'DESC'], default: 'DESC' })
]

const standardResponses = {
  400: jsonResponse('Invalid request'),
  401: jsonResponse('Authentication required or invalid token'),
  403: jsonResponse('Insufficient role'),
  500: jsonResponse('Internal server error')
}

const idPath = (collection, suffix) => `${collection}/{id}/${suffix}`

module.exports = {
  openapi: '3.0.3',
  info: {
    title: 'Employee Management System API',
    version: '1.0.0',
    description: 'API contract for the Employee Management System.'
  },
  servers: [
    {
      url: process.env.API_BASE_URL || 'http://localhost:8000',
      description: 'API server origin'
    }
  ],
  tags: [
    { name: 'Health' },
    { name: 'System' },
    { name: 'Dashboard' },
    { name: 'Auth' },
    { name: 'Roles' },
    { name: 'Users' },
    { name: 'Departments' },
    { name: 'Branches' },
    { name: 'Positions' },
    { name: 'Employees' },
    { name: 'Leaves' },
    { name: 'Attendance' },
    { name: 'Shifts' },
    { name: 'Holidays' },
    { name: 'Notifications' },
    { name: 'Audit Logs' },
    { name: 'Payroll' }
  ],
  paths: {
    '/health': {
      get: operation('Health', 'Check API and database readiness', {
        200: jsonResponse('Service is ready'),
        503: jsonResponse('Service or database is unavailable')
      })
    },
    '/api/v1/status': {
      get: operation('System', 'Check that the API process is responding', {
        200: { description: 'Running status text', content: { 'text/plain': { schema: { type: 'string' } } } }
      })
    },
    '/api/v1/dashboard': {
      get: secured('Dashboard', 'Get dashboard metrics, employment lifecycle counts, and recent activity', {
        200: jsonResponse('Dashboard summary'),
        ...standardResponses
      })
    },
    '/api/v1/auth/login': {
      post: operation('Auth', 'Log in and receive a JWT', {
        200: jsonResponse('Login successful'),
        400: jsonResponse('Invalid credentials'),
        500: jsonResponse('Internal server error')
      }, {
        requestBody: body('LoginRequest'),
        description: 'The token is returned in an HTTP-only cookie and user data is returned in the response.'
      })
    },
    '/api/v1/auth/get-me': {
      get: secured('Auth', 'Get the authenticated user', {
        200: jsonResponse('Authenticated user'),
        ...standardResponses
      })
    },
    '/api/v1/auth/refresh': {
      post: operation('Auth', 'Rotate the refresh token and issue a new access token', {
        200: jsonResponse('Token refreshed'),
        401: jsonResponse('Invalid, expired, or reused refresh token'),
        403: jsonResponse('User or role is inactive')
      }, {
        description: 'Reads the refresh_token cookie. Returns the new access token as data.token and also sets both auth cookies. A reused (already rotated) token revokes every active session for that user.'
      })
    },
    '/api/v1/auth/logout': {
      post: operation('Auth', 'Revoke the current session and clear cookies', {
        200: jsonResponse('Logged out')
      })
    },
    '/api/v1/auth/sessions': {
      get: secured('Auth', 'List active sessions for the current user', {
        200: jsonResponse('Active sessions'),
        ...standardResponses
      })
    },
    '/api/v1/auth/sessions/{id}/revoke': {
      delete: secured('Auth', 'Revoke one of the current user sessions', {
        200: jsonResponse('Session revoked'),
        404: jsonResponse('Session not found'),
        ...standardResponses
      }, {
        parameters: [idParameter]
      })
    },
    '/api/v1/notifications': {
      get: secured('Notifications', 'List notifications for the current user', {
        200: jsonResponse('Paginated notifications'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('unread', { type: 'boolean' }, 'Only return unread notifications')
        ]
      })
    },
    '/api/v1/notifications/read-all': {
      patch: secured('Notifications', 'Mark every unread notification as read', {
        200: jsonResponse('Updated count'),
        ...standardResponses
      })
    },
    '/api/v1/notifications/{id}/read': {
      patch: secured('Notifications', 'Mark one notification as read', {
        200: jsonResponse('Notification marked as read'),
        404: jsonResponse('Notification not found'),
        ...standardResponses
      }, {
        parameters: [idParameter]
      })
    },
    '/api/v1/roles': {
      get: secured('Roles', 'List roles', {
        200: jsonResponse('Paginated roles'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('status', { type: 'boolean' }),
          ...sortParameters(['name', 'status', 'created_at', 'updated_at'])
        ]
      })
    },
    '/api/v1/roles/create': {
      post: secured('Roles', 'Create a role', {
        201: jsonResponse('Role created'),
        ...standardResponses
      }, { requestBody: body('RoleCreateRequest') })
    },
    [idPath('/api/v1/roles', 'detail')]: {
      get: secured('Roles', 'Get a role by ID', {
        200: jsonResponse('Role details'),
        404: jsonResponse('Role not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/roles', 'update')]: {
      put: secured('Roles', 'Update a role', {
        200: jsonResponse('Role updated'),
        404: jsonResponse('Role not found'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('RoleUpdateRequest') })
    },
    [idPath('/api/v1/roles', 'delete')]: {
      delete: secured('Roles', 'Delete a role', {
        200: jsonResponse('Role deleted'),
        404: jsonResponse('Role not found'),
        409: jsonResponse('Role is assigned to users'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/roles', 'status')]: {
      patch: secured('Roles', 'Toggle role active status', {
        200: jsonResponse('Role status changed'),
        404: jsonResponse('Role not found'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        description: 'Bodyless operation. The server negates the current status.'
      })
    },
    '/api/v1/users': {
      get: secured('Users', 'List users', {
        200: jsonResponse('Paginated users'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('role', { type: 'string', enum: ['ADMIN', 'HR', 'EMPLOYEE'] }),
          query('status', { type: 'boolean' }),
          ...sortParameters(['email', 'role', 'status', 'created_at'])
        ]
      })
    },
    '/api/v1/users/create': {
      post: secured('Users', 'Create a user', {
        201: jsonResponse('User created'),
        409: jsonResponse('Email already exists'),
        ...standardResponses
      }, { requestBody: body('UserCreateRequest') })
    },
    [idPath('/api/v1/users', 'detail')]: {
      get: secured('Users', 'Get a user by ID', {
        200: jsonResponse('User details'),
        404: jsonResponse('User not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/users', 'update')]: {
      put: secured('Users', 'Update a user', {
        200: jsonResponse('User updated'),
        404: jsonResponse('User not found'),
        409: jsonResponse('Email already exists'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('UserUpdateRequest') })
    },
    [idPath('/api/v1/users', 'delete')]: {
      delete: secured('Users', 'Soft-delete a user', {
        200: jsonResponse('User deleted'),
        404: jsonResponse('User not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/users', 'status')]: {
      patch: secured('Users', 'Toggle user active status', {
        200: jsonResponse('User status changed'),
        404: jsonResponse('User not found'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        description: 'Bodyless operation. The server negates the current status.'
      })
    },
    '/api/v1/departments': {
      get: secured('Departments', 'List departments', {
        200: jsonResponse('Paginated departments'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('status', { type: 'boolean' }),
          ...sortParameters(['name', 'status', 'created_at', 'updated_at'])
        ]
      })
    },
    '/api/v1/departments/create': {
      post: secured('Departments', 'Create a department', {
        201: jsonResponse('Department created'),
        ...standardResponses
      }, { requestBody: body('DepartmentCreateRequest') })
    },
    [idPath('/api/v1/departments', 'detail')]: {
      get: secured('Departments', 'Get a department by ID', {
        200: jsonResponse('Department details'),
        404: jsonResponse('Department not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/departments', 'update')]: {
      put: secured('Departments', 'Update a department', {
        200: jsonResponse('Department updated'),
        404: jsonResponse('Department not found'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('DepartmentUpdateRequest') })
    },
    [idPath('/api/v1/departments', 'delete')]: {
      delete: secured('Departments', 'Delete an unused department', {
        200: jsonResponse('Department deleted'),
        404: jsonResponse('Department not found'),
        409: jsonResponse('Department is assigned to employees'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/branches': {
      get: secured('Branches', 'List branches', {
        200: jsonResponse('Paginated branches'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('status', { type: 'boolean' }),
          ...sortParameters(['name', 'status', 'created_at', 'updated_at'])
        ]
      })
    },
    '/api/v1/branches/create': {
      post: secured('Branches', 'Create a branch', {
        201: jsonResponse('Branch created'),
        ...standardResponses
      }, { requestBody: body('BranchCreateRequest') })
    },
    [idPath('/api/v1/branches', 'detail')]: {
      get: secured('Branches', 'Get a branch by ID', {
        200: jsonResponse('Branch details'),
        404: jsonResponse('Branch not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/branches', 'update')]: {
      put: secured('Branches', 'Update a branch', {
        200: jsonResponse('Branch updated'),
        404: jsonResponse('Branch not found'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('BranchUpdateRequest') })
    },
    [idPath('/api/v1/branches', 'delete')]: {
      delete: secured('Branches', 'Delete an unused branch', {
        200: jsonResponse('Branch deleted'),
        404: jsonResponse('Branch not found'),
        409: jsonResponse('Branch is assigned to employees'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/branches', 'status')]: {
      patch: secured('Branches', 'Toggle branch active status', {
        200: jsonResponse('Branch status changed'),
        404: jsonResponse('Branch not found'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        description: 'Bodyless operation. The server negates the current status.'
      })
    },
    '/api/v1/positions': {
      get: secured('Positions', 'List positions', {
        200: jsonResponse('Paginated positions'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          ...sortParameters(['name', 'created_at', 'updated_at'])
        ]
      })
    },
    '/api/v1/positions/create': {
      post: secured('Positions', 'Create a position', {
        201: jsonResponse('Position created'),
        ...standardResponses
      }, { requestBody: body('PositionCreateRequest') })
    },
    [idPath('/api/v1/positions', 'detail')]: {
      get: secured('Positions', 'Get a position by ID', {
        200: jsonResponse('Position details'),
        404: jsonResponse('Position not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/positions', 'update')]: {
      put: secured('Positions', 'Update a position', {
        200: jsonResponse('Position updated'),
        404: jsonResponse('Position not found'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('PositionUpdateRequest') })
    },
    [idPath('/api/v1/positions', 'delete')]: {
      delete: secured('Positions', 'Delete a position not assigned to employees', {
        200: jsonResponse('Position deleted'),
        404: jsonResponse('Position not found'),
        409: jsonResponse('Position is assigned to employees'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/employees': {
      get: secured('Employees', 'List employees', {
        200: jsonResponse('Paginated employees'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('status', { type: 'boolean' }),
          query('department_id', { type: 'string' }),
          query('branch_id', { type: 'string' }),
          query('manager_id', { type: 'string' }),
          query('position', { type: 'string' }),
          query('employment_type', { type: 'string', enum: ['PERMANENT', 'CONTRACT', 'INTERN'] }),
          query('employment_status', { type: 'string', enum: ['ACTIVE', 'ON_LEAVE', 'RESIGNED', 'TERMINATED'] }),
          query('hire_date_from', { type: 'string', format: 'date' }),
          query('hire_date_to', { type: 'string', format: 'date' }),
          ...sortParameters(['employee_code', 'first_name', 'last_name', 'email', 'department_name', 'position', 'branch_name', 'employment_type', 'employment_status', 'status', 'hire_date', 'created_at', 'updated_at'])
        ]
      })
    },
    '/api/v1/employees/export': {
      get: secured('Employees', 'Export employees to CSV', {
        200: csvResponse,
        ...standardResponses
      })
    },
    '/api/v1/employees/create': {
      post: secured('Employees', 'Create an employee', {
        201: jsonResponse('Employee created'),
        ...standardResponses
      }, { requestBody: body('EmployeeCreateRequest') })
    },
    [idPath('/api/v1/employees', 'detail')]: {
      get: secured('Employees', 'Get an employee by ID', {
        200: jsonResponse('Employee details'),
        404: jsonResponse('Employee not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/employees', 'update')]: {
      put: secured('Employees', 'Update an employee', {
        200: jsonResponse('Employee updated'),
        404: jsonResponse('Employee not found'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('EmployeeUpdateRequest') })
    },
    [idPath('/api/v1/employees', 'delete')]: {
      delete: secured('Employees', 'Soft-delete an employee', {
        200: jsonResponse('Employee deleted'),
        404: jsonResponse('Employee not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/employees', 'status')]: {
      patch: secured('Employees', 'Toggle employee active status', {
        200: jsonResponse('Employee status changed'),
        404: jsonResponse('Employee not found'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        description: 'Bodyless operation. The server negates the current status.'
      })
    },
    '/api/v1/leaves/types': {
      get: secured('Leaves', 'List leave types', {
        200: jsonResponse('Paginated leave types'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('is_active', { type: 'boolean' })
        ]
      })
    },
    '/api/v1/leaves/types/create': {
      post: secured('Leaves', 'Create a leave type', {
        201: jsonResponse('Leave type created'),
        ...standardResponses
      }, { requestBody: body('LeaveTypeCreateRequest') })
    },
    [idPath('/api/v1/leaves/types', 'detail')]: {
      get: secured('Leaves', 'Get a leave type', {
        200: jsonResponse('Leave type details'),
        404: jsonResponse('Leave type not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/leaves/types', 'update')]: {
      put: secured('Leaves', 'Update a leave type', {
        200: jsonResponse('Leave type updated'),
        404: jsonResponse('Leave type not found'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('LeaveTypeUpdateRequest') })
    },
    [idPath('/api/v1/leaves/types', 'delete')]: {
      delete: secured('Leaves', 'Delete an unused leave type', {
        200: jsonResponse('Leave type deleted'),
        404: jsonResponse('Leave type not found'),
        409: jsonResponse('Leave type is used by requests or balances'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/leaves/requests': {
      get: secured('Leaves', 'List leave requests', {
        200: jsonResponse('Paginated leave requests'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('employee_id', { type: 'string' }),
          query('leave_type_id', { type: 'string' }),
          query('approver_id', { type: 'string' }),
          query('status', { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] }),
          query('start_date', { type: 'string', format: 'date' }),
          query('end_date', { type: 'string', format: 'date' })
        ]
      })
    },
    '/api/v1/leaves/requests/create': {
      post: secured('Leaves', 'Submit a leave request', {
        201: jsonResponse('Leave request created'),
        409: jsonResponse('Leave dates overlap an existing request'),
        ...standardResponses
      }, { requestBody: body('LeaveRequestCreateRequest') })
    },
    [idPath('/api/v1/leaves/requests', 'detail')]: {
      get: secured('Leaves', 'Get a leave request', {
        200: jsonResponse('Leave request details'),
        404: jsonResponse('Leave request not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/leaves/requests', 'update')]: {
      put: secured('Leaves', 'Update a pending leave request', {
        200: jsonResponse('Leave request updated'),
        404: jsonResponse('Leave request not found'),
        409: jsonResponse('Leave request is no longer pending or dates overlap'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('LeaveRequestUpdateRequest') })
    },
    [idPath('/api/v1/leaves/requests', 'delete')]: {
      delete: secured('Leaves', 'Delete a pending leave request', {
        200: jsonResponse('Leave request deleted'),
        404: jsonResponse('Leave request not found'),
        409: jsonResponse('Leave request is no longer pending'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/leaves/requests', 'decision')]: {
      patch: secured('Leaves', 'Approve or reject a pending leave request at its current level', {
        200: jsonResponse('Leave request decision recorded'),
        403: jsonResponse('Caller is not allowed to decide at this level'),
        404: jsonResponse('Leave request not found'),
        409: jsonResponse('Insufficient leave balance or request is no longer pending'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        requestBody: body('LeaveDecisionRequest'),
        description: 'Level 1 requires leave_request.decide_direct_report plus a match on the assigned manager. Level 2 requires leave_request.decide. Rejecting at level 1 ends the request; approving moves it to level 2. Balance is consumed only on final approval. A requester can never decide their own request.'
      })
    },
    [idPath('/api/v1/leaves/requests', 'submit')]: {
      patch: secured('Leaves', 'Resubmit a rejected leave request', {
        200: jsonResponse('Leave request resubmitted'),
        403: jsonResponse('Caller does not own the request and is not HR'),
        404: jsonResponse('Leave request not found'),
        409: jsonResponse('Leave request is not rejected or dates overlap'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        description: 'Resets the request to PENDING, resolves the approval chain again, and recalculates duration from the stored dates.'
      })
    },
    [idPath('/api/v1/leaves/requests', 'cancel')]: {
      patch: secured('Leaves', 'Cancel a pending or approved leave request', {
        200: jsonResponse('Leave request cancelled'),
        404: jsonResponse('Leave request not found'),
        409: jsonResponse('Leave request cannot be cancelled'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/leaves/calendar': {
      get: secured('Leaves', 'Get leave requests overlapping a calendar date range', {
        200: jsonResponse('Calendar leave requests'),
        ...standardResponses
      }, {
        parameters: [
          query('start_date', { type: 'string', format: 'date' }, 'Required range start'),
          query('end_date', { type: 'string', format: 'date' }, 'Required range end'),
          query('employee_id', { type: 'string' }),
          query('leave_type_id', { type: 'string' }),
          query('status', { type: 'string', enum: ['PENDING', 'APPROVED'] })
        ]
      })
    },
    '/api/v1/leaves/balances': {
      get: secured('Leaves', 'List employee leave balances', {
        200: jsonResponse('Paginated leave balances'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('employee_id', { type: 'string' }),
          query('leave_type_id', { type: 'string' }),
          query('year', { type: 'integer', minimum: 2000, maximum: 9999 })
        ]
      })
    },
    '/api/v1/leaves/balances/create': {
      post: secured('Leaves', 'Create an employee leave balance', {
        201: jsonResponse('Leave balance created'),
        409: jsonResponse('Balance already exists for this employee, leave type, and year'),
        ...standardResponses
      }, { requestBody: body('LeaveBalanceCreateRequest') })
    },
    [idPath('/api/v1/leaves/balances', 'detail')]: {
      get: secured('Leaves', 'Get a leave balance', {
        200: jsonResponse('Leave balance details'),
        404: jsonResponse('Leave balance not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/leaves/balances', 'update')]: {
      put: secured('Leaves', 'Update leave allocation or adjustment', {
        200: jsonResponse('Leave balance updated'),
        404: jsonResponse('Leave balance not found'),
        409: jsonResponse('Allocation cannot be lower than used leave'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: body('LeaveBalanceUpdateRequest') })
    },
    [idPath('/api/v1/leaves/balances', 'delete')]: {
      delete: secured('Leaves', 'Delete an unused leave balance', {
        200: jsonResponse('Leave balance deleted'),
        404: jsonResponse('Leave balance not found'),
        409: jsonResponse('Leave balance has used days'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/attendance/logs': {
      get: secured('Attendance', 'List attendance logs of all employees', {
        200: jsonResponse('Paginated attendance logs'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('employee_id', { type: 'string' }),
          query('period', { type: 'string', pattern: '^\\d{4}-\\d{2}$' }, 'Overrides start_date/end_date'),
          query('start_date', { type: 'string', format: 'date' }),
          query('end_date', { type: 'string', format: 'date' }),
          query('status', { type: 'string', enum: ['INCOMPLETE'] }, 'Incomplete means checked in but not out')
        ]
      })
    },
    [idPath('/api/v1/attendance/logs', 'detail')]: {
      get: secured('Attendance', 'Get one attendance log with its recorder', {
        200: jsonResponse('Attendance log details'),
        404: jsonResponse('Attendance log not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/attendance/check-in': {
      post: secured('Attendance', 'Check in for oneself; attendance_date is computed server-side', {
        201: jsonResponse('Checked in'),
        200: jsonResponse('Existing open log for the date was filled'),
        403: jsonResponse('User is not linked to an employee record'),
        409: jsonResponse('Already checked in, no active shift, or period is closed'),
        ...standardResponses
      }, { requestBody: inlineBody({ note: { type: 'string', maxLength: 1000 } }) })
    },
    '/api/v1/attendance/check-out': {
      post: secured('Attendance', 'Close the open check-in of the current or previous business date', {
        200: jsonResponse('Checked out'),
        400: jsonResponse('No open check-in to close'),
        409: jsonResponse('Period is closed'),
        ...standardResponses
      }, { requestBody: inlineBody({ note: { type: 'string', maxLength: 1000 } }) })
    },
    '/api/v1/attendance/my': {
      get: secured('Attendance', 'Own day rows and computed monthly summary', {
        200: jsonResponse('Own attendance for the period'),
        ...standardResponses
      }, {
        parameters: [query('period', { type: 'string', pattern: '^\\d{4}-\\d{2}$' }, 'Defaults to the current month')]
      })
    },
    [idPath('/api/v1/attendance/logs', 'correct')]: {
      patch: secured('Attendance', 'Correct an attendance log as HR; sets source to HR_CORRECTION', {
        200: jsonResponse('Attendance log corrected'),
        400: jsonResponse('check_out_at must be after check_in_at'),
        404: jsonResponse('Attendance log not found'),
        409: jsonResponse('Period is closed'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        requestBody: inlineBody({
          check_in_at: { type: 'string', format: 'date-time' },
          check_out_at: { type: 'string', format: 'date-time', nullable: true },
          check_in_note: { type: 'string', maxLength: 1000 },
          check_out_note: { type: 'string', maxLength: 1000 },
          reason: { type: 'string', minLength: 1, maxLength: 1000 }
        }, ['reason'])
      })
    },
    '/api/v1/attendance/adjustments': {
      get: secured('Attendance', 'List attendance adjustments', {
        200: jsonResponse('Paginated attendance adjustments'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('employee_id', { type: 'string' }),
          query('status', { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] }),
          query('period', { type: 'string', pattern: '^\\d{4}-\\d{2}$' })
        ]
      }),
      post: secured('Attendance', 'Request an attendance adjustment', {
        201: jsonResponse('Adjustment requested'),
        403: jsonResponse('Requesting for another employee needs attendance.adjust.decide'),
        ...standardResponses
      }, {
        requestBody: inlineBody({
          employee_id: { type: 'string' },
          attendance_date: { type: 'string', format: 'date' },
          type: {
            type: 'string',
            enum: ['MISSING_PUNCH', 'LATE_CLEAR', 'EARLY_LEAVE_CLEAR', 'OVERTIME', 'WORK_FROM_ANYWHERE']
          },
          requested_from: { type: 'string', format: 'date-time' },
          requested_to: { type: 'string', format: 'date-time' },
          reason: { type: 'string', minLength: 1, maxLength: 2000 }
        }, ['attendance_date', 'type', 'reason'])
      })
    },
    [idPath('/api/v1/attendance/adjustments', 'decision')]: {
      patch: secured('Attendance', 'Approve or reject an attendance adjustment', {
        200: jsonResponse('Adjustment decided'),
        403: jsonResponse('Requester cannot decide their own adjustment'),
        404: jsonResponse('Attendance adjustment not found'),
        409: jsonResponse('Adjustment already decided'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        requestBody: inlineBody({
          status: { type: 'string', enum: ['APPROVED', 'REJECTED'] },
          decision_note: { type: 'string', maxLength: 2000 }
        }, ['status'])
      })
    },
    '/api/v1/attendance/summaries': {
      get: secured('Attendance', 'List monthly attendance summaries', {
        200: jsonResponse('Paginated attendance summaries'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('period', { type: 'string', pattern: '^\\d{4}-\\d{2}$' }),
          query('employee_id', { type: 'string' }),
          query('status', { type: 'string', enum: ['OPEN', 'CLOSED'] })
        ]
      })
    },
    [idPath('/api/v1/attendance/summaries', 'detail')]: {
      get: secured('Attendance', 'Get a summary with its freshly calculated day rows', {
        200: jsonResponse('Stored summary, calculated summary, and day rows'),
        404: jsonResponse('Attendance summary not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/attendance/summaries/generate': {
      post: secured('Attendance', 'Generate or refresh OPEN summaries for a period', {
        200: jsonResponse('Generated count plus skipped closed periods'),
        ...standardResponses
      }, {
        requestBody: inlineBody({
          period: { type: 'string', pattern: '^\\d{4}-\\d{2}$' },
          employee_id: { type: 'string' }
        }, ['period'])
      })
    },
    [idPath('/api/v1/attendance/summaries', 'close')]: {
      patch: secured('Attendance', 'Recalculate once and freeze a period', {
        200: jsonResponse('Period closed'),
        404: jsonResponse('Attendance summary not found'),
        409: jsonResponse('Period already closed'),
        ...standardResponses
      }, {
        parameters: [idParameter],
        requestBody: inlineBody({ note: { type: 'string', maxLength: 2000 } }, [])
      })
    },
    '/api/v1/attendance/reports/late': {
      get: secured('Attendance', 'Late report for a period, calculated on demand', {
        200: jsonResponse('Late rows sorted by total minutes'),
        ...standardResponses
      }, {
        parameters: [query('period', { type: 'string', pattern: '^\\d{4}-\\d{2}$' })]
      })
    },
    '/api/v1/attendance/reports/summary-export': {
      get: secured('Attendance', 'Export the period summary as CSV', {
        200: csvResponse,
        ...standardResponses
      }, {
        parameters: [query('period', { type: 'string', pattern: '^\\d{4}-\\d{2}$' })]
      })
    },
    '/api/v1/attendance/shifts': {
      get: secured('Shifts', 'List shifts', {
        200: jsonResponse('Paginated shifts'),
        ...standardResponses
      }, {
        parameters: [...paginationParameters, query('status', { type: 'boolean' }), query('branch_id', { type: 'string' })]
      })
    },
    '/api/v1/attendance/shifts/create': {
      post: secured('Shifts', 'Create a shift', {
        201: jsonResponse('Shift created'),
        400: jsonResponse('end_time must differ from start_time'),
        ...standardResponses
      }, {
        requestBody: inlineBody({
          name: { type: 'string', minLength: 1, maxLength: 255 },
          code: { type: 'string', minLength: 1, maxLength: 50 },
          branch_id: { type: 'string', nullable: true },
          start_time: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d)?$' },
          end_time: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d)?$' },
          grace_minutes: { type: 'integer', minimum: 0, maximum: 240 },
          crosses_midnight: { type: 'boolean' },
          work_days: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, minItems: 1, maxItems: 7 },
          status: { type: 'boolean' }
        }, ['name', 'code', 'start_time', 'end_time'])
      })
    },
    [idPath('/api/v1/attendance/shifts', 'update')]: {
      put: secured('Shifts', 'Update a shift', {
        200: jsonResponse('Shift updated'),
        404: jsonResponse('Shift not found'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: inlineBody({}, []) })
    },
    [idPath('/api/v1/attendance/shifts', 'delete')]: {
      delete: secured('Shifts', 'Delete an unused shift', {
        200: jsonResponse('Shift deleted'),
        404: jsonResponse('Shift not found'),
        409: jsonResponse('Shift is used by assignments or attendance logs'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/attendance/employee-shifts': {
      get: secured('Shifts', 'List effective-dated shift assignments', {
        200: jsonResponse('Paginated employee shifts'),
        ...standardResponses
      }, {
        parameters: [...paginationParameters, query('employee_id', { type: 'string' })]
      })
    },
    '/api/v1/attendance/employee-shifts/assign': {
      post: secured('Shifts', 'Assign a shift to an employee for a date range', {
        201: jsonResponse('Shift assigned'),
        400: jsonResponse('Employee or shift is inactive'),
        409: jsonResponse('Another shift already covers part of this period'),
        ...standardResponses
      }, {
        requestBody: inlineBody({
          employee_id: { type: 'string' },
          shift_id: { type: 'string' },
          effective_from: { type: 'string', format: 'date' },
          effective_to: { type: 'string', format: 'date', nullable: true }
        }, ['employee_id', 'shift_id', 'effective_from'])
      })
    },
    '/api/v1/holidays': {
      get: secured('Holidays', 'List holidays', {
        200: jsonResponse('Paginated holidays'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('year', { type: 'integer', minimum: 2000, maximum: 9999 }),
          query('type', {
            type: 'string',
            enum: ['NASIONAL', 'CUTI_BERSAMA', 'KEAGAMAAN', 'LOKAL_PER_CABANG']
          }),
          query('status', { type: 'boolean' }),
          query('branch_id', { type: 'string' }, 'Returns global holidays plus this branch local ones')
        ]
      })
    },
    '/api/v1/holidays/create': {
      post: secured('Holidays', 'Create a holiday', {
        201: jsonResponse('Holiday created'),
        400: jsonResponse('LOKAL_PER_CABANG requires branch_id, or branch is inactive'),
        409: jsonResponse('A holiday already exists for this date and branch'),
        ...standardResponses
      }, {
        requestBody: inlineBody({
          date: { type: 'string', format: 'date' },
          name: { type: 'string', minLength: 1, maxLength: 255 },
          type: {
            type: 'string',
            enum: ['NASIONAL', 'CUTI_BERSAMA', 'KEAGAMAAN', 'LOKAL_PER_CABANG']
          },
          branch_id: { type: 'string', nullable: true },
          status: { type: 'boolean' }
        }, ['date', 'name'])
      })
    },
    [idPath('/api/v1/holidays', 'detail')]: {
      get: secured('Holidays', 'Get a holiday', {
        200: jsonResponse('Holiday details'),
        404: jsonResponse('Holiday not found'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    [idPath('/api/v1/holidays', 'update')]: {
      put: secured('Holidays', 'Update a holiday', {
        200: jsonResponse('Holiday updated'),
        404: jsonResponse('Holiday not found'),
        409: jsonResponse('Duplicate date and branch, or the period is closed'),
        ...standardResponses
      }, { parameters: [idParameter], requestBody: inlineBody({}, []) })
    },
    [idPath('/api/v1/holidays', 'delete')]: {
      delete: secured('Holidays', 'Delete a holiday', {
        200: jsonResponse('Holiday deleted'),
        404: jsonResponse('Holiday not found'),
        409: jsonResponse('The period covering this date is closed'),
        ...standardResponses
      }, { parameters: [idParameter] })
    },
    '/api/v1/audit-logs': {
      get: secured('Audit Logs', 'List audit logs', {
        200: jsonResponse('Paginated audit logs'),
        ...standardResponses
      }, {
        parameters: [
          ...paginationParameters,
          query('action', { type: 'string', enum: ['CREATE', 'UPDATE', 'DELETE'] }),
          query('entity', { type: 'string' }),
          query('user_id', { type: 'string' }),
          query('date_from', { type: 'string', format: 'date' }),
          query('date_to', { type: 'string', format: 'date' }),
          ...sortParameters(['created_at', 'action', 'entity', 'entity_id', 'user_email'])
        ]
      })
    },
    '/api/v1/audit-logs/export': {
      get: secured('Audit Logs', 'Export filtered audit logs to CSV', {
        200: csvResponse,
        ...standardResponses
      }, {
        parameters: [
          query('q', { type: 'string' }, 'Search entity, entity ID, or user email'),
          query('action', { type: 'string', enum: ['CREATE', 'UPDATE', 'DELETE'] }),
          query('entity', { type: 'string' }),
          query('user_id', { type: 'string' }),
          query('date_from', { type: 'string', format: 'date' }),
          query('date_to', { type: 'string', format: 'date' }),
          ...sortParameters(['created_at', 'action', 'entity', 'entity_id', 'user_email'])
        ]
      })
    },
    ...payrollPaths
  },
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT'
      }
    },
    schemas: {
      ApiResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean' },
          message: { type: 'string' },
          metadata: { type: 'object', additionalProperties: true },
          data: { nullable: true, description: 'Endpoint-specific response data' }
        },
        required: ['success', 'message', 'metadata', 'data']
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'admin@company.com' },
          password: { type: 'string', format: 'password', example: 'admin123' }
        }
      },
      RoleCreateRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', maxLength: 255 },
          status: { type: 'boolean', default: true }
        }
      },
      RoleUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', maxLength: 255 },
          status: { type: 'boolean' }
        }
      },
      UserCreateRequest: {
        type: 'object',
        required: ['email', 'password', 'role_id'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8, format: 'password' },
          role_id: { type: 'string', description: 'Role UUID from GET /api/v1/users/roles' },
          employee_id: { type: 'string', nullable: true, description: 'Link this account to an active employee' },
          status: { type: 'boolean', default: true }
        }
      },
      UserUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8, format: 'password' },
          role_id: { type: 'string' },
          employee_id: { type: 'string', nullable: true, description: 'Send null to unlink from the employee' },
          status: { type: 'boolean' }
        }
      },
      DepartmentCreateRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', maxLength: 255 },
          status: { type: 'boolean', default: true }
        }
      },
      DepartmentUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', maxLength: 255 },
          status: { type: 'boolean' }
        }
      },
      BranchCreateRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', maxLength: 255 },
          address: { type: 'string', maxLength: 255, nullable: true }
        }
      },
      BranchUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          name: { type: 'string', maxLength: 255 },
          address: { type: 'string', maxLength: 255, nullable: true },
          status: { type: 'boolean' }
        }
      },
      PositionCreateRequest: {
        type: 'object',
        required: ['name', 'description'],
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', maxLength: 255 }
        }
      },
      PositionUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', maxLength: 255 }
        }
      },
      LeaveTypeCreateRequest: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', nullable: true },
          annual_quota: { type: 'number', minimum: 0, nullable: true },
          requires_balance: { type: 'boolean', default: true },
          color: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$', default: '#2563EB' },
          is_active: { type: 'boolean', default: true }
        }
      },
      LeaveTypeUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          name: { type: 'string', maxLength: 255 },
          description: { type: 'string', nullable: true },
          annual_quota: { type: 'number', minimum: 0, nullable: true },
          requires_balance: { type: 'boolean' },
          color: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' },
          is_active: { type: 'boolean' }
        }
      },
      LeaveRequestCreateRequest: {
        type: 'object',
        required: ['employee_id', 'leave_type_id', 'start_date', 'end_date', 'reason'],
        properties: {
          employee_id: { type: 'string' },
          leave_type_id: { type: 'string' },
          start_date: { type: 'string', format: 'date' },
          end_date: { type: 'string', format: 'date' },
          reason: { type: 'string', minLength: 1, maxLength: 5000 }
        }
      },
      LeaveRequestUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          leave_type_id: { type: 'string' },
          start_date: { type: 'string', format: 'date' },
          end_date: { type: 'string', format: 'date' },
          reason: { type: 'string', minLength: 1, maxLength: 5000 }
        }
      },
      LeaveDecisionRequest: {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['APPROVED', 'REJECTED'] },
          decision_note: { type: 'string', nullable: true }
        }
      },
      LeaveBalanceCreateRequest: {
        type: 'object',
        required: ['employee_id', 'leave_type_id', 'year', 'allocated_days'],
        properties: {
          employee_id: { type: 'string' },
          leave_type_id: { type: 'string' },
          year: { type: 'integer', minimum: 2000, maximum: 9999 },
          allocated_days: { type: 'number', minimum: 0 },
          adjustment_days: { type: 'number', default: 0 }
        }
      },
      LeaveBalanceUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          allocated_days: { type: 'number', minimum: 0 },
          adjustment_days: { type: 'number' }
        }
      },
      EmployeeCreateRequest: {
        type: 'object',
        required: ['first_name', 'last_name', 'email', 'phone_number', 'department_id', 'position_id', 'hire_date'],
        properties: {
          first_name: { type: 'string', maxLength: 100 },
          last_name: { type: 'string', maxLength: 100 },
          email: { type: 'string', format: 'email' },
          phone_number: { type: 'string', minLength: 8, maxLength: 20 },
          department_id: { type: 'string' },
          position_id: { type: 'string' },
          branch_id: { type: 'string', nullable: true },
          manager_id: { type: 'string', nullable: true },
          employment_type: { type: 'string', enum: ['PERMANENT', 'CONTRACT', 'INTERN'], default: 'PERMANENT' },
          employment_status: { type: 'string', enum: ['ACTIVE', 'ON_LEAVE', 'RESIGNED', 'TERMINATED'], default: 'ACTIVE' },
          contract_start_date: { type: 'string', format: 'date', nullable: true },
          contract_end_date: { type: 'string', format: 'date', nullable: true },
          status: { type: 'boolean', default: true },
          hire_date: { type: 'string', format: 'date' },
          address: { type: 'string', maxLength: 255 }
        }
      },
      EmployeeUpdateRequest: {
        type: 'object',
        minProperties: 1,
        properties: {
          employee_code: { type: 'string', maxLength: 50 },
          first_name: { type: 'string', maxLength: 100 },
          last_name: { type: 'string', maxLength: 100 },
          email: { type: 'string', format: 'email' },
          phone_number: { type: 'string', minLength: 8, maxLength: 20 },
          department_id: { type: 'string' },
          position_id: { type: 'string' },
          branch_id: { type: 'string', nullable: true },
          manager_id: { type: 'string', nullable: true },
          employment_type: { type: 'string', enum: ['PERMANENT', 'CONTRACT', 'INTERN'] },
          employment_status: { type: 'string', enum: ['ACTIVE', 'ON_LEAVE', 'RESIGNED', 'TERMINATED'] },
          contract_start_date: { type: 'string', format: 'date', nullable: true },
          contract_end_date: { type: 'string', format: 'date', nullable: true },
          status: { type: 'boolean' },
          hire_date: { type: 'string', format: 'date' },
          address: { type: 'string', maxLength: 255 }
        }
      }
    }
  }
}