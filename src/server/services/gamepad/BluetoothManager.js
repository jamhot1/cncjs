import { execFile } from 'child_process';

export const MAC_REGEX = /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
const DEVICE_LINE_REGEX = /^Device\s+([0-9A-Fa-f:]{17})\s*(.*)$/;
const MIN_SCAN_SECONDS = 3;
const MAX_SCAN_SECONDS = 20;

export const isValidMacAddress = (mac) => (
  typeof mac === 'string' && MAC_REGEX.test(mac.trim())
);

export const parseDevicesOutput = (stdout = '') => {
  const seen = new Set();
  const devices = [];
  const lines = String(stdout || '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].trim().match(DEVICE_LINE_REGEX);
    if (!match) {
      continue;
    }
    const mac = match[1].toUpperCase();
    if (!isValidMacAddress(mac) || seen.has(mac)) {
      continue;
    }
    seen.add(mac);
    devices.push({
      mac,
      name: (match[2] || '').trim() || mac,
    });
  }

  return devices;
};

export const parseDeviceInfoOutput = (mac, stdout = '') => {
  const upperMac = String(mac || '').trim().toUpperCase();
  const info = {
    mac: upperMac,
    name: upperMac,
    paired: false,
    trusted: false,
    connected: false,
    icon: '',
  };

  const lines = String(stdout || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const sep = line.indexOf(':');
    if (sep < 0) {
      continue;
    }
    const key = line.slice(0, sep).trim().toLowerCase();
    const value = line.slice(sep + 1).trim();

    if (key === 'alias' && value) {
      info.name = value;
    } else if (key === 'name' && info.name === info.mac && value) {
      info.name = value;
    } else if (key === 'paired') {
      info.paired = value.toLowerCase() === 'yes';
    } else if (key === 'trusted') {
      info.trusted = value.toLowerCase() === 'yes';
    } else if (key === 'connected') {
      info.connected = value.toLowerCase() === 'yes';
    } else if (key === 'icon') {
      info.icon = value;
    }
  }

  return info;
};

const defaultExecFile = (cmd, args, options) => new Promise((resolve, reject) => {
  execFile(cmd, args, options, (err, stdout, stderr) => {
    if (err) {
      err.stdout = stdout || '';
      err.stderr = stderr || '';
      reject(err);
      return;
    }
    resolve({ stdout: stdout || '', stderr: stderr || '' });
  });
});

class BluetoothManager {
  constructor(options = {}) {
    this.platform = options.platform || process.platform;
    this.execFile = options.execFile || defaultExecFile;
    this.scanning = false;
  }

  isSupported() {
    return this.platform === 'linux';
  }

  _assertMac(mac) {
    const normalized = typeof mac === 'string' ? mac.trim().toUpperCase() : '';
    if (!isValidMacAddress(normalized)) {
      throw new Error(`Invalid Bluetooth MAC address: ${mac}`);
    }
    return normalized;
  }

  _run(args, timeout = 15000) {
    return this.execFile('bluetoothctl', args, { timeout });
  }

  async getStatus() {
    if (!this.isSupported()) {
      return {
        supported: false,
        available: false,
        powered: false,
        scanning: false,
        alias: '',
        message: 'Host Bluetooth requires Linux with BlueZ (bluetoothctl).',
      };
    }

    try {
      const { stdout } = await this._run(['show'], 5000);
      const powered = /Powered:\s*yes/i.test(stdout);
      const aliasMatch = stdout.match(/Alias:\s*(.+)/i);
      return {
        supported: true,
        available: true,
        powered,
        scanning: this.scanning,
        alias: aliasMatch ? aliasMatch[1].trim() : '',
        message: powered ? '' : 'Bluetooth adapter is powered off.',
      };
    } catch (err) {
      return {
        supported: true,
        available: false,
        powered: false,
        scanning: false,
        alias: '',
        message: (err && err.message) || 'bluetoothctl is unavailable.',
      };
    }
  }

  async setAlias(alias) {
    if (!this.isSupported()) {
      return false;
    }
    const safe = String(alias || '').trim().slice(0, 64);
    if (!safe) {
      return false;
    }
    await this._run(['system-alias', safe], 5000);
    return true;
  }

  async getDeviceInfo(mac) {
    const normalized = this._assertMac(mac);
    const { stdout } = await this._run(['info', normalized], 8000);
    return parseDeviceInfoOutput(normalized, stdout);
  }

  async listDevices() {
    if (!this.isSupported()) {
      return [];
    }
    const { stdout } = await this._run(['devices'], 8000);
    const rawDevices = parseDevicesOutput(stdout);
    const results = await Promise.all(rawDevices.map((entry) => (
      this.getDeviceInfo(entry.mac)
        .then((info) => {
          if (info.name === info.mac && entry.name) {
            info.name = entry.name;
          }
          return info;
        })
        .catch(() => ({
          mac: entry.mac,
          name: entry.name,
          paired: false,
          trusted: false,
          connected: false,
          icon: '',
        }))
    )));

    return results.sort((a, b) => {
      if (a.connected !== b.connected) {
        return a.connected ? -1 : 1;
      }
      if (a.paired !== b.paired) {
        return a.paired ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  }

  async scan(durationSec = 10) {
    if (!this.isSupported()) {
      throw new Error('Host Bluetooth requires Linux with BlueZ (bluetoothctl).');
    }
    if (this.scanning) {
      throw new Error('A Bluetooth scan is already in progress.');
    }

    const parsed = Number(durationSec);
    const clamped = Number.isFinite(parsed)
      ? Math.max(MIN_SCAN_SECONDS, Math.min(MAX_SCAN_SECONDS, Math.round(parsed)))
      : 10;

    this.scanning = true;
    try {
      await this._run(['--timeout', String(clamped), 'scan', 'on'], (clamped + 5) * 1000);
    } finally {
      this.scanning = false;
    }
    return this.listDevices();
  }

  async connect(mac) {
    const normalized = this._assertMac(mac);
    if (!this.isSupported()) {
      throw new Error('Host Bluetooth requires Linux with BlueZ (bluetoothctl).');
    }

    try {
      await this._run(['pair', normalized], 25000);
    } catch (err) {
      const combined = `${(err && err.stdout) || ''}\n${(err && err.stderr) || ''}\n${(err && err.message) || ''}`;
      if (!/already exists|already paired/i.test(combined)) {
        throw err;
      }
    }

    await this._run(['trust', normalized], 10000);
    await this._run(['connect', normalized], 20000);
    return this.getDeviceInfo(normalized);
  }

  async disconnect(mac) {
    const normalized = this._assertMac(mac);
    if (!this.isSupported()) {
      throw new Error('Host Bluetooth requires Linux with BlueZ (bluetoothctl).');
    }
    await this._run(['disconnect', normalized], 10000);
    return this.getDeviceInfo(normalized);
  }

  async remove(mac) {
    const normalized = this._assertMac(mac);
    if (!this.isSupported()) {
      throw new Error('Host Bluetooth requires Linux with BlueZ (bluetoothctl).');
    }
    await this._run(['remove', normalized], 10000);
    return {
      mac: normalized,
      removed: true,
    };
  }
}

export default BluetoothManager;
