import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RotationTracker,
  buildConfigUpdate,
  distanceKm,
  echoOpacity,
  echoesFromMessage,
  messagesPerSecond,
  polarToCanvas,
  powerLevel,
  pruneEchoes,
} from '../public/radar.js';

const near = (actual, expected, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} ≠ ${expected}`);

test('distanceKm: d = c·t/2', () => {
  near(distanceKm(0.0005), 74.948, 1e-3);          // приклад із завдання
  near(distanceKm(2 * 100 / 299_792.458), 100);      // ціль рівно на 100 км
  assert.equal(distanceKm(0), 0);
});

test('RotationTracker рахує оберти, коли кут перескакує через 0°', () => {
  const tracker = new RotationTracker();
  assert.equal(tracker.update(0), 0);
  near(tracker.update(180), 0.5);
  near(tracker.update(358), 358 / 360);
  near(tracker.update(0), 1);            // новий оберт
  near(tracker.update(90), 1.25);
  near(tracker.update(4), 2 + 4 / 360);  // ще один оберт, навіть якщо 0° пропущено
});

test('RotationTracker: одне вимірювання за оберт — кожне повідомлення новий оберт', () => {
  const tracker = new RotationTracker();
  tracker.update(0);
  assert.equal(tracker.update(0), 1);
  assert.equal(tracker.update(0), 2);
});

test('echoesFromMessage: точки з кутом, відстанню і міткою оберту', () => {
  const message = {
    scanAngle: 90,
    pulseDuration: 1,
    echoResponses: [{ time: 0.0005, power: 3.16 }, { time: 0.0008, power: 0.48 }],
  };
  const echoes = echoesFromMessage(message, 3.25, 1000);
  assert.equal(echoes.length, 2);
  assert.equal(echoes[0].angle, 90);
  near(echoes[1].distance, 119.917, 1e-3);
  assert.equal(echoes[0].rotation, 3.25);
  assert.equal(echoes[0].timestamp, 1000);
});

test('echoesFromMessage: порожній масив — це нормально', () => {
  assert.deepEqual(echoesFromMessage({ scanAngle: 10, echoResponses: [] }, 0), []);
  assert.deepEqual(echoesFromMessage({ scanAngle: 10 }, 0), []);
});

test('затухання: прозорість падає за fadeRotations обертів, потім точка зникає', () => {
  const echo = { rotation: 2 };
  assert.equal(echoOpacity(echo, 2, 4), 1);
  near(echoOpacity(echo, 3, 4), 0.75);
  near(echoOpacity(echo, 5, 4), 0.25);
  assert.equal(echoOpacity(echo, 7, 4), 0);

  const echoes = [{ rotation: 0 }, { rotation: 1.5 }, { rotation: 3 }];
  assert.deepEqual(pruneEchoes(echoes, 4, 3).map((e) => e.rotation), [1.5, 3]);
});

test('polarToCanvas: 0° — вгору, 90° — праворуч (за годинниковою стрілкою)', () => {
  const north = polarToCanvas(0, 10, 100, 100, 1);
  near(north.x, 100); near(north.y, 90);
  const east = polarToCanvas(90, 10, 100, 100, 1);
  near(east.x, 110); near(east.y, 100);
  const south = polarToCanvas(180, 10, 100, 100, 1);
  near(south.x, 100); near(south.y, 110);
  const west = polarToCanvas(270, 10, 100, 100, 1);
  near(west.x, 90); near(west.y, 100);
});

test('powerLevel: логарифмічна шкала від 0.1 до 10 000', () => {
  assert.equal(powerLevel(0.1), 0);
  near(powerLevel(1), 0.2);         // 100 км
  near(powerLevel(16), 0.4408, 1e-4); // 50 км
  assert.equal(powerLevel(10_000), 1);
  assert.equal(powerLevel(1e9), 1);
  assert.equal(powerLevel(0), 0);
});

test('buildConfigUpdate надсилає лише змінені й допустимі значення', () => {
  const current = { measurementsPerRotation: 180, rotationSpeed: 10, numberOfTargets: 5, targetSpeed: 3000 };
  const ok = buildConfigUpdate(
    { measurementsPerRotation: '360', rotationSpeed: '10', numberOfTargets: '5', targetSpeed: '6000' }, current);
  assert.deepEqual(ok.changes, { measurementsPerRotation: 360, targetSpeed: 6000 });
  assert.deepEqual(ok.errors, []);

  const bad = buildConfigUpdate(
    { measurementsPerRotation: '400', rotationSpeed: '0', numberOfTargets: '2.5', targetSpeed: 'abc' }, current);
  assert.equal(bad.errors.length, 4);
  assert.deepEqual(bad.changes, {});
});

test('messagesPerSecond: за замовчуванням 180 × 10 / 60 = 30', () => {
  assert.equal(messagesPerSecond({ measurementsPerRotation: 180, rotationSpeed: 10 }), 30);
});
