/* eslint-env jest */
import { EventEmitter } from 'events';
import {
  GamepadService,
  applyDeadzone,
  checkSoftLimits,
  detectInputForCapture,
} from '../GamepadService';

const createFakeController = (overrides = {}) => ({
  type: 'Grbl',
  workflow: { state: 'idle' },
  state: {
    status: { activeState: 'Idle', mpos: { x: 10, y: 10, z: 0 } },
    parserstate: { modal: { units: 'G21' } },
  },
  settings: {
    settings: { $20: 1, $23: 3, $130: 100, $131: 100, $132: 50 },
  },
  isClose: () => false,
  write: jest.fn(),
  writeln: jest.fn(),
  command: jest.fn(),
  ...overrides,
});

const createService = (controller = null) => {
  const saved = {};
  const configStore = {
    get: (k) => saved[k],
    set: (k, v) => {
      saved[k] = v;
    },
  };
  const appStore = {
    get: (k) => (k === 'controllers' && controller ? { '/dev/ttyUSB0': controller } : {}),
  };
  const joystick = new EventEmitter();
  joystick.activeDevicePath = '/dev/input/js0';
  joystick.activeDeviceName = 'Test Pad';
  joystick.isSupported = () => true;
  joystick.listDevices = () => [{ path: '/dev/input/js0', index: 0, name: 'Test Pad' }];
  joystick.open = jest.fn(() => ({ path: '/dev/input/js0', name: 'Test Pad' }));
  joystick.close = jest.fn();
  joystick.getSnapshot = () => ({ connected: true, axes: [0, 0, 0, 0], buttons: [] });

  const bluetooth = {
    getStatus: jest.fn(() => Promise.resolve({ supported: true, available: true, powered: true, scanning: false, alias: 'v1pi', message: '' })),
    listDevices: jest.fn(() => Promise.resolve([])),
  };

  const service = new GamepadService({ configStore, appStore, joystick, bluetooth });
  return { service, joystick, saved, controller };
};

describe('GamepadService', () => {
  test('applies deadzone, detects capture inputs, and checks Grbl soft limits', () => {
    expect(applyDeadzone(0.15, 0.2)).toBe(0);
    expect(applyDeadzone(1, 0.2)).toBe(1);
    expect(applyDeadzone(-0.6, 0.2)).toBe(-0.5);

    expect(detectInputForCapture(
      { buttons: [{ pressed: false }], axes: [0] },
      { buttons: [{ pressed: true }], axes: [0] }
    )).toEqual({ type: 'button', index: 0 });

    expect(checkSoftLimits({
      deltas: { X: -20 },
      units: 'mm',
      settings: { $20: 1, $23: 3, $130: 100, $131: 100, $132: 50 },
      mpos: { x: 10, y: 10, z: 0 },
      softLimitGuard: true,
    }).blocked).toBe(true);
  });

  test('dispatches Grbl jog only when armed with deadman held and cancels on release', () => {
    const controller = createFakeController();
    const { service } = createService(controller);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));

    service.handleInputSnapshot({ connected: true, axes: [0, 0, 0, 0], buttons });
    service.setMode('live');

    // Without deadman (button 4), no jog emitted
    service.handleInputSnapshot({ connected: true, axes: [1, 0, 0, 0], buttons });
    service.processJogTick();
    expect(controller.writeln).not.toHaveBeenCalled();

    // Hold deadman (button 4) and push X stick
    const withDeadman = buttons.map((b, i) => ({ pressed: i === 4, value: i === 4 ? 1 : 0 }));
    service.handleInputSnapshot({ connected: true, axes: [1, 0, 0, 0], buttons: withDeadman });
    service.processJogTick();
    expect(controller.writeln).toHaveBeenCalledWith(expect.stringMatching(/^\$J=G91 G21 X/));

    // Releasing deadman immediately cancels active jog with 0x85
    service.handleInputSnapshot({ connected: true, axes: [1, 0, 0, 0], buttons });
    expect(controller.write).toHaveBeenCalledWith('\x85');
  });

  test('blocks live arming when sticks are off-center or workflow is running', () => {
    const runningCtrl = createFakeController({ workflow: { state: 'running' } });
    const { service } = createService(runningCtrl);

    service.handleInputSnapshot({ connected: true, axes: [0.9, 0, 0, 0], buttons: [] });
    expect(() => service.setMode('live')).toThrow(/Center analog sticks/i);

    service.handleInputSnapshot({ connected: true, axes: [0, 0, 0, 0], buttons: [] });
    expect(() => service.setMode('live')).toThrow(/Workflow is running/i);
  });

  test('test mode simulates commands without writing to controller', () => {
    const controller = createFakeController();
    const { service } = createService(controller);
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));

    service.setMode('test');
    const pressedXPlus = buttons.map((b, i) => ({ pressed: i === 15, value: i === 15 ? 1 : 0 }));
    service.handleInputSnapshot({ connected: true, axes: [0, 0, 0, 0], buttons: pressedXPlus });
    expect(controller.writeln).not.toHaveBeenCalled();
    expect(controller.command).not.toHaveBeenCalled();
    expect(service.getState().dryRunLog.length).toBe(1);
  });

  test('e-stop resets controller and disarms even without deadman', () => {
    const controller = createFakeController();
    const { service } = createService(controller);
    service.handleInputSnapshot({ connected: true, axes: [0, 0, 0, 0], buttons: [] });
    service.setMode('live');
    service.triggerEstop('UI');
    expect(controller.command).toHaveBeenCalledWith('reset');
    expect(service.getState().mode).toBe('disarmed');
  });

  test('capture mode disarms and blocks movement while saving mapping', () => {
    const controller = createFakeController();
    const { service, saved } = createService(controller);
    service.handleInputSnapshot({ connected: true, axes: [0, 0, 0, 0], buttons: [] });
    service.setMode('live');
    service.startCapture('zeroXY');
    expect(service.getState().mode).toBe('disarmed');

    service.handleInputSnapshot({
      connected: true,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 10 }, (_, i) => ({ pressed: i === 8, value: i === 8 ? 1 : 0 })),
    });
    expect(service.getState().captureActionId).toBeNull();
    expect(saved.gamepad.mappings.zeroXY).toEqual({ type: 'button', index: 8 });
  });
});
