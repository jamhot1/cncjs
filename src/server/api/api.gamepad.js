import gamepad from '../services/gamepad';
import {
  ERR_BAD_REQUEST,
  ERR_INTERNAL_SERVER_ERROR,
} from '../constants';

const sendError = (res, err, status = ERR_BAD_REQUEST) => {
  res.status(status).send({
    msg: (err && err.message) || 'Gamepad operation failed',
  });
};

export const getStatus = async (req, res) => {
  try {
    const data = await gamepad.getFullStatus();
    res.send(data);
  } catch (err) {
    sendError(res, err, ERR_INTERNAL_SERVER_ERROR);
  }
};

export const scanBluetooth = async (req, res) => {
  try {
    const duration = req.body && req.body.duration !== undefined ? req.body.duration : 10;
    const devices = await gamepad.bluetooth.scan(duration);
    res.send({ devices });
  } catch (err) {
    sendError(res, err);
  }
};

export const connectBluetooth = async (req, res) => {
  try {
    const mac = req.body && req.body.mac;
    const device = await gamepad.bluetooth.connect(mac);
    res.send({ device });
  } catch (err) {
    sendError(res, err);
  }
};

export const disconnectBluetooth = async (req, res) => {
  try {
    const mac = req.body && req.body.mac;
    const device = await gamepad.bluetooth.disconnect(mac);
    res.send({ device });
  } catch (err) {
    sendError(res, err);
  }
};

export const removeBluetooth = async (req, res) => {
  try {
    const mac = req.body && req.body.mac;
    const result = await gamepad.bluetooth.remove(mac);
    res.send(result);
  } catch (err) {
    sendError(res, err);
  }
};

export const openDevice = (req, res) => {
  try {
    const devicePath = req.body && req.body.devicePath;
    const device = gamepad.openDevice(devicePath);
    res.send({ device, state: gamepad.getState() });
  } catch (err) {
    sendError(res, err);
  }
};

export const closeDevice = (req, res) => {
  try {
    gamepad.closeDevice();
    res.send({ state: gamepad.getState() });
  } catch (err) {
    sendError(res, err);
  }
};

export const setMode = (req, res) => {
  try {
    const mode = req.body && req.body.mode;
    const state = gamepad.setMode(mode);
    res.send({ state });
  } catch (err) {
    sendError(res, err);
  }
};

export const setStepPreset = (req, res) => {
  try {
    const stepPresetIndex = req.body && req.body.stepPresetIndex;
    const state = gamepad.setStepPreset(stepPresetIndex);
    res.send({ state });
  } catch (err) {
    sendError(res, err);
  }
};

export const updateConfig = (req, res) => {
  try {
    const state = gamepad.updateConfig(req.body || {});
    res.send({ state });
  } catch (err) {
    sendError(res, err);
  }
};

export const startCapture = (req, res) => {
  try {
    const actionId = req.body && req.body.actionId;
    const state = gamepad.startCapture(actionId);
    res.send({ state });
  } catch (err) {
    sendError(res, err);
  }
};

export const cancelCapture = (req, res) => {
  try {
    const state = gamepad.cancelCapture();
    res.send({ state });
  } catch (err) {
    sendError(res, err);
  }
};

export const resetMappings = (req, res) => {
  try {
    const state = gamepad.resetMappings();
    res.send({ state });
  } catch (err) {
    sendError(res, err);
  }
};

export const triggerEstop = (req, res) => {
  try {
    const state = gamepad.triggerEstop('UI');
    res.send({ state });
  } catch (err) {
    sendError(res, err);
  }
};
