/**
 * PDF 渲染引擎 — 基于 PDF.js 2.10.377
 * PDF.js 通过 index.html 中的 <script> 标签加载到 window.pdfjsLib
 * 2.x UMD 版本无 private class fields，彻底避免 Vite 兼容性问题
 */

/* ------------------------------------------------------------------ */
/*  PDF.js 2.x 类型定义（无需 @types/pdfjs-dist，手动声明核心接口）       */
/* ------------------------------------------------------------------ */

/** PDF.js Viewport（getViewport 返回值） */
export interface PdfjsViewport {
  width: number;
  height: number;
  scale: number;
  rotation: number;
  transform: number[];
  clone(params?: {
    scale?: number;
    rotation?: number;
    dontFlip?: boolean;
  }): PdfjsViewport;
}

/** PDF.js 单页对象 */
export interface PdfjsPage {
  pageNumber: number;
  getViewport(params: { scale: number; rotation?: number }): PdfjsViewport;
  getTextContent(): Promise<PdfjsTextContent>;
  getAnnotations(): Promise<PdfjsAnnotation[]>;
  render(params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfjsViewport;
  }): { promise: Promise<void> };
}

/** PDF.js 文档对象 */
export interface PdfjsDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfjsPage>;
  destroy(): void;
}

/** PDF.js TextContent */
export interface PdfjsTextContent {
  items: Array<{
    str: string;
    dir: string;
    transform: number[];
    width: number;
    height: number;
  }>;
  styles: Record<
    string,
    { fontFamily: string; ascent: number; descent: number; vertical: boolean }
  >;
}

/** PDF.js Annotation（简化） */
export interface PdfjsAnnotation {
  annotationType: number;
  id: string;
  rect: number[];
  url?: string;
  dest?: string | unknown[];
}

/** PDF.js 链接服务接口 */
interface PdfjsLinkService {
  getDestinationHash: (dest: string) => string;
  getAnchorUrl: (hash: string) => string;
  addLinkAttributes: (link: HTMLAnchorElement, url: string) => void;
  externalLinkEnabled: boolean;
  externalLinkRel: string;
  externalLinkTarget: number;
  isInPresentationMode: boolean;
}

declare global {
  interface Window {
    pdfjsLib?: {
      GlobalWorkerOptions: { workerSrc: string };
      getDocument(params: Record<string, unknown>): {
        promise: Promise<PdfjsDocument>;
      };
      renderTextLayer(params: {
        textContent: PdfjsTextContent;
        container: HTMLDivElement;
        viewport: PdfjsViewport;
        enhanceTextSelection?: boolean;
      }): void;
      AnnotationLayer: {
        render(params: {
          annotations: PdfjsAnnotation[];
          div: HTMLDivElement;
          page: PdfjsPage;
          viewport: PdfjsViewport;
          linkService: PdfjsLinkService;
        }): void;
      };
    };
  }
}

/* ------------------------------------------------------------------ */
/*  初始化                                                              */
/* ------------------------------------------------------------------ */

let _resolve: () => void;
const pdfjsReady = new Promise<void>((resolve) => {
  _resolve = resolve;
});

if (window.pdfjsLib) {
  _resolve!();
} else {
  window.addEventListener("pdfjs-ready", () => _resolve(), { once: true });
}

function getPdfjs() {
  const lib = window.pdfjsLib;
  if (!lib) throw new Error("PDF.js not loaded");
  return lib;
}

async function ensureReady() {
  await pdfjsReady;
  return getPdfjs();
}

/* ------------------------------------------------------------------ */
/*  导出接口                                                            */
/* ------------------------------------------------------------------ */

export interface PageRenderResult {
  page: PdfjsPage;
  pageNumber: number;
  viewport: PdfjsViewport;
}

/** 预加载（等待 PDF.js 就绪） */
export async function preloadPdfjs(): Promise<void> {
  await ensureReady();
}

/** 加载 PDF 文档 */
export async function loadPdfDocument(url: string): Promise<PdfjsDocument> {
  const pdfjs = await ensureReady();
  return pdfjs.getDocument({
    url,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
  }).promise;
}

/** 渲染单页到 Canvas */
export async function renderPageToCanvas(
  page: PdfjsPage,
  canvas: HTMLCanvasElement,
  scale: number,
): Promise<PageRenderResult> {
  const dpr = window.devicePixelRatio || 1;
  const viewport = page.getViewport({ scale: scale * dpr });
  const ctx = canvas.getContext("2d")!;
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${viewport.width / dpr}px`;
  canvas.style.height = `${viewport.height / dpr}px`;
  await page.render({ canvasContext: ctx, viewport }).promise;
  const cssViewport = page.getViewport({ scale });
  return { page, pageNumber: page.pageNumber, viewport: cssViewport };
}

/**
 * 构建 Text Layer — 核心：精确文字定位
 * 2.x API: pdfjsLib.renderTextLayer({ textContent, container, viewport, enhanceTextSelection })
 */
export async function buildTextLayer(
  page: PdfjsPage,
  container: HTMLDivElement,
  viewport: PdfjsViewport,
): Promise<void> {
  const pdfjs = getPdfjs();
  const textContent = await page.getTextContent();
  container.innerHTML = "";
  container.style.width = `${viewport.width}px`;
  container.style.height = `${viewport.height}px`;
  pdfjs.renderTextLayer({
    textContent,
    container,
    viewport,
    enhanceTextSelection: true,
  });
}

/**
 * 构建 Annotation Layer
 * 2.x API: AnnotationLayer.render({ annotations, div, page, viewport, linkService })
 */
export async function buildAnnotationLayer(
  page: PdfjsPage,
  container: HTMLDivElement,
  viewport: PdfjsViewport,
): Promise<void> {
  const pdfjs = getPdfjs();
  const annotations = await page.getAnnotations();
  if (!annotations.length) return;
  container.innerHTML = "";
  container.style.width = `${viewport.width}px`;
  container.style.height = `${viewport.height}px`;
  try {
    pdfjs.AnnotationLayer.render({
      annotations,
      div: container,
      page,
      viewport: viewport.clone({ dontFlip: true }),
      linkService: {
        getDestinationHash: () => "#",
        getAnchorUrl: () => "#",
        addLinkAttributes: (link: HTMLAnchorElement, url: string) => {
          link.href = url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
        },
        externalLinkEnabled: true,
        externalLinkRel: "noopener noreferrer",
        externalLinkTarget: 2,
        isInPresentationMode: false,
      },
    });
  } catch {
    /* 注释层失败不影响核心功能 */
  }
}

/**
 * 获取每页的原始尺寸（未缩放，scale=1）
 * 用于精确预计算不同尺寸页面的布局
 */
export async function getPageBaseDimensions(
  doc: PdfjsDocument,
): Promise<Map<number, { baseWidth: number; baseHeight: number }>> {
  const result = new Map<number, { baseWidth: number; baseHeight: number }>();
  // 并发获取所有页面尺寸，每批 10 页避免过多并发
  const batchSize = 10;
  for (let start = 1; start <= doc.numPages; start += batchSize) {
    const end = Math.min(start + batchSize - 1, doc.numPages);
    const promises: Promise<void>[] = [];
    for (let i = start; i <= end; i++) {
      promises.push(
        doc.getPage(i).then((page) => {
          const vp = page.getViewport({ scale: 1 });
          result.set(i, { baseWidth: vp.width, baseHeight: vp.height });
        }),
      );
    }
    await Promise.all(promises);
  }
  return result;
}
