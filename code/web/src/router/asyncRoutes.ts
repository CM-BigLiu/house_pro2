import type { RouteRecordRaw } from 'vue-router';

export const asyncRoutes: RouteRecordRaw[] = [
  {
    path: '/house/property-management', name: 'PropertyManagement',
    component: () => import('@/views/house/PropertyManagementView.vue'),
    meta: { title: '房管房管理', permission: 'house:property_management' },
  },
  {
    path: '/house/rent/detail/:id', name: 'RentDetail',
    component: () => import('@/views/house/PropertyDetailView.vue'),
    meta: { title: '租房详情', permission: 'house:rent', hidden: true },
  },
  {
    path: '/house/sale/detail/:id', name: 'SaleDetail',
    component: () => import('@/views/house/PropertyDetailView.vue'),
    meta: { title: '售房详情', permission: 'house:sale', hidden: true },
  },
  {
    path: '/home/todos', name: 'Todos',
    component: () => import('@/views/dashboard/TodoView.vue'),
    meta: { title: '我的待办', permission: 'home', hidden: true },
  },
  {
    path: '/home',
    name: 'Home',
    component: () => import('@/views/dashboard/HomeView.vue'),
    meta: { title: '首页', permission: 'home' },
  },
  {
    path: '/house/rent',
    name: 'Rent',
    component: () => import('@/views/house/RentView.vue'),
    meta: { title: '租房管理', permission: 'house:rent' },
  },
  // 租房新增 - 不在菜单显示
  {
    path: '/house/rent/create',
    name: 'RentCreate',
    component: () => import('@/views/house/RentFormView.vue'),
    meta: { title: '新增租房', permission: 'house:rent', actionPermission: 'renting:add', hidden: true },
  },
  // 租房编辑 - 不在菜单显示
  {
    path: '/house/rent/edit/:id',
    name: 'RentEdit',
    component: () => import('@/views/house/RentFormView.vue'),
    meta: { title: '编辑租房', permission: 'house:rent', actionPermission: 'renting:edit', hidden: true },
  },
  {
    path: '/house/sale',
    name: 'Sale',
    component: () => import('@/views/house/SaleView.vue'),
    meta: { title: '售房管理', permission: 'house:sale' },
  },
  // 售房新增 - 不在菜单显示
  {
    path: '/house/sale/create',
    name: 'SaleCreate',
    component: () => import('@/views/house/SaleFormView.vue'),
    meta: { title: '新增售房', permission: 'house:sale', actionPermission: 'sale:add', hidden: true },
  },
  {
    path: '/house/sale/edit/:id',
    name: 'SaleEdit',
    component: () => import('@/views/house/SaleFormView.vue'),
    meta: { title: '编辑售房', permission: 'house:sale', actionPermission: 'sale:edit', hidden: true },
  },
  {
    path: '/house/customer',
    name: 'Customer',
    component: () => import('@/views/house/CustomerView.vue'),
    meta: { title: '客户管理', permission: 'house:customer' },
  },
  {
    path: '/house/customer/create',
    name: 'CustomerCreate',
    component: () => import('@/views/house/CustomerFormView.vue'),
    meta: { title: '新增客户', permission: 'house:customer', actionPermission: 'house:customer:create', hidden: true },
  },
  {
    path: '/house/customer/edit/:id',
    name: 'CustomerEdit',
    component: () => import('@/views/house/CustomerFormView.vue'),
    meta: { title: '编辑客户', permission: 'house:customer', actionPermission: 'house:customer:edit', hidden: true },
  },
  {
    path: '/house/community',
    name: 'Community',
    component: () => import('@/views/house/CommunityView.vue'),
    meta: { title: '小区管理', permission: 'house:community' },
  },
  {
    path: '/house/community/create',
    name: 'CommunityCreate',
    component: () => import('@/views/house/CommunityFormView.vue'),
    meta: { title: '新增小区', permission: 'house:community', actionPermission: 'house:community:create', hidden: true },
  },
  {
    path: '/house/community/edit/:id',
    name: 'CommunityEdit',
    component: () => import('@/views/house/CommunityFormView.vue'),
    meta: { title: '编辑小区', permission: 'house:community', actionPermission: 'house:community:edit', hidden: true },
  },
  {
    path: '/house/wizard',
    name: 'HouseWizard',
    component: () => import('@/views/wizard/HouseWizardView.vue'),
    meta: { title: '房源录入', permission: ['house:rent', 'house:sale'], actionPermission: ['renting:add', 'sale:add'], hidden: true },
  },
  // ---- Finance ----
  {
    path: '/finance/deal', name: 'FinanceDeal',
    component: () => import('@/views/finance/DealView.vue'),
    meta: { title: '成交管理', permission: 'finance:deal' },
  },
  {
    path: '/finance/income-cost',
    name: 'FinanceIncomeCost',
    component: () => import('@/views/finance/IncomeCostView.vue'),
    meta: { title: '收支成本', permission: 'finance:income_cost' },
  },
  {
    path: '/finance/performance',
    name: 'FinancePerformance',
    component: () => import('@/views/finance/BusinessPerformanceView.vue'),
    meta: { title: '业绩核算', permission: 'finance:performance' },
  },
  {
    path: '/finance/accounting',
    name: 'FinanceAccounting',
    component: () => import('@/views/finance/BusinessReviewView.vue'),
    meta: { title: '财务管理', permission: 'finance:accounting' },
  },
  {
    path: '/finance/arrears',
    name: 'FinanceArrears',
    component: () => import('@/views/finance/ManagedBusinessView.vue'),
    meta: { title: '房管房业务', permission: 'finance:arrears' },
  },
  {
    path: '/finance/plan',
    name: 'FinancePlan',
    component: () => import('@/views/finance/CashFlowView.vue'),
    meta: { title: '收支计划（公司现金流）', permission: 'finance:plan' },
  },
  {
    path: '/finance/plan/create',
    name: 'FinancePlanCreate',
    redirect: '/finance/plan',
    meta: { title: '新增计划', permission: 'finance:plan', actionPermission: 'finance:plan:modify', hidden: true },
  },
  {
    path: '/finance/billing',
    name: 'FinanceBilling',
    component: () => import('@/views/finance/BillingView.vue'),
    meta: { title: '开票管理', permission: 'finance:billing' },
  },
  {
    path: '/finance/billing/create',
    name: 'FinanceBillingCreate',
    component: () => import('@/views/finance/BillingFormView.vue'),
    meta: { title: '新增开票', permission: 'finance:billing', actionPermission: 'finance:ticket:apply', hidden: true },
  },
  // ---- System ----
  {
    path: '/system/approval',
    name: 'SystemApproval',
    component: () => import('@/views/system/ApprovalView.vue'),
    meta: { title: '审批中心', permission: 'system:approval' },
  },
  {
    path: '/finance/plan/edit/:id',
    name: 'FinancePlanEdit',
    redirect: '/finance/plan',
    meta: { title: '编辑计划', permission: 'finance:plan', actionPermission: 'finance:plan:modify', hidden: true },
  },
  {
    path: '/system/role',
    name: 'SystemRole',
    component: () => import('@/views/system/RoleView.vue'),
    meta: { title: '角色管理', permission: 'system:role' },
  },
  {
    path: '/system/role/create',
    name: 'SystemRoleCreate',
    component: () => import('@/views/system/RoleFormView.vue'),
    meta: { title: '新增角色', permission: 'system:role', actionPermission: 'system:role:create', hidden: true },
  },
  {
    path: '/system/permission',
    name: 'SystemPermission',
    component: () => import('@/views/system/PermissionView.vue'),
    meta: { title: '权限管理', permission: 'system:permission' },
  },
  {
    path: '/system/dictionary',
    name: 'SystemDictionary',
    component: () => import('@/views/system/DictionaryView.vue'),
    meta: { title: '字典管理', permission: 'system:dictionary' },
  },
  {
    path: '/system/dictionary/create',
    name: 'SystemDictionaryCreate',
    component: () => import('@/views/system/DictionaryFormView.vue'),
    meta: { title: '新增字典', permission: 'system:dictionary', actionPermission: 'system:dictionary:edit', hidden: true },
  },
  {
    path: '/system/employee',
    name: 'SystemEmployee',
    component: () => import('@/views/system/EmployeeView.vue'),
    meta: { title: '人员管理', permission: 'system:employee' },
  },
  {
    path: '/system/employee/create',
    name: 'SystemEmployeeCreate',
    component: () => import('@/views/system/EmployeeFormView.vue'),
    meta: { title: '新增人员', permission: 'system:employee', actionPermission: 'system:employee:edit', hidden: true },
  },
  {
    path: '/system/employee/edit/:id',
    name: 'SystemEmployeeEdit',
    component: () => import('@/views/system/EmployeeFormView.vue'),
    meta: { title: '编辑人员', permission: 'system:employee', actionPermission: 'system:employee:edit', hidden: true },
  },
  {
    path: '/system/store',
    name: 'SystemStore',
    component: () => import('@/views/system/StoreView.vue'),
    meta: { title: '门店管理', permission: 'system:store' },
  },
  {
    path: '/system/store/create',
    name: 'SystemStoreCreate',
    component: () => import('@/views/system/StoreFormView.vue'),
    meta: { title: '新增门店', permission: 'system:store', actionPermission: 'system:store:edit', hidden: true },
  },
  {
    path: '/system/store/edit/:id',
    name: 'SystemStoreEdit',
    component: () => import('@/views/system/StoreFormView.vue'),
    meta: { title: '编辑门店', permission: 'system:store', actionPermission: 'system:store:edit', hidden: true },
  },
  {
    path: '/system/log',
    name: 'SystemLog',
    component: () => import('@/views/system/LogView.vue'),
    meta: { title: '操作日志', permission: 'system:log' },
  },
  {
    path: '/system/config',
    name: 'SystemConfig',
    component: () => import('@/views/system/ConfigView.vue'),
    meta: { title: '系统配置', permission: 'system:config' },
  },
  {
    path: '/house/checkout',
    name: 'HouseCheckout',
    component: () => import('@/views/house/CheckoutView.vue'),
    meta: { title: '退租管理', permission: 'house:checkout' },
  },
  {
    path: '/house/deposit',
    name: 'HouseDeposit',
    component: () => import('@/views/house/DepositView.vue'),
    meta: { title: '押金管理', permission: 'house:deposit' },
  },
  // ===== 电子合同（需规 v1.1）=====
  {
    path: '/econtract/template',
    name: 'EcontractTemplate',
    component: () => import('@/views/econtract/TemplateListView.vue'),
    meta: { title: '合同模板', permission: 'econtract:template' },
  },
  {
    path: '/econtract/template/edit/:id',
    name: 'EcontractTemplateEdit',
    component: () => import('@/views/econtract/TemplateEditView.vue'),
    meta: { title: '模板打孔配置', permission: 'econtract:template', actionPermission: 'econtract:template:edit', hidden: true },
  },
  {
    path: '/econtract/contract',
    name: 'EcontractContract',
    component: () => import('@/views/econtract/ContractListView.vue'),
    meta: { title: '合同管理', permission: 'econtract:contract' },
  },
  {
    path: '/econtract/sign',
    name: 'EcontractSign',
    component: () => import('@/views/econtract/SignTaskListView.vue'),
    meta: { title: '签署中心', permission: 'econtract:sign' },
  },
  // ----- 电子合同二期（菜单后补，先保证直链可达）-----
  {
    path: '/econtract/notifications',
    name: 'EcontractNotifications',
    component: () => import('@/views/econtract/NotificationsView.vue'),
    meta: { title: '通知中心', permission: 'econtract:contract' },
  },
  {
    path: '/econtract/stats',
    name: 'EcontractStats',
    component: () => import('@/views/econtract/StatsView.vue'),
    meta: { title: '签署统计', permission: 'econtract:sign' },
  },
  {
    path: '/econtract/config',
    name: 'EcontractConfig',
    component: () => import('@/views/econtract/ConfigView.vue'),
    meta: { title: '合同配置', permission: 'econtract:config' },
  },
];
