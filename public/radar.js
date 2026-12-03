// Чиста логіка обробки вимірювань радара — без DOM і мережі, тому її перевіряють unit-тести.

/** Швидкість світла, км/с. */
export const SPEED_OF_LIGHT_KM_S = 299_792.458;

/** Максимальна дальність осі, км: зона 200 × 200 км, до кута ≈ 141 км, з запасом. */
export const MAX_RANGE_KM = 150;

/**
 * Відстань до цілі за часом проходження сигналу: d = c · t / 2.
 * Ділимо на 2, бо імпульс проходить шлях до цілі і назад.
 * @param {number} timeSeconds час «туди й назад», с
 * @returns {number} відстань, км
 */
export function distanceKm(timeSeconds) {
  return (SPEED_OF_LIGHT_KM_S * timeSeconds) / 2;
}

/**
 * Лічильник обертів антени. scanAngle зростає від 0 до 360; коли він «перескакує» назад
 * (наприклад, 358° → 0°), почався новий оберт.
 * position() повертає дробовий номер оберту: 3.25 — четвертий оберт, кут 90°.
 */
export class RotationTracker {
  constructor() {
    this.rotation = 0;
    this.lastAngle = null;
  }

  /** Враховує новий кут сканування і повертає поточну позицію в обертах. */
  update(scanAngle) {
    // <= а не <: при measurementsPerRotation = 1 кут щоразу однаковий, і кожне вимірювання — новий оберт
    if (this.lastAngle !== null && scanAngle <= this.lastAngle) this.rotation += 1;
    this.lastAngle = scanAngle;
    return this.position();
  }

  position() {
    return this.rotation + (this.lastAngle ?? 0) / 360;
  }

  reset() {
    this.rotation = 0;
    this.lastAngle = null;
  }
}

/**
 * Перетворює одне повідомлення емулятора на відлуння (точки) з міткою часу і номером оберту.
 * @param {{scanAngle:number, echoResponses?:{time:number, power:number}[]}} message
 * @param {number} rotation позиція в обертах (RotationTracker.position())
 * @param {number} timestamp час отримання, мс
 */
export function echoesFromMessage(message, rotation, timestamp = Date.now()) {
  const responses = Array.isArray(message.echoResponses) ? message.echoResponses : [];
  return responses.map((echo) => ({
    angle: message.scanAngle,
    distance: distanceKm(echo.time),
    power: echo.power,
    rotation,
    timestamp,
  }));
}

/**
 * Прозорість відлуння: 1 щойно після виявлення, лінійно зменшується до 0 за fadeRotations обертів.
 */
export function echoOpacity(echo, currentRotation, fadeRotations) {
  const age = currentRotation - echo.rotation;
  return Math.max(0, Math.min(1, 1 - age / fadeRotations));
}

/** Залишає лише відлуння, які ще видно (вік менший за fadeRotations обертів). */
export function pruneEchoes(echoes, currentRotation, fadeRotations) {
  return echoes.filter((echo) => currentRotation - echo.rotation < fadeRotations);
}

/**
 * Координати точки на полотні. Кут — навігаційний азимут: 0° — північ (вгору),
 * зростає за годинниковою стрілкою, тому x = sin, y = −cos (вісь y полотна напрямлена вниз).
 */
export function polarToCanvas(angleDeg, distance, cx, cy, pixelsPerKm) {
  const rad = (angleDeg * Math.PI) / 180;
  const r = distance * pixelsPerKm;
  return { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) };
}

/**
 * Колір за потужністю відлуння. Потужність змінюється на кілька порядків
 * (0.25 на 141 км … 10 000 на 10 км), тому беремо логарифм: log10 від −1 до 4
 * відображається на відтінок від синього (слабкий) до червоного (сильний).
 */
export function powerToColor(power) {
  const level = powerLevel(power);
  const hue = 220 - level * 220; // 220° — синій, 0° — червоний
  return `hsl(${hue.toFixed(0)}, 95%, 55%)`;
}

/** Нормований рівень потужності 0…1 за логарифмічною шкалою. */
export function powerLevel(power) {
  const log = Math.log10(Math.max(power, 1e-6));
  return Math.max(0, Math.min(1, (log - MIN_LOG_POWER) / (MAX_LOG_POWER - MIN_LOG_POWER)));
}

export const MIN_LOG_POWER = -1; // 0.1
export const MAX_LOG_POWER = 4;  // 10 000

/** Параметри емулятора: межі з документації (для перевірки форми до надсилання). */
export const CONFIG_LIMITS = {
  measurementsPerRotation: { min: 1, max: 360, integer: true },
  rotationSpeed: { min: 0.1, max: 60, integer: false },
  numberOfTargets: { min: 1, max: 50, integer: true },
  targetSpeed: { min: 0, max: 20000, integer: false },
};

/**
 * Перевіряє значення з форми і повертає лише змінені поля (API приймає часткові оновлення).
 * @returns {{changes: object, errors: string[]}}
 */
export function buildConfigUpdate(formValues, currentConfig) {
  const changes = {};
  const errors = [];
  for (const [field, limits] of Object.entries(CONFIG_LIMITS)) {
    const raw = formValues[field];
    if (raw === undefined || raw === '') continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      errors.push(`${field}: не число`);
      continue;
    }
    if (limits.integer && !Number.isInteger(value)) {
      errors.push(`${field}: має бути цілим`);
      continue;
    }
    if (value < limits.min || value > limits.max) {
      errors.push(`${field}: допустимо від ${limits.min} до ${limits.max}`);
      continue;
    }
    if (!currentConfig || currentConfig[field] !== value) changes[field] = value;
  }
  return { changes, errors };
}

/** Очікувана кількість повідомлень за секунду: measurementsPerRotation × rotationSpeed / 60. */
export function messagesPerSecond(config) {
  return (config.measurementsPerRotation * config.rotationSpeed) / 60;
}
