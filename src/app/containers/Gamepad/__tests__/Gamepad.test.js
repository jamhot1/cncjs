/* eslint-env jest */
import fs from 'fs';
import path from 'path';
import React from 'react';
import ReactShallowRenderer from 'react-dom/lib/ReactShallowRenderer';
import api from 'app/api';
import Gamepad from '../Gamepad';

jest.mock('app/lib/i18n', () => ({
  _: (text) => text,
}));

jest.mock('app/components/Buttons', () => ({
  Button: 'Button',
  ButtonGroup: 'ButtonGroup',
}));

jest.mock('app/api', () => ({
  gamepad: {
    getStatus: jest.fn(),
    scanBluetooth: jest.fn(),
    connectBluetooth: jest.fn(),
    disconnectBluetooth: jest.fn(),
    removeBluetooth: jest.fn(),
    openDevice: jest.fn(),
    closeDevice: jest.fn(),
    setMode: jest.fn(),
    setStepPreset: jest.fn(),
    updateConfig: jest.fn(),
    startCapture: jest.fn(),
    cancelCapture: jest.fn(),
    resetMappings: jest.fn(),
    triggerEstop: jest.fn(),
  },
}));

jest.mock('../index.styl', () => ({
  gamepadPage: 'gamepad-page',
  header: 'header',
  titleGroup: 'title-group',
  title: 'title',
  statusPills: 'status-pills',
  pill: 'pill',
  pillOk: 'pill-ok',
  pillWarn: 'pill-warn',
  pillDanger: 'pill-danger',
  controlBar: 'control-bar',
  alert: 'alert',
  alertSuccess: 'alert-success',
  alertWarning: 'alert-warning',
  alertDanger: 'alert-danger',
  gridTwo: 'grid-two',
  card: 'card',
  cardHeader: 'card-header',
  cardTitle: 'card-title',
  deviceList: 'device-list',
  deviceRow: 'device-row',
  deviceInfo: 'device-info',
  deviceName: 'device-name',
  deviceMeta: 'device-meta',
  deviceActions: 'device-actions',
  muted: 'muted',
  axisList: 'axis-list',
  axisRow: 'axis-row',
  axisLabel: 'axis-label',
  axisTrack: 'axis-track',
  axisCenter: 'axis-center',
  axisFill: 'axis-fill',
  axisVal: 'axis-val',
  buttonGrid: 'button-grid',
  btnChip: 'btn-chip',
  btnChipActive: 'btn-chip-active',
  dryLog: 'dry-log',
  mappingTable: 'mapping-table',
  formGrid: 'form-grid',
  field: 'field',
  fieldInput: 'field-input',
  checkboxList: 'checkbox-list',
  checkboxLabel: 'checkbox-label',
}));

const createMockStatus = (overrides = {}) => ({
  bluetooth: {
    supported: true,
    available: true,
    powered: true,
    scanning: false,
    alias: 'v1pi',
    message: '',
  },
  bluetoothDevices: [],
  hostDevices: [],
  controller: {
    connected: false,
    port: '',
    type: '',
    workflowState: 'idle',
    activeState: '',
    units: 'mm',
  },
  state: {
    mode: 'disarmed',
    selectedDevice: '',
    activeDevicePath: '',
    activeDeviceName: '',
    stepPresetIndex: 0,
    mappings: {},
    safety: {
      requireDeadman: true,
      requireNeutralOnArm: true,
      deadzone: 0.2,
      maxXYFeedrate: 1500,
      maxZFeedrate: 300,
      maxStepMetric: 10,
      maxStepImperial: 0.5,
      softLimitGuard: true,
      watchdogTimeoutMs: 1000,
    },
    gamepad: null,
    deadmanHeld: false,
    captureActionId: null,
    sticksNeutral: true,
    activeAxes: [],
    dryRunLog: [],
    alert: null,
  },
  ...overrides,
});

const flushPromises = () => new Promise((resolve) => {
  setImmediate(resolve);
});

const findAll = (node, predicate, results = []) => {
  if (!node || typeof node === 'boolean') {
    return results;
  }
  if (Array.isArray(node)) {
    node.forEach((child) => findAll(child, predicate, results));
    return results;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) {
      results.push(node);
    }
    findAll(node.props.children, predicate, results);
  }
  return results;
};

const getText = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(getText).join('');
  }
  if (React.isValidElement(node)) {
    return getText(node.props.children);
  }
  return '';
};

const renderInstance = (stateOverrides = {}) => {
  const instance = new Gamepad({});
  instance.mounted = true;
  instance.setState = (updater, cb) => {
    const patch = typeof updater === 'function' ? updater(instance.state) : updater;
    instance.state = { ...instance.state, ...patch };
    if (cb) {
      cb();
    }
  };
  if (Object.keys(stateOverrides).length > 0) {
    instance.state = { ...instance.state, ...stateOverrides };
  }
  const output = instance.render();
  return { instance, output };
};

const shallowRender = () => {
  const renderer = ReactShallowRenderer.createRenderer();
  renderer.render(<Gamepad />);
  return renderer.getRenderOutput();
};

describe('Gamepad container', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.gamepad.getStatus.mockResolvedValue({ body: createMockStatus() });
    api.gamepad.scanBluetooth.mockResolvedValue({ body: { devices: [] } });
    api.gamepad.connectBluetooth.mockResolvedValue({ body: {} });
    api.gamepad.disconnectBluetooth.mockResolvedValue({ body: {} });
    api.gamepad.removeBluetooth.mockResolvedValue({ body: {} });
    api.gamepad.openDevice.mockResolvedValue({ body: {} });
    api.gamepad.closeDevice.mockResolvedValue({ body: {} });
    api.gamepad.setMode.mockResolvedValue({ body: {} });
    api.gamepad.setStepPreset.mockResolvedValue({ body: {} });
    api.gamepad.updateConfig.mockResolvedValue({ body: {} });
    api.gamepad.startCapture.mockResolvedValue({ body: {} });
    api.gamepad.cancelCapture.mockResolvedValue({ body: {} });
    api.gamepad.resetMappings.mockResolvedValue({ body: {} });
    api.gamepad.triggerEstop.mockResolvedValue({ body: {} });
  });

  test('CSS layout regression: .gamepad-page does not use position: absolute', () => {
    const stylPath = path.resolve(__dirname, '..', 'index.styl');
    const content = fs.readFileSync(stylPath, 'utf8');
    const match = content.match(/\.gamepad-page\s*\{([^}]*)\}/);

    expect(match).not.toBeNull();
    expect(match[1]).not.toMatch(/position\s*:\s*absolute/);
    expect(match[1]).toMatch(/min-height\s*:/);
  });

  test('shallow renders title, default status pills, mode/step/E-Stop controls, and both grid rows', () => {
    const output = shallowRender();
    const text = getText(output);

    expect(output.props.className).toBe('gamepad-page');
    expect(text).toContain('Bluetooth Controller & Gamepad');
    expect(text).toContain('No CNC controller connected');
    expect(text).toContain('No joystick active');
    expect(text).toContain('DISARMED');
    expect(text).toContain('Deadman: Released');
    expect(text).toContain('Disarm');
    expect(text).toContain('Test Mode');
    expect(text).toContain('Arm Live');
    expect(text).toContain('0.1 mm');
    expect(text).toContain('1 mm');
    expect(text).toContain('10 mm');
    expect(text).toContain('E-Stop');

    const grids = findAll(output, (el) => el.props.className === 'grid-two');
    expect(grids).toHaveLength(2);

    const cards = findAll(output, (el) => el.props.className === 'card');
    expect(cards).toHaveLength(4);
  });

  test('renders connected CNC status, active joystick, LIVE ARMED, held deadman, and inch presets', () => {
    const status = createMockStatus({
      controller: {
        connected: true,
        port: '/dev/ttyUSB0',
        type: 'Grbl',
        workflowState: 'idle',
        activeState: 'Idle',
        units: 'in',
      },
    });
    const { output } = renderInstance({
      controller: status.controller,
      gamepadState: {
        ...status.state,
        mode: 'live',
        activeDevicePath: '/dev/input/js0',
        deadmanHeld: true,
        stepPresetIndex: 1,
      },
    });
    const text = getText(output);

    expect(text).toContain('Grbl · /dev/ttyUSB0 (Idle)');
    expect(text).toContain('/dev/input/js0');
    expect(text).toContain('LIVE ARMED');
    expect(text).toContain('Deadman: HELD');
    expect(text).toContain('0.005 in');
    expect(text).toContain('0.05 in');
    expect(text).toContain('0.5 in');
  });

  test('renders TEST DRY-RUN status pill and alerts/error banners', () => {
    const status = createMockStatus();
    const { output } = renderInstance({
      error: 'Adapter reset required',
      gamepadState: {
        ...status.state,
        mode: 'test',
        alert: { level: 'warning', message: 'Soft limit reached' },
      },
    });
    const text = getText(output);

    expect(text).toContain('TEST DRY-RUN');
    expect(text).toContain('Adapter reset required');
    expect(text).toContain('Soft limit reached');
  });

  test('renders Bluetooth adapter available/unavailable states, devices, and Linux joystick devices', async () => {
    const base = createMockStatus();
    const unavailable = renderInstance({
      bluetooth: {
        ...base.bluetooth,
        available: false,
        message: 'bluetoothctl not found',
      },
    });
    expect(getText(unavailable.output)).toContain('bluetoothctl not found');

    const populated = renderInstance({
      bluetooth: base.bluetooth,
      bluetoothDevices: [
        { mac: 'AA:BB:CC:DD:EE:01', name: 'Xbox Pad', connected: false, paired: true, trusted: true },
        { mac: 'AA:BB:CC:DD:EE:02', name: '8BitDo', connected: true, paired: true, trusted: true },
      ],
      hostDevices: [
        { path: '/dev/input/js0', name: '8BitDo Controller' },
        { path: '/dev/input/js1', name: 'USB Pendant' },
      ],
      gamepadState: {
        ...base.state,
        activeDevicePath: '/dev/input/js0',
      },
    });
    const text = getText(populated.output);
    expect(text).toContain('Adapter: v1pi · Powered On');
    expect(text).toContain('Xbox Pad');
    expect(text).toContain('AA:BB:CC:DD:EE:01');
    expect(text).toContain('Pair & Connect');
    expect(text).toContain('8BitDo');
    expect(text).toContain('/dev/input/js0');
    expect(text).toContain('/dev/input/js1');

    const buttons = findAll(populated.output, (el) => el.type === 'Button');
    const pairBtn = buttons.find((b) => getText(b) === 'Pair & Connect');
    pairBtn.props.onClick();
    await flushPromises();
    expect(api.gamepad.connectBluetooth).toHaveBeenCalledWith('AA:BB:CC:DD:EE:01');

    const connectButtons = buttons.filter((b) => getText(b) === 'Connect');
    expect(connectButtons).toHaveLength(1);
    connectButtons[0].props.onClick();
    await flushPromises();
    expect(api.gamepad.openDevice).toHaveBeenCalledWith('/dev/input/js1');

    const disconnectButtons = buttons.filter((b) => getText(b) === 'Disconnect');
    expect(disconnectButtons).toHaveLength(2);
    disconnectButtons[0].props.onClick();
    await flushPromises();
    expect(api.gamepad.disconnectBluetooth).toHaveBeenCalledWith('AA:BB:CC:DD:EE:02');
  });

  test('renders live monitor axes, pressed buttons, and dry-run log entries', () => {
    const base = createMockStatus();
    const { output } = renderInstance({
      gamepadState: {
        ...base.state,
        sticksNeutral: false,
        activeAxes: [0],
        gamepad: {
          axes: [-0.5, 0.25],
          buttons: [{ pressed: false }, { pressed: true }],
        },
        dryRunLog: [
          { timestamp: 1700000000000, action: 'jogXPlus', command: '$J=G91 G21 X1 F1500' },
        ],
      },
    });
    const text = getText(output);

    expect(text).toContain('Active Axes: 0');
    expect(text).toContain('A0');
    expect(text).toContain('-0.50');
    expect(text).toContain('A1');
    expect(text).toContain('0.25');
    expect(text).toContain('B0');
    expect(text).toContain('B1');
    expect(text).toContain('jogXPlus: $J=G91 G21 X1 F1500');

    const activeChips = findAll(output, (el) => el.props.className && el.props.className.includes('btn-chip-active'));
    expect(activeChips).toHaveLength(1);
    expect(getText(activeChips[0])).toBe('B1');
  });

  test('renders all 17 mapping rows with unbound, bound, axis invert, and capturing states', () => {
    const base = createMockStatus();
    const { output } = renderInstance({
      gamepadState: {
        ...base.state,
        captureActionId: 'deadman',
        mappings: {
          axisX: { type: 'axis', index: 0, inverted: false },
          axisY: { type: 'axis', index: 1, inverted: true },
          estop: { type: 'button', index: 8 },
        },
      },
    });

    const rows = findAll(output, (el) => el.type === 'tr');
    // 1 header row + 17 action rows
    expect(rows).toHaveLength(18);

    const text = getText(output);
    expect(text).toContain('Axis 0 (Normal)');
    expect(text).toContain('Axis 1 (Inverted)');
    expect(text).toContain('Button 8');
    expect(text).toContain('Press input on controller...');
    expect(text).toContain('Cancel Capture');
    expect(text).toContain('Unbound');
  });

  test('renders safety form and keeps Save disabled until dirty', () => {
    const base = createMockStatus();
    const clean = renderInstance({
      gamepadState: base.state,
      safetyDraft: { ...base.state.safety },
      safetyDirty: false,
    });
    const cleanSave = findAll(clean.output, (el) => el.type === 'Button' && getText(el) === 'Save Safety Settings')[0];
    expect(cleanSave.props.disabled).toBe(true);

    const dirty = renderInstance({
      gamepadState: base.state,
      safetyDraft: { ...base.state.safety, deadzone: '0.35' },
      safetyDirty: true,
    });
    const dirtySave = findAll(dirty.output, (el) => el.type === 'Button' && getText(el) === 'Save Safety Settings')[0];
    expect(dirtySave.props.disabled).toBe(false);
  });

  test('fetchStatus populates state and preserves safetyDraft when safetyDirty is true', async () => {
    const remote = createMockStatus({
      bluetooth: {
        supported: true,
        available: true,
        powered: false,
        scanning: false,
        alias: 'hci0',
        message: '',
      },
    });
    api.gamepad.getStatus.mockResolvedValue({ body: remote });

    const { instance } = renderInstance({
      safetyDirty: true,
      safetyDraft: { ...remote.state.safety, deadzone: '0.45' },
    });

    await instance.fetchStatus();
    expect(instance.state.loading).toBe(false);
    expect(instance.state.bluetooth.powered).toBe(false);
    expect(instance.state.safetyDraft.deadzone).toBe('0.45');

    instance.state.safetyDirty = false;
    await instance.fetchStatus();
    expect(instance.state.safetyDraft.deadzone).toBe(0.2);
  });

  test('handles scan, invert toggle, clear mapping, save safety, and unmount timer cleanup', async () => {
    const base = createMockStatus();
    const initialState = {
      ...base.state,
      mappings: {
        axisX: { type: 'axis', index: 0, inverted: false },
        estop: { type: 'button', index: 8 },
      },
    };
    api.gamepad.getStatus.mockResolvedValue({
      body: {
        ...base,
        state: initialState,
      },
    });
    const { instance } = renderInstance({
      gamepadState: initialState,
      safetyDraft: {
        ...base.state.safety,
        deadzone: '0.3',
        maxXYFeedrate: '2000',
        maxZFeedrate: '400',
        maxStepMetric: '5',
        maxStepImperial: '0.25',
        watchdogTimeoutMs: '1500',
        requireDeadman: false,
      },
      safetyDirty: true,
    });

    instance.handleScan();
    await flushPromises();
    expect(api.gamepad.scanBluetooth).toHaveBeenCalledWith(10);
    expect(instance.state.scanning).toBe(false);

    instance.handleToggleInvert('axisX');
    await flushPromises();
    expect(api.gamepad.updateConfig).toHaveBeenCalledWith({
      mappings: {
        axisX: { type: 'axis', index: 0, inverted: true },
      },
    });

    instance.handleClearMapping('estop');
    await flushPromises();
    expect(api.gamepad.updateConfig).toHaveBeenCalledWith({
      mappings: {
        estop: null,
      },
    });

    instance.handleSaveSafety();
    await flushPromises();
    expect(api.gamepad.updateConfig).toHaveBeenCalledWith({
      safety: {
        requireDeadman: false,
        requireNeutralOnArm: true,
        softLimitGuard: true,
        deadzone: 0.3,
        maxXYFeedrate: 2000,
        maxZFeedrate: 400,
        maxStepMetric: 5,
        maxStepImperial: 0.25,
        watchdogTimeoutMs: 1500,
      },
    });
    expect(instance.state.safetyDirty).toBe(false);

    const clearSpy = jest.spyOn(global, 'clearTimeout');
    instance.pollTimer = 12345;
    instance.componentWillUnmount();
    expect(instance.mounted).toBe(false);
    expect(clearSpy).toHaveBeenCalledWith(12345);
    expect(instance.pollTimer).toBeNull();
    clearSpy.mockRestore();
  });
});
