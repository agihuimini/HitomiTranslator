# HitomiTranslator 개발 진행상황

## 현재 상태
- Chrome 확장 프로그램 로드 완료
- Gemini 1.5 Flash API 연동 완료
- 이미지 읽기(Canvas) 성공
- **마지막 에러**: `gemini-1.5-flash` v1 API 404 → 미해결

---

## 아키텍처

### 구성
- **Content Script** (`src/content/index.ts`): hitomi.la 페이지에서 이미지 감지 → Canvas로 base64 추출 → Background에 전송
- **Background Service Worker** (`src/background/service-worker.ts`): Gemini API 호출(OCR+번역 동시) → 결과 캐시 → Content에 반환
- **Popup** (`src/popup/App.tsx`): Gemini API 키 입력/저장, 오버레이 토글

### 데이터 흐름
```
hitomi.la 이미지 로드
  → IntersectionObserver 감지
  → Canvas로 이미지 base64 추출 (CORS 우회)
  → chrome.runtime.sendMessage → Background SW
  → Gemini 1.5 Flash API (OCR + 한국어 번역 동시)
  → JSON 블록 배열 반환 [{original, translated, x, y, w, h}]
  → 이미지 위 absolute div 오버레이 렌더링
  → 클릭 시 원문 ↔ 번역 전환
```

---

## 해결된 문제들

| 문제 | 해결 방법 |
|------|----------|
| `Cannot use import statement outside a module` | Content script를 IIFE 포맷으로 별도 빌드 (`vite.content.config.ts`) |
| 팝업 `/popup.js` 절대경로 | `base: './'` Vite 설정 추가 |
| Tesseract OCR 0 블록 | `recognize()` 출력 옵션에 `{blocks:true}` 명시 필요 |
| Tesseract `GetJSONText` 오류 | tesseract.js-core v7 로컬 복사 (`public/tesseract/`) |
| 이미지 fetch CORS 차단 | fetch 대신 Canvas `drawImage` + `toDataURL` 방식으로 전환 |
| `gemini-2.0-flash` 429 | 모델을 `gemini-1.5-flash`로 교체 |

---

## 현재 미해결

### Gemini 모델 404
- `gemini-2.0-flash` → 429 (무료 한도 초과, limit:0)
- `gemini-1.5-flash` v1beta → 404
- `gemini-1.5-flash` v1 → 404 (마지막 시도, 미확인)
- **다음 시도**: `gemini-1.5-flash-latest` 또는 `gemini-2.0-flash-lite` 사용

---

## 파일 구조
```
HitomiTranslator/
├── manifest.json                  # MV3, host_permissions 포함
├── popup.html                     # 팝업 HTML 엔트리
├── vite.config.ts                 # background + popup 빌드
├── vite.content.config.ts         # content script IIFE 빌드
├── src/
│   ├── background/service-worker.ts   # Gemini API, 캐시
│   ├── content/index.ts               # 이미지 감지, Canvas, 오버레이
│   └── popup/App.tsx                  # API 키 설정 UI
├── public/
│   ├── icons/                         # icon16/48/128.png
│   └── tesseract/                     # (구버전 잔재, 현재 미사용)
└── dist/                              # 빌드 결과물
```

## 빌드 명령
```bash
npm run build
# = vite build && vite build --config vite.content.config.ts
```

---

## API 정보
- **Gemini API 키**: chrome.storage.sync에 저장 (`geminiApiKey`)
- **무료 한도**: gemini-1.5-flash 기준 분당 15회, 일 1,500회
- **프롬프트**: 세로쓰기 처리 + 말풍선 단위 묶기 + 효과음 의역 지시 포함

---

## 다음 할 일
1. Gemini 모델명/API 버전 확정 (`gemini-1.5-flash-latest` 시도)
2. 번역 결과 오버레이 위치 정확도 개선 (bbox 퍼센트 좌표 → 픽셀)
3. 번역 중 로딩 스피너 UX 개선
4. GitHub 푸시
