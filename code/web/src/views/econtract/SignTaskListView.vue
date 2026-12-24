<template>
  <div class="page">
    <div class="page-header">
      <div>
        <h2>签署中心</h2>
        <p class="desc">发起签署后，为参与方生成门店二维码；客户到店扫码签署，签名自动嵌入打孔位置。</p>
      </div>
    </div>

    <el-card shadow="never">
      <div class="filters">
        <el-select v-model="status" placeholder="任务状态" clearable style="width: 150px" @change="load(1)">
          <el-option v-for="(l, v) in TASK_STATUS_LABELS" :key="v" :label="l" :value="v" />
        </el-select>
        <el-button @click="load(1)">查询</el-button>
        <div class="stats">共 {{ total }} 个任务</div>
      </div>
      <el-table :data="list" v-loading="loading" border stripe max-height="560">
        <el-table-column prop="taskNo" label="任务号" min-width="210" show-overflow-tooltip />
        <el-table-column prop="contractId" label="合同ID" width="80" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.status === 'completed' ? 'success' : row.status === 'declined' ? 'danger' : row.status === 'partial_signed' ? 'primary' : 'info'">
              {{ TASK_STATUS_LABELS[row.status] || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="模式" width="90">
          <template #default="{ row }">{{ row.signMode === 'parallel' ? '并行' : '顺序' }}</template>
        </el-table-column>
        <el-table-column label="有效期至" width="190">
          <template #default="{ row }">
            <span :class="{ 'expired-text': expireText(row).expired }">{{ expireText(row).text }}</span>
            <el-tag v-if="expireText(row).expired" size="small" type="danger" style="margin-left: 4px">已过期</el-tag>
            <span v-else-if="expireText(row).days !== null" class="remain-text">
              {{ expireText(row).days === 0 ? '不足 1 天' : `剩 ${expireText(row).days} 天` }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="发起时间" width="160">
          <template #default="{ row }">{{ formatDate(row.createdAt, true) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="220" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row)">详情</el-button>
            <el-button v-if="isFinalTask(row.status)" link type="primary" @click="restart(row)">重新发起</el-button>
            <el-button v-if="row.status === 'completed'" link type="success" @click="downloadEvidence(row)">证据包</el-button>
            <el-button v-if="!isFinalTask(row.status)" link type="warning" @click="revoke(row)">撤回</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination class="pager" layout="total, prev, pager, next" :total="total"
        :current-page="page" :page-size="20" @current-change="load" />
    </el-card>

    <!-- 详情/二维码抽屉 -->
    <el-drawer v-model="detailVisible" :title="detail?.taskNo || '签署任务'" size="48%">
      <template v-if="detail">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="任务状态">{{ TASK_STATUS_LABELS[detail.status] }}</el-descriptions-item>
          <el-descriptions-item label="合同">{{ detail.contractNo }}</el-descriptions-item>
          <el-descriptions-item label="模式">{{ detail.signMode === 'parallel' ? '并行' : '顺序' }}</el-descriptions-item>
          <el-descriptions-item label="有效期至">
            <span :class="{ 'expired-text': expireText(detail).expired }">{{ expireText(detail).text }}</span>
            <el-tag v-if="expireText(detail).expired" size="small" type="danger" style="margin-left: 4px">已过期</el-tag>
            <span v-else-if="expireText(detail).days !== null" class="remain-text">
              {{ expireText(detail).days === 0 ? '不足 1 天' : `剩 ${expireText(detail).days} 天` }}
            </span>
          </el-descriptions-item>
        </el-descriptions>

        <h4>参与方与签署进度</h4>
        <el-table :data="detail.parties" size="small" border>
          <el-table-column label="槽位" width="120">
            <template #default="{ row }">{{ partySlotLabel(row.partyKey) }}</template>
          </el-table-column>
          <el-table-column prop="partyName" label="姓名" />
          <el-table-column label="状态" width="90">
            <template #default="{ row }">
              <el-tag size="small" :type="row.signStatus === 'signed' ? 'success' : row.signStatus === 'declined' ? 'danger' : 'info'">
                {{ PARTY_STATUS_LABELS[row.signStatus] || row.signStatus }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column v-if="!isTerminal" label="二维码" width="200">
            <template #default="{ row }">
              <el-button v-if="row.signStatus === 'pending' || row.signStatus === 'notified'" size="small" type="primary" plain
                @click="showQr(row)">生成/刷新二维码</el-button>
              <span v-else>-</span>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="!isTerminal" style="margin-top: 12px">
          <el-button v-permission="'econtract:sign:remind'" size="small" @click="remindAll">催签（站内通知）</el-button>
        </div>
        <div v-if="detail && detail.status === 'completed'" style="margin-top: 12px">
          <el-button v-permission="'econtract:sign:download'" size="small" type="success" plain
            @click="downloadEvidence({ id: detail.id, taskNo: detail.taskNo })">下载证据包（ZIP）</el-button>
        </div>
      </template>
    </el-drawer>

    <!-- 二维码弹窗（门店出示给客户扫） -->
    <el-dialog v-model="qrVisible" title="客户扫码签署" width="360px" center>
      <div class="qr-box">
        <img v-if="qr" :src="qr" alt="签署二维码" />
        <p class="qr-tip">请客户连接门店 WiFi 后扫码；二维码 {{ ttlText }} 内有效</p>
        <p class="qr-sub">槽位：{{ partySlotLabel(qrParty?.partyKey) }}（{{ qrParty?.partyName }}）</p>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { formatDate } from '@/utils/format';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  PARTY_STATUS_LABELS,
  TASK_STATUS_LABELS,
  createSignTask,
  fetchEvidenceBuffer,
  getSignTask,
  getSignTasks,
  partySlotLabel,
  refreshSignQr,
  remindSign,
  revokeSignTask,
  type SignTaskDetail,
  type SignTaskListItem,
  type SignTaskParty,
} from '@/api/econtract';

const loading = ref(false);
const list = ref<SignTaskListItem[]>([]);
const total = ref(0);
const page = ref(1);
const status = ref('');

const detailVisible = ref(false);
const detail = ref<SignTaskDetail | null>(null);

const qrVisible = ref(false);
const qr = ref('');
const qrParty = ref<SignTaskParty | null>(null);
const qrTtl = ref(15);

const FINAL_TASK_STATUS = ['completed', 'declined', 'expired', 'revoked', 'failed'];
function isFinalTask(statusValue: string) {
  return FINAL_TASK_STATUS.includes(statusValue);
}
const isTerminal = computed(() => (detail.value ? isFinalTask(detail.value.status) : true));

function expireText(row: { expireAt?: string | null; status: string }) {
  const iso = row.expireAt;
  if (!iso) return { text: '-', expired: false, days: null as number | null };
  const text = formatDate(iso, true);
  if (isFinalTask(row.status)) return { text, expired: false, days: null };
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);
  if (!Number.isFinite(days)) return { text, expired: false, days: null };
  if (days < 0) return { text, expired: true, days: 0 };
  return { text, expired: false, days };
}

async function restart(row: SignTaskListItem) {
  await ElMessageBox.confirm('将生成新的签署批次，原任务记录保留。是否继续？', '重新发起签署', { type: 'warning' });
  const res: any = await createSignTask(row.contractId, {
    signMode: row.signMode === 'parallel' ? 'parallel' : 'sequential',
    expireDays: 7,
  });
  ElMessage.success(`已发起新一批签署：${res.taskNo}`);
  await load(1);
}

async function downloadEvidence(row: { id: number; taskNo?: string }) {
  try {
    const buf = await fetchEvidenceBuffer(row.id);
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `evidence-${row.taskNo || row.id}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    ElMessage.error('存证包尚未生成或不可用，请确认合同已完成签署');
  }
}
const ttlText = computed(() => `${qrTtl.value} 分钟`);

async function load(p = page.value) {
  page.value = p;
  loading.value = true;
  try {
    const res: any = await getSignTasks({ page: p, pageSize: 20, status: status.value || undefined });
    list.value = res.list;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

async function openDetail(row: SignTaskListItem) {
  detail.value = null;
  detailVisible.value = true;
  const res: any = await getSignTask(row.id);
  detail.value = res as SignTaskDetail;
}

async function showQr(party: SignTaskParty) {
  if (!detail.value) return;
  const res: any = await refreshSignQr(detail.value.id, party.partyId);
  qr.value = res.dataUrl;
  qrParty.value = party;
  qrTtl.value = Math.max(5, Math.round((new Date(res.expiresAt).getTime() - Date.now()) / 60000));
  qrVisible.value = true;
}

async function remindAll() {
  if (!detail.value) return;
  const res: any = await remindSign(detail.value.id);
  ElMessage.success(`已提醒 ${res.reminded} 位参与方`);
  await openDetail({ id: detail.value.id } as SignTaskListItem);
}

async function revoke(row: SignTaskListItem) {
  const { value } = await ElMessageBox.prompt(
    `撤回任务 ${row.taskNo}？已签署方的文件将作废。请填写原因：`,
    '撤回签署',
    { inputValidator: (v: string) => (v && v.trim() ? true : '必填') },
  ).catch(() => ({ value: '' }) as never) as { value: string };
  if (!value) return;
  try {
    await revokeSignTask(row.id, value.trim());
    ElMessage.success('已撤回，合同回到待签署');
    await load();
  } catch {
    // 有已签方需 force：二次确认后强制
    try {
      await ElMessageBox.confirm('该任务已有签署方，确认强制撤回（已签文件作废）？', '再次确认', { type: 'warning' }).catch(() => null as never);
      await revokeSignTask(row.id, value.trim(), true);
      ElMessage.success('已强制撤回');
      await load();
    } catch { /* 已提示 */ }
  }
}

onMounted(() => load(1));
</script>

<style scoped>
.expired-text { color: #f56c6c; }
.remain-text { margin-left: 4px; font-size: 12px; color: #909399; }
.page { padding: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.page-header h2 { margin: 0; font-size: 18px; }
.desc { color: #909399; font-size: 12px; margin: 4px 0 0; }
.filters { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; }
.stats { margin-left: auto; color: #909399; font-size: 12px; }
.pager { margin-top: 12px; justify-content: flex-end; }
h4 { margin: 16px 0 8px; font-size: 13px; color: #303133; }
.qr-box { text-align: center; }
.qr-box img { width: 260px; height: 260px; }
.qr-tip { color: #303133; font-size: 13px; margin: 8px 0 2px; }
.qr-sub { color: #909399; font-size: 12px; }
</style>
