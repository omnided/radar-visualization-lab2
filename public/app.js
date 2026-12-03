// Застосунок: підключення до WebSocket емулятора, малювання цілей на полярній діаграмі,
// керування параметрами радара через API /config.

import {
  MAX_RANGE_KM,
  RotationTracker,
  buildConfigUpdate,
  echoOpacity,
  echoesFromMessage,
  messagesPerSecond,
  polarToCanvas,
  powerToColor,
  pruneEchoes,
} from './radar.js';

const $ = (id) => document.getElementById(id);
const canvas = $('radar');
const ctx = canvas.getContext('2d');

const state = {
  ws: null,
  reconnectTimer: null,
  manualUrl: $('wsUrl').value,
  tracker: new RotationTracker(),
  echoes: [],            // { angle, distance, power, rotation, timestamp }
  scanAngle: null,
  lastEcho: null,
  messageTimes: [],      // часи отримання за останню секунду — для «повідомлень/с»
  config: null,
  fadeRotations: Number($('fadeRotations').value),
  colorByPower: $('colorByPower').checked,
};

// ---------------- WebSocket ----------------

function setStatus(kind, text) {
  $('statusDot').className = `dot dot--${kind}`;
  $('statusText').textContent = text;
}

function connect(url) {
  clearTimeout(state.reconnectTimer);
  if (state.ws) {
    state.ws.onclose = null; // старе з'єднання закриваємо без автоповтору
    state.ws.close();
  }
  setStatus('wait', `Підключення до ${url}…`);
  const ws = new WebSocket(url);
  state.ws = ws;

  ws.onopen = () => setStatus('on', `Підключено: ${url}`);

  ws.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return; // не JSON — пропускаємо
    }
    handleMessage(message);
  };

  ws.onerror = () => setStatus('off', 'Помилка з\'єднання');

  // Емулятор зупинили або він ще не запущений — пробуємо знову через 2 с
  ws.onclose = () => {
    setStatus('off', 'Немає з\'єднання. Повтор через 2 с…');
    state.reconnectTimer = setTimeout(() => connect(url), 2000);
  };
}

function handleMessage(message) {
  if (typeof message.scanAngle !== 'number') return;
  const now = performance.now();
  state.messageTimes.push(now);
  state.scanAngle = message.scanAngle;
  const rotation = state.tracker.update(message.scanAngle);
  const echoes = echoesFromMessage(message, rotation, Date.now());
  if (echoes.length) {
    state.echoes.push(...echoes);
    state.lastEcho = echoes[echoes.length - 1];
  }
}

// ---------------- Малювання ----------------

const view = { size: 0, cx: 0, cy: 0, radius: 0, pxPerKm: 0 };

function resize() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  view.size = Math.min(rect.width, rect.height);
  view.cx = rect.width / 2;
  view.cy = rect.height / 2;
  view.radius = view.size / 2 - 34; // місце для підписів кутів
  view.pxPerKm = view.radius / MAX_RANGE_KM;
}

function drawGrid() {
  const { cx, cy, radius, pxPerKm } = view;
  ctx.lineWidth = 1;
  ctx.font = '11px system-ui, sans-serif';

  // Кола дальності кожні 25 км; вісь охоплює всю зону (до 141 км) із запасом до 150 км
  for (let km = 25; km <= MAX_RANGE_KM; km += 25) {
    ctx.strokeStyle = km === MAX_RANGE_KM ? 'rgba(61,220,132,.45)' : 'rgba(61,220,132,.16)';
    ctx.beginPath();
    ctx.arc(cx, cy, km * pxPerKm, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(160,190,175,.7)';
    ctx.textAlign = 'left';
    ctx.fillText(`${km} км`, cx + 4, cy - km * pxPerKm + 12);
  }

  // Межа зони емуляції 200 × 200 км (квадрат ±100 км)
  ctx.strokeStyle = 'rgba(240,180,41,.25)';
  ctx.setLineDash([4, 6]);
  ctx.strokeRect(cx - 100 * pxPerKm, cy - 100 * pxPerKm, 200 * pxPerKm, 200 * pxPerKm);
  ctx.setLineDash([]);

  // Промені кожні 30°; 0° — угорі, кути зростають за годинниковою стрілкою
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let deg = 0; deg < 360; deg += 30) {
    const end = polarToCanvas(deg, MAX_RANGE_KM, cx, cy, pxPerKm);
    ctx.strokeStyle = 'rgba(61,220,132,.12)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    const label = polarToCanvas(deg, MAX_RANGE_KM + 16 / pxPerKm, cx, cy, pxPerKm);
    ctx.fillStyle = deg % 90 === 0 ? '#dbe7e1' : 'rgba(160,190,175,.8)';
    ctx.fillText(`${deg}°`, label.x, label.y);
  }
  ctx.textBaseline = 'alphabetic';
}

function drawSweep() {
  if (state.scanAngle === null) return;
  const { cx, cy, radius, pxPerKm } = view;
  // Слід променя: сектор 40° позаду поточного кута, що поступово згасає
  const steps = 20;
  for (let i = 0; i < steps; i++) {
    const a1 = state.scanAngle - (i + 1) * 2;
    const a2 = state.scanAngle - i * 2;
    // кут навігаційний → кут полотна: 0° угорі = −90° на полотні
    const toCanvas = (deg) => ((deg - 90) * Math.PI) / 180;
    ctx.fillStyle = `rgba(61,220,132,${0.16 * (1 - i / steps)})`;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, toCanvas(a1), toCanvas(a2));
    ctx.closePath();
    ctx.fill();
  }
  const tip = polarToCanvas(state.scanAngle, MAX_RANGE_KM, cx, cy, pxPerKm);
  ctx.strokeStyle = 'rgba(61,220,132,.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
}

function drawEchoes() {
  const current = state.tracker.position();
  state.echoes = pruneEchoes(state.echoes, current, state.fadeRotations);
  const { cx, cy, pxPerKm } = view;
  for (const echo of state.echoes) {
    const opacity = echoOpacity(echo, current, state.fadeRotations);
    const { x, y } = polarToCanvas(echo.angle, Math.min(echo.distance, MAX_RANGE_KM), cx, cy, pxPerKm);
    ctx.globalAlpha = opacity;
    ctx.fillStyle = state.colorByPower ? powerToColor(echo.power) : '#3ddc84';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = opacity > 0.9 ? 10 : 0; // свіжі точки світяться
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
}

function updateStats() {
  const now = performance.now();
  while (state.messageTimes.length && now - state.messageTimes[0] > 1000) state.messageTimes.shift();
  $('statRate').textContent = state.messageTimes.length;
  $('statAngle').textContent = state.scanAngle === null ? '—' : `${state.scanAngle.toFixed(1)}°`;
  $('statRotation').textContent = state.scanAngle === null ? '—' : state.tracker.rotation;
  $('statEchoes').textContent = state.echoes.length;
  const last = state.lastEcho;
  $('statLast').textContent = last ? `${last.angle.toFixed(0)}°, ${last.distance.toFixed(1)} км` : '—';
}

function frame() {
  const rect = canvas.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, rect.height);
  drawGrid();
  drawSweep();
  drawEchoes();
  updateStats();
  requestAnimationFrame(frame);
}

// ---------------- API параметрів ----------------

const form = $('configForm');

function showConfigMessage(text, kind) {
  const el = $('configMessage');
  el.textContent = text;
  el.className = `message message--${kind}`;
}

function fillForm(config) {
  for (const [key, value] of Object.entries(config)) {
    if (form.elements[key]) form.elements[key].value = value;
  }
  $('statExpected').textContent = messagesPerSecond(config).toFixed(1);
}

async function readError(response) {
  const text = await response.text();
  try {
    const body = JSON.parse(text);
    return body.error ?? body.message ?? JSON.stringify(body);
  } catch {
    return text || `HTTP ${response.status}`;
  }
}

async function loadConfig() {
  try {
    const response = await fetch('/api/config');
    if (!response.ok) throw new Error(await readError(response));
    state.config = await response.json();
    fillForm(state.config);
    return true;
  } catch (error) {
    showConfigMessage(`Не вдалося отримати параметри: ${error.message}`, 'error');
    return false;
  }
}

async function applyConfig(event) {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  const { changes, errors } = buildConfigUpdate(values, state.config);
  if (errors.length) {
    showConfigMessage(errors.join('\n'), 'error');
    return;
  }
  if (!Object.keys(changes).length) {
    showConfigMessage('Немає змін для надсилання', 'ok');
    return;
  }
  try {
    const response = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(changes),
    });
    if (!response.ok) {
      // 400 — невідомий параметр або недопустиме значення; параметри на сервері не змінились
      showConfigMessage(`Сервер відхилив зміни (${response.status}): ${await readError(response)}`, 'error');
      return;
    }
    // Після зміни кількості цілей емулятор розставляє їх заново — старі сліди вже не актуальні
    if ('numberOfTargets' in changes) state.echoes = [];
    await loadConfig();
    showConfigMessage(`Застосовано: ${Object.entries(changes).map(([k, v]) => `${k} = ${v}`).join(', ')}`, 'ok');
  } catch (error) {
    showConfigMessage(`Помилка запиту: ${error.message}`, 'error');
  }
}

// ---------------- Події інтерфейсу ----------------

$('wsForm').addEventListener('submit', (event) => {
  event.preventDefault();
  state.tracker.reset();
  state.echoes = [];
  connect($('wsUrl').value.trim());
});

form.addEventListener('submit', applyConfig);
$('reloadConfig').addEventListener('click', async () => {
  if (await loadConfig()) showConfigMessage('Параметри оновлено з сервера', 'ok');
});

$('fadeRotations').addEventListener('input', (event) => {
  state.fadeRotations = Number(event.target.value);
  $('fadeValue').textContent = state.fadeRotations;
});

$('colorByPower').addEventListener('change', (event) => {
  state.colorByPower = event.target.checked;
  $('powerLegend').hidden = !state.colorByPower;
});
$('powerLegend').hidden = !state.colorByPower;

$('clearEchoes').addEventListener('click', () => { state.echoes = []; });

window.addEventListener('resize', resize);
resize();
requestAnimationFrame(frame);
connect($('wsUrl').value.trim());
loadConfig();
