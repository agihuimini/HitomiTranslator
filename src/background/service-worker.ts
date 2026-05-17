chrome.alarms.create('keepAlive', { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener(() => {});

let offscreenReady = false;

async function ensureOffscreen() {
  const offscreen = (chrome as any).offscreen;
  if (!offscreen) throw new Error('chrome.offscreen API 없음 (Chrome 116+ 필요)');
  try {
    await offscreen.createDocument({
      url: 'public/offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Tesseract.js OCR',
    });
    await new Promise(r => setTimeout(r, 500));
    offscreenReady = true;
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    if (!msg.includes('single') && !msg.includes('exists')) throw e;
    offscreenReady = true;
  }
}

// 서비스 워커 시작 시 offscreen + Tesseract 워커를 미리 예열
(async () => {
  try {
    await ensureOffscreen();
    chrome.runtime.sendMessage({ type: 'WARMUP', target: 'offscreen' }, () => {
      void chrome.runtime.lastError; // suppress "no listener" error if already warmed up
    });
  } catch { /* 무시 */ }
})();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'OCR_IMAGE') {
    (async () => {
      try {
        await ensureOffscreen();

        const result = await new Promise((resolve, reject) => {
          // 300초 타임아웃 — 첫 실행 시 jpn 언어 데이터 다운로드(~7MB) + WASM 초기화 시간 포함
          const timer = setTimeout(() => reject(new Error('OCR 타임아웃 (300초) — 첫 실행 시 언어 데이터 다운로드가 필요합니다')), 300000);
          chrome.runtime.sendMessage(
            { ...message, target: 'offscreen' },
            (response) => {
              clearTimeout(timer);
              const err = chrome.runtime.lastError;
              if (err) reject(new Error(err.message ?? String(err)));
              else if (response === undefined) reject(new Error('offscreen 응답 없음'));
              else resolve(response);
            }
          );
        });
        sendResponse(result);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('[SW] OCR 오류:', msg);
        sendResponse({ success: false, error: msg });
      }
    })();
    return true;
  }

  if (message.type === 'SAVE_API_KEY') {
    chrome.storage.sync.set({ geminiApiKey: message.payload.apiKey })
      .then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.type === 'GET_API_KEY') {
    chrome.storage.sync.get('geminiApiKey')
      .then(r => sendResponse({ success: true, hasKey: !!r.geminiApiKey }));
    return true;
  }
});
