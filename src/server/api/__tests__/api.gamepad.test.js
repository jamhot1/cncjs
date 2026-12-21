/* eslint-env jest */
import gamepad from '../../services/gamepad';
import {
  getStatus,
  scanBluetooth,
  connectBluetooth,
  disconnectBluetooth,
  removeBluetooth,
  openDevice,
  closeDevice,
  setMode,
  setStepPreset,
  updateConfig,
  startCapture,
  cancelCapture,
  resetMappings,
  triggerEstop,
} from '../api.gamepad';

jest.mock('../../services/gamepad', () => ({
  __esModule: true,
  default: {
    getFullStatus: jest.fn(),
    getState: jest.fn(),
    openDevice: jest.fn(),
    closeDevice: jest.fn(),
    setMode: jest.fn(),
    setStepPreset: jest.fn(),
    updateConfig: jest.fn(),
    startCapture: jest.fn(),
    cancelCapture: jest.fn(),
    resetMappings: jest.fn(),
    triggerEstop: jest.fn(),
    bluetooth: {
      scan: jest.fn(),
      connect: jest.fn(),
      disconnect: jest.fn(),
      remove: jest.fn(),
    },
  },
}));

const makeRes = () => {
  const res = { statusCode: 200, payload: undefined };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.send = (payload) => {
    res.payload = payload;
    return res;
  };
  return res;
};

describe('api.gamepad', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('getStatus returns full status and responds 500 on error', async () => {
    const mockData = { bluetooth: { available: true }, state: { mode: 'disarmed' } };
    gamepad.getFullStatus.mockResolvedValueOnce(mockData);
    const okRes = makeRes();
    await getStatus({}, okRes);
    expect(okRes.statusCode).toBe(200);
    expect(okRes.payload).toEqual(mockData);

    gamepad.getFullStatus.mockRejectedValueOnce(new Error('DBus failure'));
    const errRes = makeRes();
    await getStatus({}, errRes);
    expect(errRes.statusCode).toBe(500);
    expect(errRes.payload).toEqual({ msg: 'DBus failure' });
  });

  test('scanBluetooth passes duration (default 10) and returns 400 on error', async () => {
    const devices = [{ mac: 'AA:BB:CC:DD:EE:01', name: 'Pad' }];
    gamepad.bluetooth.scan.mockResolvedValueOnce(devices);
    const defaultRes = makeRes();
    await scanBluetooth({ body: {} }, defaultRes);
    expect(gamepad.bluetooth.scan).toHaveBeenCalledWith(10);
    expect(defaultRes.statusCode).toBe(200);
    expect(defaultRes.payload).toEqual({ devices });

    gamepad.bluetooth.scan.mockResolvedValueOnce([]);
    const customRes = makeRes();
    await scanBluetooth({ body: { duration: 15 } }, customRes);
    expect(gamepad.bluetooth.scan).toHaveBeenCalledWith(15);

    gamepad.bluetooth.scan.mockRejectedValueOnce(new Error('Adapter busy'));
    const errRes = makeRes();
    await scanBluetooth({ body: {} }, errRes);
    expect(errRes.statusCode).toBe(400);
    expect(errRes.payload).toEqual({ msg: 'Adapter busy' });
  });

  test('connectBluetooth, disconnectBluetooth, and removeBluetooth handle success and errors', async () => {
    const mac = 'AA:BB:CC:DD:EE:01';
    const device = { mac, name: 'Pad', connected: true };

    gamepad.bluetooth.connect.mockResolvedValueOnce(device);
    const connOk = makeRes();
    await connectBluetooth({ body: { mac } }, connOk);
    expect(gamepad.bluetooth.connect).toHaveBeenCalledWith(mac);
    expect(connOk.statusCode).toBe(200);
    expect(connOk.payload).toEqual({ device });

    gamepad.bluetooth.connect.mockRejectedValueOnce(new Error('Pair failed'));
    const connErr = makeRes();
    await connectBluetooth({ body: { mac } }, connErr);
    expect(connErr.statusCode).toBe(400);
    expect(connErr.payload).toEqual({ msg: 'Pair failed' });

    gamepad.bluetooth.disconnect.mockResolvedValueOnce({ ...device, connected: false });
    const discOk = makeRes();
    await disconnectBluetooth({ body: { mac } }, discOk);
    expect(gamepad.bluetooth.disconnect).toHaveBeenCalledWith(mac);
    expect(discOk.statusCode).toBe(200);
    expect(discOk.payload).toEqual({ device: { ...device, connected: false } });

    gamepad.bluetooth.disconnect.mockRejectedValueOnce(new Error('Disconnect failed'));
    const discErr = makeRes();
    await disconnectBluetooth({ body: { mac } }, discErr);
    expect(discErr.statusCode).toBe(400);
    expect(discErr.payload).toEqual({ msg: 'Disconnect failed' });

    gamepad.bluetooth.remove.mockResolvedValueOnce({ removed: true });
    const remOk = makeRes();
    await removeBluetooth({ body: { mac } }, remOk);
    expect(gamepad.bluetooth.remove).toHaveBeenCalledWith(mac);
    expect(remOk.statusCode).toBe(200);
    expect(remOk.payload).toEqual({ removed: true });

    gamepad.bluetooth.remove.mockRejectedValueOnce(new Error('Remove failed'));
    const remErr = makeRes();
    await removeBluetooth({ body: { mac } }, remErr);
    expect(remErr.statusCode).toBe(400);
    expect(remErr.payload).toEqual({ msg: 'Remove failed' });
  });

  test('openDevice and closeDevice return device/state and handle errors', () => {
    const state = { activeDevicePath: '/dev/input/js0' };
    gamepad.openDevice.mockReturnValueOnce({ path: '/dev/input/js0' });
    gamepad.getState.mockReturnValue(state);

    const openOk = makeRes();
    openDevice({ body: { devicePath: '/dev/input/js0' } }, openOk);
    expect(gamepad.openDevice).toHaveBeenCalledWith('/dev/input/js0');
    expect(openOk.statusCode).toBe(200);
    expect(openOk.payload).toEqual({ device: { path: '/dev/input/js0' }, state });

    gamepad.openDevice.mockImplementationOnce(() => {
      throw new Error('Permission denied');
    });
    const openErr = makeRes();
    openDevice({ body: { devicePath: '/dev/input/js0' } }, openErr);
    expect(openErr.statusCode).toBe(400);
    expect(openErr.payload).toEqual({ msg: 'Permission denied' });

    const closeOk = makeRes();
    closeDevice({}, closeOk);
    expect(gamepad.closeDevice).toHaveBeenCalledTimes(1);
    expect(closeOk.statusCode).toBe(200);
    expect(closeOk.payload).toEqual({ state });

    gamepad.closeDevice.mockImplementationOnce(() => {
      throw new Error('Close error');
    });
    const closeErr = makeRes();
    closeDevice({}, closeErr);
    expect(closeErr.statusCode).toBe(400);
    expect(closeErr.payload).toEqual({ msg: 'Close error' });
  });

  test('setMode, setStepPreset, and updateConfig handle success and errors', () => {
    const state = { mode: 'test', stepPresetIndex: 2 };

    gamepad.setMode.mockReturnValueOnce(state);
    const modeOk = makeRes();
    setMode({ body: { mode: 'test' } }, modeOk);
    expect(gamepad.setMode).toHaveBeenCalledWith('test');
    expect(modeOk.statusCode).toBe(200);
    expect(modeOk.payload).toEqual({ state });

    gamepad.setMode.mockImplementationOnce(() => {
      throw new Error('Sticks not neutral');
    });
    const modeErr = makeRes();
    setMode({ body: { mode: 'live' } }, modeErr);
    expect(modeErr.statusCode).toBe(400);
    expect(modeErr.payload).toEqual({ msg: 'Sticks not neutral' });

    gamepad.setStepPreset.mockReturnValueOnce(state);
    const presetOk = makeRes();
    setStepPreset({ body: { stepPresetIndex: 2 } }, presetOk);
    expect(gamepad.setStepPreset).toHaveBeenCalledWith(2);
    expect(presetOk.statusCode).toBe(200);
    expect(presetOk.payload).toEqual({ state });

    gamepad.setStepPreset.mockImplementationOnce(() => {
      throw new Error('Invalid preset');
    });
    const presetErr = makeRes();
    setStepPreset({ body: { stepPresetIndex: 99 } }, presetErr);
    expect(presetErr.statusCode).toBe(400);
    expect(presetErr.payload).toEqual({ msg: 'Invalid preset' });

    gamepad.updateConfig.mockReturnValueOnce(state);
    const cfgOk = makeRes();
    updateConfig({ body: { safety: { deadzone: 0.3 } } }, cfgOk);
    expect(gamepad.updateConfig).toHaveBeenCalledWith({ safety: { deadzone: 0.3 } });
    expect(cfgOk.statusCode).toBe(200);
    expect(cfgOk.payload).toEqual({ state });

    gamepad.updateConfig.mockImplementationOnce(() => {
      throw new Error('Invalid config');
    });
    const cfgErr = makeRes();
    updateConfig({}, cfgErr);
    expect(gamepad.updateConfig).toHaveBeenCalledWith({});
    expect(cfgErr.statusCode).toBe(400);
    expect(cfgErr.payload).toEqual({ msg: 'Invalid config' });
  });

  test('startCapture, cancelCapture, resetMappings, and triggerEstop handle success and errors', () => {
    const state = { captureActionId: 'axisX' };

    gamepad.startCapture.mockReturnValueOnce(state);
    const startOk = makeRes();
    startCapture({ body: { actionId: 'axisX' } }, startOk);
    expect(gamepad.startCapture).toHaveBeenCalledWith('axisX');
    expect(startOk.statusCode).toBe(200);
    expect(startOk.payload).toEqual({ state });

    gamepad.startCapture.mockImplementationOnce(() => {
      throw new Error('Unknown action');
    });
    const startErr = makeRes();
    startCapture({ body: { actionId: 'bad' } }, startErr);
    expect(startErr.statusCode).toBe(400);
    expect(startErr.payload).toEqual({ msg: 'Unknown action' });

    gamepad.cancelCapture.mockReturnValueOnce({ captureActionId: null });
    const cancelOk = makeRes();
    cancelCapture({}, cancelOk);
    expect(cancelOk.statusCode).toBe(200);
    expect(cancelOk.payload).toEqual({ state: { captureActionId: null } });

    gamepad.cancelCapture.mockImplementationOnce(() => {
      throw new Error('Cancel failed');
    });
    const cancelErr = makeRes();
    cancelCapture({}, cancelErr);
    expect(cancelErr.statusCode).toBe(400);
    expect(cancelErr.payload).toEqual({ msg: 'Cancel failed' });

    gamepad.resetMappings.mockReturnValueOnce({ mappings: {} });
    const resetOk = makeRes();
    resetMappings({}, resetOk);
    expect(resetOk.statusCode).toBe(200);
    expect(resetOk.payload).toEqual({ state: { mappings: {} } });

    gamepad.resetMappings.mockImplementationOnce(() => {
      throw new Error('Reset failed');
    });
    const resetErr = makeRes();
    resetMappings({}, resetErr);
    expect(resetErr.statusCode).toBe(400);
    expect(resetErr.payload).toEqual({ msg: 'Reset failed' });

    gamepad.triggerEstop.mockReturnValueOnce({ mode: 'disarmed' });
    const estopOk = makeRes();
    triggerEstop({}, estopOk);
    expect(gamepad.triggerEstop).toHaveBeenCalledWith('UI');
    expect(estopOk.statusCode).toBe(200);
    expect(estopOk.payload).toEqual({ state: { mode: 'disarmed' } });

    gamepad.triggerEstop.mockImplementationOnce(() => {
      throw new Error('E-Stop failed');
    });
    const estopErr = makeRes();
    triggerEstop({}, estopErr);
    expect(estopErr.statusCode).toBe(400);
    expect(estopErr.payload).toEqual({ msg: 'E-Stop failed' });
  });
});
