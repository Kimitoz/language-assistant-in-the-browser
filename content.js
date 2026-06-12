// =============================================
// JP Subtitle AI Helper - content script
// =============================================

let currentSubtitleText = '';
let lastSentSubtitle = '';

// -------- Создание UI --------
const btn = document.createElement('button');
btn.id = 'jp-ai-button';
btn.className = 'no-sub';
btn.textContent = '🤖';
btn.title = 'Объяснить текущую фразу';
document.body.appendChild(btn);

const panel = document.createElement('div');
panel.id = 'jp-ai-panel';
panel.innerHTML = `
  <div id="jp-ai-header">
    <span id="jp-ai-title">Разбор фразы</span>
    <span id="jp-ai-close">✕</span>
  </div>
  <div id="jp-ai-sentence">—</div>
  <div id="jp-ai-body">Нажмите 🤖 для разбора субтитра, или наведите курсор на текст в кадре и нажмите Ctrl+Alt+E для распознавания</div>
`;
document.body.appendChild(panel);

document.getElementById('jp-ai-close').addEventListener('click', () => {
  panel.classList.remove('show');
});

// -------- OCR по горячей клавише (Alt+E) --------
const OCR_SIZE = 200; // размер вырезаемой области вокруг курсора (px)
let mouseX = 0, mouseY = 0;

document.addEventListener('mousemove', (e) => {
  mouseX = e.clientX;
  mouseY = e.clientY;
});

document.addEventListener('keydown', async (e) => {
  console.log('[JP AI Helper] keydown:', e.key, e.code, 'ctrl:', e.ctrlKey, 'alt:', e.altKey);
  if (e.ctrlKey && e.altKey && (e.code === 'KeyE' || e.key.toLowerCase() === 'e')) {
    e.preventDefault();
    e.stopPropagation();
    console.log('[JP AI Helper] OCR triggered at', mouseX, mouseY);
    await runOCR(mouseX, mouseY);
  }
}, true); // capture phase — перехватываем раньше других слушателей

async function runOCR(x, y) {
  const video = document.querySelector('video');
  if (!video) {
    showPanelMessage('—', 'Видео не найдено на странице.');
    return;
  }

  // Координаты видео на экране
  const rect = video.getBoundingClientRect();

  // Проверяем, что курсор над видео
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
    showPanelMessage('—', 'Наведите курсор на область видео и нажмите Alt+E.');
    return;
  }

  // Масштаб: реальное разрешение видео vs отображаемый размер
  const scaleX = video.videoWidth / rect.width;
  const scaleY = video.videoHeight / rect.height;

  // Координаты курсора в системе координат видео
  const vx = (x - rect.left) * scaleX;
  const vy = (y - rect.top) * scaleY;

  // Размер вырезаемой области в реальных пикселях видео
  const cropW = OCR_SIZE * scaleX;
  const cropH = OCR_SIZE * scaleY;

  const sx = Math.max(0, vx - cropW / 2);
  const sy = Math.max(0, vy - cropH / 2);
  const sw = Math.min(cropW, video.videoWidth - sx);
  const sh = Math.min(cropH, video.videoHeight - sy);

  // Рисуем кадр на canvas и вырезаем область
  const tmpCanvas = document.createElement('canvas');
  tmpCanvas.width = sw;
  tmpCanvas.height = sh;
  const ctx = tmpCanvas.getContext('2d');

  try {
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
  } catch (err) {
    showPanelMessage('—', 'Не удалось получить кадр видео (возможно, защита DRM).');
    return;
  }

  const dataUrl = tmpCanvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1];

  showPanelMessage('🔍 OCR...', 'Распознаю текст в кадре...');
  panel.classList.add('show');
  document.getElementById('jp-ai-body').className = 'loading';

  try {
    const result = await getOCRExplanation(base64);
    document.getElementById('jp-ai-title').textContent = '🔍 Распознанный текст';
  document.getElementById('jp-ai-sentence').textContent = result.text || '—';
    document.getElementById('jp-ai-body').className = '';
    document.getElementById('jp-ai-body').textContent = result.explanation;
  } catch (err) {
    document.getElementById('jp-ai-body').className = '';
    document.getElementById('jp-ai-body').textContent = 'Ошибка: ' + err.message;
  }
}

function showPanelMessage(sentence, body) {
  document.getElementById('jp-ai-sentence').textContent = sentence;
  document.getElementById('jp-ai-body').className = '';
  document.getElementById('jp-ai-body').textContent = body;
  panel.classList.add('show');
}

async function getOCRExplanation(base64Image) {
  const { apiKey } = await chrome.storage.sync.get('apiKey');
  if (!apiKey) throw new Error('API-ключ не задан');

  const prompt = `На картинке может быть японский текст (надпись на экране, вывеска, текст в кадре видео).

1. Если японский текст есть — распознай его точно.
2. Дай перевод на русский.
3. Кратко прокомментируй грамматику или интересные моменты, если применимо.
4. Если японского текста нет — напиши "Текст не найден".

Формат ответа:
ТЕКСТ: <распознанный текст>
ПЕРЕВОД: <перевод>
КОММЕНТАРИЙ: <разбор/комментарий>`;

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${base64Image}` } }
        ]
      }],
      max_tokens: 600
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || `HTTP ${response.status}`);
  }

  const data = await response.json();
  const raw = data.choices?.[0]?.message?.content || '';

  // Парсим простой формат ТЕКСТ:/ПЕРЕВОД:/КОММЕНТАРИЙ:
  const textMatch = raw.match(/ТЕКСТ:\s*(.+?)(?=\nПЕРЕВОД:|\n*$)/s);
  const restMatch = raw.match(/ПЕРЕВОД:[\s\S]*/);

  return {
    text: textMatch ? textMatch[1].trim() : '(не распознано)',
    explanation: restMatch ? restMatch[0].trim() : raw.trim()
  };
}

// -------- Слежение за субтитрами YouTube / asbplayer --------
function getSubtitleText() {
  // 1. Встроенные субтитры YouTube
  const ytSegments = document.querySelectorAll('.ytp-caption-segment');
  if (ytSegments.length) {
    const text = Array.from(ytSegments).map(s => s.textContent.trim()).join(' ').trim();
    if (text) return text;
  }

  // 2. asbplayer — оверлей субтитров над видео (class начинается с asbplayer-subtitles-container)
  const asbContainers = document.querySelectorAll('[class*="asbplayer-subtitles-container"]');
  for (const container of asbContainers) {
    const text = container.textContent.trim();
    if (text) return text;
  }

  return '';
}

function observeSubtitles() {
  const observer = new MutationObserver(() => {
    const text = getSubtitleText();
    if (text && text !== currentSubtitleText) {
      currentSubtitleText = text;
      btn.classList.remove('no-sub');
    } else if (!text) {
      currentSubtitleText = '';
      btn.classList.add('no-sub');
    }
  });

  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

// Запускаем наблюдатель когда плеер появится
const initObserver = setInterval(() => {
  if (document.querySelector('.html5-video-player')) {
    observeSubtitles();
    clearInterval(initObserver);
  }
}, 1000);

// -------- Клик по кнопке --------
btn.addEventListener('click', async () => {
  if (!currentSubtitleText) {
    panel.classList.add('show');
    document.getElementById('jp-ai-title').textContent = 'Разбор фразы';
    document.getElementById('jp-ai-sentence').textContent = '—';
    document.getElementById('jp-ai-body').textContent = 'Сейчас нет видимого субтитра. Подождите, когда появится текст.';
    return;
  }

  const sentence = currentSubtitleText;
  document.getElementById('jp-ai-title').textContent = 'Разбор фразы';
  document.getElementById('jp-ai-sentence').textContent = sentence;
  const body = document.getElementById('jp-ai-body');
  body.className = 'loading';
  body.textContent = 'Анализирую...';
  panel.classList.add('show');

  try {
    const explanation = await getExplanation(sentence);
    body.className = '';
    body.textContent = explanation;
  } catch (e) {
    body.className = '';
    body.textContent = 'Ошибка: ' + e.message + '\n\nПроверьте API-ключ в настройках расширения (иконка в панели браузера).';
  }
});

// -------- Запрос к Groq API (бесплатный, без региональных ограничений) --------
async function getExplanation(sentence) {
  const { apiKey } = await chrome.storage.sync.get('apiKey');

  if (!apiKey) {
    throw new Error('API-ключ не задан');
  }

  const prompt = `Ты помогаешь изучающему японский язык понять предложение из субтитров видео.

Предложение: "${sentence}"

Дай краткий разбор на русском языке:
1. Перевод предложения
2. Разбор ключевой грамматики (почему используется именно эта форма/частица/конструкция)
3. Если есть идиомы, разговорные сокращения или нюансы — объясни их

Будь кратким и по делу, без лишних вступлений.`;

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 700
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || `HTTP ${response.status}`);
  }

  const data = await response.json();
  const text = data.choices?.[0]?.message?.content;
  return text || 'Нет ответа';
}
