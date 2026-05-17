interface TranslationBlock {
  original: string;
  translated: string;
  bbox: { x: number; y: number; w: number; h: number };
}

const processedImages = new Set<string>();   // 오버레이가 그려진 이미지
const processingSet  = new Set<string>();   // OCR 진행 중 (중복 방지)
const ocrCache = new Map<string, TranslationBlock[]>(); // src → blocks 캐시
let overlayEnabled = true;
let prefetchCount = 3;

function isValidMangaImage(img: HTMLImageElement): boolean {
  return (
    img.naturalWidth >= 300 &&
    img.naturalHeight >= 300 &&
    img.src.startsWith('https://') &&
    !img.src.includes('tn.') &&
    !img.src.includes('thumbnail')
  );
}

function getPageImages(): HTMLImageElement[] {
  return Array.from(document.querySelectorAll<HTMLImageElement>('img')).filter(isValidMangaImage);
}

async function getImageBase64(img: HTMLImageElement): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      resolve({ base64: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
    } catch {
      const fresh = new Image();
      fresh.crossOrigin = 'anonymous';
      fresh.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = fresh.naturalWidth;
          canvas.height = fresh.naturalHeight;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(fresh, 0, 0);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          resolve({ base64: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
        } catch (e) { reject(e); }
      };
      fresh.onerror = reject;
      fresh.src = img.src + (img.src.includes('?') ? '&' : '?') + '_cors=1';
    }
  });
}

// OCR 실행 + 캐시 저장. 중복 호출 방지 포함.
async function runOCR(img: HTMLImageElement): Promise<TranslationBlock[]> {
  if (ocrCache.has(img.src)) return ocrCache.get(img.src)!;
  if (processingSet.has(img.src)) {
    // 이미 진행 중이면 완료될 때까지 대기
    await new Promise<void>((resolve) => {
      const id = setInterval(() => {
        if (!processingSet.has(img.src)) { clearInterval(id); resolve(); }
      }, 200);
    });
    return ocrCache.get(img.src) ?? [];
  }

  processingSet.add(img.src);
  try {
    const { base64, mimeType } = await getImageBase64(img);
    const response = await chrome.runtime.sendMessage({
      type: 'OCR_IMAGE',
      payload: { base64, mimeType, imageWidth: img.naturalWidth, imageHeight: img.naturalHeight },
    });
    if (!response?.success) throw new Error(response?.error || 'OCR 실패');
    const blocks: TranslationBlock[] = response.blocks;
    ocrCache.set(img.src, blocks);
    updateProgress();
    return blocks;
  } finally {
    processingSet.delete(img.src);
  }
}

// 화면에 보이는 이미지 처리 (캐시 있으면 즉시 렌더)
async function processImage(img: HTMLImageElement) {
  if (processedImages.has(img.src)) return;
  processedImages.add(img.src);

  const wrapper = ensureWrapper(img);

  // 캐시 히트: 스피너 없이 즉시 렌더
  if (ocrCache.has(img.src)) {
    const blocks = ocrCache.get(img.src)!;
    if (blocks.length > 0) renderOverlay(img, blocks);
    return;
  }

  const spinner = addSpinner(wrapper);
  try {
    const blocks = await runOCR(img);
    spinner.remove();
    console.log('[HitomiTranslator] OCR 완료:', blocks.length, '블록');
    if (blocks.length > 0) renderOverlay(img, blocks);
  } catch (e: unknown) {
    spinner.remove();
    processedImages.delete(img.src);
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes('Extension context invalidated')) {
      console.warn('[HitomiTranslator] 익스텐션이 재시작됐습니다. 탭을 새로고침하세요.');
      return;
    }
    console.warn('[HitomiTranslator] OCR 오류:', msg);
  }
}

// URL 해시에서 현재 페이지 번호 읽기 (#1 → 1)
function getCurrentPage(): number {
  const m = window.location.hash.match(/^#(\d+)/);
  return m ? parseInt(m[1], 10) : 1;
}

// 이미지가 로드될 때까지 대기
function waitForLoad(img: HTMLImageElement): Promise<void> {
  if (img.complete && img.naturalWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => resolve(), { once: true }); // 에러도 skip
  });
}

// 미리번역: 현재 페이지 이후 N페이지를 백그라운드에서 OCR
async function prefetchAhead() {
  if (prefetchCount <= 0) return;

  const currentPage = getCurrentPage();
  const images = getPageImages();

  // 현재 페이지(1-indexed) 이후 prefetchCount개 이미지
  const targets = images.slice(currentPage, currentPage + prefetchCount);

  for (const img of targets) {
    if (ocrCache.has(img.src) || processingSet.has(img.src)) continue;
    await waitForLoad(img);
    if (!isValidMangaImage(img)) continue;
    try {
      console.log(`[HitomiTranslator] 미리번역: ${img.src.split('/').pop()}`);
      await runOCR(img);
    } catch (e) {
      console.warn('[HitomiTranslator] 미리번역 실패:', e);
    }
    // 연속 요청 과부하 방지
    await new Promise(r => setTimeout(r, 300));
  }
}

function ensureWrapper(img: HTMLImageElement): HTMLElement {
  if (img.parentElement?.classList.contains('ht-wrapper')) return img.parentElement;
  const wrapper = document.createElement('div');
  wrapper.className = 'ht-wrapper';
  wrapper.style.cssText = 'position:relative;display:inline-block;line-height:0;';
  img.parentNode?.insertBefore(wrapper, img);
  wrapper.appendChild(img);
  return wrapper;
}

function addSpinner(wrapper: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.className = 'ht-spinner';
  el.style.cssText = `
    position:absolute;top:8px;right:8px;width:26px;height:26px;
    border:3px solid rgba(255,255,255,0.3);border-top-color:#a78bfa;
    border-radius:50%;animation:ht-spin 0.8s linear infinite;z-index:10000;
  `;
  wrapper.appendChild(el);
  return el;
}

function renderOverlay(img: HTMLImageElement, blocks: TranslationBlock[]) {
  const wrapper = img.parentElement!;
  wrapper.querySelectorAll('.ht-overlay').forEach((el) => el.remove());
  if (!overlayEnabled) return;

  const overlay = document.createElement('div');
  overlay.className = 'ht-overlay';
  overlay.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:9999;';

  const W = img.clientWidth;
  const H = img.clientHeight;

  for (const block of blocks) {
    const left = (block.bbox.x / 100) * W;
    const top = (block.bbox.y / 100) * H;
    const width = (block.bbox.w / 100) * W;
    const height = (block.bbox.h / 100) * H;
    const fontSize = Math.max(10, Math.min(14, height * 0.25));

    const el = document.createElement('div');
    el.className = 'ht-text';
    el.style.cssText = `
      position:absolute;
      left:${left}px;top:${top}px;
      width:${width}px;min-height:${height}px;
      background:rgba(255,255,255,0.85);color:#111;
      font-size:${fontSize}px;line-height:1.3;text-align:left;
      display:flex;align-items:flex-start;
      padding:3px 5px;box-sizing:border-box;border-radius:4px;
      border:1px solid rgba(167,139,250,0.5);
      word-break:break-all;pointer-events:auto;cursor:pointer;
      white-space:pre-wrap;overflow:hidden;
    `;
    el.textContent = block.original;
    el.title = '[OCR] 클릭하면 숨김';
    el.addEventListener('click', () => el.remove());
    overlay.appendChild(el);
  }

  wrapper.appendChild(overlay);
}

// 광고 차단
const AD_SELECTORS = [
  'iframe:not([src*="hitomi.la"])',
  '#ad', '#ads', '#banner', '#popup',
  '[id*="google_ads"]', '[id*="adsbygoogle"]',
  '[class*="ad-banner"]', '[class*="adsbygoogle"]',
  '[class*="popup"]', '[class*="overlay-ad"]',
  'ins.adsbygoogle',
];

function removeAds() {
  AD_SELECTORS.forEach((sel) => {
    document.querySelectorAll<HTMLElement>(sel).forEach((el) => el.remove());
  });
}

function blockPopups() {
  // window.open을 덮어쓰기 불가능하게 고정
  try {
    Object.defineProperty(window, 'open', {
      value: () => null,
      writable: false,
      configurable: false,
    });
  } catch {
    window.open = () => null;
  }

  // <a> 클릭 — 외부 도메인 _blank 차단
  function blockExternalLink(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    const target = a.getAttribute('target') || '';
    const isExternal = !href.startsWith('#') && !href.includes('hitomi.la') && href !== '';
    if (target === '_blank' || isExternal) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  // mousedown, click, auxclick 모두 포착 (capture phase — 사이트 핸들러보다 먼저)
  document.addEventListener('mousedown', blockExternalLink, true);
  document.addEventListener('click',     blockExternalLink, true);
  document.addEventListener('auxclick',  blockExternalLink, true);

  // <a target="_blank"> 속성 자체를 제거 (MutationObserver로 동적 삽입도 처리)
  function sanitizeLinks(root: ParentNode = document) {
    root.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]').forEach(a => {
      if (!a.href.includes('hitomi.la')) {
        a.removeAttribute('target');
        a.removeAttribute('onclick');
      }
    });
  }
  sanitizeLinks();

  const linkObserver = new MutationObserver(() => sanitizeLinks());
  linkObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['target'] });

  // 프로그래매틱 .click() 호출 차단
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(this: HTMLAnchorElement) {
    if (!this.href.includes('hitomi.la')) return;
    origClick.call(this);
  };

  // form submit 외부 도메인 차단
  document.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement;
    if (form.target === '_blank' || (form.action && !form.action.includes('hitomi.la'))) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
}

function injectStyles() {
  if (document.getElementById('ht-styles')) return;
  const style = document.createElement('style');
  style.id = 'ht-styles';
  style.textContent = `
    @keyframes ht-spin { to { transform: rotate(360deg); } }
    .ht-text:hover { background: rgba(255,255,220,0.95) !important; }
    ins.adsbygoogle, [id*="google_ads"], [class*="ad-banner"] { display:none !important; }

    #ht-panel {
      position: fixed;
      top: 54px;
      right: 16px;
      z-index: 99999;
      font-family: -apple-system, 'Segoe UI', sans-serif;
      font-size: 13px;
      user-select: none;
    }
    #ht-diag-log {
      user-select: text;
      cursor: text;
    }
    #ht-toggle-btn {
      display: flex;
      align-items: center;
      gap: 5px;
      padding: 5px 10px;
      background: #2d2d3a;
      color: #c4b5fd;
      border: 1px solid #4c4572;
      border-radius: 6px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.3px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.4);
    }
    #ht-toggle-btn:hover { background: #3a3a4d; }
    #ht-settings {
      display: none;
      margin-top: 6px;
      margin-left: auto;
      background: #1e1e2e;
      border: 1px solid #4c4572;
      border-radius: 10px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.5);
      overflow: hidden;
      width: 240px;
    }
    #ht-settings.open { display: block; }
    .ht-panel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 9px 12px;
      background: #2d2d3a;
      cursor: grab;
      border-bottom: 1px solid #4c4572;
    }
    .ht-panel-header:active { cursor: grabbing; }
    .ht-panel-title {
      color: #c4b5fd;
      font-weight: 700;
      font-size: 12px;
      letter-spacing: 0.5px;
    }
    .ht-section {
      padding: 10px 12px;
      border-bottom: 1px solid #2d2d3a;
    }
    .ht-section:last-child { border-bottom: none; }
    .ht-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }
    .ht-row:last-child { margin-bottom: 0; }
    .ht-label {
      color: #a0a0b8;
      font-size: 12px;
    }
    /* 토글 스위치 */
    .ht-switch {
      position: relative;
      width: 36px;
      height: 20px;
      flex-shrink: 0;
    }
    .ht-switch input { display: none; }
    .ht-switch-track {
      position: absolute;
      inset: 0;
      background: #3a3a4d;
      border-radius: 10px;
      cursor: pointer;
      transition: background 0.2s;
    }
    .ht-switch input:checked + .ht-switch-track { background: #7c3aed; }
    .ht-switch-thumb {
      position: absolute;
      top: 3px;
      left: 3px;
      width: 14px;
      height: 14px;
      background: #fff;
      border-radius: 50%;
      transition: transform 0.2s;
      pointer-events: none;
    }
    .ht-switch input:checked ~ .ht-switch-thumb { transform: translateX(16px); }
    /* 드롭다운 */
    .ht-select {
      background: #2d2d3a;
      color: #e0e0f0;
      border: 1px solid #4c4572;
      border-radius: 5px;
      padding: 3px 6px;
      font-size: 12px;
      cursor: pointer;
      outline: none;
      max-width: 130px;
    }
    .ht-select:focus { border-color: #7c3aed; }
    /* 숫자 조절 */
    .ht-counter {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .ht-counter-btn {
      width: 22px;
      height: 22px;
      background: #2d2d3a;
      color: #c4b5fd;
      border: 1px solid #4c4572;
      border-radius: 4px;
      cursor: pointer;
      font-size: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      line-height: 1;
    }
    .ht-counter-btn:hover { background: #3a3a4d; }
    .ht-counter-val {
      color: #e0e0f0;
      font-size: 13px;
      min-width: 18px;
      text-align: center;
    }
    .ht-status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #4ade80;
      display: inline-block;
      margin-right: 4px;
    }
    .ht-status-dot.off { background: #6b7280; }

    /* 상단 행: 게이지 + 버튼 */
    #ht-top-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    #ht-gauge {
      background: #1e1e2e;
      border: 1px solid #4c4572;
      border-radius: 6px;
      padding: 5px 8px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.4);
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 140px;
    }
    .ht-gauge-row {
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .ht-gauge-label {
      color: #7c7c9a;
      font-size: 10px;
      font-weight: 600;
      width: 22px;
      flex-shrink: 0;
      letter-spacing: 0.3px;
    }
    .ht-gauge-track {
      flex: 1;
      height: 5px;
      background: #2d2d3a;
      border-radius: 3px;
      overflow: hidden;
    }
    .ht-gauge-fill {
      height: 100%;
      border-radius: 3px;
      width: 0%;
      transition: width 0.4s ease;
    }
    .ht-gauge-fill.ocr  { background: #7c3aed; }
    .ht-gauge-fill.tl   { background: #0ea5e9; }
    .ht-gauge-pct {
      color: #a0a0c0;
      font-size: 10px;
      width: 26px;
      text-align: right;
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }
  `;
  document.head.appendChild(style);
}

function updateProgress() {
  const ocrFill = document.getElementById('ht-ocr-fill') as HTMLElement | null;
  const ocrPct  = document.getElementById('ht-ocr-pct')  as HTMLElement | null;
  const tlFill  = document.getElementById('ht-tl-fill')  as HTMLElement | null;
  const tlPct   = document.getElementById('ht-tl-pct')   as HTMLElement | null;
  if (!ocrFill) return;

  const total = getPageImages().length;
  if (total === 0) return;

  // ocrCache 중 실제 현재 페이지 이미지에 해당하는 것만 카운트
  const pageUrls = new Set(getPageImages().map(i => i.src));
  const ocrDone = [...ocrCache.keys()].filter(k => pageUrls.has(k)).length;
  const ocrPct_  = Math.round((ocrDone / total) * 100);

  ocrFill.style.width = `${ocrPct_}%`;
  if (ocrPct) ocrPct.textContent = `${ocrPct_}%`;

  // 번역은 추후 구현 — 현재 0
  if (tlFill) tlFill.style.width = '0%';
  if (tlPct)  tlPct.textContent  = '0%';
}

function createSettingsPanel() {
  if (document.getElementById('ht-panel')) return;

  const panel = document.createElement('div');
  panel.id = 'ht-panel';
  panel.innerHTML = `
    <div id="ht-top-row">
      <div id="ht-gauge">
        <div class="ht-gauge-row">
          <span class="ht-gauge-label">OCR</span>
          <div class="ht-gauge-track"><div class="ht-gauge-fill ocr" id="ht-ocr-fill"></div></div>
          <span class="ht-gauge-pct" id="ht-ocr-pct">0%</span>
        </div>
        <div class="ht-gauge-row">
          <span class="ht-gauge-label">번역</span>
          <div class="ht-gauge-track"><div class="ht-gauge-fill tl" id="ht-tl-fill"></div></div>
          <span class="ht-gauge-pct" id="ht-tl-pct">0%</span>
        </div>
      </div>
      <div id="ht-toggle-btn">
        <span>⚙</span><span>HT</span>
      </div>
    </div>
    <div id="ht-settings">
      <div class="ht-panel-header">
        <span class="ht-panel-title">HitomiTranslator</span>
        <span style="color:#6b7280;font-size:11px;cursor:pointer" id="ht-close-btn">✕</span>
      </div>

      <!-- OCR 섹션 -->
      <div class="ht-section">
        <div class="ht-row">
          <span class="ht-label"><span class="ht-status-dot" id="ht-ocr-dot"></span>OCR</span>
          <label class="ht-switch">
            <input type="checkbox" id="ht-ocr-toggle" checked>
            <div class="ht-switch-track"></div>
            <div class="ht-switch-thumb"></div>
          </label>
        </div>
        <div class="ht-row">
          <span class="ht-label">OCR 엔진</span>
          <select class="ht-select" id="ht-ocr-api">
            <option value="tesseract">Tesseract.js</option>
            <option value="gemini">Gemini Vision</option>
            <option value="google">Google Vision</option>
          </select>
        </div>
      </div>

      <!-- 번역 섹션 -->
      <div class="ht-section">
        <div class="ht-row">
          <span class="ht-label"><span class="ht-status-dot off" id="ht-trans-dot"></span>번역</span>
          <label class="ht-switch">
            <input type="checkbox" id="ht-trans-toggle">
            <div class="ht-switch-track"></div>
            <div class="ht-switch-thumb"></div>
          </label>
        </div>
        <div class="ht-row">
          <span class="ht-label">번역 API</span>
          <select class="ht-select" id="ht-trans-api">
            <option value="gemini">Gemini</option>
            <option value="deepl">DeepL</option>
            <option value="google">Google 번역</option>
            <option value="papago">Papago</option>
          </select>
        </div>
      </div>

      <!-- 미리번역 -->
      <div class="ht-section">
        <div class="ht-row">
          <span class="ht-label">미리번역 페이지</span>
          <div class="ht-counter">
            <button class="ht-counter-btn" id="ht-pre-minus">−</button>
            <span class="ht-counter-val" id="ht-pre-val">3</span>
            <button class="ht-counter-btn" id="ht-pre-plus">+</button>
          </div>
        </div>
      </div>

      <!-- 진단 -->
      <div class="ht-section">
        <button id="ht-diag-btn" style="width:100%;padding:5px;background:#2d2d3a;color:#c4b5fd;border:1px solid #4c4572;border-radius:5px;cursor:pointer;font-size:11px;">🔍 첫 번째 이미지 OCR 테스트</button>
        <div id="ht-diag-log" style="margin-top:6px;font-size:10px;color:#7c7c9a;line-height:1.6;max-height:100px;overflow-y:auto;"></div>
      </div>
    </div>
  `;

  document.body.appendChild(panel);

  // 진단 버튼
  const diagBtn  = panel.querySelector('#ht-diag-btn')  as HTMLButtonElement;
  const diagLog  = panel.querySelector('#ht-diag-log')  as HTMLElement;

  function diagPrint(msg: string, color = '#a0a0c0') {
    const line = document.createElement('div');
    line.style.color = color;
    line.textContent = msg;
    diagLog.appendChild(line);
    diagLog.scrollTop = diagLog.scrollHeight;
  }

  diagBtn.addEventListener('click', async () => {
    diagLog.innerHTML = '';
    diagBtn.disabled = true;

    const imgs = getPageImages();
    diagPrint(`이미지 감지: ${imgs.length}개`);
    if (imgs.length === 0) {
      diagPrint('✗ 유효한 만화 이미지 없음 (300px 미만이거나 URL 조건 불일치)', '#f87171');
      // 조건 없이 img 전체도 출력
      const all = document.querySelectorAll('img');
      diagPrint(`페이지 전체 img 태그: ${all.length}개`);
      all.forEach((img, i) => {
        if (i < 5) diagPrint(`  [${i}] ${img.naturalWidth}×${img.naturalHeight} ${img.src.slice(0, 60)}`);
      });
      diagBtn.disabled = false;
      return;
    }

    const img = imgs[0];
    diagPrint(`대상: ${img.src.split('/').pop()} (${img.naturalWidth}×${img.naturalHeight})`);

    // base64 변환
    let base64 = '', mimeType = '';
    try {
      ({ base64, mimeType } = await getImageBase64(img));
      diagPrint(`✓ base64 변환 (${Math.round(base64.length / 1024)}KB)`);
    } catch (e) {
      diagPrint(`✗ base64 변환 실패: ${e}`, '#f87171');
      diagBtn.disabled = false;
      return;
    }

    // 서비스 워커 → offscreen OCR
    diagPrint('서비스 워커로 OCR 요청 전송 중... (첫 실행 시 언어 데이터 다운로드로 수 분 소요될 수 있음)');
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'OCR_IMAGE',
        payload: { base64, mimeType, imageWidth: img.naturalWidth, imageHeight: img.naturalHeight },
      });
      if (!response) {
        diagPrint('✗ 응답 없음 (undefined) — 서비스 워커 콘솔 확인', '#f87171');
      } else if (!response.success) {
        diagPrint(`✗ OCR 실패: ${response.error}`, '#f87171');
      } else {
        const blocks = response.blocks as TranslationBlock[];
        diagPrint(`✓ OCR 성공 — ${blocks.length}개 블록`, '#4ade80');
        blocks.slice(0, 3).forEach((b, i) => diagPrint(`  [${i}] "${b.original.slice(0, 30)}" bbox(${Math.round(b.bbox.x)},${Math.round(b.bbox.y)})`));
        if (blocks.length > 0) {
          // 강제 오버레이
          processedImages.delete(img.src);
          ocrCache.set(img.src, blocks);
          renderOverlay(img, blocks);
          diagPrint('✓ 오버레이 렌더 완료', '#4ade80');
        } else {
          diagPrint('블록 0개 — 이미지에 텍스트 없음 또는 OCR 미감지', '#fbbf24');
        }
      }
    } catch (e) {
      diagPrint(`✗ 메시지 전송 오류: ${e}`, '#f87171');
    }

    diagBtn.disabled = false;
  });

  const toggleBtn = panel.querySelector('#ht-toggle-btn')!;
  const settings = panel.querySelector('#ht-settings')!;
  const closeBtn = panel.querySelector('#ht-close-btn')!;
  const ocrToggle = panel.querySelector('#ht-ocr-toggle') as HTMLInputElement;
  const transToggle = panel.querySelector('#ht-trans-toggle') as HTMLInputElement;
  const ocrDot = panel.querySelector('#ht-ocr-dot') as HTMLElement;
  const transDot = panel.querySelector('#ht-trans-dot') as HTMLElement;
  const preVal = panel.querySelector('#ht-pre-val') as HTMLElement;
  const preMinus = panel.querySelector('#ht-pre-minus') as HTMLElement;
  const prePlus = panel.querySelector('#ht-pre-plus') as HTMLElement;

  // 토글 버튼 열기/닫기
  toggleBtn.addEventListener('click', () => settings.classList.toggle('open'));
  closeBtn.addEventListener('click', () => settings.classList.remove('open'));

  // OCR 토글
  ocrToggle.addEventListener('change', () => {
    ocrDot.classList.toggle('off', !ocrToggle.checked);
  });

  // 번역 토글
  transToggle.addEventListener('change', () => {
    transDot.classList.toggle('off', !transToggle.checked);
  });

  // 미리번역 카운터 (전역 prefetchCount 변수와 연동)
  preMinus.addEventListener('click', () => {
    if (prefetchCount > 0) {
      prefetchCount--;
      preVal.textContent = String(prefetchCount);
    }
  });
  prePlus.addEventListener('click', () => {
    if (prefetchCount < 10) {
      prefetchCount++;
      preVal.textContent = String(prefetchCount);
      prefetchAhead();
    }
  });

  // 드래그 이동 — #ht-top-row 전체가 핸들
  const topRow = panel.querySelector('#ht-top-row') as HTMLElement;
  topRow.style.cursor = 'grab';
  let dragging = false, ox = 0, oy = 0;

  topRow.addEventListener('mousedown', (e) => {
    // 버튼 클릭은 드래그로 처리하지 않음
    if ((e.target as HTMLElement).closest('#ht-toggle-btn')) return;
    dragging = true;
    topRow.style.cursor = 'grabbing';
    const rect = panel.getBoundingClientRect();
    ox = e.clientX - rect.left;
    oy = e.clientY - rect.top;
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    panel.style.left = `${e.clientX - ox}px`;
    panel.style.top = `${e.clientY - oy}px`;
    panel.style.right = 'auto';
  });
  document.addEventListener('mouseup', () => {
    dragging = false;
    topRow.style.cursor = 'grab';
  });

  // 설정창 내부 헤더도 드래그 가능 유지
  const header = panel.querySelector('.ht-panel-header') as HTMLElement;
  header.addEventListener('mousedown', (e) => {
    dragging = true;
    topRow.style.cursor = 'grabbing';
    const rect = panel.getBoundingClientRect();
    ox = e.clientX - rect.left;
    oy = e.clientY - rect.top;
    e.preventDefault();
  });
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'TOGGLE_OVERLAY') {
    overlayEnabled = message.payload.enabled;
    document.querySelectorAll<HTMLElement>('.ht-overlay').forEach((el) => {
      el.style.display = overlayEnabled ? '' : 'none';
    });
  }
});

const intersectionObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img = entry.target as HTMLImageElement;
      if (isValidMangaImage(img)) processImage(img);
    }
  },
  { rootMargin: '200px', threshold: 0.01 }
);

const mutationObserver = new MutationObserver(() => {
  removeAds();
  getPageImages().forEach((img) => {
    if (processedImages.has(img.src)) return;
    if (img.complete && img.naturalWidth > 0) intersectionObserver.observe(img);
    else img.addEventListener('load', () => intersectionObserver.observe(img), { once: true });
  });
});

function init() {
  console.log('[HitomiTranslator] 시작 (Tesseract OCR + 광고 차단)');
  injectStyles();
  createSettingsPanel();
  blockPopups();
  removeAds();
  mutationObserver.observe(document.body, { childList: true, subtree: true });
  getPageImages().forEach((img) => {
    if (img.complete && img.naturalWidth > 0) intersectionObserver.observe(img);
    else img.addEventListener('load', () => intersectionObserver.observe(img), { once: true });
  });

  // 페이지 이동 시 미리번역 트리거
  window.addEventListener('hashchange', () => {
    console.log(`[HitomiTranslator] 페이지 이동 → ${window.location.hash}, 미리번역 시작`);
    prefetchAhead();
  });

  // 초기 로드 시 미리번역 (약간 지연: 현재 페이지 OCR 먼저)
  setTimeout(prefetchAhead, 2000);
}

init();
