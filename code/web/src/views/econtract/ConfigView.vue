<template>
  <div class="page">
    <div class="page-header">
      <div>
        <h2>合同配置</h2>
        <p class="desc">环境变量项需修改服务器 .env 并重启生效；告知文案与催签上限支持在线热更。</p>
      </div>
    </div>

    <el-alert v-if="!canEdit" type="warning" :closable="false" show-icon title="无编辑权限"
      description="当前账号缺少 econtract:config:edit 权限，仅可查看配置，无法修改。" style="margin-bottom: 12px" />

    <el-card v-loading="loading" shadow="never">
      <template #header>环境变量（只读）</template>
      <el-form label-width="150px">
        <el-form-item label="签署二维码 TTL">
          <el-input :model-value="config ? String(config.tokenTtlMin.value) : ''" disabled style="width: 260px">
            <template #append>分钟</template>
          </el-input>
          <el-tag v-if="config?.tokenTtlMin.needRestart" size="small" type="warning" class="restart-tag">需重启生效</el-tag>
        </el-form-item>
        <el-form-item label="合同审批开关">
          <el-input :model-value="config ? (config.approvalEnabled.value ? '开启' : '关闭') : ''" disabled style="width: 260px" />
          <el-tag v-if="config?.approvalEnabled.needRestart" size="small" type="warning" class="restart-tag">需重启生效</el-tag>
        </el-form-item>
        <el-form-item label="H5 签署页地址">
          <el-input :model-value="config ? String(config.signBaseUrl.value || '-') : ''" disabled style="width: 360px" />
          <el-tag v-if="config?.signBaseUrl.needRestart" size="small" type="warning" class="restart-tag">需重启生效</el-tag>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card v-if="canEdit" shadow="never" style="margin-top: 12px">
      <template #header>在线配置（保存即热更）</template>
      <el-form label-width="150px">
        <el-form-item label="H5 签署告知文案">
          <el-input v-model="form.disclaimer" type="textarea" :rows="4" maxlength="500" show-word-limit
            placeholder="签署页顶部展示的告知文案，留空使用系统默认" style="width: 480px" />
        </el-form-item>
        <el-form-item label="单日催签上限">
          <el-input-number v-model="form.remindLimitPerDay" :min="1" :max="10" :step="1" step-strictly />
          <span class="desc" style="margin-left: 8px">每参与方每日最多催签次数（1–10）</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="saving" :disabled="!formValid" @click="save">保存</el-button>
        </el-form-item>
      </el-form>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { useUserStore } from '@/stores/user';
import { hasPermission } from '@/router/permission';
import { getEcontractConfig, updateEcontractConfig, type EcontractConfig } from '@/api/econtract';

const userStore = useUserStore();
const canEdit = computed(() => hasPermission(userStore.permissions, 'econtract:config:edit'));

const loading = ref(false);
const saving = ref(false);
const config = ref<EcontractConfig | null>(null);
const form = reactive({ disclaimer: '', remindLimitPerDay: 1 });

const formValid = computed(() =>
  form.remindLimitPerDay >= 1 && form.remindLimitPerDay <= 10 && form.disclaimer.length <= 500);

async function load() {
  loading.value = true;
  try {
    config.value = await getEcontractConfig();
    form.disclaimer = String(config.value.disclaimer.value ?? '');
    form.remindLimitPerDay = Number(config.value.remindLimitPerDay.value) || 1;
  } catch { /* 拦截器已提示 */ } finally { loading.value = false; }
}

async function save() {
  if (!formValid.value) return;
  saving.value = true;
  try {
    // 后端返回更新后的完整配置，直接回填
    config.value = await updateEcontractConfig({
      disclaimer: form.disclaimer,
      remindLimitPerDay: form.remindLimitPerDay,
    });
    form.disclaimer = String(config.value.disclaimer.value ?? '');
    form.remindLimitPerDay = Number(config.value.remindLimitPerDay.value) || 1;
    ElMessage.success('配置已保存');
  } catch { /* 拦截器已提示 */ } finally { saving.value = false; }
}

onMounted(() => load());
</script>

<style scoped>
.page { padding: 16px; }
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
.page-header h2 { margin: 0; font-size: 18px; }
.desc { color: #909399; font-size: 12px; margin: 4px 0 0; }
.restart-tag { margin-left: 8px; }
</style>
