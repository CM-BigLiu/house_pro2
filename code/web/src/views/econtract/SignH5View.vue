<template>
  <div v-if="pageState === 'loading'" class="page-center">
    <el-icon class="spin-icon" :size="42"><Loading /></el-icon>
    <div class="center-tip">正在打开签署任务</div>
  </div>

  <div v-else-if="pageState === 'error'" class="page-center">
    <el-icon class="big-icon" color="#f56c6c" :size="72"><CircleCloseFilled /></el-icon>
    <div class="result-title">{{ errorText }}</div>
    <div class="result-sub">如有疑问，请联系门店工作人员协助处理</div>
    <div v-if="errorCode" class="error-code">错误码：{{ errorCode }}</div>
    <el-button v-if="errorIsNetwork" class="retry-btn" type="primary" size="large" @click="reloadPage">刷新重试</el-button>
  </div>

  <div v-else-if="pageState === 'success'" class="page-center">
    <el-icon class="big-icon" color="#67c23a" :size="72"><SuccessFilled /></el-icon>
    <div class="result-title">签署完成</div>
    <div class="result-sub">
      {{ submitResult?.taskStatus === 'completed' ? '各方签署已完成，合同已生效' : '您已签署完成，请将设备交还门店工作人员' }}
    </div>
    <div class="contract-line">合同编号：{{ ctx?.contractNo }}</div>
  </div>

  <div v-else-if="pageState === 'declined'" class="page-center">
    <el-icon class="big-icon" color="#e6a23c" :size="72"><WarningFilled /></el-icon>
    <div class="result-title">您已拒绝签署</div>
    <div class="result-sub">拒签结果已记录，请联系门店工作人员处理后续事宜</div>
    <div class="contract-line">合同编号：{{ ctx?.contractNo }}</div>
  </div>

  <div v-else-if="pageState === 'refused'" class="page-center">
    <el-icon class="big-icon" color="#909399" :size="72"><WarningFilled /></el-icon>
    <div class="result-title">您已选择不同意签署</div>
    <div class="result-sub">可关闭本页面离开，如需继续签署请联系门店工作人员重新发起</div>
  </div>

  <div v-else class="sign-page">
    <div class="card head-card">
      <div class="head-title">{{ ctx?.title }}</div>
      <div class="head-no">合同编号：{{ ctx?.contractNo }}</div>
      <div class="head-row">
        <el-tag v-if="bizTypeLabel" size="small">{{ bizTypeLabel }}</el-tag>
        <span class="head-party">签署人：{{ ctx?.partyName }}</span>
      </div>
      <div v-if="ctx?.taskExpireAt" class="head-expire">签署有效期至 {{ fmtTime(ctx.taskExpireAt) }}</div>
    </div>

    <div class="card">
      <div class="card-title">合同预览</div>
      <div v-loading="rendering" class="pdf-area">
        <template v-if="!pdfError">
          <div class="pdf-stage">
            <canvas ref="pdfCanvasRef" class="pdf-canvas" />
            <div
              v-for="(h, i) in visibleHoles"
              v-show="h.pageNo === pdfPage"
              :key="i"
              class="hole-box"
              :style="holeStyle(h)"
            >
              <span class="hole-label">{{ h.label || (h.holeType === 'signature' ? '签名区' : '日期区') }}</span>
            </div>
          </div>
          <div v-if="pdfPages > 1" class="pdf-pager">
            <el-button size="small" :disabled="pdfPage <= 1 || rendering" @click="turnPage(-1)">上一页</el-button>
            <span class="pager-text">{{ pdfPage }} / {{ pdfPages }}</span>
            <el-button size="small" :disabled="pdfPage >= pdfPages || rendering" @click="turnPage(1)">下一页</el-button>
          </div>
        </template>
        <div v-else class="pdf-fallback">合同预览加载失败，不影响签署，可继续完成签名提交</div>
      </div>
    </div>

    <div class="card">
      <div class="sign-head">
        <span class="card-title">手写签名</span>
        <el-button link type="danger" :loading="declining" @click="onDecline">拒签</el-button>
      </div>
      <div class="sign-tip">点击签名区进入全屏横屏手写；已写笔迹会保留在缩略图中</div>
      <div class="sign-canvas-wrap" @click="openFullSign">
        <canvas ref="signCanvasRef" class="sign-canvas sign-canvas--readonly" width="640" height="280" />
        <span v-if="!hasDrawn" class="sign-placeholder">点击此处全屏手写签名</span>
      </div>
      <div class="sign-actions">
        <el-button size="large" :disabled="submitting" @click="clearSign">清除重写</el-button>
        <el-button size="large" :disabled="submitting" @click="openFullSign">全屏横屏签名</el-button>
        <el-button class="grow-btn" type="primary" size="large" :loading="submitting" @click="onSubmit">提交签署</el-button>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="fullSignVisible" class="sign-overlay">
        <div class="sign-overlay-bar">
          <span>手写签名 · {{ rotation === 90 ? '横屏书写（已旋转）' : '横屏书写' }}</span>
          <div class="sign-overlay-btns">
            <el-button size="small" :disabled="submitting" @click="clearSign">清除重写</el-button>
            <el-button size="small" type="primary" :disabled="submitting" @click="closeFullSign">完成</el-button>
          </div>
        </div>
        <div class="sign-overlay-stage">
          <canvas
            ref="fullCanvasRef"
            class="sign-full-canvas"
            @pointerdown="onSignDown($event, true)"
            @pointermove="onSignMove($event, true)"
            @pointerup="endDraw"
            @pointerleave="endDraw"
            @pointercancel="endDraw"
            @touchstart.prevent
            @touchmove.prevent
          />
        </div>
      </div>
    </Teleport>

    <el-dialog
      v-model="consentVisible"
      fullscreen
      :show-close="false"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      class="consent-dialog"
    >
      <div class="consent-wrap">
        <div class="consent-title">签署告知</div>
        <div class="consent-no">合同编号：{{ ctx?.contractNo }}</div>
        <div class="consent-text">{{ ctx?.disclaimer || '请在签署前仔细阅读合同全文及告知事项，确认无误后再进行签署。' }}</div>
        <div class="consent-foot">
          <el-checkbox v-model="consentAgreed">我已阅读并同意上述告知内容</el-checkbox>
          <div class="consent-btns">
            <el-button size="large" @click="onRefuseConsent">不同意，离开</el-button>
            <el-button class="grow-btn" type="primary" size="large" :disabled="!consentAgreed" @click="onAgreeConsent">同意并签署</el-button>
          </div>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import request from '@/utils/request';
import { BIZ_TYPE_LABELS } from '@/api/econtract';

(pdfjsLib as any).GlobalWorkerOptions.workerSrc = workerUrl;

interface SignHole {
  pageNo: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
  holeType: 'signature' | 'date' | 'text';
}

interface SignContext {
  contractNo: string;
  title: string;
  bizType: string;
  partyKey: string;
  partyName: string;
  holes: SignHole[];
  disclaimer: string;
  consentRequired: boolean;
  taskExpireAt?: string;
}

interface SignSubmitResult {
  partySignStatus: string;
  taskStatus: string;
  contractStatus: string;
  replay?: boolean;
}

const route = useRoute();
const token = String(route.params.token || '');
const SCALE = 1.2;

const pageState = ref<'loading' | 'error' | 'flow' | 'success' | 'declined' | 'refused'>('loading');
const ctx = ref<SignContext | null>(null);
const errorText = ref('');
const errorCode = ref('');
const errorIsNetwork = ref(false);
const consentVisible = ref(false);
const consentAgreed = ref(false);
const submitResult = ref<SignSubmitResult | null>(null);

const pdfCanvasRef = ref<HTMLCanvasElement>();
const signCanvasRef = ref<HTMLCanvasElement>();
const pdfPage = ref(1);
const pdfPages = ref(0);
const rendering = ref(false);
const pdfError = ref(false);
const pagePtW = ref(0);
const pagePtH = ref(0);

const hasDrawn = ref(false);
const submitting = ref(false);
const declining = ref(false);

type SignPoint = { x: number; y: number };
const strokes = ref<SignPoint[][]>([]);
let activeStroke: SignPoint[] | null = null;

const fullSignVisible = ref(false);
const fullCanvasRef = ref<HTMLCanvasElement>();
const rotation = ref(0);
const fullCssSize = ref({ width: 0, height: 0 });

let pdfDoc: any = null;

const visibleHoles = computed(() => (ctx.value?.holes || []).filter((h) => h.holeType !== 'text'));

const bizTypeLabel = computed(() => {
  const t = ctx.value?.bizType || '';
  return BIZ_TYPE_LABELS[t] || t;
});

/**
 * 孔位覆盖层：孔位为 PDF pt（左下原点，与后端 pdf-lib 嵌入坐标同源），
 * 以页面 pt 尺寸换算为百分比定位，与预览缩放倍率解耦，
 * 保证虚线框与签名最终嵌入落点严格一致（pdfjs viewport 为 pt×SCALE，无 96/72 归一）
 */
function holeStyle(h: SignHole) {
  const w = pagePtW.value;
  const vh = pagePtH.value;
  if (!w || !vh) return { display: 'none' };
  return {
    left: `${(h.x / w) * 100}%`,
    top: `${((vh - h.y - h.height) / vh) * 100}%`,
    width: `${(h.width / w) * 100}%`,
    height: `${(h.height / vh) * 100}%`,
  };
}

function fmtTime(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function reloadPage() {
  window.location.reload();
}

/** 从 410 响应中提取用户可读文案与错误码 */
function extractError(e: unknown) {
  const err = e as { response?: { data?: { message?: string } }; message?: string };
  if (!err?.response) {
    errorIsNetwork.value = true;
    errorCode.value = '';
    errorText.value = '网络异常，请检查网络后刷新重试';
    return;
  }
  const raw = err.response.data?.message || err.message || '';
  const m = raw.match(/\[(EC_[A-Z_]+)\]/);
  errorCode.value = m ? m[1] : '';
  if (errorCode.value === 'EC_TOKEN_EXPIRED') {
    errorText.value = '签署链接已过期，请联系门店工作人员刷新二维码';
    return;
  }
  const text = raw.replace(/\[EC_[A-Z_]+\]/g, '').trim();
  errorText.value = text || '签署任务不可用，请联系门店工作人员';
}

async function load() {
  try {
    const res: any = await request.get(`/public/econtract/sign/${token}`);
    ctx.value = res as SignContext;
    pageState.value = 'flow';
    const needConsent = ctx.value?.consentRequired !== false;
    consentVisible.value = needConsent;
    consentAgreed.value = !needConsent;
    await nextTick();
    initSignCanvas();
    await loadPdf();
  } catch (e) {
    extractError(e);
    pageState.value = 'error';
  }
}

async function loadPdf() {
  rendering.value = true;
  try {
    const data: any = await request.get(`/public/econtract/sign/${token}/file`, { responseType: 'arraybuffer' });
    pdfDoc = await (pdfjsLib as any).getDocument({ data }).promise;
    pdfPages.value = pdfDoc.numPages;
    await renderPdfPage(pdfPage.value);
  } catch {
    pdfError.value = true;
  } finally {
    rendering.value = false;
  }
}

async function renderPdfPage(p: number) {
  if (!pdfDoc || !pdfCanvasRef.value) return;
  rendering.value = true;
  try {
    const page = await pdfDoc.getPage(p);
    const viewport = page.getViewport({ scale: SCALE });
    const canvas = pdfCanvasRef.value;
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    const vb: number[] = viewport.viewBox || [0, 0, viewport.width / SCALE, viewport.height / SCALE];
    pagePtW.value = vb[2] - vb[0];
    pagePtH.value = vb[3] - vb[1];
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  } finally {
    rendering.value = false;
  }
}

async function turnPage(delta: number) {
  const next = pdfPage.value + delta;
  if (next < 1 || next > pdfPages.value || rendering.value) return;
  pdfPage.value = next;
  await renderPdfPage(next);
}

function paint(canvas: HTMLCanvasElement | undefined) {
  if (!canvas) return;
  const c = canvas.getContext('2d');
  if (!c) return;
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.strokeStyle = '#303133';
  c.lineWidth = Math.max(2, canvas.width * 0.005);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const stroke of strokes.value) {
    if (!stroke.length) continue;
    if (stroke.length === 1) {
      const p = stroke[0];
      c.beginPath();
      c.arc(p.x * canvas.width, p.y * canvas.height, Math.max(1.5, c.lineWidth / 2), 0, Math.PI * 2);
      c.fillStyle = '#303133';
      c.fill();
      continue;
    }
    c.beginPath();
    stroke.forEach((p, i) => {
      const x = p.x * canvas.width;
      const y = p.y * canvas.height;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    });
    c.stroke();
  }
}

function initSignCanvas() {
  paint(signCanvasRef.value);
}

function clearSign() {
  strokes.value = [];
  activeStroke = null;
  hasDrawn.value = false;
  paint(signCanvasRef.value);
  paint(fullCanvasRef.value);
}

function pointOf(canvas: HTMLCanvasElement, e: PointerEvent): SignPoint {
  const rect = canvas.getBoundingClientRect();
  if (rotation.value === 90) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const w = fullCssSize.value.width || rect.height || 1;
    const h = fullCssSize.value.height || rect.width || 1;
    return { x: 0.5 + dy / w, y: 0.5 - dx / h };
  }
  return {
    x: (e.clientX - rect.left) / (rect.width || 1),
    y: (e.clientY - rect.top) / (rect.height || 1),
  };
}

function onSignDown(e: PointerEvent, full = false) {
  const canvas = full ? fullCanvasRef.value : signCanvasRef.value;
  if (!canvas) return;
  e.preventDefault();
  const p = pointOf(canvas, e);
  activeStroke = [{ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) }];
  strokes.value.push(activeStroke);
  hasDrawn.value = true;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    // 个别内核对无效 pointerId 的 capture 会抛错，捕获失败不影响绘制
  }
  paint(canvas);
}

function onSignMove(e: PointerEvent, full = false) {
  if (!activeStroke) return;
  const canvas = full ? fullCanvasRef.value : signCanvasRef.value;
  if (!canvas) return;
  e.preventDefault();
  const p = pointOf(canvas, e);
  const last = activeStroke[activeStroke.length - 1];
  if (Math.abs(p.x - last.x) < 0.0005 && Math.abs(p.y - last.y) < 0.0005) return;
  activeStroke.push({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) });
  paint(canvas);
}

function endDraw() {
  activeStroke = null;
}

function lockScroll(lock: boolean) {
  document.body.style.overflow = lock ? 'hidden' : '';
}

function sizeFullCanvas() {
  const el = fullCanvasRef.value;
  if (!el) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cssW = rotation.value === 90 ? vh : vw;
  const cssH = rotation.value === 90 ? vw : vh;
  fullCssSize.value = { width: cssW, height: cssH };
  el.width = Math.round(cssW * dpr);
  el.height = Math.round(cssH * dpr);
  el.style.width = `${cssW}px`;
  el.style.height = `${cssH}px`;
  el.style.transform = rotation.value === 90 ? 'rotate(90deg)' : '';
  paint(el);
}

async function openFullSign() {
  if (fullSignVisible.value) return;
  fullSignVisible.value = true;
  await nextTick();
  rotation.value = window.matchMedia('(orientation: landscape)').matches ? 0 : 90;
  sizeFullCanvas();
  lockScroll(true);
  const el = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
  try {
    await el.requestFullscreen?.();
  } catch {
    // 全屏不可用（iOS Safari / 非用户手势场景）时静默降级为覆盖层
  }
  try {
    await (screen.orientation as any)?.lock?.('landscape');
  } catch {
    // iOS 不支持方向锁定，使用画布旋转降级
  }
}

async function closeFullSign() {
  try {
    (screen.orientation as any)?.unlock?.();
  } catch {
    // noop
  }
  if (document.fullscreenElement) {
    try {
      await document.exitFullscreen();
    } catch {
      // noop
    }
  }
  fullSignVisible.value = false;
  rotation.value = 0;
  lockScroll(false);
  await nextTick();
  paint(signCanvasRef.value);
}

function onViewportChange() {
  if (!fullSignVisible.value) return;
  rotation.value = window.matchMedia('(orientation: landscape)').matches ? 0 : 90;
  nextTick(sizeFullCanvas);
}

async function onSubmit() {
  if (!hasDrawn.value) {
    ElMessage.warning('请先在手写板内完成签名');
    return;
  }
  const canvas = signCanvasRef.value;
  if (!canvas) return;
  paint(canvas);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/png');
  });
  if (!blob) {
    ElMessage.error('签名图片生成失败，请清除后重写');
    return;
  }
  if (blob.size > 2 * 1024 * 1024) {
    ElMessage.warning('签名图片超过2MB限制，请清除后简化笔迹重写');
    return;
  }
  submitting.value = true;
  try {
    const form = new FormData();
    form.append('file', blob, 'signature.png');
    const up: any = await request.post(`/public/econtract/sign/${token}/signature`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    const res: any = await request.post(`/public/econtract/sign/${token}/submit`, {
      signatureImageId: up?.signatureImageId,
      consent: true,
    });
    submitResult.value = res as SignSubmitResult;
    pageState.value = 'success';
  } catch {
    // 接口失败已由请求拦截器统一 toast；此处保留签名现场，允许直接重试提交
  } finally {
    submitting.value = false;
  }
}

async function onDecline() {
  let reason = '';
  try {
    const res = await ElMessageBox.prompt('拒签后本次签署任务即终止，请如实填写拒签原因。', '拒签确认', {
      confirmButtonText: '确认拒签',
      cancelButtonText: '再想想',
      inputType: 'textarea',
      inputPlaceholder: '请输入拒签原因（必填，不超过200字）',
      inputValue: '',
      inputValidator: (v: string) => {
        const t = (v || '').trim();
        if (!t) return '拒签原因不能为空';
        if (t.length > 200) return '拒签原因不能超过200字';
        return true;
      },
    });
    reason = ((res as { value?: string }).value || '').trim();
  } catch {
    // 用户取消拒签，留在签署页
    return;
  }
  declining.value = true;
  try {
    await request.post(`/public/econtract/sign/${token}/decline`, { reason });
    pageState.value = 'declined';
  } catch {
    // 拒签失败已由请求拦截器统一 toast，留在签署页
    return;
  } finally {
    declining.value = false;
  }
}

function onRefuseConsent() {
  consentVisible.value = false;
  pageState.value = 'refused';
}

function onAgreeConsent() {
  consentVisible.value = false;
}

onMounted(load);

onMounted(() => {
  window.addEventListener('orientationchange', onViewportChange);
  window.addEventListener('resize', onViewportChange);
});

onBeforeUnmount(() => {
  window.removeEventListener('orientationchange', onViewportChange);
  window.removeEventListener('resize', onViewportChange);
  lockScroll(false);
  pdfDoc?.destroy?.();
  pdfDoc = null;
});
</script>

<style scoped>
.page-center {
  min-height: 100vh;
  background: #f5f7fa;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
  box-sizing: border-box;
}
.spin-icon {
  color: #409eff;
  animation: sign-h5-rotate 1s linear infinite;
  margin-bottom: 12px;
}
@keyframes sign-h5-rotate {
  to { transform: rotate(360deg); }
}
.center-tip { font-size: 14px; color: #909399; }
.big-icon { margin-bottom: 20px; }
.result-title { font-size: 20px; font-weight: 600; color: #303133; }
.result-sub { margin-top: 10px; font-size: 14px; color: #606266; line-height: 1.6; max-width: 340px; }
.error-code { margin-top: 16px; font-size: 12px; color: #c0c4cc; }
.contract-line { margin-top: 16px; font-size: 13px; color: #909399; }
.retry-btn { margin-top: 24px; min-width: 140px; }

.sign-page {
  min-height: 100vh;
  background: #f5f7fa;
  max-width: 640px;
  margin: 0 auto;
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom));
  box-sizing: border-box;
  overflow-x: hidden;
}
.card {
  background: #fff;
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.06);
  margin-bottom: 12px;
}
.card-title { font-size: 15px; font-weight: 600; color: #303133; }

.head-title { font-size: 17px; font-weight: 600; color: #303133; line-height: 1.4; }
.head-no { margin-top: 6px; font-size: 12px; color: #909399; }
.head-row { margin-top: 10px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.head-party { font-size: 14px; color: #303133; font-weight: 500; }
.head-expire { margin-top: 8px; font-size: 12px; color: #e6a23c; }

.pdf-area { margin-top: 10px; }
.pdf-stage {
  position: relative;
  width: 100%;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  overflow: hidden;
  background: #fff;
}
.pdf-canvas { display: block; width: 100%; height: auto; }
.hole-box {
  position: absolute;
  border: 1px dashed #409eff;
  background: rgba(64, 158, 255, 0.08);
  border-radius: 2px;
}
.hole-label { position: absolute; left: 4px; top: 4px; font-size: 11px; color: #409eff; line-height: 1.2; white-space: nowrap; }
.pdf-pager { margin-top: 10px; display: flex; align-items: center; justify-content: center; gap: 12px; }
.pager-text { font-size: 13px; color: #606266; }
.pdf-fallback { padding: 24px 12px; text-align: center; color: #909399; font-size: 13px; line-height: 1.6; }

.sign-head { display: flex; align-items: center; justify-content: space-between; }
.sign-tip { margin: 8px 0 10px; font-size: 12px; color: #909399; }
.sign-canvas-wrap { position: relative; cursor: pointer; }
.sign-canvas-wrap:active { opacity: 0.85; }
.sign-canvas--readonly { pointer-events: none; }
.sign-placeholder {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  font-size: 13px; color: #a8abb2; pointer-events: none;
}
.sign-canvas {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid #dcdfe6;
  border-radius: 8px;
  background: #fff;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.sign-actions { margin-top: 12px; display: flex; gap: 12px; flex-wrap: wrap; }
.sign-actions :deep(.el-button) { margin-left: 0; }
.sign-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  flex-direction: column;
  background: #fff;
}
.sign-overlay-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  font-size: 14px;
  color: #303133;
  border-bottom: 1px solid #ebeef5;
}
.sign-overlay-btns { display: flex; gap: 8px; }
.sign-overlay-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f5f7fa;
  overflow: hidden;
}
.sign-full-canvas {
  display: block;
  background: #fff;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  transform-origin: center center;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
}
.sign-actions :deep(.el-button) { height: 44px; font-size: 15px; }
.grow-btn { flex: 1; }

.sign-page :deep(.consent-dialog.is-fullscreen) {
  display: flex;
  flex-direction: column;
  padding: 0;
}
.sign-page :deep(.consent-dialog .el-dialog__header) { display: none; }
.sign-page :deep(.consent-dialog .el-dialog__body) { flex: 1; min-height: 0; padding: 0; }
.consent-wrap {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 20px 16px calc(16px + env(safe-area-inset-bottom));
  box-sizing: border-box;
  max-width: 640px;
  margin: 0 auto;
}
.consent-title { font-size: 18px; font-weight: 600; color: #303133; text-align: center; }
.consent-no { margin-top: 6px; text-align: center; font-size: 13px; color: #909399; }
.consent-text {
  margin-top: 16px;
  flex: 1;
  overflow-y: auto;
  font-size: 14px;
  line-height: 1.7;
  color: #303133;
  white-space: pre-wrap;
  background: #f8f9fb;
  border-radius: 8px;
  padding: 12px;
}
.consent-foot { margin-top: 14px; }
.consent-btns { margin-top: 14px; display: flex; gap: 12px; }
.consent-btns :deep(.el-button) { height: 44px; font-size: 15px; }
</style>
