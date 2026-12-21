/* eslint-env jest */
import BluetoothManager, {
  isValidMacAddress,
  parseDevicesOutput,
  parseDeviceInfoOutput,
} from '../BluetoothManager';

describe('BluetoothManager', () => {
  test('validates MAC addresses strictly', () => {
    expect(isValidMacAddress('AA:BB:CC:DD:EE:FF')).toBe(true);
    expect(isValidMacAddress('aa:11:22:33:44:55')).toBe(true);
    expect(isValidMacAddress('AA:BB:CC; rm -rf /')).toBe(false);
    expect(isValidMacAddress('')).toBe(false);
  });

  test('parses bluetoothctl devices and info output', () => {
    const raw = [
      'Device aa:bb:cc:dd:ee:01 Xbox Wireless Controller',
      'Device aa:bb:cc:dd:ee:01 Duplicate',
      'Device 11:22:33:44:55:66',
      'junk line',
    ].join('\n');
    expect(parseDevicesOutput(raw)).toEqual([
      { mac: 'AA:BB:CC:DD:EE:01', name: 'Xbox Wireless Controller' },
      { mac: '11:22:33:44:55:66', name: '11:22:33:44:55:66' },
    ]);

    const info = parseDeviceInfoOutput('aa:bb:cc:dd:ee:01', [
      'Name: Gamepad',
      'Alias: Shop Gamepad',
      'Paired: yes',
      'Trusted: yes',
      'Connected: no',
      'Icon: input-gaming',
    ].join('\n'));
    expect(info).toEqual({
      mac: 'AA:BB:CC:DD:EE:01',
      name: 'Shop Gamepad',
      paired: true,
      trusted: true,
      connected: false,
      icon: 'input-gaming',
    });
  });

  test('returns unsupported status outside linux', async () => {
    const bt = new BluetoothManager({ platform: 'win32' });
    const status = await bt.getStatus();
    expect(status.supported).toBe(false);
    expect(status.available).toBe(false);
    await expect(bt.scan(5)).rejects.toThrow(/BlueZ/i);
  });

  test('connect tolerates already paired error and trusts then connects', async () => {
    const calls = [];
    const execFile = jest.fn((cmd, args) => {
      calls.push(args);
      if (args[0] === 'pair') {
        const err = new Error('Already Exists');
        err.stdout = 'Already Exists';
        return Promise.reject(err);
      }
      if (args[0] === 'info') {
        return Promise.resolve({ stdout: 'Alias: Pad\nPaired: yes\nTrusted: yes\nConnected: yes\n', stderr: '' });
      }
      return Promise.resolve({ stdout: '', stderr: '' });
    });

    const bt = new BluetoothManager({ platform: 'linux', execFile });
    const device = await bt.connect('aa:bb:cc:dd:ee:01');
    expect(device.connected).toBe(true);
    expect(calls.map((c) => c[0])).toEqual(['pair', 'trust', 'connect', 'info']);
  });

  test('rejects invalid MAC addresses before calling bluetoothctl', async () => {
    const execFile = jest.fn();
    const bt = new BluetoothManager({ platform: 'linux', execFile });
    await expect(bt.connect('not-a-mac')).rejects.toThrow(/Invalid Bluetooth MAC/);
    expect(execFile).not.toHaveBeenCalled();
  });
});
