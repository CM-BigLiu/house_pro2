import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Company } from '../../modules/system/entities/company.entity';
import { City } from '../../modules/system/entities/city.entity';
import { Store } from '../../modules/system/entities/store.entity';
import { Department } from '../../modules/system/entities/department.entity';
import { Position } from '../../modules/system/entities/position.entity';
import { Employee } from '../../modules/system/entities/employee.entity';
import { Role } from '../../modules/system/entities/role.entity';
import { Permission } from '../../modules/system/entities/permission.entity';
import { Dict } from '../../modules/system/entities/dict.entity';
import { DictItem } from '../../modules/system/entities/dict-item.entity';
import { BizSeedService } from './biz.seed';
import { dictSeedData } from './dict.seed';

const appointmentWorkflowPermissions = ['renting:appointment:follow-up', 'renting:appointment:sign', 'renting:appointment:recommend'];
const appointmentWorkflowRoles = ['super_admin', 'company_admin', 'store_manager', 'housekeeper', 'salesman', 'agent'];

@Injectable()
export class SeedService implements OnModuleInit {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    private dataSource: DataSource,
    @InjectRepository(Company) private companyRepo: Repository<Company>,
    @InjectRepository(City) private cityRepo: Repository<City>,
    @InjectRepository(Store) private storeRepo: Repository<Store>,
    @InjectRepository(Department) private deptRepo: Repository<Department>,
    @InjectRepository(Position) private positionRepo: Repository<Position>,
    @InjectRepository(Employee) private employeeRepo: Repository<Employee>,
    @InjectRepository(Role) private roleRepo: Repository<Role>,
    @InjectRepository(Permission) private permissionRepo: Repository<Permission>,
    @InjectRepository(Dict) private dictRepo: Repository<Dict>,
    @InjectRepository(DictItem) private dictItemRepo: Repository<DictItem>,
    private bizSeed: BizSeedService,
  ) {}

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    const count = await this.companyRepo.count();
    if (count > 0) {
      this.logger.log('Business seed skipped: data already exists');
      // 只初始化本次新增权限；不得在每次启动时恢复管理员已撤销的授权。
      const addedCodes = await this.seedPermissions();
      await this.ensureBuiltinRoleActionPermissions(addedCodes);
      await this.ensureEcontractMenuGrants();
      return;
    }
    await this.seed();
  }

  async seed() {
    this.logger.log('Seeding data...');
    await this.seedPermissions();
    await this.seedRoles();
    await this.seedOrganization();
    await this.seedDicts();
    await this.bizSeed.seedIfEmpty();
    this.logger.log('Seed completed');
  }

  private async seedPermissions() {
    const existing = new Set((await this.permissionRepo.find({ select: ['code'] })).map((p) => p.code));
    const menus = [
      { code: 'home', name: '首页', type: 'menu', path: '/home', sort: 1 },
      { code: 'house', name: '房屋管理', type: 'menu', sort: 2 },
      { code: 'house:rent', name: '租房管理', type: 'menu', parentId: null, path: '/house/rent', module: 'house', sort: 1 },
      { code: 'house:sale', name: '售房管理', type: 'menu', path: '/house/sale', module: 'house', sort: 2 },
      { code: 'house:property_management', name: '房管房管理', type: 'menu', path: '/house/property-management', module: 'house', sort: 3 },
      { code: 'house:customer', name: '客户管理', type: 'menu', path: '/house/customer', module: 'house', sort: 5 },
      { code: 'house:community', name: '小区管理', type: 'menu', path: '/house/community', module: 'house', sort: 8 },
      { code: 'house:checkout', name: '退租管理', type: 'menu', path: '/house/checkout', module: 'house', sort: 9 },
      { code: 'house:deposit', name: '押金管理', type: 'menu', path: '/house/deposit', module: 'house', sort: 10 },
      { code: 'finance', name: '财务管理', type: 'menu', sort: 3 },
      { code: 'finance:deal', name: '成交管理', type: 'menu', path: '/finance/deal', module: 'finance', sort: 1 },
      { code: 'finance:income_cost', name: '收支成本', type: 'menu', path: '/finance/income-cost', module: 'finance', sort: 4 },
      { code: 'finance:performance', name: '业绩核算', type: 'menu', path: '/finance/performance', module: 'finance', sort: 5 },
      { code: 'finance:accounting', name: '财务管理', type: 'menu', path: '/finance/accounting', module: 'finance', sort: 6 },
      { code: 'finance:arrears', name: '房管房业务', type: 'menu', path: '/finance/arrears', module: 'finance', sort: 7 },
      { code: 'finance:plan', name: '收支计划（公司现金流）', type: 'menu', path: '/finance/plan', module: 'finance', sort: 8 },
      { code: 'finance:billing', name: '开票管理', type: 'menu', path: '/finance/billing', module: 'finance', sort: 10 },
      { code: 'system', name: '系统管理', type: 'menu', sort: 4 },
      { code: 'system:role', name: '角色管理', type: 'menu', path: '/system/role', module: 'system', sort: 1 },
      { code: 'system:permission', name: '权限管理', type: 'menu', path: '/system/permission', module: 'system', sort: 2 },
      { code: 'system:dictionary', name: '字典管理', type: 'menu', path: '/system/dictionary', module: 'system', sort: 3 },
      { code: 'system:employee', name: '人员管理', type: 'menu', path: '/system/employee', module: 'system', sort: 4 },
      { code: 'system:store', name: '门店管理', type: 'menu', path: '/system/store', module: 'system', sort: 5 },
      { code: 'system:log', name: '操作日志', type: 'menu', path: '/system/log', module: 'system', sort: 6 },
      { code: 'system:config', name: '系统配置', type: 'menu', path: '/system/config', module: 'system', sort: 7 },
      { code: 'system:approval', name: '审批中心', type: 'menu', path: '/system/approval', module: 'system', sort: 8 },
      { code: 'econtract', name: '电子合同', type: 'menu', sort: 5 },
      { code: 'econtract:contract', name: '合同管理', type: 'menu', path: '/econtract/contract', module: 'econtract', sort: 1 },
      { code: 'econtract:template', name: '合同模板', type: 'menu', path: '/econtract/template', module: 'econtract', sort: 2 },
      { code: 'econtract:sign', name: '签署中心', type: 'menu', path: '/econtract/sign', module: 'econtract', sort: 3 },
      { code: 'econtract:notification', name: '通知中心', type: 'menu', path: '/econtract/notifications', module: 'econtract', sort: 4 },
      { code: 'econtract:stats', name: '签署统计', type: 'menu', path: '/econtract/stats', module: 'econtract', sort: 5 },
      { code: 'econtract:config', name: '合同配置', type: 'menu', path: '/econtract/config', module: 'econtract', sort: 6, hidden: false },
    ];
    const actions = [
      { code: 'house:customer:appointment', name: '客户约看', type: 'action', module: 'house' },
      { code: 'house:customer:sign', name: '客户签约', type: 'action', module: 'house' },
      { code: 'house:customer:terminate', name: '客户解约', type: 'action', module: 'house' },
      ...['income_cost', 'performance', 'accounting', 'arrears'].map(code => ({ code: `finance:${code}:modify`, name: '新增/编辑记录', type: 'action', module: 'finance' })),
      { code: 'finance:plan:modify', name: '设置公司期初余额', type: 'action', module: 'finance' },
      { code: 'finance:export', name: '导出保留的财务报表', type: 'action', module: 'finance' },
      { code: 'renting:add', name: '新建房间', type: 'action', module: 'house' },
      { code: 'renting:edit', name: '编辑房间', type: 'action', module: 'house' },
      { code: 'renting:delete', name: '删除出租房源', type: 'action', module: 'house' },
      { code: 'renting:checkout', name: '退房登记', type: 'action', module: 'house' },
      { code: 'renting:export', name: '导出', type: 'action', module: 'house' },
      { code: 'renting:appointment:create', name: '发起约看', type: 'action', module: 'house' },
      { code: 'renting:appointment:view', name: '查看约看记录', type: 'action', module: 'house' },
      { code: 'renting:appointment:follow-up', name: '约看后跟进', type: 'action', module: 'house' },
      { code: 'renting:appointment:sign', name: '约看签约', type: 'action', module: 'house' },
      { code: 'renting:appointment:recommend', name: '再次推荐房源', type: 'action', module: 'house' },
      { code: 'sale:add', name: '新房源录入', type: 'action', module: 'house' },
      { code: 'sale:edit', name: '修改房源', type: 'action', module: 'house' },
      { code: 'sale:delete', name: '删除售房房源', type: 'action', module: 'house' },
      { code: 'sale:changeStatus', name: '上架/下架/成交', type: 'action', module: 'house' },
      { code: 'sale:export', name: '导出', type: 'action', module: 'house' },
      { code: 'house:customer:create', name: '新增客户', type: 'action', module: 'house' },
      { code: 'house:customer:edit', name: '编辑客户', type: 'action', module: 'house' },
      { code: 'house:community:create', name: '新增小区', type: 'action', module: 'house' },
      { code: 'house:community:edit', name: '编辑小区', type: 'action', module: 'house' },
      { code: 'house:community:delete', name: '删除小区', type: 'action', module: 'house' },
      { code: 'finance:ticket:apply', name: '开票申请', type: 'action', module: 'finance' },
      { code: 'finance:ticket:approve', name: '开票审批', type: 'action', module: 'finance' },
      { code: 'system:role:create', name: '创建角色', type: 'action', module: 'system' },
      { code: 'system:role:edit', name: '编辑角色', type: 'action', module: 'system' },
      { code: 'system:role:delete', name: '删除角色', type: 'action', module: 'system' },
      { code: 'system:permission:edit', name: '编辑权限', type: 'action', module: 'system' },
      { code: 'system:dictionary:edit', name: '编辑字典', type: 'action', module: 'system' },
      { code: 'system:employee:edit', name: '编辑员工', type: 'action', module: 'system' },
      { code: 'system:store:edit', name: '编辑门店', type: 'action', module: 'system' },
      { code: 'system:approval:review', name: '审批处理', type: 'action', module: 'system' },
      { code: 'checkout:export', name: '导出退租', type: 'action', module: 'house' },
      { code: 'checkout:confirm', name: '确认退租/清算', type: 'action', module: 'house' },
      { code: 'deposit:export', name: '导出押金', type: 'action', module: 'house' },
      { code: 'deposit:refund', name: '退还押金', type: 'action', module: 'house' },
      { code: 'deposit:deduct', name: '扣留押金', type: 'action', module: 'house' },
      { code: 'econtract:contract:list', name: '查看合同列表', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:add', name: '新建合同（模板实例化）', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:edit', name: '编辑合同草稿', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:submit', name: '提交合同', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:approve', name: '合同审批', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:void', name: '作废合同', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:change', name: '续签/归档/纸质签署', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:download', name: '下载合同', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:downloadOriginal', name: '下载无水印原件', type: 'action', module: 'econtract' },
      { code: 'econtract:contract:export', name: '导出合同列表', type: 'action', module: 'econtract' },
      { code: 'econtract:template:list', name: '查看模板', type: 'action', module: 'econtract' },
      { code: 'econtract:template:add', name: '新建模板', type: 'action', module: 'econtract' },
      { code: 'econtract:template:edit', name: '编辑模板/打孔位', type: 'action', module: 'econtract' },
      { code: 'econtract:template:publish', name: '发布/停用模板', type: 'action', module: 'econtract' },
      { code: 'econtract:template:delete', name: '删除模板', type: 'action', module: 'econtract' },
      { code: 'econtract:sign:list', name: '查看签署任务', type: 'action', module: 'econtract' },
      { code: 'econtract:sign:create', name: '发起签署', type: 'action', module: 'econtract' },
      { code: 'econtract:sign:remind', name: '催签/刷新二维码', type: 'action', module: 'econtract' },
      { code: 'econtract:sign:revoke', name: '撤回签署', type: 'action', module: 'econtract' },
      { code: 'econtract:sign:download', name: '下载存证包', type: 'action', module: 'econtract' },
      { code: 'econtract:sign:verify', name: '发起验签', type: 'action', module: 'econtract' },
      { code: 'econtract:config:edit', name: '电子合同配置', type: 'action', module: 'econtract' },
    ];

    // 顶层菜单补 module，便于前端按模块分组展示
    const topModules: Record<string, string> = {
      home: 'home',
      house: 'house',
      finance: 'finance',
      system: 'system',
    };
    for (const m of menus) {
      if (topModules[m.code]) m.module = topModules[m.code];
    }

    const all = [...menus, ...actions].filter((p) => !existing.has(p.code));
    if (all.length) {
      await this.permissionRepo.save(all.map((p) => this.permissionRepo.create(p)));
    }

    // 建立父子层级：菜单挂到所属模块、操作权限挂到对应菜单
    // 缺少这一步会导致 /system/permissions/tree 返回扁平数据，角色权限面板显示「暂无权限数据」
    await this.linkPermissionHierarchy();
    return all.map((permission) => permission.code);
  }

  /**
   * 推导权限父子关系：
   * 1) 二级菜单（house:rent）挂到一级模块（house）
   * 2) 操作权限挂到对应菜单（前缀命中，或按语义兜底映射）
   */
  private async linkPermissionHierarchy() {
    const perms = await this.permissionRepo.find();
    const byCode = new Map(perms.map((p) => [p.code, p]));
    const topModules = ['house', 'finance', 'system'];

    // 无直接前缀菜单的操作权限，按语义归属
    const actionFallback: Record<string, string> = {
      'finance:export': 'finance',
      'finance:ticket:apply': 'finance:billing',
      'finance:ticket:approve': 'finance:billing',
      'renting:add': 'house:rent',
      'renting:edit': 'house:rent',
      'renting:delete': 'house:rent',
      'renting:appointment:create': 'house:rent',
      'renting:appointment:view': 'house:rent',
      'renting:appointment:follow-up': 'house:rent',
      'renting:appointment:sign': 'house:rent',
      'renting:appointment:recommend': 'house:rent',
      'renting:checkout': 'house:rent',
      'renting:export': 'house:rent',
      'sale:add': 'house:sale',
      'sale:edit': 'house:sale',
      'sale:delete': 'house:sale',
      'sale:changeStatus': 'house:sale',
      'sale:export': 'house:sale',
      'checkout:confirm': 'house:checkout',
      'checkout:export': 'house:checkout',
      'deposit:refund': 'house:deposit',
      'deposit:deduct': 'house:deposit',
      'deposit:export': 'house:deposit',
    };

    const updates: { id: number; parentId: number }[] = [];
    for (const p of perms) {
      if (p.type === 'menu') {
        if (!topModules.includes(p.code)) {
          const parent = topModules
            .map((t) => (p.code.startsWith(`${t}:`) ? byCode.get(t) : undefined))
            .find(Boolean);
          if (parent && p.parentId !== parent.id) updates.push({ id: p.id, parentId: parent.id });
        }
        continue;
      }
      // action：优先前缀菜单，其次语义兜底
      let parent: { id: number } | undefined;
      for (const [code, node] of byCode) {
        if (node.type === 'menu' && p.code.startsWith(`${code}:`)) {
          if (!parent || code.length > (parent as any).code?.length) parent = node as any;
        }
      }
      const fallbackCode = actionFallback[p.code];
      const fallback = fallbackCode ? byCode.get(fallbackCode) : undefined;
      const target = fallback || parent;
      if (target && p.parentId !== target.id) updates.push({ id: p.id, parentId: target.id });
    }

    for (const u of updates) {
      await this.permissionRepo.update(u.id, { parentId: u.parentId });
    }
    if (updates.length) {
      this.logger.log(`Linked ${updates.length} permission nodes into hierarchy`);
    }
  }

  private async seedRoles() {
    const allPerms = await this.permissionRepo.find();
    const menuCodes = new Set(allPerms.filter((p) => p.type === 'menu').map((p) => p.code));
    const existing = new Set((await this.roleRepo.find({ select: ['code'] })).map((r) => r.code));
    const roleConfigs: { code: string; name: string; dataScope: string; isBuiltin: boolean }[] = [
      { code: 'super_admin', name: '超级管理员', dataScope: 'company', isBuiltin: true },
      { code: 'company_admin', name: '公司管理员', dataScope: 'company', isBuiltin: true },
      { code: 'store_manager', name: '店长', dataScope: 'store', isBuiltin: true },
      { code: 'finance_manager', name: '财务负责人', dataScope: 'company', isBuiltin: true },
      { code: 'finance_clerk', name: '财务专员', dataScope: 'store', isBuiltin: true },
      { code: 'housekeeper', name: '管家', dataScope: 'group', isBuiltin: true },
      { code: 'salesman', name: '业务员', dataScope: 'self', isBuiltin: true },
      { code: 'agent', name: '综合经纪人', dataScope: 'self', isBuiltin: true },
      { code: 'readonly', name: '只读账号', dataScope: 'store', isBuiltin: true },
    ];

    const roleMenuAllowlist: Record<string, string[]> = {
      super_admin: Array.from(menuCodes),
      company_admin: Array.from(menuCodes),
      store_manager: ['home', 'house', 'house:rent', 'house:sale', 'house:customer', 'house:community', 'finance', 'finance:arrears', 'finance:plan', 'finance:income_cost', 'finance:performance', 'finance:accounting', 'finance:billing', 'system', 'system:approval'],
      finance_manager: ['home', 'finance', 'finance:arrears', 'finance:plan', 'finance:income_cost', 'finance:performance', 'finance:accounting', 'finance:billing', 'house', 'house:rent', 'house:sale', 'house:customer', 'system', 'system:approval'],
      finance_clerk: ['home', 'finance', 'finance:arrears', 'finance:plan', 'system', 'system:approval'],
      housekeeper: ['home', 'house', 'house:rent', 'house:customer', 'house:community', 'system', 'system:approval'],
      salesman: ['home', 'house', 'house:rent', 'house:sale', 'house:customer', 'house:community', 'system', 'system:approval'],
      agent: ['home', 'house', 'house:rent', 'house:sale', 'house:customer', 'house:community', 'system', 'system:approval'],
      readonly: ['home', 'house', 'house:rent', 'house:sale', 'house:customer', 'house:community', 'finance', 'finance:arrears', 'finance:plan', 'finance:income_cost', 'finance:performance', 'finance:accounting', 'finance:billing'],
    };

    const roleActionAllowlist: Record<string, string[]> = {
      super_admin: allPerms.filter((p) => p.type === 'action').map((p) => p.code),
      company_admin: allPerms.filter((p) => p.type === 'action').map((p) => p.code),
      store_manager: ['sale:add', 'sale:edit', 'sale:delete', 'sale:changeStatus', 'sale:export', 'renting:add', 'renting:edit', 'renting:delete', 'renting:checkout', 'renting:export', 'renting:appointment:create', 'renting:appointment:view', 'house:customer:create', 'house:customer:edit', 'system:employee:edit', 'system:approval:review', 'checkout:confirm', 'deposit:refund', 'deposit:deduct'],
      finance_manager: ['finance:ticket:apply', 'finance:ticket:approve', 'system:approval:review', 'checkout:confirm', 'deposit:refund', 'deposit:deduct'],
      finance_clerk: ['finance:ticket:apply', ],
      housekeeper: ['renting:add', 'renting:edit', 'renting:checkout', 'renting:appointment:create', 'renting:appointment:view', 'checkout:confirm'],
      salesman: ['sale:add', 'sale:edit', 'sale:changeStatus', 'sale:export', 'renting:appointment:create', 'renting:appointment:view', 'house:customer:create', 'house:customer:edit'],
      agent: ['sale:add', 'sale:edit', 'sale:changeStatus', 'sale:export', 'renting:appointment:create', 'renting:appointment:view', 'house:customer:create', 'house:customer:edit'],
      readonly: [],
    };

    for (const cfg of roleConfigs) {
      if (existing.has(cfg.code)) continue;
      const allowedMenus = new Set(roleMenuAllowlist[cfg.code] || []);
      if (allowedMenus.has('finance')) allowedMenus.add('finance:deal');
      if (allowedMenus.has('house:rent')) allowedMenus.add('house:property_management');
      const allowedActions = new Set([
        ...(roleActionAllowlist[cfg.code] || []),
        ...(['super_admin','company_admin','store_manager','finance_manager'].includes(cfg.code) ? ['finance:export'] : []),
        ...(appointmentWorkflowRoles.includes(cfg.code) ? [...appointmentWorkflowPermissions, 'house:customer:appointment', 'house:customer:sign', 'house:customer:terminate'] : []),
        ...(['super_admin','company_admin','store_manager','finance_manager','finance_clerk'].includes(cfg.code) ? ['finance:plan:modify', 'finance:income_cost:modify', 'finance:performance:modify', 'finance:accounting:modify', 'finance:arrears:modify'] : []),
      ]);
      const rolePerms = allPerms.filter(
        (p) => (p.type === 'menu' && allowedMenus.has(p.code)) || (p.type === 'action' && allowedActions.has(p.code)),
      );
      const role = this.roleRepo.create({ ...cfg, permissions: rolePerms });
      await this.roleRepo.save(role);
    }
  }

  /**
   * 电子合同模块上线前已创建的内置管理角色没有该模块授权：
   * 缺少菜单权限时 /auth/menus 会过滤掉整个「电子合同」分组，
   * 缺少操作权限时相关接口直接返回 403。
   * 判定依据为是否已拥有合同列表权限；已配置过（或管理员按需调整过）的不重复补授。
   */
  private async ensureEcontractMenuGrants() {
    const all = await this.permissionRepo.find();
    const modulePermissions = all.filter(
      (permission) => permission.code === 'econtract' || permission.code.startsWith('econtract:'),
    );
    if (!modulePermissions.length) return;
    const probeCode = 'econtract:contract:list';
    const roles = await this.roleRepo.find({
      where: { code: In(['super_admin', 'company_admin']) },
      relations: ['permissions'],
    });
    for (const role of roles) {
      const owned = new Set((role.permissions || []).map((permission) => permission.code));
      if (owned.has(probeCode)) continue;
      const missing = modulePermissions.filter((permission) => !owned.has(permission.code));
      if (!missing.length) continue;
      role.permissions = [...(role.permissions || []), ...missing];
      await this.roleRepo.save(role);
    }
  }

  private async ensureBuiltinRoleActionPermissions(addedCodes: string[]) {
    if (!addedCodes.length) return;
    const grants: Record<string, string[]> = {
      super_admin: [
        'renting:appointment:create', 'renting:appointment:view',
        'renting:delete', 'sale:delete',
        'house:community:create', 'house:community:edit', 'house:community:delete', 'house:customer:edit', 'system:approval', 'system:approval:review',
      ],
      company_admin: [
        'renting:appointment:create', 'renting:appointment:view',
        'renting:delete', 'sale:delete',
        'house:community:create', 'house:community:edit', 'house:community:delete', 'house:customer:edit', 'system:approval', 'system:approval:review',
      ],
      store_manager: ['renting:appointment:create', 'renting:appointment:view', 'renting:delete', 'sale:delete', 'house:customer:edit', 'system:approval', 'system:approval:review'],
      finance_manager: ['system:approval', 'system:approval:review'],
      finance_clerk: ['system:approval'],
      housekeeper: ['renting:appointment:create', 'renting:appointment:view', 'system:approval'],
      salesman: ['renting:appointment:create', 'renting:appointment:view', 'house:customer:edit', 'system:approval'],
      agent: ['renting:appointment:create', 'renting:appointment:view', 'house:customer:edit', 'system:approval'],
    };
    for (const roleCode of appointmentWorkflowRoles) grants[roleCode].push(...appointmentWorkflowPermissions);
    // 新入口只在首次加入时授予原有租房菜单的内置角色，不恢复被管理员撤销的权限。
    grants.readonly = [];
    for (const roleCode of [...appointmentWorkflowRoles, 'finance_manager', 'readonly']) {
      grants[roleCode].push('house:property_management');
    }
    for (const roleCode of appointmentWorkflowRoles) grants[roleCode].push('house:customer:appointment', 'house:customer:sign', 'house:customer:terminate');
    grants.finance_clerk.push('finance:plan:modify', 'finance:arrears:modify');
    for (const roleCode of ['super_admin','company_admin','store_manager','finance_manager']) grants[roleCode].push('finance:export');
    for (const roleCode of ['super_admin','company_admin','store_manager','finance_manager']) grants[roleCode].push('finance:plan:modify', 'finance:income_cost:modify', 'finance:performance:modify', 'finance:accounting:modify', 'finance:arrears:modify');
    // 电子合同二期新增入口：合同配置（查看 + 编辑）授予管理与超管角色
    for (const roleCode of ['super_admin', 'company_admin']) grants[roleCode].push('econtract:config', 'econtract:config:edit');
    for (const roleCode of Object.keys(grants)) grants[roleCode].push('finance:deal');
    const codes = [...new Set(Object.values(grants).flat())];
    const permissions = await this.permissionRepo.find({ where: { code: In(codes) } });
    const permissionByCode = new Map(permissions.map((permission) => [permission.code, permission]));
    const roles = await this.roleRepo.find({
      where: { code: In(Object.keys(grants)) },
      relations: ['permissions'],
    });

    for (const role of roles) {
      const existingCodes = new Set((role.permissions || []).map((permission) => permission.code));
      const missing = grants[role.code]
        .filter((code) => addedCodes.includes(code) && !existingCodes.has(code))
        .filter((code) => code !== 'house:property_management' || existingCodes.has('house:rent'))
        .map((code) => permissionByCode.get(code))
        .filter((permission): permission is Permission => Boolean(permission));
      if (missing.length) {
        role.permissions = [...(role.permissions || []), ...missing];
        await this.roleRepo.save(role);
      }
    }
  }

  private async seedOrganization() {
    const company = await this.companyRepo.save(this.companyRepo.create({ name: '优居科技', status: 'active' }));
    const shanghai = await this.cityRepo.save(this.cityRepo.create({ name: '上海', companyId: company.id }));
    await this.cityRepo.save(this.cityRepo.create({ name: '北京', companyId: company.id }));

    const stores = await this.storeRepo.save([
      { name: '张江店', cityId: shanghai.id, address: '上海市浦东新区张江路 1 号', phone: '021-12345678', status: 'active' },
      { name: '浦东店', cityId: shanghai.id, address: '上海市浦东新区世纪大道 88 号', phone: '021-87654321', status: 'active' },
      { name: '联洋店', cityId: shanghai.id, address: '上海市浦东新区丁香路 1000 号', phone: '021-11223344', status: 'active' },
    ]);

    const depts = await this.deptRepo.save([
      { name: '业务部', storeId: stores[0].id },
      { name: '财务部', storeId: stores[0].id },
      { name: '销售部', storeId: stores[0].id },
    ]);

    const existingPositions = new Set((await this.positionRepo.find({ select: ['name'] })).map((p) => p.name));
    const positions = [
      { name: '店长', code: 'store_manager', defaultRoleIds: [] },
      { name: '业务员', code: 'salesman', defaultRoleIds: [] },
      { name: '财务专员', code: 'finance_clerk', defaultRoleIds: [] },
      { name: '管家', code: 'housekeeper', defaultRoleIds: [] },
      { name: '综合经纪人', code: 'agent', defaultRoleIds: [] },
    ].filter((p) => !existingPositions.has(p.name));
    if (positions.length) {
      await this.positionRepo.save(positions);
    }

    const roles = await this.roleRepo.find({ relations: ['permissions'] });
    const roleMap = Object.fromEntries(roles.map((r) => [r.code, r]));

    const existingEmployees = new Set((await this.employeeRepo.find({ select: ['mobile'] })).map((e) => e.mobile));
    const password = await bcrypt.hash('123456', 10);
    const employeeData = [
      { name: '超级管理员', mobile: 'super_admin', password, roles: [roleMap.super_admin], stores },
      { name: '王老板', mobile: 'boss', password, roles: [roleMap.company_admin], stores },
      { name: '张店长', mobile: 'store_manager', password, roles: [roleMap.store_manager], stores: [stores[0]] },
      { name: '李业务员', mobile: 'salesman', password, roles: [roleMap.salesman], stores: [stores[0]], departments: [depts[0]] },
      { name: '赵财务', mobile: 'finance', password, roles: [roleMap.finance_manager], stores: [stores[0]], departments: [depts[1]] },
      { name: '周管家', mobile: 'housekeeper', password, roles: [roleMap.housekeeper], stores: [stores[0]], departments: [depts[2]] },
      { name: '吴经纪人A', mobile: 'agent01', password, roles: [roleMap.agent], stores: [stores[0]], departments: [depts[0]] },
      { name: '郑经纪人B', mobile: 'agent02', password, roles: [roleMap.agent], stores: [stores[1]], departments: [depts[0]] },
      { name: '孙只读', mobile: 'readonly', password, roles: [roleMap.readonly], stores },
    ].filter((e) => !existingEmployees.has(e.mobile));
    const employees = employeeData.length ? await this.employeeRepo.save(employeeData) : [];
  }

  private async seedDicts() {
    const existingDicts = new Map((await this.dictRepo.find()).map((d) => [d.code, d]));
    for (const [code, items] of Object.entries(dictSeedData)) {
      let dict = existingDicts.get(code);
      if (!dict) {
        dict = await this.dictRepo.save(this.dictRepo.create({ code, name: items[0]?.group || code }));
      }
      const existingItems = new Set((await this.dictItemRepo.find({ where: { dictCode: code }, select: ['value'] })).map((i) => i.value));
      const newItems = items
        .filter((item: any) => !existingItems.has(item.value))
        .map((item: any, index: number) =>
          this.dictItemRepo.create({
            dictCode: code,
            value: item.value,
            label: item.label,
            sort: index + 1,
            enabled: true,
            isBuiltin: true,
          }));
      if (newItems.length) {
        await this.dictItemRepo.save(newItems);
      }
    }
  }
}
