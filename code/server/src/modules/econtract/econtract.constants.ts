export * from './entities/template.entity';
export * from './entities/contract.entity';
export * from './entities/sign.entity';

/** 电子合同业务码（编号规则：HT-{业务码}-YYYYMMDD-NNNN / TPL-{业务码}-NNN） */
export const ECONTRACT_BIZ_CODES: Record<string, string> = {
  lease: 'ZL',
  sale: 'MM',
  entrust: 'WT',
  checkout: 'TZ',
  renew: 'XQ',
  supplement: 'BC',
};

/** 合同状态机合法迁移表（需规 4.1 冻结；pending_sign→effective 为纸质通道完成边，见 D10 勘误） */
export const CONTRACT_STATUS_TRANSITIONS: Record<string, string[]> = {
  draft: ['pending_approval', 'pending_sign', 'voided'],
  pending_approval: ['draft', 'pending_sign', 'voided'],
  pending_sign: ['signing', 'effective', 'voided'],
  signing: ['effective', 'pending_sign'],
  effective: ['changing', 'expiring', 'expired', 'terminated'],
  changing: ['effective'],
  expiring: ['effective', 'expired'],
  expired: ['archived'],
  terminated: ['archived'],
  voided: ['archived'],
};

/** 签署任务状态终态集合 */
export const SIGN_TASK_TERMINAL_STATUSES = ['completed', 'declined', 'expired', 'revoked', 'failed'];

/** 参与方类型（8 类） */
export const PARTY_TYPES = [
  'self_company',
  'landlord',
  'tenant',
  'buyer',
  'seller',
  'company',
  'guarantor',
  'agent',
] as const;

/** 文件用途 → 权限点与大小/类型约束（契约 2.1） */
export const FILE_USAGE_RULES: Record<
  string,
  { permission: string; maxSize: number; mimes: string[] }
> = {
  template_pdf: { permission: 'econtract:template:edit', maxSize: 20 * 1024 * 1024, mimes: ['application/pdf'] },
  paper_scan: { permission: 'econtract:contract:change', maxSize: 20 * 1024 * 1024, mimes: ['application/pdf', 'image/png', 'image/jpeg'] },
  contract_attachment: { permission: 'econtract:contract:edit', maxSize: 20 * 1024 * 1024, mimes: ['application/pdf', 'image/png', 'image/jpeg'] },
  sign_signature: { permission: 'econtract:sign:create', maxSize: 2 * 1024 * 1024, mimes: ['image/png'] },
  evidence: { permission: 'econtract:sign:download', maxSize: 20 * 1024 * 1024, mimes: ['application/pdf', 'image/png', 'image/jpeg'] },
};

/** EC 业务错误前缀（契约 §3：message 以 [EC_XXX] 开头，code=HTTP 状态） */
export const EC_ERRORS = {
  FILE_TOO_LARGE: '[EC_FILE_TOO_LARGE] 文件超过大小限制',
  FILE_TYPE_INVALID: '[EC_FILE_TYPE_INVALID] 文件类型不支持',
  TEMPLATE_PDF_INVALID: '[EC_TEMPLATE_PDF_INVALID] PDF 无效（加密/损坏/页数超限）',
  TEMPLATE_NOT_PUBLISHED: '[EC_TEMPLATE_NOT_PUBLISHED] 模板未发布',
  TEMPLATE_IN_USE: '[EC_TEMPLATE_IN_USE] 模板已被合同引用，不可删除',
  TEMPLATE_STATUS_INVALID: '[EC_TEMPLATE_STATUS_INVALID] 仅草稿状态允许该操作',
  TEMPLATE_PUBLISH_INVALID: '[EC_TEMPLATE_PUBLISH_INVALID] 模板发布校验未通过',
  HOLE_INVALID: '[EC_HOLE_INVALID] 打孔位配置无效',
  CONTRACT_STATUS_INVALID: '[EC_CONTRACT_STATUS_INVALID] 当前合同状态不允许该操作',
  CONTRACT_HAS_SIGNED: '[EC_CONTRACT_HAS_SIGNED] 已存在签署方，需 force 确认',
  DUPLICATE_CONTRACT: '[EC_DUPLICATE_CONTRACT] 同客户+房源+期间已存在有效合同',
  ROOM_OCCUPIED: '[EC_ROOM_OCCUPIED] 房间已有活跃合同',
  RENEW_RANGE_INVALID: '[EC_RENEW_RANGE_INVALID] 续签租期不合法',
  RENEW_RANGE_OVERLAP: '[EC_RENEW_RANGE_OVERLAP] 续签租期与原合同重叠',
  PARTY_INCOMPLETE: '[EC_PARTY_INCOMPLETE] 必填参与方槽位信息不完整',
  TOKEN_INVALID: '[EC_TOKEN_INVALID] 签署链接无效',
  TOKEN_EXPIRED: '[EC_TOKEN_EXPIRED] 签署链接已过期，请联系门店刷新二维码',
  NOT_YOUR_TURN: '[EC_NOT_YOUR_TURN] 尚未轮到该参与方签署',
  SIGNATURE_MISSING: '[EC_SIGNATURE_MISSING] 缺少签名图片',
  SIGN_TASK_EXPIRED: '[EC_SIGN_TASK_EXPIRED] 签署任务已过期',
  EXPORT_TOO_LARGE: '[EC_EXPORT_TOO_LARGE] 导出超限，请收窄筛选条件',
  CONTRACT_INFO_INCOMPLETE: '[EC_CONTRACT_INFO_INCOMPLETE] 客户信息不完整',
} as const;

/** 模板文本字段词典：holeType=text 的孔位绑定 field_key，生成合同时按坐标写入对应值 */
export const EC_TEXT_FIELDS: Record<string, string> = {
  contractNo: '合同编号',
  partyBName: '乙方（承租方）姓名',
  partyBIdNo: '乙方证件号码',
  partyBPhone: '乙方联系电话',
  partyAName: '甲方（出租方）姓名/名称',
  partyAIdNo: '甲方证件号/统一社会信用代码',
  partyAPhone: '甲方联系电话',
  propertyAddress: '房屋坐落',
  propertyArea: '建筑面积（㎡）',
  propertyLayout: '户型（X室X厅）',
  propertyUsage: '房屋用途',
  leaseStart: '租赁起始日',
  leaseEnd: '租赁结束日',
  leaseStartCn: '租赁起始日（中文，如 2026年12月24日）',
  leaseEndCn: '租赁结束日（中文，如 2026年12月24日）',
  leaseMonths: '租赁月数',
  monthlyRent: '月租金（元）',
  deposit: '押金（元）',
  signDate: '签署日期',
};

/** 签署告知文案（P6 默认占位；T0 法务口径后替换） */
export const DEFAULT_DISCLAIMER =
  '本人自愿在门店现场通过本系统签署本合同。系统将记录签署过程与时间信息用于存证。';
