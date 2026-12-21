<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { getTodos, type TodoItem } from '@/api/dashboard';
import {
  getNotifications,
  NOTIFICATION_TYPE_LABELS,
  NOTIFICATION_TYPE_TAG,
  type NotificationItem,
} from '@/api/econtract';
const router = useRouter();
const todos = ref<TodoItem[]>([]);
const loading = ref(false);
const error = ref('');
const keyword = ref('');
const priority = ref('');
const page = ref(1);
const labels: Record<string, string> = { high: '高', medium: '中', low: '低' };
const filtered = computed(() => todos.value.filter(item => item.title.includes(keyword.value.trim()) && (!priority.value || item.priority === priority.value)));
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / 20)));
const rows = computed(() => filtered.value.slice((page.value - 1) * 20, page.value * 20));
watch([keyword, priority], () => { page.value = 1; });
async function load() {
  loading.value = true; error.value = '';
  try { todos.value = await getTodos({ all: true }); page.value = 1; }
  catch { error.value = '待办加载失败，请重试'; }
  finally { loading.value = false; }
}
/** 电子合同通知分组：最近 5 条未读，无未读时分组整体不显示 */
const econtractNotices = ref<NotificationItem[]>([]);
async function loadNotices() {
  try {
    const res = await getNotifications({ page: 1, pageSize: 5, unreadOnly: 1 });
    econtractNotices.value = (res?.list || []).slice(0, 5);
  } catch {
    econtractNotices.value = [];
  }
}
function noticeLabel(type: string): string {
  return NOTIFICATION_TYPE_LABELS[type] || type;
}
function noticePillClass(type: string): string {
  const tag = NOTIFICATION_TYPE_TAG[type] || 'info';
  if (tag === 'danger') return 'pill-red';
  if (tag === 'warning') return 'pill-orange';
  return 'pill-blue';
}
function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function refreshAll() {
  load();
  loadNotices();
}
onMounted(() => { load(); loadNotices(); });
</script>
<template>
  <div class="house-view">
    <div class="page-header"><div><div class="page-title">我的待办</div><div class="page-desc">查看当前账号数据范围内的全部待办事项</div></div><div class="page-actions"><button class="btn btn-default" @click="router.push('/home')">返回首页</button><button class="btn btn-primary" :disabled="loading" @click="refreshAll">刷新</button></div></div>
    <div class="filter-bar"><input v-model="keyword" class="input" placeholder="搜索待办内容" /><select v-model="priority" class="select" aria-label="优先级"><option value="">全部优先级</option><option v-for="(label, value) in labels" :key="value" :value="value">{{ label }}</option></select><button class="btn btn-default btn-sm" @click="keyword = ''; priority = ''">重置</button></div>
    <div v-if="error" role="alert" class="card card-body">{{ error }} <button class="btn btn-primary btn-sm" @click="load">重试</button></div>
    <div v-else class="card table-wrap" v-loading="loading"><table class="data-table"><thead><tr><th>待办事项</th><th>优先级</th><th>日期</th></tr></thead><tbody><tr v-for="item in rows" :key="item.id"><td>{{ item.title }}</td><td><span :class="['pill', item.priority === 'high' ? 'pill-red' : item.priority === 'medium' ? 'pill-orange' : 'pill-blue']">{{ labels[item.priority] || item.priority }}</span></td><td>{{ item.date || '—' }}</td></tr><tr v-if="!rows.length && !loading"><td colspan="3">暂无符合条件的待办</td></tr></tbody></table></div>
    <div class="table-footer"><span>共 {{ filtered.length }} 条</span><div class="pagination"><button class="page-btn" :disabled="page <= 1" @click="page--">上一页</button><span>{{ page }} / {{ pages }}</span><button class="page-btn" :disabled="page >= pages" @click="page++">下一页</button></div></div>
    <div v-if="econtractNotices.length" class="card notice-card">
      <div class="notice-head">
        <span class="notice-title">电子合同通知</span>
        <router-link class="notice-more" to="/econtract/notifications">查看全部</router-link>
      </div>
      <ul class="notice-list">
        <li v-for="item in econtractNotices" :key="item.id" class="notice-item">
          <span :class="['pill', noticePillClass(item.type)]">{{ noticeLabel(item.type) }}</span>
          <span class="notice-text" :title="item.title">{{ item.title }}</span>
          <span class="notice-time">{{ formatTime(item.createdAt) }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped lang="scss">
.notice-card { margin-top: 14px; }
.notice-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 16px 6px;
}
.notice-title { font-size: 14px; font-weight: 600; color: var(--ink-900); }
.notice-more {
  color: var(--primary); font-size: 13px; text-decoration: none;
  &:hover { text-decoration: underline; }
}
.notice-list {
  list-style: none; margin: 0; padding: 8px 16px 14px;
  display: flex; flex-direction: column; gap: 8px;
}
.notice-item { display: flex; align-items: center; gap: 10px; font-size: 13px; }
.notice-text {
  flex: 1; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--ink-800);
}
.notice-time { flex: none; color: var(--ink-400); font-size: 12px; }
</style>
