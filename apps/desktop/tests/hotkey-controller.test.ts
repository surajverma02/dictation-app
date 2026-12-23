import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HotkeyController } from '../src/main/hotkey-controller';

const RIGHT_CTRL = 3613;
const OTHER_KEY = 57;

describe('HotkeyController', () => {
  it('detects a single press and release and measures hold duration', () => {
    let mono = 1000;
    let wall = 1700000000000;
    const ctrl = new HotkeyController({
      hotkey: 'RightCtrl',
      targetKeycode: RIGHT_CTRL,
      nowMs: () => mono,
      wallNowMs: () => wall,
    });

    const press = ctrl.handleKeyDown(RIGHT_CTRL);
    assert.ok(press);
    assert.equal(press.type, 'pressed');
    assert.equal(ctrl.getStatus().state, 'holding');
    assert.equal(ctrl.getStatus().pressCount, 1);

    mono += 1450;
    wall += 1450;
    const release = ctrl.handleKeyUp(RIGHT_CTRL);
    assert.ok(release);
    assert.equal(release.type, 'released');
    assert.equal(release.durationMs, 1450);

    const status = ctrl.getStatus();
    assert.equal(status.state, 'idle');
    assert.equal(status.releaseCount, 1);
    assert.equal(status.lastDurationMs, 1450);
    assert.equal(status.events.length, 2);
    assert.equal(status.events[0].type, 'released');
    assert.equal(status.events[1].type, 'pressed');
  });

  it('ignores OS auto-repeat keydown events while held', () => {
    let mono = 500;
    const ctrl = new HotkeyController({
      hotkey: 'RightCtrl',
      targetKeycode: RIGHT_CTRL,
      nowMs: () => mono,
      wallNowMs: () => 1700000000000 + mono,
    });

    assert.ok(ctrl.handleKeyDown(RIGHT_CTRL));
    mono += 30;
    assert.equal(ctrl.handleKeyDown(RIGHT_CTRL), null);
    mono += 30;
    assert.equal(ctrl.handleKeyDown(RIGHT_CTRL), null);

    assert.equal(ctrl.getStatus().pressCount, 1);
    assert.equal(ctrl.getStatus().events.length, 1);

    mono += 240;
    const release = ctrl.handleKeyUp(RIGHT_CTRL);
    assert.equal(release?.durationMs, 300);
  });

  it('ignores unrelated keys and stray keyup events', () => {
    const ctrl = new HotkeyController({
      hotkey: 'RightCtrl',
      targetKeycode: RIGHT_CTRL,
    });

    assert.equal(ctrl.handleKeyDown(OTHER_KEY), null);
    assert.equal(ctrl.handleKeyUp(OTHER_KEY), null);
    assert.equal(ctrl.handleKeyUp(RIGHT_CTRL), null);

    const status = ctrl.getStatus();
    assert.equal(status.state, 'idle');
    assert.equal(status.pressCount, 0);
    assert.equal(status.releaseCount, 0);
    assert.equal(status.events.length, 0);
  });

  it('supports multiple consecutive holds and caps event history at 20', () => {
    let mono = 0;
    const ctrl = new HotkeyController({
      hotkey: 'RightCtrl',
      targetKeycode: RIGHT_CTRL,
      nowMs: () => mono,
      wallNowMs: () => mono,
    });

    for (let i = 0; i < 12; i += 1) {
      assert.ok(ctrl.handleKeyDown(RIGHT_CTRL));
      mono += 100 + i * 10;
      const rel = ctrl.handleKeyUp(RIGHT_CTRL);
      assert.equal(rel?.durationMs, 100 + i * 10);
      mono += 50;
    }

    const status = ctrl.getStatus();
    assert.equal(status.pressCount, 12);
    assert.equal(status.releaseCount, 12);
    assert.equal(status.events.length, 20);
  });

  it('records error state and clears holding flag when markError is called', () => {
    const ctrl = new HotkeyController({
      hotkey: 'RightCtrl',
      targetKeycode: RIGHT_CTRL,
    });

    assert.ok(ctrl.handleKeyDown(RIGHT_CTRL));
    ctrl.markError('Hook crashed');
    const status = ctrl.getStatus();
    assert.equal(status.state, 'error');
    assert.equal(status.errorMessage, 'Hook crashed');
    assert.equal(status.pressedAtMs, null);
  });
});
