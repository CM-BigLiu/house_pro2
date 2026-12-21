<template>
  <div class="page">
    <div class="page-header">
      <div>
        <h2>签署统计</h2>
        <p class="desc">按门店统计签署完成率、拒签率与平均签署时长；口径为每合同最新签署批次。</p>
      </div>
      <el-button v-permission="'econtract:sign:list'" type="primary" :loading="exporting" @click="exportCsv">导出 CSV</el-button>
    </div>

    <el-card shadow="never" class="filter-card">
      <div class="filters">
        <el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD"
          start-placeholder="开始日期" end-placeholder="结束日期" :clearable="false" style="width: 260px" @change="load" />
        <el-select v-model="storeId" placeholder="全部门店" clearable filterable style="width: 200px" @change="load">
          <el-option v-for="s in stores" :key="s.id" :label="s.name" :value="s.id" />
        </el-select>
        <el-button @click="load">查询</el-button>
        <div class="stats">{{ stats ? `统计区间 ${stats.from} ~ ${stats.to}` : '' }}</div>
      </div>
    </el-card>

    <div class="stat-grid">
      <el-card shadow="never">
        <div class="stat-label">任务总数</div>
        <div class="stat-value">{{ stats?.taskCount ?? '-' }}</div>
        <div class="stat-sub">已完成 {{ stats?.completed ?? 0 }} · 拒签 {{ stats?.declined ?? 0 }}</div>
      </el-card>
      <el-card shadow="never">
        <div class="stat-label">签署完成率</div>
        <div class="stat-value">{{ stats ? `${stats.completedRate}%` : '-' }}</div>
        <div class="stat-sub">已完成任务占比</div>
      </el-card>
      <el-card shadow="never">
        <div class="stat-label">平均签署时长</div>
        <div class="stat-value">{{ stats ? `${stats.avgSignMinutes} 分钟` : '-' }}</div>
        <div class="stat-sub">发送至完成的均值</div>
      </el-card>
      <el-card shadow="never">
        <div class="stat-label">拒签率</div>
        <div class="stat-value">{{ stats ? `${stats.declinedRate}%` : '-' }}</div>
        <div class="stat-sub">已拒签任务占比</div>
      </el-card>
    </div>

    <el-card shadow="never">
      <template #header>门店明细</template>
      <el-table :data="stats?.byStore ?? []" v-loading="loading" border stripe>
        <el-table-column prop="storeName" label="门店" min-width="160" />
        <el-table-column prop="taskCount" label="任务数" width="100" align="right" />
        <el-table-column prop="completed" label="完成数" width="100" align="right" />
        <el-table-column prop="declined" label="拒签数" width="100" align="right" />
        <el-table-column label="完成率" width="110" align="right">
          <template #default="{ row }">{{ row.completedRate }}%</template>
        </el-table-column>
        <el-table-column label="平均签署时长(分钟)" width="160" align="right">
          <template #default="{ row }">{{ row.avgSignMinutes }}</template>
        </el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchStatsExportCsv, getSignStats, type SignStats } from '@/api/econtract';
import { getStores } from '@/api/organization';

function fmtDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 默认最近 30 天 */
function last30Days(): [string, string] {
  return [fmtDate(new Date(Date.now() - 29 * 86400000)), fmtDate(new Date())];
}

const loading = ref(false);
const exporting = ref(false);
const range = ref<[string, string] | null>(last30Days());
const storeId = ref<number | ''>('');
const stores = ref<Array<{ id: number; name: string }>>([]);
const stats = ref<SignStats | null>(null);

function queryParams() {
  return {
    from: range.value?.[0],
    to: range.value?.[1],
    storeId: storeId.value === '' ? undefined : storeId.value,
  };
}

async function load() {
  loading.value = true;
  try {
    stats.value = await getSignStats(queryParams());
  } catch { /* 拦截器已提示 */ } finally { loading.value = false; }
}

async function loadStores() {
  try {
    const res: any = await getStores();
    const arr: Array<{ id: number; name: string }> = Array.isArray(res) ? res : res?.list ?? [];
    stores.value = arr.map((s: any) => ({ id: s.id, name: s.name }));
  } catch { stores.value = []; }
}

async function exportCsv() {
  exporting.value = true;
  try {
    const blob = await fetchStatsExportCsv(queryParams());
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'econtract-stats.csv';
    a.click();
    URL.revokeObjectURL(url);
    ElMessage.success('已导出 econtract-stats.csv');
  } catch { /* 拦截器已提示 */ } finally { exporting.value = false; }
}

onMounted(() => {
  loadStores();
  load();
});
</script>

<style scoped>
.page { padding: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.page-header h2 { margin: 0; font-size: 18px; }
.desc { color: #909399; font-size: 12px; margin: 4px 0 0; }
.filter-card { margin-bottom: 12px; }
.filters { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.stats { margin-left: auto; color: #909399; font-size: 12px; }
.stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 12px; }
.stat-label { color: #909399; font-size: 12px; }
.stat-value { font-size: 26px; font-weight: 600; color: #303133; margin: 6px 0 4px; }
.stat-sub { color: #909399; font-size: 12px; }
</style>
