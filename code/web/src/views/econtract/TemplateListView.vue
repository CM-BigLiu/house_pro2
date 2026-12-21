<template>
  <div class="page">
    <div class="page-header">
      <div>
        <h2>合同模板</h2>
        <p class="desc">上传一次 PDF 底稿并配置签名位置（打孔），新客户合同按模板自动实例化。</p>
      </div>
      <el-button v-permission="'econtract:template:add'" type="primary" @click="openCreate">新建模板</el-button>
    </div>

    <el-card shadow="never">
      <div class="filters">
        <el-input v-model="query.keyword" placeholder="模板名称/编号" clearable style="width: 220px" @keyup.enter="load(1)" />
        <el-select v-model="query.bizType" placeholder="业务类型" clearable style="width: 140px">
          <el-option v-for="(label, value) in BIZ_TYPE_LABELS" :key="value" :label="label" :value="value" />
        </el-select>
        <el-select v-model="query.status" placeholder="状态" clearable style="width: 130px">
          <el-option label="草稿" value="draft" />
          <el-option label="已发布" value="published" />
          <el-option label="已停用" value="disabled" />
        </el-select>
        <el-button @click="load(1)">查询</el-button>
        <div class="stats">共 {{ total }} 个模板</div>
      </div>

      <el-table :data="list" v-loading="loading" border stripe>
        <el-table-column prop="code" label="编号" width="130" />
        <el-table-column prop="name" label="名称" min-width="200" show-overflow-tooltip />
        <el-table-column label="业务类型" width="90">
          <template #default="{ row }">{{ BIZ_TYPE_LABELS[row.bizType] || row.bizType }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="row.status === 'published' ? 'success' : row.status === 'draft' ? 'info' : 'danger'">
              {{ row.status === 'published' ? '已发布' : row.status === 'draft' ? '草稿' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="pageCount" label="页数" width="70" align="center" />
        <el-table-column label="槽位" min-width="160">
          <template #default="{ row }">
            <el-tag v-for="s in row.partySlots" :key="s" size="small" class="slot-tag">{{ partySlotLabel(s) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="holeCount" label="孔位数" width="80" align="center" />
        <el-table-column prop="contractCount" label="引用合同" width="90" align="center" />
        <el-table-column label="操作" width="280" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="$router.push(`/econtract/template/edit/${row.id}`)">打孔配置</el-button>
            <el-button link type="primary" @click="preview(row)">预览</el-button>
            <el-button v-if="row.status === 'draft'" v-permission="'econtract:template:publish'" link type="success" @click="publish(row)">发布</el-button>
            <el-button v-if="row.status === 'published'" v-permission="'econtract:template:publish'" link type="warning" @click="disable(row)">停用</el-button>
            <el-button v-permission="'econtract:template:add'" link @click="copy(row)">复制</el-button>
            <el-button v-if="row.status === 'draft' && row.contractCount === 0" v-permission="'econtract:template:delete'" link type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <el-pagination
        class="pager"
        layout="total, prev, pager, next, sizes"
        :total="total"
        :current-page="query.page"
        :page-size="query.pageSize"
        :page-sizes="[20, 50, 100]"
        @current-change="load"
        @size-change="(s: number) => { query.pageSize = s; load(1); }"
      />
    </el-card>

    <el-dialog v-model="createVisible" title="新建模板" width="520px">
      <el-form label-width="100px">
        <el-form-item label="模板名称" required>
          <el-input v-model="form.name" maxlength="100" placeholder="如：标准住宅租赁合同" />
        </el-form-item>
        <el-form-item label="业务类型" required>
          <el-select v-model="form.bizType" style="width: 100%">
            <el-option v-for="(label, value) in BIZ_TYPE_LABELS" :key="value" :label="label" :value="value" />
          </el-select>
        </el-form-item>
        <el-form-item label="参与方槽位">
          <el-select v-model="form.partySlots" multiple style="width: 100%" placeholder="选择签署参与方">
            <el-option v-for="opt in SLOT_OPTIONS" :key="opt" :label="partySlotLabel(opt)" :value="opt" />
          </el-select>
          <div class="form-tip">槽位即签署方；同名参与方多个时选带序号的（如 tenant_1、tenant_2）。</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="create">创建（草稿）</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  BIZ_TYPE_LABELS,
  copyTemplate,
  createTemplate,
  deleteTemplate,
  disableTemplate,
  fetchTemplatePdfBuffer,
  getTemplates,
  partySlotLabel,
  publishTemplate,
  type TemplateListItem,
} from '@/api/econtract';

const SLOT_OPTIONS = ['self_company', 'landlord_1', 'landlord_2', 'tenant_1', 'tenant_2', 'buyer_1', 'seller_1', 'guarantor_1'];

const loading = ref(false);
const list = ref<TemplateListItem[]>([]);
const total = ref(0);
const query = reactive({ page: 1, pageSize: 20, keyword: '', bizType: '', status: '' });

const createVisible = ref(false);
const creating = ref(false);
const form = reactive({ name: '', bizType: 'lease', partySlots: ['self_company', 'landlord_1', 'tenant_1'] });

async function load(page = query.page) {
  query.page = page;
  loading.value = true;
  try {
    const res: any = await getTemplates({
      page: query.page,
      pageSize: query.pageSize,
      keyword: query.keyword || undefined,
      bizType: query.bizType || undefined,
      status: query.status || undefined,
    });
    list.value = res.list;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  form.name = '';
  form.bizType = 'lease';
  form.partySlots = ['self_company', 'landlord_1', 'tenant_1'];
  createVisible.value = true;
}

async function create() {
  if (!form.name.trim()) return ElMessage.warning('请输入模板名称');
  if (!form.partySlots.length) return ElMessage.warning('请选择参与方槽位');
  creating.value = true;
  try {
    const res: any = await createTemplate({ ...form });
    ElMessage.success(`已创建 ${res.code}，请上传 PDF 并打孔`);
    createVisible.value = false;
    await load(1);
  } finally {
    creating.value = false;
  }
}

async function preview(row: TemplateListItem) {
  // 修复：window.open 直开 API 无 Authorization 头会 401，改为 blob（带令牌取流后开新页）
  const buf = await fetchTemplatePdfBuffer(row.id, 1);
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function publish(row: TemplateListItem) {
  await ElMessageBox.confirm(`发布后「${row.name}」不可再修改孔位，新合同将使用该版本。确认发布？`, '发布确认', { type: 'warning' }).catch(() => null as never);
  await publishTemplate(row.id, '发布');
  ElMessage.success('模板已发布');
  await load();
}

async function disable(row: TemplateListItem) {
  const { value } = await ElMessageBox.prompt('停用后不能再按该模板生成新合同，历史合同不受影响。请填写停用原因：', '停用模板', {
    inputValidator: (v: string) => (v && v.trim().length > 0 ? true : '必填'),
  }).catch(() => ({ value: '' }) as never) as { value: string };
  if (!value) return;
  await disableTemplate(row.id, value.trim());
  ElMessage.success('已停用');
  await load();
}

async function copy(row: TemplateListItem) {
  const res: any = await copyTemplate(row.id);
  ElMessage.success(`已复制为 ${res.code}`);
  await load(1);
}

async function remove(row: TemplateListItem) {
  await ElMessageBox.confirm(`删除模板「${row.name}」？该操作不可恢复。`, '删除确认', { type: 'warning' }).catch(() => null as never);
  await deleteTemplate(row.id);
  ElMessage.success('已删除');
  await load();
}

onMounted(() => load(1));
</script>

<style scoped>
.page { padding: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.page-header h2 { margin: 0; font-size: 18px; }
.desc { color: #909399; font-size: 12px; margin: 4px 0 0; }
.filters { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; flex-wrap: wrap; }
.stats { margin-left: auto; color: #909399; font-size: 12px; }
.slot-tag { margin-right: 4px; }
.pager { margin-top: 12px; justify-content: flex-end; }
.form-tip { color: #909399; font-size: 12px; line-height: 1.6; margin-top: 4px; }
</style>
