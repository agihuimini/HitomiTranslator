import { createWorker } from 'tesseract.js';

let workerPromise: Promise<Awaited<ReturnType<typeof createWorker>>> | null = null;

function getWorker() {
  if (workerPromise) return workerPromise;
  console.log('[Offscreen] Tesseract 초기화 시작 (언어 데이터 다운로드 중...)');
  workerPromise = createWorker(['jpn', 'jpn_vert'], 1, {
    workerPath: chrome.runtime.getURL('public/tesseract/worker.min.js'),
    corePath: chrome.runtime.getURL('public/tesseract/'),
    langPath: 'https://tessdata.projectnaptha.com/4.0.0_fast',
    workerBlobURL: false,
    cacheMethod: 'write',  // 다운로드 후 IndexedDB에 캐시 → 재실행 시 즉시 사용
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'loading language traineddata' || m.status === 'initializing tesseract') {
        console.log(`[Offscreen] ${m.status}: ${Math.round(m.progress * 100)}%`);
      }
    },
  }).then((w) => {
    console.log('[Offscreen] Tesseract 준비 완료');
    return w;
  }).catch((e) => {
    // 실패 시 재시도 가능하도록 초기화
    workerPromise = null;
    throw e;
  });
  return workerPromise;
}

// offscreen 문서가 로드되자마자 Tesseract 워커를 예열
// → 첫 OCR 요청 전에 언어 데이터 다운로드를 미리 시작
getWorker().catch((e) => console.error('[Offscreen] 예열 실패:', e));

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== 'offscreen') return false;

  if (message.type === 'WARMUP') {
    getWorker().catch((e) => console.error('[Offscreen] WARMUP 실패:', e));
    return false;
  }

  if (message.type === 'OCR_IMAGE') {
    const { base64, mimeType, imageWidth, imageHeight } = message.payload;
    const dataUrl = `data:${mimeType};base64,${base64}`;

    getWorker()
      .then((w) => w.recognize(dataUrl))
      .then(({ data }) => {
        const blocks = data.paragraphs
          .filter((p) => p.text.trim().length > 1)
          .map((p) => ({
            original: p.text.trim(),
            translated: p.text.trim(),
            bbox: {
              x: (p.bbox.x0 / imageWidth) * 100,
              y: (p.bbox.y0 / imageHeight) * 100,
              w: ((p.bbox.x1 - p.bbox.x0) / imageWidth) * 100,
              h: ((p.bbox.y1 - p.bbox.y0) / imageHeight) * 100,
            },
          }));
        sendResponse({ success: true, blocks });
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : (typeof e === 'string' ? e : JSON.stringify(e));
        console.error('[Offscreen] OCR 처리 실패:', e);
        sendResponse({ success: false, error: msg || 'Unknown OCR error' });
      });

    return true;
  }

  return false;
});
