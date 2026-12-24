<template>
  <div class="editor">
    <div class="toolbar">
      <el-button @click="$router.back()">返回</el-button>
      <div class="tpl-info">
        <b>{{ detail?.name || '加载中…' }}</b>
        <el-tag size="small" style="margin-left: 8px">{{ detail?.code }}</el-tag>
        <el-tag v-if="detail" size="small" :type="detail.status === 'published' ? 'success' : 'info'" style="margin-left: 4px">
          {{ detail.status === 'published' ? '已发布（不可改孔）' : detail.status === 'disabled' ? '已停用' : '草稿' }}
        </el-tag>
      </div>
      <div v-if="detail" class="actions">
        <el-upload
          v-if="detail.status === 'draft'"
          :show-file-list="false"
          accept=".pdf"
          :http-request="onUploadPdf"
        >
          <el-button :loading="uploading">上传/替换 PDF</el-button>
        </el-upload>
        <el-button
          v-if="detail.status === 'draft'"
          type="primary"
          :loading="saving"
          @click="saveHoles"
        >保存孔位{{ dirty ? ' *' : '' }}</el-button>
        <el-button v-if="detail.status === 'draft'" type="success" @click="onPublish">发布</el-button>
        <el-button @click="preview">水印预览</el-button>
      </div>
    </div>

    <div v-if="detail" class="body">
      <!-- 左：页面 + 孔列表 -->
      <div class="side">
        <div class="pages">
          <el-button
            v-for="p in detail.pageCount || 0"
            :key="p"
            :type="p === pageNo ? 'primary' : 'default'"
            size="small"
            style="margin: 0 4px 4px 0"
            @click="goPage(p)"
          >P{{ p }}</el-button>
        </div>
        <div class="hole-list">
          <div class="side-title">孔位清单（{{ holes.length }}）</div>
          <div
            v-for="(h, idx) in holes"
            :key="idx"
            class="hole-item"
            :class="{ active: idx === activeHole, 'other-page': h.pageNo !== pageNo }"
            @click="selectHole(idx)"
          >
            <span class="hole-page">P{{ h.pageNo }}</span>
            <span class="hole-party">{{ partySlotLabel(h.partyKey) }}</span>
            <span class="hole-type">{{ holeTypeLabel(h) }}</span>
            <el-button link type="danger" size="small" @click.stop="removeHole(idx)">删</el-button>
          </div>
          <el-empty v-if="!holes.length" description="在 PDF 页面上拖拽即可打孔" :image-size="60" />
        </div>
      </div>

      <!-- 中：PDF 画布 + 覆盖层 -->
      <div class="canvas-wrap" v-loading="rendering">
        <div
          ref="stageRef"
          class="stage"
          :class="{ readonly: detail.status !== 'draft' }"
          @mousedown="onMouseDown"
          @mousemove="onMouseMove"
          @mouseup="onMouseUp"
        >
          <canvas ref="canvasRef" class="pdf-canvas" />
          <div
            v-for="(h, idx) in holes"
            v-show="h.pageNo === pageNo"
            :key="idx"
            class="hole-box"
            :class="{ active: idx === activeHole, required: h.required !== false }"
            :style="holeBoxStyle(h)"
            @mousedown.stop="onHoleMouseDown(idx, $event)"
          >
            <span class="hole-label">{{ holeLabel(h) }}</span>
          </div>
          <div v-if="dragRect" class="hole-box dragging" :style="dragStyle" />
          <!-- 非 draft 禁用遮罩：发布/停用后孔位锁定，给出明确提示而非静默无反应 -->
          <div v-if="detail.status !== 'draft'" class="readonly-mask">
            <div class="readonly-tip">
              {{ detail.status === 'published' ? '模板已发布，孔位配置已锁定（历史合同引用此版本）' : '模板已停用，孔位不可修改' }}
              <br />如需调整，请复制为新模板（草稿）后编辑
              <div style="margin-top: 10px">
                <el-button size="small" type="primary" plain :loading="copying" @click.stop="copyToEdit">复制并编辑</el-button>
              </div>
            </div>
          </div>
        </div>
        <div v-if="!detail.pdfFileHash && detail.status === 'draft'" class="empty-tip">请先上传模板 PDF</div>
      </div>

      <!-- 右：属性面板 -->
      <div class="props">
        <div class="side-title">孔位属性</div>
        <el-alert
          v-if="detail && detail.status !== 'draft'"
          type="info"
          :closable="false"
          show-icon
          :title="detail.status === 'published' ? '模板已发布，孔位不可修改' : '模板已停用，孔位不可修改'"
          style="margin-bottom: 10px"
        />
        <el-button
          v-if="detail && detail.status !== 'draft'"
          size="small"
          type="primary"
          plain
          style="width: 100%; margin-bottom: 12px"
          :loading="copying"
          @click="copyToEdit"
        >复制并编辑</el-button>
        <template v-if="activeHole !== null && holes[activeHole]">
          <el-form label-width="72px" size="small">
            <el-form-item label="槽位">
              <el-select v-model="holes[activeHole].partyKey" style="width: 100%" :disabled="detail.status !== 'draft'">
                <el-option v-for="s in detail.partySlots" :key="s" :label="partySlotLabel(s)" :value="s" />
              </el-select>
            </el-form-item>
            <el-form-item label="类型">
              <el-radio-group v-model="holes[activeHole].holeType" :disabled="detail.status !== 'draft'">
                <el-radio value="signature">签名</el-radio>
                <el-radio value="date">日期</el-radio>
                <el-radio value="text">文本字段</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-form-item v-if="holes[activeHole].holeType === 'text'" label="字段" required>
              <el-select
                v-model="holes[activeHole].fieldKey"
                placeholder="选择要填充的字段"
                filterable
                style="width: 100%"
                :disabled="detail.status !== 'draft'"
                @change="dirty = true"
              >
                <el-option v-for="f in TEXT_FIELD_OPTIONS" :key="f.key" :label="f.label" :value="f.key" />
              </el-select>
              <div class="pos-cap">生成合同时按此框坐标写入字段值（合同编号由系统自动生成后填充）</div>
            </el-form-item>
            <el-form-item label="必签">
              <el-switch v-model="holes[activeHole].required" :disabled="detail.status !== 'draft'" />
            </el-form-item>
            <el-form-item label="提示文案">
              <el-input v-model="holes[activeHole].label" maxlength="100" placeholder="如：请在此处签字" :disabled="detail.status !== 'draft'" />
            </el-form-item>
            <el-form-item label="坐标(pt)">
              <div class="pos-grid">
                <el-input-number
                  v-model="holes[activeHole].x" :min="0" :max="595" size="small"
                  controls-position="right" :disabled="detail.status !== 'draft'"
                  @change="dirty = true" @mousedown.stop
                />
                <el-input-number
                  v-model="holes[activeHole].y" :min="0" :max="842" size="small"
                  controls-position="right" :disabled="detail.status !== 'draft'"
                  @change="dirty = true" @mousedown.stop
                />
                <el-input-number
                  v-model="holes[activeHole].width" :min="1" :max="595" size="small"
                  controls-position="right" :disabled="detail.status !== 'draft'"
                  @change="dirty = true" @mousedown.stop
                />
                <el-input-number
                  v-model="holes[activeHole].height" :min="1" :max="842" size="small"
                  controls-position="right" :disabled="detail.status !== 'draft'"
                  @change="dirty = true" @mousedown.stop
                />
              </div>
              <div class="pos-cap">x / y / 宽 / 高（PDF pt，第 {{ holes[activeHole].pageNo }} 页；可直接输入或拖动孔位框调整）</div>
            </el-form-item>
          </el-form>
          <el-button type="danger" plain size="small" @click="removeHole(activeHole)">删除该孔</el-button>
        </template>
        <el-empty v-else description="拖拽框选新增孔位，或点击/拖动已有孔位调整位置" :image-size="60" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  copyTemplate,
  fetchTemplatePdfBuffer,
  getTemplate,
  partySlotLabel,
  publishTemplate,
  saveTemplateHoles,
  textFieldLabel,
  TEXT_FIELD_OPTIONS,
  uploadTemplatePdf,
  type TemplateDetail,
  type TemplateHole,
} from '@/api/econtract';

(pdfjsLib as any).GlobalWorkerOptions.workerSrc = workerUrl;

const route = useRoute();
const router = useRouter();
const tplId = Number(route.params.id);
const copying = ref(false);

async function copyToEdit() {
  copying.value = true;
  try {
    const res: any = await copyTemplate(tplId);
    ElMessage.success(`已复制为 ${res.code}，可继续编辑孔位`);
    await router.push(`/econtract/template/edit/${res.id}`);
  } finally {
    copying.value = false;
  }
}
const SCALE = 1.2;

const detail = ref<TemplateDetail | null>(null);
const holes = ref<TemplateHole[]>([]);
const pageNo = ref(1);
const activeHole = ref<number | null>(null);
const dirty = ref(false);

const canvasRef = ref<HTMLCanvasElement>();
const stageRef = ref<HTMLDivElement>();
const rendering = ref(false);
const uploading = ref(false);
const saving = ref(false);

let pdfDoc: any = null;
let viewportSize = { width: 0, height: 0 };

const dragStart = ref<{ x: number; y: number } | null>(null);
const dragRect = ref<{ left: number; top: number; width: number; height: number } | null>(null);

// 孔位框拖动（缺陷修复：原实现仅选中无拖动，位置不可改）
const dragHoleIdx = ref<number | null>(null);
let dragHoleBase: { mx: number; my: number; x: number; y: number } | null = null;

/** 孔位框按下：选中 + 进入拖动（仅草稿） */
function onHoleMouseDown(idx: number, e: MouseEvent) {
  selectHole(idx);
  if (!detail.value || detail.value.status !== 'draft') return; // 已发布/停用由遮罩拦截，此处兜底
  const h = holes.value[idx];
  dragHoleIdx.value = idx;
  dragHoleBase = { mx: e.clientX, my: e.clientY, x: h.x, y: h.y };
}

/** 孔位框拖动落点：更新 x/y（pt），边界内钳制 */
function applyHoleDrag(e: MouseEvent) {
  const idx = dragHoleIdx.value;
  if (idx === null || !dragHoleBase) return;
  const h = holes.value[idx];
  const dxCss = e.clientX - dragHoleBase.mx;
  const dyCss = e.clientY - dragHoleBase.my;
  // pt→css 基准位移再回 pt；CSS y 向下增长 = PDF pt y 减小
  h.x = Math.max(0, cssToPdfPt(pdfPtToCss(dragHoleBase.x) + dxCss));
  h.y = Math.max(0, cssToPdfPt(pdfPtToCss(dragHoleBase.y) - dyCss));
}

/** CSS px → PDF pt（PDF.js viewport：canvas px = pt × scale，无 96/72 归一化；
 * 修正说明见 07 task v2.2：旧公式含 96/72 因子导致存库 pt 偏小 25%，与后端 pdf-lib pt 嵌入口径不符） */
function cssToPdfPt(px: number): number {
  return Math.round(px / SCALE);
}
function pdfPtToCss(pt: number): number {
  return pt * SCALE;
}

function load(): Promise<void> {
  return getTemplate(tplId).then((res: any) => {
    detail.value = res as TemplateDetail;
    holes.value = (res.holes || []).map((h: TemplateHole) => ({ ...h }));
    dirty.value = false;
    if (res.pdfFileHash && !pdfDoc) return openPdf();
  });
}

async function openPdf() {
  rendering.value = true;
  try {
    const data = await fetchTemplatePdfBuffer(tplId, 0);
    pdfDoc = await (pdfjsLib as any).getDocument({ data }).promise;
    await renderPage(pageNo.value);
  } finally {
    rendering.value = false;
  }
}

async function renderPage(p: number) {
  if (!pdfDoc || !canvasRef.value) return;
  const page = await pdfDoc.getPage(p);
  const viewport = page.getViewport({ scale: SCALE });
  viewportSize = { width: viewport.width, height: viewport.height };
  const canvas = canvasRef.value;
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
}

function goPage(p: number) {
  if (p === pageNo.value) return;
  pageNo.value = p;
  activeHole.value = null;
  renderPage(p);
}

function selectHole(idx: number) {
  activeHole.value = idx;
  if (holes.value[idx] && holes.value[idx].pageNo !== pageNo.value) {
    goPage(holes.value[idx].pageNo);
  }
}

function stageOffset(e: MouseEvent) {
  const rect = stageRef.value!.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function onMouseDown(e: MouseEvent) {
  if (!detail.value || detail.value.status !== 'draft' || !detail.value.pageCount) return;
  if (e.button !== 0) return;
  const pos = stageOffset(e);
  dragStart.value = pos;
  dragRect.value = { left: pos.x, top: pos.y, width: 0, height: 0 };
}

function onMouseMove(e: MouseEvent) {
  // 孔位拖动优先（dragHole 模式下不画框）
  if (dragHoleIdx.value !== null) {
    applyHoleDrag(e);
    return;
  }
  if (!dragStart.value) return;
  const pos = stageOffset(e);
  const s = dragStart.value;
  dragRect.value = {
    left: Math.min(s.x, pos.x),
    top: Math.min(s.y, pos.y),
    width: Math.abs(pos.x - s.x),
    height: Math.abs(pos.y - s.y),
  };
}

function onMouseUp() {
  // 孔位拖动结束
  if (dragHoleIdx.value !== null) {
    dragHoleIdx.value = null;
    dragHoleBase = null;
    dirty.value = true;
    return;
  }
  if (!dragStart.value || !dragRect.value) return;
  const r = dragRect.value;
  dragStart.value = null;
  dragRect.value = null;
  if (r.width < 10 || r.height < 8) return; // 视为误触/点击
  const hole: TemplateHole = {
    partyKey: detail.value?.partySlots[0] || 'tenant_1',
    holeType: 'signature',
    pageNo: pageNo.value,
    x: cssToPdfPt(r.left),
    y: cssToPdfPt(viewportSize.height - r.top - r.height),
    width: cssToPdfPt(r.width),
    height: cssToPdfPt(r.height),
    required: true,
    label: '',
  };
  holes.value.push(hole);
  activeHole.value = holes.value.length - 1;
  dirty.value = true;
}

function removeHole(idx: number) {
  holes.value.splice(idx, 1);
  activeHole.value = null;
  dirty.value = true;
}

function holeTypeLabel(h: TemplateHole) {
  if (h.holeType === 'signature') return '签名';
  if (h.holeType === 'date') return '日期';
  return `文本: ${textFieldLabel(h.fieldKey)}`;
}

function holeLabel(h: TemplateHole) {
  if (h.label) return h.label;
  if (h.holeType === 'signature') return '签名区';
  if (h.holeType === 'date') return '日期区';
  return textFieldLabel(h.fieldKey);
}

function holeBoxStyle(h: TemplateHole) {
  return {
    left: `${pdfPtToCss(h.x)}px`,
    top: `${viewportSize.height - pdfPtToCss(h.y + h.height)}px`,
    width: `${pdfPtToCss(h.width)}px`,
    height: `${pdfPtToCss(h.height)}px`,
  };
}

const dragStyle = computed(() => ({
  left: `${dragRect.value?.left}px`,
  top: `${dragRect.value?.top}px`,
  width: `${dragRect.value?.width}px`,
  height: `${dragRect.value?.height}px`,
}));

async function onUploadPdf(opt: any) {
  uploading.value = true;
  try {
    const res: any = await uploadTemplatePdf(tplId, opt.file as File);
    ElMessage.success(`PDF 已更新，共 ${res.pageCount} 页`);
    pdfDoc = null;
    pageNo.value = 1;
    await load();
  } catch (e: any) {
    ElMessage.error(e?.message || '上传失败');
  } finally {
    uploading.value = false;
  }
}

async function saveHoles() {
  saving.value = true;
  try {
    // 保存前按槽位内顺序补全 sort，保证 (template_id, party_key, sort) 唯一
    const counters = new Map<string, number>();
    const payload = holes.value.map((h) => {
      const next = (counters.get(h.partyKey) || 0) + 1;
      counters.set(h.partyKey, next);
      return { ...h, sort: next };
    });
    await saveTemplateHoles(tplId, payload);
    dirty.value = false;
    ElMessage.success('孔位已保存');
  } catch (e: any) {
    ElMessage.error(e?.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function onPublish() {
  if (dirty.value) return ElMessage.warning('请先保存孔位再发布');
  const missing = (detail.value?.partySlots || []).filter(
    (s) => s !== 'self_company' && !holes.value.some((h) => h.partyKey === s && h.holeType === 'signature' && h.required !== false),
  );
  if (missing.length) return ElMessage.warning(`槽位 ${missing.join('、')} 缺少必签签名孔，无法发布`);
  const noField = holes.value.find((h) => h.holeType === 'text' && !h.fieldKey);
  if (noField) return ElMessage.warning('存在未选择字段的文本字段孔位，请补充后再发布');
  await ElMessageBox.confirm('发布后不可再修改孔位，确认发布？', '发布确认', { type: 'warning' }).catch(() => null as never);
  await publishTemplate(tplId, '发布');
  ElMessage.success('模板已发布');
  await load();
}

async function preview() {
  // 修复：window.open 直开 API 无 Authorization 头会 401，改为 blob（带令牌取流后开新页）
  const buf = await fetchTemplatePdfBuffer(tplId, 1);
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

onMounted(async () => {
  await load();
});

onBeforeUnmount(() => {
  pdfDoc?.destroy?.();
  pdfDoc = null;
});
</script>

<style scoped>
.editor { padding: 12px; height: 100%; display: flex; flex-direction: column; }
.toolbar { display: flex; align-items: center; gap: 12px; padding-bottom: 10px; }
.tpl-info { display: flex; align-items: center; }
.actions { margin-left: auto; display: flex; gap: 8px; align-items: center; }
.body { flex: 1; display: flex; gap: 12px; min-height: 0; }
.side { width: 300px; flex-shrink: 0; overflow-y: auto; }
.side-title { font-weight: 600; font-size: 13px; margin-bottom: 8px; color: #303133; }
.pages { margin-bottom: 12px; }
.hole-list { display: flex; flex-direction: column; gap: 4px; }
.hole-item { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border: 1px solid #ebeef5; border-radius: 4px; cursor: pointer; font-size: 12px; min-width: 0; }
.hole-item > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.hole-item .hole-party { flex: 0 0 auto; max-width: 78px; }
.hole-item .hole-type { flex: 1 1 auto; }
.hole-item.active { border-color: #409eff; background: #ecf5ff; }
.hole-item.other-page { opacity: 0.55; }
.hole-page { color: #909399; }
.hole-party { flex: 1; font-weight: 500; }
.hole-type { color: #409eff; }
.canvas-wrap { flex: 1; overflow: auto; background: #f0f2f5; position: relative; border-radius: 6px; }
.stage { position: relative; width: fit-content; margin: 12px auto; box-shadow: 0 2px 8px rgba(0,0,0,0.12); cursor: crosshair; user-select: none; }
.pdf-canvas { display: block; }
.hole-box { position: absolute; border: 2px dashed #409eff; background: rgba(64, 158, 255, 0.08); border-radius: 2px; cursor: move; }
.hole-box.required { border-color: #409eff; }
.hole-box:not(.required) { border-color: #e6a23c; background: rgba(230, 162, 60, 0.08); }
.hole-box.active { border-style: solid; box-shadow: 0 0 0 3px rgba(64, 158, 255, 0.25); }
.hole-box.dragging { border-color: #67c23a; background: rgba(103, 194, 58, 0.12); }
.hole-label { position: absolute; left: 4px; top: -18px; font-size: 12px; color: #409eff; white-space: nowrap; }
.props { width: 240px; flex-shrink: 0; border-left: 1px solid #ebeef5; padding-left: 12px; overflow-y: auto; }
.pos-text { font-size: 12px; color: #909399; line-height: 1.5; }
.empty-tip { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #909399; }
.stage.readonly { cursor: not-allowed; }
.readonly-mask { position: absolute; inset: 0; z-index: 20; background: rgba(255,255,255,0.72); display: flex; align-items: center; justify-content: center; pointer-events: all; }
.readonly-tip { background: #fff; border: 1px solid #dcdfe6; border-radius: 8px; padding: 14px 18px; color: #909399; font-size: 13px; line-height: 1.8; text-align: center; box-shadow: 0 2px 12px rgba(0,0,0,0.08); max-width: 80%; }
.pos-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; }
.pos-cap { color: #909399; font-size: 12px; margin-top: 4px; line-height: 1.4; }
</style>
