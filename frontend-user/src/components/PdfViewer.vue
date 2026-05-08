<template>
  <div class="pdf-viewer">
    <header class="toolbar">
      <div class="toolbar__left">
        <button
          v-for="s in sampleFiles" :key="s.name"
          class="toolbar__sample-btn"
          :class="{ 'toolbar__sample-btn--active': fileName === s.name }"
          :disabled="loading"
          @click="loadSample(s.name)"
        >{{ s.label }}</button>
        <div class="toolbar__divider" v-if="totalPages > 0" />
        <span class="toolbar__info" v-if="totalPages > 0">第 {{ currentVisiblePage }} / {{ totalPages }} 页</span>
      </div>
      <div class="toolbar__center">
        <button class="toolbar__btn" :disabled="scale <= 0.25" @click="zoomOut" title="缩小">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
        <span class="toolbar__zoom-value">{{ Math.round(scale * 100) }}%</span>
        <button class="toolbar__btn" :disabled="scale >= 5" @click="zoomIn" title="放大">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
            <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
        <button class="toolbar__btn" @click="fitWidth" title="适合宽度">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18">
            <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/>
          </svg>
        </button>
      </div>
      <div class="toolbar__right">
        <span class="toolbar__hint" v-if="totalPages > 0">可直接选中文字复制</span>
      </div>
    </header>

    <main class="pdf-container" ref="containerRef" @scroll="onScroll">
      <div class="pdf-empty" v-if="!pdfDoc && !loading">
        <label class="pdf-empty__card pdf-empty__card--clickable">
          <svg class="pdf-empty__icon" viewBox="0 0 64 64" fill="none">
            <rect x="12" y="4" width="40" height="56" rx="4" stroke="#d9d9d9" stroke-width="2"/>
            <path d="M28 4V20H12" stroke="#d9d9d9" stroke-width="2"/>
            <text x="32" y="44" text-anchor="middle" fill="#bfbfbf" font-size="12" font-family="Arial">PDF</text>
          </svg>
          <p class="pdf-empty__text">点击上传 PDF 文件</p>
          <p class="pdf-empty__sub">点击上方示例按钮，或拖拽本地 PDF 文件到此处</p>
          <input type="file" accept=".pdf" class="pdf-empty__input" @change="onFileChange" />
        </label>
      </div>
      <div class="pdf-loading" v-if="loading">
        <div class="pdf-loading__spinner"/>
        <p class="pdf-loading__text">正在解析 PDF 文档...</p>
      </div>
      <div class="pdf-error" v-if="errorMsg">
        <div class="pdf-error__card">
          <p class="pdf-error__text">{{ errorMsg }}</p>
          <button class="pdf-error__btn" @click="errorMsg = ''">关闭</button>
        </div>
      </div>
      <div class="pdf-pages" v-show="pdfDoc && !loading">
        <div v-for="pageNum in totalPages" :key="pageNum" class="pdf-page-wrapper"
          :data-page="pageNum" :ref="(el) => setPageRef(el as HTMLElement, pageNum)">
          <div class="pdf-page" :style="getPageStyle(pageNum)">
            <canvas :ref="(el) => setCanvasRef(el as HTMLCanvasElement, pageNum)"/>
            <div class="pdf-page__text-layer textLayer"
              :ref="(el) => setTextLayerRef(el as HTMLDivElement, pageNum)"/>
            <div class="pdf-page__annotation-layer annotationLayer"
              :ref="(el) => setAnnotationLayerRef(el as HTMLDivElement, pageNum)"/>
          </div>
          <div class="pdf-page__number">{{ pageNum }}</div>
        </div>
      </div>
    </main>
    <Transition name="toast">
      <div class="toast" v-if="toastMsg" :class="`toast--${toastType}`">{{ toastMsg }}</div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, onUnmounted, nextTick, watch } from 'vue'
import {
  loadPdfDocument, renderPageToCanvas, buildTextLayer,
  buildAnnotationLayer, preloadPdfjs, getPageBaseDimensions,
  type PdfjsDocument, type PdfjsPage, type PdfjsViewport,
} from '@/utils/pdf-engine'

const sampleFiles = [
  { name: 'sample.pdf', label: '示例一：学术论文' },
  { name: 'test.pdf', label: '示例二：200页压测' },
  { name: 'document.pdf', label: '示例三：图文混排' },
]

/* ---- 响应式状态 ---- */
const pdfDoc = ref<PdfjsDocument | null>(null)
const totalPages = ref(0)
const scale = ref(1.5)
const loading = ref(false)
const errorMsg = ref('')
const fileName = ref('')
const currentVisiblePage = ref(1)
const toastMsg = ref('')
const toastType = ref<'success' | 'error' | 'info'>('info')

const containerRef = ref<HTMLElement | null>(null)

/**
 * 每页的基础尺寸（scale=1 时的宽高），用于精确计算不同尺寸页面的布局。
 * 使用 reactive(Map) 确保 set/delete 操作触发视图更新。
 */
const pageBaseDims = reactive(new Map<number, { baseWidth: number; baseHeight: number }>())

/**
 * 每页在当前 scale 下的实际像素尺寸（响应式）。
 * getPageStyle() 依赖此 Map 驱动 template 中 .pdf-page 的宽高。
 */
const pageDimensions = reactive(new Map<number, { width: number; height: number }>())

/* ---- 非响应式内部状态（不驱动 template，无需 reactive） ---- */
const canvasRefs = new Map<number, HTMLCanvasElement>()
const textLayerRefs = new Map<number, HTMLDivElement>()
const annotationLayerRefs = new Map<number, HTMLDivElement>()
const pageWrapperRefs = new Map<number, HTMLElement>()
const renderedPages = new Set<string>()
const renderedPageOrder: number[] = []
const MAX_RENDERED = 15
let toastTimer: ReturnType<typeof setTimeout> | null = null
let renderVersion = 0
let scrollRafId: number | null = null

/* ---- Ref 绑定 ---- */
function setCanvasRef(el: HTMLCanvasElement | null, n: number) { if (el) canvasRefs.set(n, el) }
function setTextLayerRef(el: HTMLDivElement | null, n: number) { if (el) textLayerRefs.set(n, el) }
function setAnnotationLayerRef(el: HTMLDivElement | null, n: number) { if (el) annotationLayerRefs.set(n, el) }
function setPageRef(el: HTMLElement | null, n: number) { if (el) pageWrapperRefs.set(n, el) }

/* ---- Toast ---- */
function showToast(msg: string, type: 'success' | 'error' | 'info' = 'info') {
  toastMsg.value = msg; toastType.value = type
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastMsg.value = '' }, 3000)
}

/* ---- 缩放 ---- */
const ZOOM_LEVELS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0]

function zoomIn() {
  const next = ZOOM_LEVELS.find(z => z > scale.value + 0.001)
  if (next) scale.value = next
}
function zoomOut() {
  const prev = [...ZOOM_LEVELS].reverse().find(z => z < scale.value - 0.001)
  if (prev) scale.value = prev
}
function fitWidth() {
  if (!containerRef.value || !pdfDoc.value) return
  const containerWidth = containerRef.value.clientWidth - 64
  // 使用第一页的基础宽度（scale=1）计算适合宽度的缩放比
  const base = pageBaseDims.get(1)
  if (!base) return
  scale.value = +(containerWidth / base.baseWidth).toFixed(2)
}

/* ---- 页面尺寸 ---- */
function getPageStyle(n: number) {
  const d = pageDimensions.get(n)
  return d ? { width: `${d.width}px`, height: `${d.height}px` } : {}
}

/** 根据 pageBaseDims 和当前 scale 重新计算所有页面的像素尺寸 */
function recomputeScaledDimensions() {
  const s = scale.value
  for (const [n, base] of pageBaseDims) {
    pageDimensions.set(n, {
      width: base.baseWidth * s,
      height: base.baseHeight * s,
    })
  }
}

/**
 * 预计算所有页面的基础尺寸（scale=1）。
 * 逐页获取 viewport，正确处理混合页面大小（纵向/横向/不同尺寸）。
 */
async function precomputePageDimensions() {
  const doc = pdfDoc.value
  if (!doc) return
  const baseDims = await getPageBaseDimensions(doc)
  pageBaseDims.clear()
  for (const [n, dim] of baseDims) {
    pageBaseDims.set(n, dim)
  }
  recomputeScaledDimensions()
}

/* ---- 页面回收（LRU） ---- */
function recyclePage(n: number) {
  const key = `${n}-${scale.value}`
  if (!renderedPages.has(key)) return
  const c = canvasRefs.get(n)
  if (c) { c.width = 0; c.height = 0 }
  const t = textLayerRefs.get(n)
  if (t) t.innerHTML = ''
  const a = annotationLayerRefs.get(n)
  if (a) a.innerHTML = ''
  renderedPages.delete(key)
  const idx = renderedPageOrder.indexOf(n)
  if (idx !== -1) renderedPageOrder.splice(idx, 1)
}

function evictExcess(visible: number[]) {
  const vs = new Set(visible)
  while (renderedPageOrder.length > MAX_RENDERED) {
    const c = renderedPageOrder.find(p => !vs.has(p))
    if (c === undefined) break
    recyclePage(c)
  }
}

/* ---- 渲染队列 ---- */
let renderQueue: number[] = []
let isRendering = false

async function renderPage(n: number, ver: number) {
  const key = `${n}-${scale.value}`
  if (renderedPages.has(key) || ver !== renderVersion) return
  const doc = pdfDoc.value
  if (!doc) return

  const page: PdfjsPage = await doc.getPage(n)
  if (ver !== renderVersion) return

  const canvas = canvasRefs.get(n)
  const textDiv = textLayerRefs.get(n)
  const annoDiv = annotationLayerRefs.get(n)
  if (!canvas || !textDiv) return

  const { viewport } = await renderPageToCanvas(page, canvas, scale.value)
  if (ver !== renderVersion) return

  // 渲染后用实际 viewport 修正尺寸（响应式更新 template）
  pageDimensions.set(n, { width: viewport.width, height: viewport.height })

  await buildTextLayer(page, textDiv, viewport)
  if (ver !== renderVersion) return

  if (annoDiv) await buildAnnotationLayer(page, annoDiv, viewport)

  renderedPages.add(key)
  const idx = renderedPageOrder.indexOf(n)
  if (idx !== -1) renderedPageOrder.splice(idx, 1)
  renderedPageOrder.push(n)
}

async function processQueue() {
  if (isRendering) return
  isRendering = true
  const ver = renderVersion
  while (renderQueue.length > 0) {
    if (ver !== renderVersion) break
    const n = renderQueue.shift()!
    try { await renderPage(n, ver) } catch (e) { console.error(`渲染第${n}页失败:`, e) }
  }
  isRendering = false
}

/* ---- 可见页面检测 ---- */
function getVisiblePages(): number[] {
  const c = containerRef.value
  if (!c) return []
  const st = c.scrollTop, sb = st + c.clientHeight
  const vis: number[] = []
  for (const [n, w] of pageWrapperRefs) {
    const top = w.offsetTop, bot = top + w.offsetHeight
    if (bot >= st && top <= sb) vis.push(n)
  }
  return vis.sort((a, b) => a - b)
}

const PRELOAD_RANGE = 3

function scheduleRender() {
  const visible = getVisiblePages()
  const c = containerRef.value
  if (c) {
    const center = c.scrollTop + c.clientHeight / 2
    visible.sort((a, b) => {
      const wa = pageWrapperRefs.get(a), wb = pageWrapperRefs.get(b)
      if (!wa || !wb) return 0
      return Math.abs(wa.offsetTop + wa.offsetHeight / 2 - center) -
             Math.abs(wb.offsetTop + wb.offsetHeight / 2 - center)
    })
  }
  const visibleSet = new Set(visible)
  const preloadPages: number[] = []
  for (const v of visible) {
    for (let offset = 1; offset <= PRELOAD_RANGE; offset++) {
      const before = v - offset
      const after = v + offset
      if (before >= 1 && !visibleSet.has(before) && !preloadPages.includes(before)) preloadPages.push(before)
      if (after <= totalPages.value && !visibleSet.has(after) && !preloadPages.includes(after)) preloadPages.push(after)
    }
  }
  const allPages = [...visible, ...preloadPages]
  renderQueue = allPages.filter(p => !renderedPages.has(`${p}-${scale.value}`))
  evictExcess(visible)
  if (renderQueue.length > 0) processQueue()
  updateCurrentPage()
}

function updateCurrentPage() {
  const c = containerRef.value
  if (!c) return
  const center = c.scrollTop + c.clientHeight / 2
  let closest = 1, minD = Infinity
  for (const [n, w] of pageWrapperRefs) {
    const d = Math.abs(w.offsetTop + w.offsetHeight / 2 - center)
    if (d < minD) { minD = d; closest = n }
  }
  currentVisiblePage.value = closest
}

function onScroll() {
  if (scrollRafId) return
  scrollRafId = requestAnimationFrame(() => {
    scrollRafId = null
    updateCurrentPage()
    scheduleRender()
  })
}

/* ---- 缩放 watcher ---- */
watch(scale, async () => {
  if (!pdfDoc.value) return
  renderVersion++; renderQueue = []
  renderedPages.clear(); renderedPageOrder.length = 0
  // 基于 pageBaseDims 精确重算，而非 ratio 近似
  recomputeScaledDimensions()
  await nextTick()
  scheduleRender()
})

/* ---- 加载 PDF ---- */
async function loadPdf(url: string) {
  loading.value = true; errorMsg.value = ''
  renderVersion++; renderQueue = []
  renderedPages.clear(); renderedPageOrder.length = 0
  pageDimensions.clear(); pageBaseDims.clear()
  canvasRefs.clear(); textLayerRefs.clear()
  annotationLayerRefs.clear(); pageWrapperRefs.clear()

  try {
    const doc = await loadPdfDocument(url)
    pdfDoc.value = doc
    totalPages.value = doc.numPages
    currentVisiblePage.value = 1
    await precomputePageDimensions()
    loading.value = false
    showToast(`加载成功，共 ${doc.numPages} 页`, 'success')
    await nextTick()
    setTimeout(scheduleRender, 50)
  } catch (e: unknown) {
    loading.value = false
    const msg = e instanceof Error ? e.message : String(e)
    errorMsg.value = `PDF 加载失败: ${msg}`
    showToast('加载失败', 'error')
    console.error('PDF 加载失败:', e)
  }
}

function loadSample(name: string) {
  fileName.value = name
  loadPdf(`/${name}`)
}

function onFileChange(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f) return
  if (f.type !== 'application/pdf') { showToast('请选择 PDF 文件', 'error'); return }
  fileName.value = f.name
  loadPdf(URL.createObjectURL(f))
}

function onDragOver(e: DragEvent) { e.preventDefault(); e.stopPropagation() }
function onDrop(e: DragEvent) {
  e.preventDefault(); e.stopPropagation()
  const f = e.dataTransfer?.files?.[0]
  if (!f || !f.name.toLowerCase().endsWith('.pdf')) { showToast('请拖入 PDF 文件', 'error'); return }
  fileName.value = f.name
  loadPdf(URL.createObjectURL(f))
}

onMounted(() => {
  document.addEventListener('dragover', onDragOver)
  document.addEventListener('drop', onDrop)
  preloadPdfjs().catch(() => {})
})

onUnmounted(() => {
  document.removeEventListener('dragover', onDragOver)
  document.removeEventListener('drop', onDrop)
  if (toastTimer) clearTimeout(toastTimer)
  if (scrollRafId) cancelAnimationFrame(scrollRafId)
  renderVersion++
  pdfDoc.value?.destroy()
})
</script>

<style lang="scss">
.textLayer {
  position: absolute; top: 0; left: 0; right: 0; bottom: 0;
  overflow: hidden; opacity: 0.25; line-height: 1;
  text-size-adjust: none; forced-color-adjust: none; z-index: 2;
  ::selection { background: rgba(22,119,255,0.3); }
  br { &::selection { background: transparent; } }
  span, br {
    color: transparent; position: absolute; white-space: pre;
    cursor: text; transform-origin: 0% 0%;
  }
  span::selection { background: rgba(22,119,255,0.4); color: transparent; }
  .endOfContent {
    display: block; position: absolute; left: 0; top: 100%; right: 0; bottom: 0;
    z-index: -1; cursor: default; user-select: none;
    &.active { top: 0; }
  }
}
.annotationLayer {
  position: absolute; top: 0; left: 0; z-index: 3; pointer-events: none;
  section { position: absolute; pointer-events: auto; }
  a { color: var(--primary-color); &:hover { opacity: 0.8; } }
}
</style>

<style lang="scss" scoped>
.pdf-viewer { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }

.toolbar {
  display: flex; align-items: center; justify-content: space-between;
  height: 56px; padding: 0 16px; background: var(--card-bg);
  border-bottom: 1px solid var(--border-color); box-shadow: var(--shadow-sm);
  flex-shrink: 0; z-index: 10; gap: 8px;
  &__left, &__center, &__right { display: flex; align-items: center; gap: 8px; }
  &__left { flex: 1; flex-wrap: wrap; }
  &__right { flex-shrink: 0; }
  &__sample-btn {
    padding: 4px 12px; border: 1px solid var(--border-color); border-radius: var(--radius-sm);
    background: var(--card-bg); color: var(--text-secondary); cursor: pointer;
    font-size: var(--font-size-sm); transition: all 0.2s; white-space: nowrap;
    &:hover:not(:disabled) { border-color: var(--primary-color); color: var(--primary-color); }
    &--active { border-color: var(--primary-color); color: var(--primary-color); background: #e6f4ff; }
    &:disabled { opacity: 0.5; cursor: not-allowed; }
  }
  &__divider { width: 1px; height: 24px; background: var(--border-color); }
  &__info { font-size: var(--font-size-sm); color: var(--text-secondary); white-space: nowrap; }
  &__btn {
    display: flex; align-items: center; justify-content: center;
    width: 34px; height: 34px; border: 1px solid var(--border-color);
    border-radius: var(--radius-sm); background: var(--card-bg);
    color: var(--text-primary); cursor: pointer; transition: all 0.2s;
    &:hover:not(:disabled) { border-color: var(--primary-color); color: var(--primary-color); }
    &:disabled { opacity: 0.4; cursor: not-allowed; }
  }
  &__zoom-value {
    font-size: var(--font-size-sm); color: var(--text-secondary);
    min-width: 44px; text-align: center; font-variant-numeric: tabular-nums;
  }
  &__hint { font-size: var(--font-size-sm); color: var(--text-tertiary); }
}

.pdf-container { flex: 1; overflow: auto; background: var(--bg-color); will-change: scroll-position; }
.pdf-pages { display: flex; flex-direction: column; align-items: center; padding: 24px 0; gap: 16px; contain: layout style; }
.pdf-page-wrapper { display: flex; flex-direction: column; align-items: center; gap: 4px; contain: layout style; }
.pdf-page {
  position: relative; background: #fff; box-shadow: var(--shadow-md);
  border-radius: 2px; overflow: hidden; will-change: contents;
  canvas { display: block; }
}
.pdf-page__number { font-size: var(--font-size-sm); color: var(--text-tertiary); }

.pdf-empty {
  display: flex; align-items: center; justify-content: center; height: 100%; padding: 48px;
  &__card {
    display: flex; flex-direction: column; align-items: center; gap: 16px;
    padding: 48px 64px; background: var(--card-bg); border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md); border: 2px dashed var(--border-color); text-align: center;
    &--clickable { cursor: pointer; transition: all 0.2s;
      &:hover { border-color: var(--primary-color); box-shadow: var(--shadow-lg); }
    }
  }
  &__input { display: none; }
  &__icon { width: 64px; height: 64px; opacity: 0.6; }
  &__text { font-size: var(--font-size-lg); color: var(--text-primary); }
  &__sub { font-size: var(--font-size-sm); color: var(--text-tertiary); }
}
.pdf-loading {
  display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 16px;
  &__spinner {
    width: 40px; height: 40px; border: 3px solid var(--border-color);
    border-top-color: var(--primary-color); border-radius: 50%; animation: spin 0.8s linear infinite;
  }
  &__text { color: var(--text-secondary); }
}
@keyframes spin { to { transform: rotate(360deg); } }
.pdf-error {
  display: flex; align-items: center; justify-content: center; padding: 48px;
  &__card {
    display: flex; flex-direction: column; align-items: center; gap: 16px;
    padding: 32px 48px; background: #fff2f0; border: 1px solid #ffccc7; border-radius: var(--radius-md);
  }
  &__text { color: #cf1322; }
  &__btn {
    padding: 6px 24px; background: var(--card-bg); border: 1px solid var(--border-color);
    border-radius: var(--radius-sm); cursor: pointer; transition: all 0.2s;
    &:hover { border-color: var(--primary-color); color: var(--primary-color); }
  }
}
.toast {
  position: fixed; top: 72px; left: 50%; transform: translateX(-50%);
  padding: 10px 24px; border-radius: var(--radius-md); box-shadow: var(--shadow-lg);
  z-index: 1000; pointer-events: none;
  &--success { background: #f6ffed; border: 1px solid #b7eb8f; color: #389e0d; }
  &--error { background: #fff2f0; border: 1px solid #ffccc7; color: #cf1322; }
  &--info { background: #e6f4ff; border: 1px solid #91caff; color: #0958d9; }
}
.toast-enter-active, .toast-leave-active { transition: all 0.3s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translateX(-50%) translateY(-12px); }
</style>
