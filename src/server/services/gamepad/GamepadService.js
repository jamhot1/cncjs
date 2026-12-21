import { EventEmitter } from 'events';
import _get from 'lodash/get';
import config from '../configstore';
import store from '../../store';
import logger from '../../lib/logger';
import BluetoothManager from './BluetoothManager';
import LinuxJoystickReader from './LinuxJoystickReader';

const log = logger('service:gamepad');

export const JOG_TICK_MS = 100;
export const DEVICE_WATCH_MS = 3000;
export const MAX_DRY_RUN_LOG = 20;

export const STEP_PRESETS = {
  mm: [
    { id: 'fine', label: 'Fine', step: 0.1, feedScale: 0.2 },
    { id: 'normal', label: 'Normal', step: 1, feedScale: 0.5 },
    { id: 'rapid', label: 'Fast', step: 10, feedScale: 1.0 },
  ],
  in: [
    { id: 'fine', label: 'Fine', step: 0.005, feedScale: 0.2 },
    { id: 'normal', label: 'Normal', step: 0.05, feedScale: 0.5 },
    { id: 'rapid', label: 'Fast', step: 0.5, feedScale: 1.0 },
  ],
};

export const ACTION_META = {
  axisX: 'axis',
  axisY: 'axis',
  axisZ: 'axis',
  jogXMinus: 'button',
  jogXPlus: 'button',
  jogYPlus: 'button',
  jogYMinus: 'button',
  jogZPlus: 'button',
  jogZMinus: 'button',
  deadman: 'button',
  estop: 'button',
  stepDown: 'button',
  stepUp: 'button',
  zeroXY: 'button',
  zeroZ: 'button',
  homing: 'button',
  unlock: 'button',
};

export const DEFAULT_MAPPINGS = {
  axisX: { type: 'axis', index: 0, inverted: false },
  axisY: { type: 'axis', index: 1, inverted: true },
  axisZ: { type: 'axis', index: 3, inverted: true },
  jogXMinus: { type: 'button', index: 14 },
  jogXPlus: { type: 'button', index: 15 },
  jogYPlus: { type: 'button', index: 12 },
  jogYMinus: { type: 'button', index: 13 },
  jogZPlus: { type: 'button', index: 3 },
  jogZMinus: { type: 'button', index: 0 },
  deadman: { type: 'button', index: 4 },
  estop: { type: 'button', index: 1 },
  stepDown: { type: 'button', index: 6 },
  stepUp: { type: 'button', index: 7 },
  zeroXY: null,
  zeroZ: null,
  homing: null,
  unlock: { type: 'button', index: 9 },
};

export const DEFAULT_SAFETY = {
  requireDeadman: true,
  requireNeutralOnArm: true,
  deadzone: 0.2,
  maxXYFeedrate: 1500,
  maxZFeedrate: 300,
  maxStepMetric: 10,
  maxStepImperial: 0.5,
  softLimitGuard: true,
  watchdogTimeoutMs: 1000,
};

const VALID_MODES = new Set(['disarmed', 'test', 'live']);

const roundNum = (val, decimals = 4) => {
  const num = Number(val);
  return Number.isFinite(num) ? Number(num.toFixed(decimals)) : 0;
};

const cloneMappings = (mappings = {}) => {
  const result = {};
  Object.keys(ACTION_META).forEach((actionId) => {
    const val = Object.prototype.hasOwnProperty.call(mappings, actionId)
      ? mappings[actionId]
      : DEFAULT_MAPPINGS[actionId];
    if (!val || typeof val !== 'object') {
      result[actionId] = null;
      return;
    }
    const expectedType = ACTION_META[actionId];
    const index = Number(val.index);
    if (val.type !== expectedType || !Number.isInteger(index) || index < 0) {
      result[actionId] = null;
      return;
    }
    result[actionId] = expectedType === 'axis'
      ? { type: 'axis', index, inverted: !!val.inverted }
      : { type: 'button', index };
  });
  return result;
};

const sanitizeSafety = (safety = {}) => {
  const merged = { ...DEFAULT_SAFETY, ...safety };
  const clamp = (val, min, max, fallback) => {
    const num = Number(val);
    if (!Number.isFinite(num)) {
      return fallback;
    }
    return Math.max(min, Math.min(max, num));
  };

  return {
    requireDeadman: Boolean(merged.requireDeadman),
    requireNeutralOnArm: Boolean(merged.requireNeutralOnArm),
    deadzone: roundNum(clamp(merged.deadzone, 0, 0.8, DEFAULT_SAFETY.deadzone), 3),
    maxXYFeedrate: roundNum(clamp(merged.maxXYFeedrate, 10, 20000, DEFAULT_SAFETY.maxXYFeedrate), 1),
    maxZFeedrate: roundNum(clamp(merged.maxZFeedrate, 10, 10000, DEFAULT_SAFETY.maxZFeedrate), 1),
    maxStepMetric: roundNum(clamp(merged.maxStepMetric, 0.01, 100, DEFAULT_SAFETY.maxStepMetric), 3),
    maxStepImperial: roundNum(clamp(merged.maxStepImperial, 0.001, 4, DEFAULT_SAFETY.maxStepImperial), 4),
    softLimitGuard: Boolean(merged.softLimitGuard),
    watchdogTimeoutMs: Math.round(clamp(merged.watchdogTimeoutMs, 200, 10000, DEFAULT_SAFETY.watchdogTimeoutMs)),
  };
};

export const applyDeadzone = (rawValue, deadzone = 0.2) => {
  const val = Number(rawValue);
  if (!Number.isFinite(val)) {
    return 0;
  }
  const dz = Math.max(0, Math.min(0.8, Number(deadzone) || 0));
  const clamped = Math.max(-1, Math.min(1, val));
  const abs = Math.abs(clamped);
  if (abs < dz) {
    return 0;
  }
  return roundNum(Math.sign(clamped) * Math.min(1, (abs - dz) / (1 - dz)), 4);
};

export const getAxisValue = (pad, mapping) => {
  if (!pad || !mapping || mapping.type !== 'axis') {
    return 0;
  }
  const raw = Number((pad.axes || [])[mapping.index]) || 0;
  return mapping.inverted ? -raw : raw;
};

export const isButtonPressed = (pad, mapping) => {
  if (!pad || !mapping || mapping.type !== 'button') {
    return false;
  }
  const btn = (pad.buttons || [])[mapping.index];
  return !!(btn && (btn.pressed || Number(btn.value) > 0.5));
};

export const checkSticksNeutral = (pad, mappings, deadzone) => {
  const activeAxes = [];
  [['axisX', 'X'], ['axisY', 'Y'], ['axisZ', 'Z']].forEach(([id, label]) => {
    if (mappings[id] && applyDeadzone(getAxisValue(pad, mappings[id]), deadzone) !== 0) {
      activeAxes.push(label);
    }
  });
  return {
    neutral: activeAxes.length === 0,
    activeAxes,
  };
};

export const detectInputForCapture = (prevState, currState, deadzone = 0.5) => {
  if (!currState) {
    return null;
  }
  const prevBtns = (prevState && prevState.buttons) || [];
  const currBtns = currState.buttons || [];
  for (let i = 0; i < currBtns.length; i++) {
    const currPressed = !!(currBtns[i] && (currBtns[i].pressed || Number(currBtns[i].value) > 0.5));
    const prevPressed = !!(prevBtns[i] && (prevBtns[i].pressed || Number(prevBtns[i].value) > 0.5));
    if (currPressed && !prevPressed) {
      return { type: 'button', index: i };
    }
  }

  const threshold = Math.max(0.55, Number(deadzone) || 0.55);
  const prevAxes = (prevState && prevState.axes) || [];
  const currAxes = currState.axes || [];
  for (let i = 0; i < currAxes.length; i++) {
    if (Math.abs(Number(currAxes[i]) || 0) >= threshold && Math.abs(Number(prevAxes[i]) || 0) < 0.4) {
      return {
        type: 'axis',
        index: i,
        inverted: Number(currAxes[i]) < 0,
      };
    }
  }

  return null;
};

export const checkSoftLimits = ({ deltas, units, settings, mpos, softLimitGuard }) => {
  if (!softLimitGuard || !settings || Number(settings.$20) !== 1) {
    return { blocked: false, reason: '' };
  }
  const homingDirMask = Number(settings.$23) || 0;
  const axes = [
    ['X', 'x', '$130', 1],
    ['Y', 'y', '$131', 2],
    ['Z', 'z', '$132', 4],
  ];
  for (let i = 0; i < axes.length; i++) {
    const [key, mkey, skey, bit] = axes[i];
    const delta = Number(deltas[key]);
    if (!Number.isFinite(delta) || delta === 0) {
      continue;
    }
    const maxTravel = Number(settings[skey]);
    const current = Number(mpos[mkey]);
    if (!Number.isFinite(maxTravel) || maxTravel <= 0 || !Number.isFinite(current)) {
      continue;
    }
    const deltaMm = units === 'in' ? delta * 25.4 : delta;
    const target = current + deltaMm;
    const negativeHome = (homingDirMask & bit) !== 0; // eslint-disable-line no-bitwise
    const minMm = negativeHome ? -0.01 : -maxTravel - 0.01;
    const maxMm = negativeHome ? maxTravel + 0.01 : 0.01;
    if (target < minMm || target > maxMm) {
      return {
        blocked: true,
        reason: `${key}-axis blocked by soft limit (${target.toFixed(2)} mm outside [${minMm.toFixed(1)}, ${maxMm.toFixed(1)}] mm).`,
      };
    }
  }
  return { blocked: false, reason: '' };
};

export class GamepadService extends EventEmitter {
  constructor(options = {}) {
    super();
    this.bluetooth = options.bluetooth || new BluetoothManager();
    this.joystick = options.joystick || new LinuxJoystickReader();
    this.configStore = options.configStore || config;
    this.appStore = options.appStore || store;

    this.mode = 'disarmed';
    this.selectedDevice = '';
    this.targetPort = '';
    this.stepPresetIndex = 0;
    this.mappings = cloneMappings(DEFAULT_MAPPINGS);
    this.safety = sanitizeSafety(DEFAULT_SAFETY);

    this.gamepad = null;
    this.deadmanHeld = false;
    this.previousButtons = [];
    this.lastInputTimestamp = 0;
    this.activeJog = false;
    this.captureActionId = null;
    this.captureBaseline = null;
    this.dryRunLog = [];
    this.alert = null;

    this.tickTimer = null;
    this.watchTimer = null;
    this._onJoystickState = (snapshot) => this.handleInputSnapshot(snapshot);
    this._onJoystickDisconnect = (info) => this.handleDeviceDisconnect(info);
  }

  start() {
    this.loadConfig();
    this.joystick.removeListener('state', this._onJoystickState);
    this.joystick.removeListener('disconnect', this._onJoystickDisconnect);
    this.joystick.on('state', this._onJoystickState);
    this.joystick.on('disconnect', this._onJoystickDisconnect);

    if (!this.tickTimer) {
      this.tickTimer = setInterval(() => this.processJogTick(), JOG_TICK_MS);
    }
    if (!this.watchTimer) {
      this.watchTimer = setInterval(() => this._autoReconnectDevice(), DEVICE_WATCH_MS);
    }

    this._autoReconnectDevice();
  }

  stop() {
    this.disarm('Service stopped');
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
    this.joystick.removeListener('state', this._onJoystickState);
    this.joystick.removeListener('disconnect', this._onJoystickDisconnect);
    this.joystick.close();
  }

  loadConfig() {
    try {
      const saved = this.configStore.get('gamepad') || {};
      this.selectedDevice = typeof saved.selectedDevice === 'string' ? saved.selectedDevice : '';
      this.targetPort = typeof saved.targetPort === 'string' ? saved.targetPort : '';
      const presetIdx = Number(saved.stepPresetIndex);
      this.stepPresetIndex = Number.isInteger(presetIdx) ? Math.max(0, Math.min(2, presetIdx)) : 0;
      this.mappings = cloneMappings(saved.mappings || DEFAULT_MAPPINGS);
      this.safety = sanitizeSafety(saved.safety || DEFAULT_SAFETY);
    } catch (err) {
      log.warn('Failed to load gamepad config:', err);
    }
  }

  saveConfig() {
    try {
      this.configStore.set('gamepad', {
        selectedDevice: this.selectedDevice,
        targetPort: this.targetPort,
        stepPresetIndex: this.stepPresetIndex,
        mappings: this.mappings,
        safety: this.safety,
      });
    } catch (err) {
      log.warn('Failed to save gamepad config:', err);
    }
  }

  _autoReconnectDevice() {
    if (!this.selectedDevice || !this.joystick.isSupported()) {
      return;
    }
    if (this.joystick.activeDevicePath) {
      return;
    }
    const available = this.joystick.listDevices();
    const match = available.find((d) => d.path === this.selectedDevice);
    if (!match) {
      return;
    }
    try {
      this.joystick.open(match.path);
      this.gamepad = this.joystick.getSnapshot();
      this._setAlert('info', `Connected joystick ${match.name} (${match.path}).`);
      this.emit('change', this.getState());
    } catch (err) {
      log.warn(`Auto-reconnect failed for ${match.path}:`, err);
    }
  }

  _setAlert(level, message) {
    this.alert = {
      level,
      message,
      timestamp: Date.now(),
    };
  }

  _recordDryRun(action, command) {
    this.dryRunLog.unshift({
      action,
      command,
      timestamp: Date.now(),
    });
    if (this.dryRunLog.length > MAX_DRY_RUN_LOG) {
      this.dryRunLog.length = MAX_DRY_RUN_LOG;
    }
  }

  getActiveController() {
    const controllers = this.appStore.get('controllers') || {};
    if (this.targetPort && controllers[this.targetPort] && !controllers[this.targetPort].isClose()) {
      return {
        port: this.targetPort,
        controller: controllers[this.targetPort],
      };
    }

    const ports = Object.keys(controllers);
    for (let i = 0; i < ports.length; i++) {
      const port = ports[i];
      const ctrl = controllers[port];
      if (ctrl && typeof ctrl.isClose === 'function' && !ctrl.isClose()) {
        return { port, controller: ctrl };
      }
    }

    return { port: '', controller: null };
  }

  getControllerSummary() {
    const { port, controller } = this.getActiveController();
    if (!controller) {
      return {
        connected: false,
        port: '',
        type: '',
        workflowState: 'idle',
        activeState: '',
        units: 'mm',
      };
    }

    const type = controller.type || '';
    const workflowState = _get(controller, 'workflow.state', 'idle');
    let activeState = '';
    if (type === 'Grbl' || type === 'Smoothie') {
      activeState = _get(controller, 'state.status.activeState', '');
    } else if (type === 'TinyG') {
      activeState = String(_get(controller, 'state.sr.machineState', ''));
    }

    let modalUnits = 'G21';
    if (type === 'Grbl' || type === 'Smoothie') {
      modalUnits = _get(controller, 'state.parserstate.modal.units', 'G21');
    } else if (type === 'Marlin') {
      modalUnits = _get(controller, 'state.modal.units', 'G21');
    } else if (type === 'TinyG') {
      modalUnits = _get(controller, 'state.sr.modal.units', 'G21');
    }

    return {
      connected: true,
      port,
      type,
      workflowState,
      activeState,
      units: modalUnits === 'G20' ? 'in' : 'mm',
    };
  }

  canControlMachine() {
    const summary = this.getControllerSummary();
    if (!summary.connected) {
      return { allowed: false, reason: 'No CNC controller is connected.' };
    }
    if (summary.workflowState !== 'idle') {
      return { allowed: false, reason: `Workflow is ${summary.workflowState}.` };
    }
    if (summary.type === 'Grbl' && summary.activeState === 'Alarm') {
      return { allowed: false, reason: 'Controller is in Alarm state. Unlock first.' };
    }
    if (summary.type === 'Smoothie' && summary.activeState === 'Alarm') {
      return { allowed: false, reason: 'Controller is in Alarm state. Unlock first.' };
    }
    if (summary.type === 'TinyG' && summary.activeState === '2') {
      return { allowed: false, reason: 'Controller is in Alarm state. Unlock first.' };
    }
    return { allowed: true, reason: '' };
  }

  getState() {
    const controllerSummary = this.getControllerSummary();
    const neutral = checkSticksNeutral(this.gamepad, this.mappings, this.safety.deadzone);
    return {
      mode: this.mode,
      selectedDevice: this.selectedDevice,
      activeDevicePath: this.joystick.activeDevicePath || '',
      activeDeviceName: this.joystick.activeDeviceName || '',
      targetPort: this.targetPort,
      stepPresetIndex: this.stepPresetIndex,
      mappings: this.mappings,
      safety: this.safety,
      gamepad: this.gamepad,
      deadmanHeld: this.deadmanHeld,
      captureActionId: this.captureActionId,
      sticksNeutral: neutral.neutral,
      activeAxes: neutral.activeAxes,
      activeJog: this.activeJog,
      dryRunLog: this.dryRunLog,
      alert: this.alert,
      controller: controllerSummary,
    };
  }

  async getFullStatus() {
    const bluetooth = await this.bluetooth.getStatus();
    let bluetoothDevices = [];
    if (bluetooth.available) {
      try {
        bluetoothDevices = await this.bluetooth.listDevices();
      } catch (err) {
        bluetoothDevices = [];
      }
    }
    const hostDevices = this.joystick.listDevices();
    return {
      bluetooth,
      bluetoothDevices,
      hostDevices,
      controller: this.getControllerSummary(),
      state: this.getState(),
    };
  }

  openDevice(devicePath) {
    const opened = this.joystick.open(devicePath);
    this.selectedDevice = opened.path;
    this.gamepad = this.joystick.getSnapshot();
    this.lastInputTimestamp = Date.now();
    this.saveConfig();
    this._setAlert('success', `Connected joystick ${opened.name} (${opened.path}).`);
    this.emit('change', this.getState());
    return opened;
  }

  closeDevice() {
    this.disarm('Joystick disconnected');
    this.selectedDevice = '';
    this.joystick.close();
    this.gamepad = null;
    this.deadmanHeld = false;
    this.previousButtons = [];
    this.lastInputTimestamp = 0;
    this.saveConfig();
    this._setAlert('info', 'Joystick closed.');
    this.emit('change', this.getState());
  }

  disarm(reason = '') {
    this._cancelActiveJog();
    this.mode = 'disarmed';
    if (reason) {
      this._setAlert('info', `Disarmed: ${reason}`);
    }
    this.emit('change', this.getState());
  }

  setMode(mode) {
    if (!VALID_MODES.has(mode)) {
      throw new Error(`Invalid gamepad mode: ${mode}`);
    }
    if (mode === 'disarmed') {
      this.disarm('Switched to disarmed');
      return this.getState();
    }
    if (this.captureActionId) {
      throw new Error('Cannot arm while capturing a button or axis mapping.');
    }
    if (mode === 'live') {
      if (!this.joystick.activeDevicePath && !this.gamepad) {
        throw new Error('Connect a joystick device before arming Live mode.');
      }
      if (this.safety.requireNeutralOnArm) {
        const neutral = checkSticksNeutral(this.gamepad, this.mappings, this.safety.deadzone);
        if (!neutral.neutral) {
          throw new Error(`Center analog sticks (${neutral.activeAxes.join(', ')}) before arming Live mode.`);
        }
      }
      const ctrlCheck = this.canControlMachine();
      if (!ctrlCheck.allowed) {
        throw new Error(ctrlCheck.reason);
      }
      this.lastInputTimestamp = Date.now();
      this.mode = 'live';
      this._setAlert('warning', 'Live mode ARMED. Hold deadman button to jog.');
    } else {
      this._cancelActiveJog();
      this.mode = 'test';
      this._setAlert('info', 'Test (Dry Run) mode active. Commands are simulated only.');
    }

    this.emit('change', this.getState());
    return this.getState();
  }

  setStepPreset(index) {
    const parsed = Number(index);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2) {
      throw new Error('Step preset index must be 0, 1, or 2.');
    }
    this.stepPresetIndex = parsed;
    this.saveConfig();
    this.emit('change', this.getState());
    return this.getState();
  }

  updateConfig(patch = {}) {
    if (patch.mappings && typeof patch.mappings === 'object') {
      this.mappings = cloneMappings({ ...this.mappings, ...patch.mappings });
    }
    if (patch.safety && typeof patch.safety === 'object') {
      this.safety = sanitizeSafety({ ...this.safety, ...patch.safety });
    }
    if (typeof patch.selectedDevice === 'string') {
      this.selectedDevice = patch.selectedDevice;
    }
    if (typeof patch.targetPort === 'string') {
      this.targetPort = patch.targetPort;
    }
    this.saveConfig();
    this._setAlert('success', 'Controller configuration saved.');
    this.emit('change', this.getState());
    return this.getState();
  }

  resetMappings() {
    this.mappings = cloneMappings(DEFAULT_MAPPINGS);
    this.saveConfig();
    this._setAlert('info', 'Mappings reset to defaults.');
    this.emit('change', this.getState());
    return this.getState();
  }

  startCapture(actionId) {
    if (!Object.prototype.hasOwnProperty.call(ACTION_META, actionId)) {
      throw new Error(`Unknown mapping action: ${actionId}`);
    }
    this.disarm('Input capture active');
    this.captureActionId = actionId;
    this.captureBaseline = this.gamepad ? {
      buttons: (this.gamepad.buttons || []).map((b) => ({ pressed: !!(b && b.pressed), value: b && b.value ? b.value : 0 })),
      axes: (this.gamepad.axes || []).slice(),
    } : null;
    this._setAlert('info', `Press a ${ACTION_META[actionId]} on the controller for "${actionId}".`);
    this.emit('change', this.getState());
    return this.getState();
  }

  cancelCapture() {
    this.captureActionId = null;
    this.captureBaseline = null;
    this._setAlert('info', 'Capture cancelled.');
    this.emit('change', this.getState());
    return this.getState();
  }

  triggerEstop(source = 'UI') {
    this._cancelActiveJog();
    const { controller } = this.getActiveController();
    this.mode = 'disarmed';

    if (controller) {
      if (controller.type === 'Marlin') {
        controller.command('gcode:stop', { force: true });
      } else {
        controller.command('reset');
      }
      this._setAlert('danger', `E-Stop triggered (${source}): sent reset/stop to ${controller.type}.`);
    } else {
      this._setAlert('warning', `E-Stop triggered (${source}), but no CNC controller is connected.`);
    }

    this.emit('change', this.getState());
    return this.getState();
  }

  _cancelActiveJog() {
    if (!this.activeJog) {
      return;
    }
    this.activeJog = false;
    const { controller } = this.getActiveController();
    if (controller && controller.type === 'Grbl' && typeof controller.write === 'function') {
      controller.write('\x85');
    }
  }

  _dispatchJog(deltas, feedrate, label) {
    const summary = this.getControllerSummary();
    const units = summary.units || 'mm';
    const unitCode = units === 'in' ? 'G20' : 'G21';
    const axisParts = [];
    ['X', 'Y', 'Z'].forEach((axis) => {
      const val = Number(deltas[axis]);
      if (Number.isFinite(val) && val !== 0) {
        axisParts.push(`${axis}${roundNum(val, 4)}`);
      }
    });
    if (axisParts.length === 0) {
      return;
    }

    const grblCmd = `$J=G91 ${unitCode} ${axisParts.join(' ')} F${roundNum(feedrate, 2)}`;

    if (this.mode === 'test') {
      this._recordDryRun(label, grblCmd);
      this.emit('change', this.getState());
      return;
    }

    if (this.mode !== 'live') {
      return;
    }

    const { controller } = this.getActiveController();
    if (!controller) {
      this.disarm('Controller disconnected');
      return;
    }

    const ctrlCheck = this.canControlMachine();
    if (!ctrlCheck.allowed) {
      this._setAlert('warning', ctrlCheck.reason);
      this._cancelActiveJog();
      return;
    }

    if (controller.type === 'Grbl') {
      const limitCheck = checkSoftLimits({
        deltas,
        units,
        settings: _get(controller, 'settings.settings'),
        mpos: _get(controller, 'state.status.mpos', {}),
        softLimitGuard: this.safety.softLimitGuard,
      });
      if (limitCheck.blocked) {
        this._setAlert('warning', limitCheck.reason);
        this._cancelActiveJog();
        return;
      }
      this.activeJog = true;
      controller.writeln(grblCmd);
    } else {
      this.activeJog = true;
      controller.command('gcode', ['G91', `G1 ${axisParts.join(' ')} F${roundNum(feedrate, 2)}`, 'G90']);
    }
  }

  _handleButtonAction(actionId) {
    if (actionId === 'estop') {
      if (this.mode === 'test') {
        this._recordDryRun('E-Stop (Simulated)', 'RESET (\\x18)');
        this.emit('change', this.getState());
        return;
      }
      this.triggerEstop('Gamepad');
      return;
    }

    if (actionId === 'stepDown') {
      this.stepPresetIndex = Math.max(0, this.stepPresetIndex - 1);
      this.saveConfig();
      this.emit('change', this.getState());
      return;
    }

    if (actionId === 'stepUp') {
      this.stepPresetIndex = Math.min(2, this.stepPresetIndex + 1);
      this.saveConfig();
      this.emit('change', this.getState());
      return;
    }

    const summary = this.getControllerSummary();
    const units = summary.units || 'mm';
    const presets = STEP_PRESETS[units] || STEP_PRESETS.mm;
    const preset = presets[Math.max(0, Math.min(presets.length - 1, this.stepPresetIndex))];
    const maxXY = Math.max(10, Number(this.safety.maxXYFeedrate) || 1500);
    const maxZ = Math.max(10, Number(this.safety.maxZFeedrate) || 300);

    const jogMap = {
      jogXMinus: { X: -preset.step },
      jogXPlus: { X: preset.step },
      jogYPlus: { Y: preset.step },
      jogYMinus: { Y: -preset.step },
      jogZPlus: { Z: preset.step },
      jogZMinus: { Z: -preset.step },
    };

    if (jogMap[actionId]) {
      if (this.mode === 'live' && this.safety.requireDeadman && !this.deadmanHeld) {
        return;
      }
      const isZ = actionId === 'jogZPlus' || actionId === 'jogZMinus';
      const feedMm = (isZ ? maxZ : maxXY) * preset.feedScale;
      const feed = units === 'in' ? roundNum(feedMm / 25.4, 2) : roundNum(feedMm, 2);
      this._dispatchJog(jogMap[actionId], feed, `Step ${actionId}`);
      return;
    }

    if (actionId === 'zeroXY' || actionId === 'zeroZ') {
      const cmd = actionId === 'zeroXY' ? 'G10 L20 P1 X0 Y0' : 'G10 L20 P1 Z0';
      if (this.mode === 'test') {
        this._recordDryRun(`${actionId} (Simulated)`, cmd);
        this.emit('change', this.getState());
        return;
      }
      if (this.mode !== 'live' || (this.safety.requireDeadman && !this.deadmanHeld)) {
        return;
      }
      const ctrlCheck = this.canControlMachine();
      if (!ctrlCheck.allowed) {
        return;
      }
      const { controller } = this.getActiveController();
      if (controller) {
        controller.command('gcode', cmd);
      }
      return;
    }

    if (actionId === 'homing') {
      if (this.mode === 'test') {
        this._recordDryRun('Homing (Simulated)', '$H');
        this.emit('change', this.getState());
        return;
      }
      if (this.mode !== 'live' || (this.safety.requireDeadman && !this.deadmanHeld)) {
        return;
      }
      const ctrlCheck = this.canControlMachine();
      if (!ctrlCheck.allowed) {
        return;
      }
      const { controller } = this.getActiveController();
      if (controller) {
        controller.command('homing');
      }
      return;
    }

    if (actionId === 'unlock') {
      if (this.mode === 'test') {
        this._recordDryRun('Unlock (Simulated)', '$X');
        this.emit('change', this.getState());
        return;
      }
      const { controller } = this.getActiveController();
      if (controller) {
        controller.command('unlock');
      }
    }
  }

  handleInputSnapshot(snapshot) {
    if (!snapshot || !snapshot.connected) {
      return;
    }
    this.lastInputTimestamp = Date.now();

    if (this.captureActionId) {
      const detected = detectInputForCapture(this.captureBaseline || this.gamepad, snapshot, this.safety.deadzone);
      this.gamepad = snapshot;
      this.previousButtons = (snapshot.buttons || []).map((b) => !!(b && b.pressed));
      if (detected) {
        const expected = ACTION_META[this.captureActionId];
        if (detected.type === expected) {
          this.mappings[this.captureActionId] = detected;
          const label = detected.type === 'axis' ? `Axis ${detected.index}` : `Button ${detected.index}`;
          this._setAlert('success', `Assigned ${label} to ${this.captureActionId}.`);
          this.captureActionId = null;
          this.captureBaseline = null;
          this.saveConfig();
          this.emit('change', this.getState());
          return;
        }
        this._setAlert('warning', `Expected a ${expected} input for "${this.captureActionId}".`);
        this.emit('change', this.getState());
      }
      this.emit('input', snapshot);
      return;
    }

    const prevDeadman = this.deadmanHeld;
    const deadmanHeld = isButtonPressed(snapshot, this.mappings.deadman);
    const prevBtns = this.previousButtons;
    const currBtns = (snapshot.buttons || []).map((b) => !!(b && b.pressed));

    if (this.mode === 'live' && this.safety.requireDeadman && prevDeadman && !deadmanHeld) {
      this._cancelActiveJog();
    }

    this.gamepad = snapshot;
    this.deadmanHeld = deadmanHeld;
    this.previousButtons = currBtns;

    Object.keys(ACTION_META).forEach((actionId) => {
      if (ACTION_META[actionId] !== 'button' || actionId === 'deadman') {
        return;
      }
      const mapping = this.mappings[actionId];
      if (!mapping || mapping.type !== 'button') {
        return;
      }
      if (currBtns[mapping.index] && !prevBtns[mapping.index]) {
        this._handleButtonAction(actionId);
      }
    });

    this.emit('input', snapshot);
  }

  handleDeviceDisconnect(info = {}) {
    this.disarm(info.reason || 'Gamepad disconnected');
    this.gamepad = null;
    this.deadmanHeld = false;
    this.previousButtons = [];
    this.lastInputTimestamp = 0;
    this.emit('change', this.getState());
  }

  processJogTick() {
    if (this.mode === 'live' && this.activeJog && this.safety.watchdogTimeoutMs > 0 && this.lastInputTimestamp > 0) {
      if (Date.now() - this.lastInputTimestamp > this.safety.watchdogTimeoutMs) {
        this.disarm('Gamepad input timeout');
        return;
      }
    }

    if (!this.gamepad || !this.gamepad.connected || this.captureActionId) {
      this._cancelActiveJog();
      return;
    }

    if (this.mode === 'disarmed') {
      this._cancelActiveJog();
      return;
    }

    if (this.mode === 'live' && this.safety.requireDeadman && !this.deadmanHeld) {
      this._cancelActiveJog();
      return;
    }

    const rawX = applyDeadzone(getAxisValue(this.gamepad, this.mappings.axisX), this.safety.deadzone);
    const rawY = applyDeadzone(getAxisValue(this.gamepad, this.mappings.axisY), this.safety.deadzone);
    const rawZ = applyDeadzone(getAxisValue(this.gamepad, this.mappings.axisZ), this.safety.deadzone);
    const mag = Math.min(1, Math.hypot(rawX, rawY, rawZ));

    if (mag === 0) {
      this._cancelActiveJog();
      return;
    }

    const summary = this.getControllerSummary();
    const units = summary.units || 'mm';
    const presets = STEP_PRESETS[units] || STEP_PRESETS.mm;
    const preset = presets[Math.max(0, Math.min(presets.length - 1, this.stepPresetIndex))];
    const maxXY = Math.max(10, Number(this.safety.maxXYFeedrate) || 1500);
    const maxZ = Math.max(10, Number(this.safety.maxZFeedrate) || 300);
    const maxStep = units === 'in'
      ? Math.max(0.001, Number(this.safety.maxStepImperial) || 0.5)
      : Math.max(0.01, Number(this.safety.maxStepMetric) || 10);

    const maxBase = rawZ !== 0 ? Math.min(maxXY, maxZ) : maxXY;
    const feedMm = Math.max(10, maxBase * preset.feedScale * mag);
    const dist = Math.min(maxStep, feedMm * (JOG_TICK_MS / 60000));

    const deltas = {};
    if (rawX !== 0) {
      deltas.X = roundNum((rawX / mag) * dist, 4);
    }
    if (rawY !== 0) {
      deltas.Y = roundNum((rawY / mag) * dist, 4);
    }
    if (rawZ !== 0) {
      deltas.Z = roundNum((rawZ / mag) * dist, 4);
    }

    const feedrate = units === 'in' ? roundNum(feedMm / 25.4, 2) : roundNum(feedMm, 2);
    this._dispatchJog(deltas, feedrate, 'Analog Stick Jog');
  }
}

export default GamepadService;
