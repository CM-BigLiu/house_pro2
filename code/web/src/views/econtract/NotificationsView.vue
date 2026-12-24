<template>
  <div class="page">
    <div class="page-header">
      <div>
        <h2>通知中心</h2>
        <p class="desc">电子合同站内通知：签署结果、到期提醒、审批进度与解除财务提醒。</p>
      </div>
      <el-button :loading="readingAll" :disabled="!total" @click="readAll">全部已读</el-button>
    </div>

    <el-card shadow="never">
      <div class="filters">
        <el-select v-model="type" placeholder="通知类型" clearable style="width: 170px" @change="load(1)">
          <el-option v-for="(label, value) in TYPE_FILTERS" :key="value" :label="label" :value="value" />
        </el-select>
        <el-switch v-model="unreadOnly" active-text="仅未读" @change="load(1)" />
        <el-button @click="load(1)">查询</el-button>
        <div class="stats">共 {{ total }} 条通知</div>
      </div>

      <el-table :data="list" v-loading="loading" border stripe :row-class-name="rowClass">
        <el-table-column label="类型" width="110">
          <template #default="{ row }">
            <el-tag size="small" :type="NOTIFICATION_TYPE_TAG[row.type] || 'info'">
              {{ NOTIFICATION_TYPE_LABELS[row.type] || row.type }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="标题" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">
            <el-button v-if="row.link" link type="primary" class="title-link" @click="go(row)">{{ row.title }}</el-button>
            <span v-else :class="{ 'unread-title': !row.readAt }">{{ row.title }}</span>
          </template>
        </el-table-column>
        <el-table-column label="内容" min-width="280" show-overflow-tooltip>
          <template #default="{ row }">{{ row.content || '-' }}</template>
        </el-table-column>
        <el-table-column label="时间" width="140">
        <!-- D2 修复：ISO 原文改本地化 YYYY-MM-DD HH:mm -->
        <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
      </el-table-column>
        <el-table-column label="状态" width="72" align="center">
          <template #default="{ row }">
            <el-tag v-if="!row.readAt" size="small" type="danger">未读</el-tag>
            <el-tag v-else size="small" type="info">已读</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="84" fixed="right">
          <template #default="{ row }">
            <el-button v-if="!row.readAt" link type="primary" @click="markRead(row)">标已读</el-button>
            <span v-else>-</span>
          </template>
        </el-table-column>
      </el-table>

      <el-pagination
        class="pager" layout="total, prev, pager, next" :total="total"
        :current-page="query.page" :page-size="query.pageSize" @current-change="load"
      />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  NOTIFICATION_TYPE_LABELS,
  NOTIFICATION_TYPE_TAG,
  getNotifications,
  readAllNotifications,
  readNotification,
  type NotificationItem,
} from '@/api/econtract';
import { useEcontractNotificationStore } from '@/stores/econtractNotification';

/** 筛选下拉仅列常用六类（渲染标签对全部类型做兜底） */
const TYPE_FILTERS: Record<string, string> = {
  sign_completed: '签署完成',
  sign_declined: '拒签',
  contract_expire: '到期提醒',
  contract_terminated_finance: '解除与财务',
  approval_pending: '待审批',
  approval_result: '审批结果',
};

const router = useRouter();
const notificationStore = useEcontractNotificationStore();
const loading = ref(false);

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const readingAll = ref(false);
const list = ref<NotificationItem[]>([]);
const total = ref(0);
const type = ref('');
const unreadOnly = ref(false);
const query = reactive({ page: 1, pageSize: 20 });

async function load(page = query.page) {
  query.page = page;
  loading.value = true;
  try {
    const res: any = await getNotifications({
      page: query.page,
      pageSize: query.pageSize,
      type: type.value || undefined,
      unreadOnly: unreadOnly.value ? 1 : undefined,
    });
    list.value = res.list;
    total.value = res.total;
  } finally { loading.value = false; }
}

function rowClass({ row }: { row: NotificationItem }): string {
  return row.readAt ? 'read-row' : 'unread-row';
}

function go(row: NotificationItem) {
  if (row.link) router.push(row.link);
}

async function markRead(row: NotificationItem) {
  await readNotification(row.id);
  // R3-1 修复（spec-pm 裁决 a）：本地乐观置读，消除网络往返窗口内的状态不一致
  row.readAt = row.readAt || new Date().toISOString();
  ElMessage.success('已标记为已读');
  await load();
  // 已读后校准顶栏徽标（防多端/丢事件漂移）
  notificationStore.refresh();
}

async function readAll() {
  readingAll.value = true;
  try {
    await readAllNotifications();
    // R3-1 修复（spec-pm 裁决 a）：当前页行本地即时置读，随后 load 以服务端为准覆盖
    const now = new Date().toISOString();
    list.value.forEach((n) => { if (!n.readAt) n.readAt = now; });
    ElMessage.success('已全部标记为已读');
    await load();
    // 全部已读后徽标归零（refresh 校准）
    notificationStore.refresh();
  } catch { /* 拦截器已提示 */ } finally { readingAll.value = false; }
}

onMounted(() => load(1));
</script>

<style scoped>
.unread-title { font-weight: 600; }
.title-link { font-weight: 600; padding: 0; }
:deep(.el-table .unread-row) { background: #f4f8ff; }
:deep(.el-table .unread-row td) { background: #f4f8ff; }
.page { padding: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.page-header h2 { margin: 0; font-size: 18px; }
.desc { color: #909399; font-size: 12px; margin: 4px 0 0; }
.filters { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; flex-wrap: wrap; }
.stats { margin-left: auto; color: #909399; font-size: 12px; }
.pager { margin-top: 12px; justify-content: flex-end; }
</style>

<style>
.unread-row { font-weight: 600; }
.read-row { color: #909399; }
</style>
