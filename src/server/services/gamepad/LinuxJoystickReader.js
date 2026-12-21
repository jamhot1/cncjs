import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';

export const JS_EVENT_BUTTON = 0x01;
export const JS_EVENT_AXIS = 0x02;
export const JS_EVENT_INIT = 0x80;
export const JS_EVENT_SIZE = 8;
export const DEFAULT_DEV_DIR = '/dev/input';
const DEVICE_PATH_REGEX = /^\/dev\/input\/js\d+$/;

export const normalizeAxisValue = (rawInt16) => {
  const num = Number(rawInt16);
  if (!Number.isFinite(num)) {
    return 0;
  }
  const normalized = num < 0 ? num / 32768 : num / 32767;
  return Math.max(-1, Math.min(1, Number(normalized.toFixed(4))));
};

export const parseJsEventBuffer = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < JS_EVENT_SIZE) {
    return {
      events: [],
      remainder: Buffer.isBuffer(buffer) ? buffer : Buffer.alloc(0),
    };
  }

  const events = [];
  let offset = 0;
  while (offset + JS_EVENT_SIZE <= buffer.length) {
    const time = buffer.readUInt32LE(offset);
    const value = buffer.readInt16LE(offset + 4);
    const rawType = buffer.readUInt8(offset + 6);
    const number = buffer.readUInt8(offset + 7);
    const isInit = (rawType & JS_EVENT_INIT) !== 0; // eslint-disable-line no-bitwise
    const type = rawType & ~JS_EVENT_INIT; // eslint-disable-line no-bitwise
    events.push({ time, value, type, number, isInit });
    offset += JS_EVENT_SIZE;
  }

  return {
    events,
    remainder: offset < buffer.length ? buffer.slice(offset) : Buffer.alloc(0),
  };
};

class LinuxJoystickReader extends EventEmitter {
  constructor(options = {}) {
    super();
    this.platform = options.platform || process.platform;
    this.fs = options.fs || fs;
    this.devDir = options.devDir || DEFAULT_DEV_DIR;
    this.sysClassDir = options.sysClassDir || '/sys/class/input';
    this.emitIntervalMs = typeof options.emitIntervalMs === 'number' ? options.emitIntervalMs : 25;

    this.stream = null;
    this.activeDevicePath = '';
    this.activeDeviceName = '';
    this.remainder = Buffer.alloc(0);
    this.buttons = [];
    this.axes = [];
    this.dirty = false;
    this.emitTimer = null;
  }

  isSupported() {
    return this.platform === 'linux';
  }

  getDeviceName(entryName) {
    const namePath = path.join(this.sysClassDir, entryName, 'device', 'name');
    try {
      const trimmed = String(this.fs.readFileSync(namePath, 'utf8') || '').trim();
      if (trimmed) {
        return trimmed;
      }
    } catch (err) {
      // Ignore missing sysfs name.
    }
    return `Gamepad (${entryName})`;
  }

  listDevices() {
    if (!this.isSupported()) {
      return [];
    }
    let entries = [];
    try {
      entries = this.fs.readdirSync(this.devDir);
    } catch (err) {
      return [];
    }

    return entries
      .filter((entry) => /^js\d+$/.test(entry))
      .map((entry) => ({
        path: path.posix.join('/dev/input', entry),
        index: Number(entry.slice(2)),
        name: this.getDeviceName(entry),
      }))
      .sort((a, b) => a.index - b.index);
  }

  validateDevicePath(devicePath) {
    return typeof devicePath === 'string' && DEVICE_PATH_REGEX.test(devicePath);
  }

  getSnapshot() {
    if (!this.activeDevicePath) {
      return null;
    }
    return {
      source: 'host',
      id: this.activeDevicePath,
      devicePath: this.activeDevicePath,
      name: this.activeDeviceName,
      connected: true,
      buttons: this.buttons.map((b) => (
        b ? { pressed: !!b.pressed, value: b.pressed ? 1 : 0 } : { pressed: false, value: 0 }
      )),
      axes: this.axes.map((a) => (typeof a === 'number' ? a : 0)),
      timestamp: Date.now(),
    };
  }

  _ensureButtonIndex(index) {
    while (this.buttons.length <= index) {
      this.buttons.push({ pressed: false, value: 0 });
    }
  }

  _ensureAxisIndex(index) {
    while (this.axes.length <= index) {
      this.axes.push(0);
    }
  }

  _emitState() {
    if (!this.activeDevicePath) {
      return;
    }
    this.dirty = false;
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.emit('state', this.getSnapshot());
  }

  _scheduleEmit() {
    if (this.emitTimer) {
      return;
    }
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      if (this.dirty) {
        this._emitState();
      }
    }, this.emitIntervalMs);
  }

  _handleChunk(chunk) {
    const buffer = this.remainder.length > 0 ? Buffer.concat([this.remainder, chunk]) : chunk;
    const { events: parsed, remainder } = parseJsEventBuffer(buffer);
    this.remainder = remainder;
    if (parsed.length === 0) {
      return;
    }

    let immediate = false;
    for (let i = 0; i < parsed.length; i++) {
      const evt = parsed[i];
      if (evt.type === JS_EVENT_BUTTON) {
        const pressed = evt.value !== 0;
        this._ensureButtonIndex(evt.number);
        this.buttons[evt.number] = { pressed, value: pressed ? 1 : 0 };
        this.dirty = true;
        if (!evt.isInit) {
          immediate = true;
        }
      } else if (evt.type === JS_EVENT_AXIS) {
        const value = normalizeAxisValue(evt.value);
        this._ensureAxisIndex(evt.number);
        const prev = this.axes[evt.number];
        this.axes[evt.number] = value;
        this.dirty = true;
        if (!evt.isInit && value === 0 && prev !== 0) {
          immediate = true;
        }
      }
    }

    if (immediate || this.emitIntervalMs <= 0) {
      this._emitState();
    } else if (this.dirty) {
      this._scheduleEmit();
    }
  }

  open(devicePath) {
    if (!this.isSupported()) {
      throw new Error('Linux joystick devices are only supported on Linux.');
    }
    if (!this.validateDevicePath(devicePath)) {
      throw new Error(`Invalid joystick device path: ${devicePath}`);
    }

    this.close();

    const entryName = path.posix.basename(devicePath);
    const fsPath = path.join(this.devDir, entryName);
    const name = this.getDeviceName(entryName);

    this.activeDevicePath = devicePath;
    this.activeDeviceName = name;
    this.remainder = Buffer.alloc(0);
    this.buttons = [];
    this.axes = [];
    this.dirty = false;

    const stream = this.fs.createReadStream(fsPath);
    this.stream = stream;

    const handleDisconnect = (reason) => {
      if (this.stream !== stream) {
        return;
      }
      const closedPath = this.activeDevicePath;
      this.close();
      this.emit('disconnect', {
        source: 'host',
        id: closedPath,
        devicePath: closedPath,
        reason,
      });
    };

    stream.on('data', (chunk) => {
      if (this.stream !== stream) {
        return;
      }
      this._handleChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    stream.on('error', (err) => handleDisconnect(err ? err.message : 'Device read error'));
    stream.on('end', () => handleDisconnect('Device stream ended'));
    stream.on('close', () => handleDisconnect('Device disconnected'));

    return { path: devicePath, name };
  }

  close() {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    const stream = this.stream;
    this.stream = null;
    this.activeDevicePath = '';
    this.activeDeviceName = '';
    this.remainder = Buffer.alloc(0);
    this.buttons = [];
    this.axes = [];
    this.dirty = false;

    if (stream && typeof stream.destroy === 'function') {
      stream.destroy();
    }
  }
}

export default LinuxJoystickReader;
