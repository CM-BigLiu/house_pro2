import { get, post, put, del } from '@/utils/request';
import request from '@/utils/request';

/** ============ 类型（对齐契约 v1.0 域 A） ============ */

export interface TemplateHole {
  id?: number;
  partyKey: string;
  holeType: 'signature' | 'date' | 'text';
  /** holeType=text 时的字段键（见 TEXT_FIELD_OPTIONS） */
  fieldKey?: string | null;
  pageNo: number;
  x: number;
  y: number;
  width: number;
  height: number;
  required?: boolean;
  label?: string;
  sort?: number;
}

/** 模板文本字段词典（与后端 EC_TEXT_FIELDS 一致）：生成合同时按坐标写入对应值 */
export const TEXT_FIELD_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'contractNo', label: '合同编号' },
  { key: 'partyAName', label: '甲方（出租方）姓名/名称' },
  { key: 'partyAIdNo', label: '甲方证件号/统一社会信用代码' },
  { key: 'partyAPhone', label: '甲方联系电话' },
  { key: 'partyBName', label: '乙方（承租方）姓名' },
  { key: 'partyBIdNo', label: '乙方证件号码' },
  { key: 'partyBPhone', label: '乙方联系电话' },
  { key: 'propertyAddress', label: '房屋坐落' },
  { key: 'propertyArea', label: '建筑面积（㎡）' },
  { key: 'propertyLayout', label: '户型（X室X厅）' },
  { key: 'propertyUsage', label: '房屋用途' },
  { key: 'leaseStart', label: '租赁起始日' },
  { key: 'leaseEnd', label: '租赁结束日' },
  { key: 'leaseStartCn', label: '租赁起始日（中文，如 2026年12月24日）' },
  { key: 'leaseEndCn', label: '租赁结束日（中文，如 2026年12月24日）' },
  { key: 'leaseMonths', label: '租赁月数' },
  { key: 'monthlyRent', label: '月租金（元）' },
  { key: 'deposit', label: '押金（元）' },
  { key: 'signDate', label: '签署日期' },
];

export function textFieldLabel(key?: string | null): string {
  if (!key) return '文本字段';
  return TEXT_FIELD_OPTIONS.find((f) => f.key === key)?.label || key;
}

export interface TemplateListItem {
  id: number;
  code: string;
  name: string;
  bizType: string;
  category: string | null;
  status: 'draft' | 'published' | 'disabled';
  pageCount: number | null;
  partySlots: string[];
  holeCount: number;
  contractCount: number;
  updatedAt: string;
}

export interface TemplateDetail extends TemplateListItem {
  description: string | null;
  pdfFileHash: string | null;
  holes: TemplateHole[];
  createdAt: string;
}

export interface TemplateQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  bizType?: string;
  status?: string;
  category?: string;
}

/** ============ 模板（契约 2.2） ============ */

export const getTemplates = (params?: TemplateQuery) =>
  get<{ list: TemplateListItem[]; total: number; page: number; pageSize: number }>(
    '/econtract/templates',
    { params },
  );

export const getTemplate = (id: number) => get<TemplateDetail>(`/econtract/templates/${id}`);

export const createTemplate = (data: {
  name: string;
  bizType: string;
  category?: string;
  description?: string;
  partySlots: string[];
}) => post<{ id: number; code: string }>('/econtract/templates', data);

export const updateTemplate = (
  id: number,
  data: { name?: string; category?: string; description?: string; partySlots?: string[] },
) => put(`/econtract/templates/${id}`, data);

export const deleteTemplate = (id: number) => del(`/econtract/templates/${id}`);

export const uploadTemplatePdf = (id: number, file: File) => {
  const form = new FormData();
  // 部分浏览器对本地 PDF 的 type 为空或为 octet-stream，显式标注避免后端误判类型
  const normalized =
    file.type === 'application/pdf'
      ? file
      : new File([file], file.name, { type: 'application/pdf' });
  form.append('file', normalized);
  return post<{ pdfFileHash: string; pageCount: number }>(
    `/econtract/templates/${id}/pdf`,
    form,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  );
};

export const saveTemplateHoles = (id: number, holes: TemplateHole[]) =>
  put<{ holeCount: number }>(`/econtract/templates/${id}/holes`, { holes });

export const publishTemplate = (id: number, changeNote?: string) =>
  post<{ status: string }>(`/econtract/templates/${id}/publish`, { changeNote });

export const disableTemplate = (id: number, reason: string) =>
  post<{ status: string }>(`/econtract/templates/${id}/disable`, { reason });

export const copyTemplate = (id: number) =>
  post<{ id: number; code: string }>(`/econtract/templates/${id}/copy`);

/** 模板 PDF 流（预览用 blob） */
export const getTemplatePdfUrl = (id: number, watermark = 0) =>
  `/api/econtract/templates/${id}/file?watermark=${watermark}`;

/** 模板 PDF 二进制（走 axios 实例携带 Authorization；文件流绕过响应包，拦截器原样返回 ArrayBuffer） */
export function fetchTemplatePdfBuffer(id: number, watermark = 0): Promise<ArrayBuffer> {
  return request
    .get(`/econtract/templates/${id}/file`, {
      params: { watermark },
      responseType: 'arraybuffer',
    })
    .then((res: any) => res as unknown as ArrayBuffer);
}

/** ============ 文件上传（契约 2.1） ============ */

export type FileUsage =
  | 'template_pdf'
  | 'paper_scan'
  | 'contract_attachment'
  | 'sign_signature';

export const uploadEcontractFile = (usage: FileUsage, file: File) => {
  const form = new FormData();
  form.append('file', file);
  return post<{ fileId: number; fileName: string; hash: string; size: number; pageCount?: number }>(
    '/econtract/files',
    form,
    { params: { usage }, headers: { 'Content-Type': 'multipart/form-data' } },
  );
};

/** ============ 签署（契约 2.4/2.5，域 B） ============ */

export interface SignTaskListItem {
  id: number;
  taskNo: string;
  contractId: number;
  status: string;
  signMode: string;
  expireAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface SignTaskParty {
  partyId: number;
  partyKey: string;
  partyName: string;
  signOrder: number;
  signStatus: string;
  signedAt: string | null;
  declineReason: string | null;
  qrActive: boolean;
  tokenExpiresAt: string | null;
}

export interface SignTaskDetail extends SignTaskListItem {
  contractNo: string | null;
  contractTitle: string | null;
  revokeReason: string | null;
  parties: SignTaskParty[];
}

export interface CreateSignTaskParty {
  partyId: number;
  partyKey: string;
  partyName: string;
  signOrder: number;
  signStatus: string;
  qrActive: boolean;
  qr: { dataUrl: string; expiresAt: string };
  signUrl: string;
  token: string;
}

export const createSignTask = (contractId: number, data?: { signMode?: string; expireDays?: number }) =>
  post<{
    taskId: number;
    taskNo: string;
    status: string;
    signMode: string;
    expireAt: string;
    parties: CreateSignTaskParty[];
  }>(`/econtract/contracts/${contractId}/sign-tasks`, data ?? {});

export const getSignTasks = (params?: { page?: number; pageSize?: number; status?: string; contractId?: number }) =>
  get<{ list: SignTaskListItem[]; total: number }>('/econtract/sign-tasks', { params });

export const getSignTask = (id: number) => get<SignTaskDetail>(`/econtract/sign-tasks/${id}`);

export const refreshSignQr = (taskId: number, partyId: number) =>
  post<{ dataUrl: string; expiresAt: string; signUrl: string; token: string }>(
    `/econtract/sign-tasks/${taskId}/qr`, { partyId },
  );

export const remindSign = (taskId: number, partyId?: number) =>
  post<{ reminded: number }>(`/econtract/sign-tasks/${taskId}/remind`, partyId ? { partyId } : {});

export const revokeSignTask = (taskId: number, reason: string, force?: boolean) =>
  post<{ status: string }>(`/econtract/sign-tasks/${taskId}/revoke`, { reason, force });

export const verifyContract = (id: number) =>
  post<{ result: string; checks: Array<{ name: string; pass: boolean; expected?: string; actual?: string }> }>(
    `/econtract/contracts/${id}/verify`, {},
  );

export const TASK_STATUS_LABELS: Record<string, string> = {
  created: '未发送', sent: '已发送', viewed: '已查看', partial_signed: '部分签署',
  completed: '已完成', declined: '已拒签', expired: '已过期', revoked: '已撤回', failed: '失败',
};

export const PARTY_STATUS_LABELS: Record<string, string> = {
  pending: '待通知', notified: '待签署', viewed: '已查看', signed: '已签署', declined: '已拒签', expired: '已过期',
};

/** ============ 合同（契约 2.3） ============ */

export interface ContractListItem {
  id: number;
  contractNo: string;
  title: string;
  bizType: string;
  contractType: string | null;
  templateId: number;
  partyBName: string | null;
  partyBPhone: string | null;
  amount: string | null;
  deposit: string | null;
  startDate: string | null;
  endDate: string | null;
  status: string;
  signStatus: string;
  signChannel: string;
  daysToDue: number | null;
  archiveStatus: string;
  renewFlag: boolean;
  updatedAt: string;
}

export interface ContractPartyView {
  id: number;
  partyKey: string;
  partyType: string;
  partyName: string;
  phone: string | null;
  idNo: string | null;
  signOrder: number;
  signStatus: string;
  signedAt: string | null;
  declineReason: string | null;
}

export interface ContractDetail extends ContractListItem {
  remark: string | null;
  effectiveDate: string | null;
  parentContractNo: string | null;
  renewChildren: { contractNo: string; status: string }[];
  eventsCount: number;
  parties: ContractPartyView[];
  files: { instance: { fileId: number; hash: string } | null; signed: { fileId: number; hash: string } | null; paper: null };
}

export interface ContractQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  status?: string;
  bizType?: string;
  contractType?: string;
  dueWithinDays?: number;
}

export const STATUS_LABELS: Record<string, string> = {
  draft: '草稿', pending_approval: '待审批', pending_sign: '待签署', signing: '签署中',
  effective: '已生效', changing: '变更中', expiring: '即将到期', expired: '已到期',
  terminated: '已终止', voided: '已作废', archived: '已归档',
};

export const STATUS_TAG_TYPES: Record<string, string> = {
  draft: 'info', pending_approval: 'warning', pending_sign: 'primary', signing: 'primary',
  effective: 'success', changing: 'warning', expiring: 'warning', expired: 'danger',
  terminated: 'info', voided: 'info', archived: 'info',
};

export const getContracts = (params?: ContractQuery) =>
  get<{ list: ContractListItem[]; total: number; page: number; pageSize: number }>(
    '/econtract/contracts', { params },
  );

export const getContract = (id: number) => get<ContractDetail>(`/econtract/contracts/${id}`);

export const createContract = (data: {
  templateId: number;
  customerName: string;
  customerPhone: string;
  idNo?: string;
  propertyId?: number;
  roomId?: number;
  dealId?: number;
  customerId?: number;
  saveCustomer?: boolean;
  amount?: string;
  deposit?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: string;
  remark?: string;
}) => post<{ id: number; contractNo: string; status: string }>('/econtract/contracts', data);

export interface ContractPrefill {
  room: { id: number; setId: number; roomNo: string; status: string; rentPrice?: number; depositAmount?: number } | null;
  rentalSet: { id: number; code: string; address: string; bizType?: string; landlordName?: string | null; landlordPhone?: string | null } | null;
  deal: { id: number; contractCode: string; amount?: number; deposit?: number; leaseStart?: string; leaseEnd?: string } | null;
  customer: { id: number; name: string; mobile: string; idCardMasked?: string | null } | null;
  /** 客户证件号原文（缺失时要求补齐） */
  idNo: string | null;
  /** 缺失的客户必填项中文标签 */
  missingFields?: string[];
  suggested: {
    title: string;
    customerName: string;
    customerPhone: string;
    idNo?: string | null;
    idNoMasked: string | null;
    amount: string | null;
    deposit: string | null;
    startDate: string | null;
    endDate: string | null;
    propertyId: number | null;
    roomId: number | null;
    dealId: number | null;
    customerId: number | null;
  };
  sources: Record<string, string>;
  conflicts: Array<{ field: string; preferred: string; fallback: string; message: string }>;
  activeContracts: Array<{ id: number; contractNo: string; status: string; isDraft?: boolean; startDate?: string; endDate?: string }>;
  propertyActiveContracts?: Array<{ id: number; contractNo: string; status: string; isDraft?: boolean }>;
  canSaveCustomer: boolean;
}

export const getContractPrefill = (roomId: number) =>
  get<ContractPrefill>('/econtract/contracts/prefill', { params: { roomId } });

export const searchEcontractCustomers = (keyword: string) =>
  get<{ list: Array<{ id: number; name: string; mobile: string }>; total: number }>(
    '/econtract/contracts/customers',
    { params: { keyword } },
  );

export const searchEcontractRooms = (keyword: string) =>
  get<{
    list: Array<{
      roomId: number; setId: number; roomNo: string; address: string; status: string;
      rentPrice?: number; depositAmount?: number; tenantName?: string;
    }>;
    total: number;
  }>('/econtract/contracts/rooms', { params: { keyword } });

export const updateContract = (id: number, data: Record<string, unknown>) =>
  put(`/econtract/contracts/${id}`, data);

export const saveContractParties = (id: number, parties: Array<Record<string, unknown>>) =>
  put(`/econtract/contracts/${id}/parties`, { parties });

export const submitContract = (id: number) => post(`/econtract/contracts/${id}/submit`);
export const voidContract = (id: number, reason: string, force?: boolean) =>
  post(`/econtract/contracts/${id}/void`, { reason, force });
export const renewContract = (id: number, data: { startDate: string; endDate: string; amount?: string; deposit?: string }) =>
  post<{ id: number; contractNo: string }>(`/econtract/contracts/${id}/renew`, data);
export const getContractEvents = (id: number) =>
  get<{ list: Array<{ id: number; action: string; operatorName: string; createdAt: string }> }>(
    `/econtract/contracts/${id}/events`,
  );

/** 合同 PDF 二进制（走 axios 实例携带 Authorization） */
export function fetchContractPdfBuffer(id: number, type = '', watermark = 1): Promise<ArrayBuffer> {
  return request
    .get(`/econtract/contracts/${id}/file`, {
      params: { type: type || undefined, watermark },
      responseType: 'arraybuffer',
    })
    .then((res: any) => res as unknown as ArrayBuffer);
}

/** 存证包（ZIP）二进制 */
export function fetchEvidenceBuffer(taskId: number): Promise<ArrayBuffer> {
  return request
    .get(`/econtract/sign-tasks/${taskId}/evidence`, { responseType: 'arraybuffer' })
    .then((res: any) => res as unknown as ArrayBuffer);
}

export const BIZ_TYPE_LABELS: Record<string, string> = {
  lease: '租赁',
  sale: '买卖',
  entrust: '委托',
  checkout: '退租',
  renew: '续租',
  supplement: '补充协议',
};

export const PARTY_TYPE_LABELS: Record<string, string> = {
  self_company: '我方企业',
  landlord: '房东',
  tenant: '租客',
  buyer: '买家',
  seller: '卖家',
  company: '企业客户',
  guarantor: '担保人',
  agent: '经办人',
};

/** 默认槽位模板：我方 → 房东 → 租客 */
export const DEFAULT_PARTY_SLOTS = ['self_company', 'landlord_1', 'tenant_1'];

/** 参与方槽位中文名（含序号区分多参与方）：self_company→我方企业、landlord_1→房东1 … */
const SLOT_PREFIX_LABELS: Record<string, string> = {
  landlord: '房东',
  tenant: '租客',
  buyer: '买家',
  seller: '卖家',
  company: '企业客户',
  guarantor: '担保人',
  agent: '经办人',
};

export function partySlotLabel(key: string | null | undefined): string {
  if (!key) return '';
  if (key === 'self_company') return '我方企业';
  const m = key.match(/^([a-z_]+?)_(\d+)$/);
  if (m) return `${SLOT_PREFIX_LABELS[m[1]] || m[1]}${m[2]}`;
  return SLOT_PREFIX_LABELS[key] || key;
}

/** ============ 二期：变更/解除/关联协议（契约 C-09，BK-06） ============ */

export interface ContractRelation {
  relationId: number;
  relationType: 'renew' | 'change' | 'terminate';
  relatedId: number;
  relatedNo: string | null;
  relatedStatus: string | null;
  createdAt: string;
}

export interface ChangeContractPayload {
  templateId: number;
  reason: string;
  amount?: string;
  deposit?: string;
  startDate?: string;
  endDate?: string;
  paymentMethod?: string;
}

export interface TerminateContractPayload {
  templateId: number;
  terminateDate: string;
  reason: string;
  settleAmount: string;
}

export const changeContract = (id: number, data: ChangeContractPayload) =>
  post<{ id: number; contractNo: string; status: string }>(`/econtract/contracts/${id}/change`, data);

export const terminateContract = (id: number, data: TerminateContractPayload) =>
  post<{ id: number; contractNo: string; status: string }>(`/econtract/contracts/${id}/terminate`, data);

export const getContractRelations = (id: number) =>
  get<{ list: ContractRelation[]; total: number }>(`/econtract/contracts/${id}/relations`);

export const cancelContractRelation = (id: number, relationId: number, force = false) =>
  post<{ status: string; protocolNo: string; protocolStatus: string }>(
    `/econtract/contracts/${id}/relations/${relationId}/cancel`, { force },
  );

export const RELATION_TYPE_LABELS: Record<string, string> = {
  renew: '续签',
  change: '变更协议',
  terminate: '解除协议',
};

export const RELATION_TYPE_TAG: Record<string, string> = {
  renew: 'success',
  change: 'warning',
  terminate: 'danger',
};

/** ============ 二期：签署统计（契约 C-10，BK-01） ============ */

export interface StoreSignStats {
  storeId: number;
  storeName: string;
  taskCount: number;
  completed: number;
  declined: number;
  completedRate: number;
  avgSignMinutes: number;
}

export interface SignStats {
  from: string;
  to: string;
  taskCount: number;
  completed: number;
  declined: number;
  completedRate: number;
  declinedRate: number;
  avgSignMinutes: number;
  byStore: StoreSignStats[];
}

export const getSignStats = (params: { from?: string; to?: string; storeId?: number }) =>
  get<SignStats>('/econtract/stats/sign', { params });

/** 统计导出 CSV（需 Authorization，走 axios 实例以 blob 接收，拦截器对非响应包原样返回） */
export function fetchStatsExportCsv(params: { from?: string; to?: string; storeId?: number }): Promise<Blob> {
  return request
    .get('/econtract/stats/export', { params, responseType: 'blob' })
    .then((res: any) => res as unknown as Blob);
}

/** ============ 二期：站内通知（契约 2.6，一期后端已实现） ============ */

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  content: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export const getNotifications = (params?: {
  page?: number;
  pageSize?: number;
  type?: string;
  unreadOnly?: 0 | 1;
}) => get<{ list: NotificationItem[]; total: number; page: number; pageSize: number }>(
  '/econtract/notifications', { params },
);

export const readNotification = (id: number) =>
  post<{ id: number }>(`/econtract/notifications/${id}/read`);

export const readAllNotifications = () => post<{ ok: boolean }>('/econtract/notifications/read-all');

/** 三期契约 C-11：本人未读数（登录基线与已读后校准） */
export const getUnreadNotificationCount = () =>
  get<{ count: number }>('/econtract/notifications/unread-count');

/** 通知类型中文与标签着色（含后端全部类型，未知类型回退原值） */
export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  sign_completed: '签署完成',
  sign_remind: '催签',
  sign_declined: '拒签',
  contract_expire: '到期提醒',
  contract_terminated_finance: '解除与财务',
  approval_pending: '待审批',
  approval_result: '审批结果',
  contract_changed: '合同变更',
  seal_approval: '用章审批',
};

export const NOTIFICATION_TYPE_TAG: Record<string, string> = {
  sign_completed: 'success',
  sign_declined: 'danger',
  contract_expire: 'warning',
  contract_terminated_finance: 'info',
  approval_pending: 'warning',
  approval_result: 'primary',
  contract_changed: 'primary',
  seal_approval: 'warning',
};

/** ============ 二期：合同配置（契约 C-10，BK-02） ============ */

export interface EcontractConfigItem<T = unknown> {
  value: T;
  needRestart: boolean;
}

export interface EcontractConfig {
  tokenTtlMin: EcontractConfigItem<number>;
  approvalEnabled: EcontractConfigItem<boolean>;
  signBaseUrl: EcontractConfigItem<string>;
  disclaimer: EcontractConfigItem<string>;
  remindLimitPerDay: EcontractConfigItem<number>;
}

export const getEcontractConfig = () => get<EcontractConfig>('/econtract/config');

export const updateEcontractConfig = (data: { disclaimer?: string; remindLimitPerDay?: number }) =>
  put<EcontractConfig>('/econtract/config', data);
