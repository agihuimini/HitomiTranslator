import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';

function App() {
  const [apiKey, setApiKey] = useState('');
  const [overlayEnabled, setOverlayEnabled] = useState(true);
  const [saved, setSaved] = useState(false);
  const [hasKey, setHasKey] = useState(false);

  useEffect(() => {
    chrome.runtime.sendMessage({ type: 'GET_API_KEY' }, (res) => {
      if (res?.hasKey) setHasKey(true);
    });
    chrome.storage.sync.get(['overlayEnabled'], (r) => {
      setOverlayEnabled(r.overlayEnabled ?? true);
    });
  }, []);

  function save() {
    const promises: Promise<void>[] = [];
    if (apiKey.trim()) {
      promises.push(
        new Promise((resolve) =>
          chrome.runtime.sendMessage({ type: 'SAVE_API_KEY', payload: { apiKey: apiKey.trim() } }, () => resolve())
        )
      );
    }
    promises.push(
      new Promise((resolve) => chrome.storage.sync.set({ overlayEnabled }, () => resolve()))
    );
    Promise.all(promises).then(() => {
      if (apiKey.trim()) setHasKey(true);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    });
  }

  function toggleOverlay(enabled: boolean) {
    setOverlayEnabled(enabled);
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id)
        chrome.tabs.sendMessage(tabs[0].id, { type: 'TOGGLE_OVERLAY', payload: { enabled } });
    });
  }

  return (
    <div style={{ padding: 16, minWidth: 300 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <div style={{ fontSize: 22 }}>🌸</div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15, color: '#e0aaff' }}>HitomiTranslator</div>
          <div style={{ fontSize: 11, color: '#888' }}>Gemini AI 번역</div>
        </div>
        <div style={{ marginLeft: 'auto' }}>
          <div
            onClick={() => toggleOverlay(!overlayEnabled)}
            style={{
              width: 44, height: 24, borderRadius: 12,
              background: overlayEnabled ? '#7c3aed' : '#444',
              position: 'relative', cursor: 'pointer', transition: 'background 0.2s',
            }}
          >
            <div style={{
              position: 'absolute', top: 3,
              left: overlayEnabled ? 23 : 3,
              width: 18, height: 18, borderRadius: '50%', background: '#fff',
              transition: 'left 0.2s',
            }} />
          </div>
        </div>
      </div>

      <div style={{ marginBottom: 12 }}>
        <label style={{ fontSize: 12, color: '#aaa', display: 'block', marginBottom: 4 }}>
          Gemini API 키{' '}
          {hasKey && <span style={{ color: '#6ee7b7' }}>✓ 설정됨</span>}
        </label>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={hasKey ? '새 키 입력 시 교체됩니다' : 'AIza...'}
          style={{
            width: '100%', padding: '7px 10px',
            background: '#12122a', border: '1px solid #333',
            borderRadius: 6, color: '#eee', fontSize: 12,
            outline: 'none', boxSizing: 'border-box',
          }}
        />
        <div style={{ fontSize: 10, color: '#555', marginTop: 3 }}>
          aistudio.google.com → Get API key (무료)
        </div>
      </div>

      <button
        onClick={save}
        style={{
          width: '100%', padding: '9px 0',
          background: saved ? '#059669' : '#7c3aed',
          color: '#fff', border: 'none', borderRadius: 8,
          fontSize: 13, fontWeight: 700, cursor: 'pointer',
          transition: 'background 0.2s',
        }}
      >
        {saved ? '저장됨 ✓' : '저장'}
      </button>

      <div style={{ marginTop: 12, padding: 10, background: '#12122a', borderRadius: 8 }}>
        <div style={{ fontSize: 11, color: '#666', lineHeight: 1.8 }}>
          <div>• 뷰어 페이지에서 자동 번역</div>
          <div>• 번역 텍스트 클릭 → 원문 보기</div>
          <div>• 다음 4장 미리 번역</div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
