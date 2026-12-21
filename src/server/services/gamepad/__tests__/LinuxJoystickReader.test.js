/* eslint-env jest */
import { EventEmitter } from 'events';
import LinuxJoystickReader, {
  JS_EVENT_AXIS,
  JS_EVENT_BUTTON,
  JS_EVENT_SIZE,
  normalizeAxisValue,
  parseJsEventBuffer,
} from '../LinuxJoystickReader';

const makeEvent = (time, value, type, number) => {
  const buf = Buffer.alloc(JS_EVENT_SIZE);
  buf.writeUInt32LE(time, 0);
  buf.writeInt16LE(value, 4);
  buf.writeUInt8(type, 6);
  buf.writeUInt8(number, 7);
  return buf;
};

describe('LinuxJoystickReader', () => {
  test('normalizes int16 axis values and parses js_event buffers with remainder', () => {
    expect(normalizeAxisValue(-32768)).toBe(-1);
    expect(normalizeAxisValue(0)).toBe(0);
    expect(normalizeAxisValue(32767)).toBe(1);

    const chunk = Buffer.concat([
      makeEvent(100, 1, JS_EVENT_BUTTON, 4),
      makeEvent(110, -16384, JS_EVENT_AXIS, 1),
      Buffer.from([1, 2, 3]),
    ]);
    const parsed = parseJsEventBuffer(chunk);
    expect(parsed.events).toHaveLength(2);
    expect(parsed.events[0]).toEqual({ time: 100, value: 1, type: JS_EVENT_BUTTON, number: 4, isInit: false });
    expect(parsed.events[1]).toEqual({ time: 110, value: -16384, type: JS_EVENT_AXIS, number: 1, isInit: false });
    expect(parsed.remainder.length).toBe(3);
  });

  test('lists devices, rejects invalid paths, and emits state & disconnect', () => {
    const fakeStream = new EventEmitter();
    fakeStream.destroy = jest.fn();
    const fakeFs = {
      readdirSync: jest.fn(() => ['event0', 'js1', 'js0', 'mice']),
      readFileSync: jest.fn(() => 'Wireless Controller\n'),
      createReadStream: jest.fn(() => fakeStream),
    };

    const reader = new LinuxJoystickReader({ platform: 'linux', fs: fakeFs, emitIntervalMs: 0 });
    expect(reader.listDevices()).toEqual([
      { path: '/dev/input/js0', index: 0, name: 'Wireless Controller' },
      { path: '/dev/input/js1', index: 1, name: 'Wireless Controller' },
    ]);
    expect(() => reader.open('/etc/passwd')).toThrow(/Invalid joystick device path/);

    const snapshots = [];
    const disconnects = [];
    reader.on('state', (s) => snapshots.push(s));
    reader.on('disconnect', (d) => disconnects.push(d));

    reader.open('/dev/input/js0');
    fakeStream.emit('data', makeEvent(1, 1, JS_EVENT_BUTTON, 4));
    expect(snapshots[0].buttons[4].pressed).toBe(true);

    fakeStream.emit('close');
    expect(disconnects).toHaveLength(1);
    expect(reader.getSnapshot()).toBeNull();
  });
});
