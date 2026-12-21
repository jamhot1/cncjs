import classNames from 'classnames';
import React, { PureComponent } from 'react';
import api from 'app/api';
import { Button, ButtonGroup } from 'app/components/Buttons';
import i18n from 'app/lib/i18n';
import styles from './index.styl';

const ACTION_ROWS = [
  { id: 'axisX', label: 'Axis X Jog', type: 'axis' },
  { id: 'axisY', label: 'Axis Y Jog', type: 'axis' },
  { id: 'axisZ', label: 'Axis Z Jog', type: 'axis' },
  { id: 'deadman', label: 'Deadman Enable', type: 'button' },
  { id: 'estop', label: 'E-Stop (Reset)', type: 'button' },
  { id: 'jogXMinus', label: 'Step X-', type: 'button' },
  { id: 'jogXPlus', label: 'Step X+', type: 'button' },
  { id: 'jogYMinus', label: 'Step Y-', type: 'button' },
  { id: 'jogYPlus', label: 'Step Y+', type: 'button' },
  { id: 'jogZMinus', label: 'Step Z-', type: 'button' },
  { id: 'jogZPlus', label: 'Step Z+', type: 'button' },
  { id: 'stepDown', label: 'Step Preset Down', type: 'button' },
  { id: 'stepUp', label: 'Step Preset Up', type: 'button' },
  { id: 'zeroXY', label: 'Zero XY', type: 'button' },
  { id: 'zeroZ', label: 'Zero Z', type: 'button' },
  { id: 'homing', label: 'Homing', type: 'button' },
  { id: 'unlock', label: 'Unlock', type: 'button' },
];

const getErrorMessage = (res) => {
  if (res && res.body && res.body.msg) {
    return res.body.msg;
  }
  if (res && res.text) {
    return res.text;
  }
  return i18n._('Request failed.');
};

class Gamepad extends PureComponent {
  pollTimer = null;

  polling = false;

  mounted = false;

  state = {
    loading: true,
    busy: false,
    scanning: false,
    error: '',
    bluetooth: {
      supported: false,
      available: false,
      powered: false,
      scanning: false,
      alias: '',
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
    gamepadState: {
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
    safetyDraft: null,
    safetyDirty: false,
  };

  componentDidMount() {
    this.mounted = true;
    this.fetchStatus();
    this.scheduleNextPoll();
  }

  componentWillUnmount() {
    this.mounted = false;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  scheduleNextPoll() {
    if (!this.mounted) {
      return;
    }
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
    }
    const { gamepadState } = this.state;
    const fast = Boolean(gamepadState.captureActionId || gamepadState.mode !== 'disarmed');
    const interval = fast ? 150 : 500;
    this.pollTimer = setTimeout(() => {
      this.fetchStatus().then(() => {
        this.scheduleNextPoll();
      });
    }, interval);
  }

  fetchStatus = () => {
    if (this.polling) {
      return Promise.resolve();
    }
    this.polling = true;
    return api.gamepad.getStatus()
      .then((res) => {
        if (!this.mounted) {
          return;
        }
        const body = res.body || {};
        const nextGamepadState = body.state || this.state.gamepadState;
        this.setState((prev) => ({
          loading: false,
          error: '',
          bluetooth: body.bluetooth || prev.bluetooth,
          bluetoothDevices: Array.isArray(body.bluetoothDevices) ? body.bluetoothDevices : [],
          hostDevices: Array.isArray(body.hostDevices) ? body.hostDevices : [],
          controller: body.controller || prev.controller,
          gamepadState: nextGamepadState,
          safetyDraft: prev.safetyDirty ? prev.safetyDraft : { ...nextGamepadState.safety },
        }));
      })
      .catch((res) => {
        if (!this.mounted) {
          return;
        }
        this.setState({
          loading: false,
          error: getErrorMessage(res),
        });
      })
      .then(() => {
        this.polling = false;
      });
  };

  runAction = (promiseFn, opts = {}) => {
    if (this.state.busy && !opts.allowConcurrent) {
      return;
    }
    this.setState({ busy: true, error: '' });
    promiseFn()
      .then(() => this.fetchStatus())
      .catch((res) => {
        if (this.mounted) {
          this.setState({ error: getErrorMessage(res) });
        }
      })
      .then(() => {
        if (this.mounted) {
          this.setState({ busy: false });
        }
      });
  };

  handleScan = () => {
    if (this.state.scanning) {
      return;
    }
    this.setState({ scanning: true, error: '' });
    api.gamepad.scanBluetooth(10)
      .then(() => this.fetchStatus())
      .catch((res) => {
        if (this.mounted) {
          this.setState({ error: getErrorMessage(res) });
        }
      })
      .then(() => {
        if (this.mounted) {
          this.setState({ scanning: false });
        }
      });
  };

  handleToggleInvert = (actionId) => {
    const current = this.state.gamepadState.mappings[actionId];
    if (!current || current.type !== 'axis') {
      return;
    }
    this.runAction(() => api.gamepad.updateConfig({
      mappings: {
        [actionId]: {
          ...current,
          inverted: !current.inverted,
        },
      },
    }));
  };

  handleClearMapping = (actionId) => {
    this.runAction(() => api.gamepad.updateConfig({
      mappings: {
        [actionId]: null,
      },
    }));
  };

  handleSafetyFieldChange = (field) => (event) => {
    const value = event.currentTarget.value;
    this.setState((prev) => ({
      safetyDirty: true,
      safetyDraft: {
        ...(prev.safetyDraft || prev.gamepadState.safety),
        [field]: value,
      },
    }));
  };

  handleSafetyCheckboxChange = (field) => (event) => {
    const checked = event.currentTarget.checked;
    this.setState((prev) => ({
      safetyDirty: true,
      safetyDraft: {
        ...(prev.safetyDraft || prev.gamepadState.safety),
        [field]: checked,
      },
    }));
  };

  handleSaveSafety = () => {
    const draft = this.state.safetyDraft;
    if (!draft) {
      return;
    }
    this.runAction(() => api.gamepad.updateConfig({
      safety: {
        requireDeadman: Boolean(draft.requireDeadman),
        requireNeutralOnArm: Boolean(draft.requireNeutralOnArm),
        softLimitGuard: Boolean(draft.softLimitGuard),
        deadzone: Number(draft.deadzone),
        maxXYFeedrate: Number(draft.maxXYFeedrate),
        maxZFeedrate: Number(draft.maxZFeedrate),
        maxStepMetric: Number(draft.maxStepMetric),
        maxStepImperial: Number(draft.maxStepImperial),
        watchdogTimeoutMs: Number(draft.watchdogTimeoutMs),
      },
    }).then(() => {
      if (this.mounted) {
        this.setState({ safetyDirty: false });
      }
    }));
  };

  renderBinding(mapping) {
    if (!mapping) {
      return <span className={styles.muted}>{i18n._('Unbound')}</span>;
    }
    if (mapping.type === 'axis') {
      const dir = mapping.inverted ? i18n._('Inverted') : i18n._('Normal');
      return `${i18n._('Axis')} ${mapping.index} (${dir})`;
    }
    return `${i18n._('Button')} ${mapping.index}`;
  }

  renderHeader() {
    const { controller, gamepadState, busy } = this.state;
    const { mode, activeDevicePath, deadmanHeld } = gamepadState;
    const isLive = mode === 'live';
    const isTest = mode === 'test';
    const stepLabels = [
      controller.units === 'in' ? '0.005 in' : '0.1 mm',
      controller.units === 'in' ? '0.05 in' : '1 mm',
      controller.units === 'in' ? '0.5 in' : '10 mm',
    ];

    return (
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 className={styles.title}>{i18n._('Bluetooth Controller & Gamepad')}</h2>
          <div className={styles.statusPills}>
            <span
              className={classNames(styles.pill, {
                [styles.pillOk]: controller.connected,
                [styles.pillWarn]: !controller.connected,
              })}
            >
              {controller.connected
                ? `${controller.type} · ${controller.port} (${controller.activeState || controller.workflowState})`
                : i18n._('No CNC controller connected')}
            </span>
            <span
              className={classNames(styles.pill, {
                [styles.pillOk]: Boolean(activeDevicePath),
              })}
            >
              {activeDevicePath || i18n._('No joystick active')}
            </span>
            <span
              className={classNames(styles.pill, {
                [styles.pillDanger]: isLive,
                [styles.pillWarn]: isTest,
              })}
            >
              {isLive && i18n._('LIVE ARMED')}
              {isTest && i18n._('TEST DRY-RUN')}
              {!isLive && !isTest && i18n._('DISARMED')}
            </span>
            <span
              className={classNames(styles.pill, {
                [styles.pillOk]: deadmanHeld,
              })}
            >
              {deadmanHeld ? i18n._('Deadman: HELD') : i18n._('Deadman: Released')}
            </span>
          </div>
        </div>
        <div className={styles.controlBar}>
          <ButtonGroup btnSize="sm">
            <Button
              btnStyle={mode === 'disarmed' ? 'primary' : 'default'}
              disabled={busy}
              onClick={() => this.runAction(() => api.gamepad.setMode('disarmed'))}
            >
              {i18n._('Disarm')}
            </Button>
            <Button
              btnStyle={mode === 'test' ? 'primary' : 'default'}
              disabled={busy}
              onClick={() => this.runAction(() => api.gamepad.setMode('test'))}
            >
              {i18n._('Test Mode')}
            </Button>
            <Button
              btnStyle={mode === 'live' ? 'danger' : 'default'}
              disabled={busy}
              onClick={() => this.runAction(() => api.gamepad.setMode('live'))}
            >
              {i18n._('Arm Live')}
            </Button>
          </ButtonGroup>
          <ButtonGroup btnSize="sm">
            {stepLabels.map((label, idx) => (
              <Button
                key={label}
                btnStyle={gamepadState.stepPresetIndex === idx ? 'primary' : 'default'}
                disabled={busy}
                onClick={() => this.runAction(() => api.gamepad.setStepPreset(idx))}
              >
                {label}
              </Button>
            ))}
          </ButtonGroup>
          <Button
            btnStyle="danger"
            btnSize="sm"
            onClick={() => this.runAction(() => api.gamepad.triggerEstop(), { allowConcurrent: true })}
          >
            {i18n._('E-Stop')}
          </Button>
        </div>
      </div>
    );
  }

  renderBluetoothCard() {
    const { bluetooth, bluetoothDevices, hostDevices, gamepadState, scanning, busy } = this.state;

    return (
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{i18n._('Bluetooth Pairing (Host BlueZ)')}</h3>
          <div className={styles.deviceActions}>
            <Button
              btnSize="xs"
              btnStyle="primary"
              disabled={!bluetooth.available || scanning}
              onClick={this.handleScan}
            >
              {scanning ? i18n._('Scanning...') : i18n._('Scan (10s)')}
            </Button>
            <Button
              btnSize="xs"
              onClick={this.fetchStatus}
            >
              {i18n._('Refresh')}
            </Button>
          </div>
        </div>
        {!bluetooth.available && (
          <p className={styles.muted}>
            {bluetooth.message || i18n._('Bluetooth adapter unavailable.')}
          </p>
        )}
        {bluetooth.available && (
          <p className={styles.muted}>
            {i18n._('Adapter')}: {bluetooth.alias || 'hci0'} · {bluetooth.powered ? i18n._('Powered On') : i18n._('Powered Off')}
          </p>
        )}
        <div className={styles.deviceList}>
          {bluetoothDevices.length === 0 && (
            <div className={styles.muted}>
              {i18n._('No Bluetooth devices found. Put your controller into pairing mode and click Scan (10s).')}
            </div>
          )}
          {bluetoothDevices.map((dev) => (
            <div key={dev.mac} className={styles.deviceRow}>
              <div className={styles.deviceInfo}>
                <span className={styles.deviceName}>{dev.name}</span>
                <span className={styles.deviceMeta}>{dev.mac}</span>
                <div className={styles.statusPills}>
                  {dev.connected && <span className={classNames(styles.pill, styles.pillOk)}>{i18n._('Connected')}</span>}
                  {dev.paired && <span className={styles.pill}>{i18n._('Paired')}</span>}
                  {dev.trusted && <span className={styles.pill}>{i18n._('Trusted')}</span>}
                </div>
              </div>
              <div className={styles.deviceActions}>
                {!dev.connected && (
                  <Button
                    btnSize="xs"
                    btnStyle="primary"
                    disabled={busy}
                    onClick={() => this.runAction(() => api.gamepad.connectBluetooth(dev.mac))}
                  >
                    {i18n._('Pair & Connect')}
                  </Button>
                )}
                {dev.connected && (
                  <Button
                    btnSize="xs"
                    disabled={busy}
                    onClick={() => this.runAction(() => api.gamepad.disconnectBluetooth(dev.mac))}
                  >
                    {i18n._('Disconnect')}
                  </Button>
                )}
                <Button
                  btnSize="xs"
                  btnStyle="danger"
                  disabled={busy}
                  onClick={() => this.runAction(() => api.gamepad.removeBluetooth(dev.mac))}
                >
                  {i18n._('Remove')}
                </Button>
              </div>
            </div>
          ))}
        </div>

        <hr />

        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{i18n._('Linux Joystick Devices (/dev/input/js*)')}</h3>
        </div>
        <div className={styles.deviceList}>
          {hostDevices.length === 0 && (
            <div className={styles.muted}>
              {i18n._('No /dev/input/js* joystick devices detected. Pair a Bluetooth controller or plug in a USB gamepad.')}
            </div>
          )}
          {hostDevices.map((dev) => {
            const isActive = gamepadState.activeDevicePath === dev.path;
            return (
              <div key={dev.path} className={styles.deviceRow}>
                <div className={styles.deviceInfo}>
                  <span className={styles.deviceName}>{dev.name}</span>
                  <span className={styles.deviceMeta}>{dev.path}</span>
                </div>
                <div className={styles.deviceActions}>
                  {!isActive && (
                    <Button
                      btnSize="xs"
                      btnStyle="primary"
                      disabled={busy}
                      onClick={() => this.runAction(() => api.gamepad.openDevice(dev.path))}
                    >
                      {i18n._('Connect')}
                    </Button>
                  )}
                  {isActive && (
                    <Button
                      btnSize="xs"
                      disabled={busy}
                      onClick={() => this.runAction(() => api.gamepad.closeDevice())}
                    >
                      {i18n._('Disconnect')}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  renderMonitorCard() {
    const { gamepadState } = this.state;
    const pad = gamepadState.gamepad;
    const axes = (pad && Array.isArray(pad.axes)) ? pad.axes : [];
    const buttons = (pad && Array.isArray(pad.buttons)) ? pad.buttons : [];
    const dryRunLog = Array.isArray(gamepadState.dryRunLog) ? gamepadState.dryRunLog : [];

    return (
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{i18n._('Live Input Monitor & Dry-Run Log')}</h3>
          <span className={styles.muted}>
            {gamepadState.sticksNeutral ? i18n._('Sticks Centered') : `${i18n._('Active Axes')}: ${gamepadState.activeAxes.join(', ')}`}
          </span>
        </div>

        {!pad && (
          <p className={styles.muted}>
            {i18n._('Connect a joystick device to inspect live axes and button presses.')}
          </p>
        )}

        {axes.length > 0 && (
          <div className={styles.axisList}>
            {axes.map((val, idx) => {
              const clamped = Math.max(-1, Math.min(1, Number(val) || 0));
              const pct = Math.abs(clamped) * 50;
              const left = clamped < 0 ? 50 - pct : 50;
              const axisKey = `axis-${idx}`;
              return (
                <div key={axisKey} className={styles.axisRow}>
                  <span className={styles.axisLabel}>A{idx}</span>
                  <div className={styles.axisTrack}>
                    <div className={styles.axisCenter} />
                    <div
                      className={styles.axisFill}
                      style={{ left: `${left}%`, width: `${pct}%` }}
                    />
                  </div>
                  <span className={styles.axisVal}>{clamped.toFixed(2)}</span>
                </div>
              );
            })}
          </div>
        )}

        {buttons.length > 0 && (
          <div className={styles.buttonGrid}>
            {buttons.map((btn, idx) => {
              const pressed = Boolean(btn && btn.pressed);
              const btnKey = `btn-${idx}`;
              return (
                <span
                  key={btnKey}
                  className={classNames(styles.btnChip, {
                    [styles.btnChipActive]: pressed,
                  })}
                >
                  B{idx}
                </span>
              );
            })}
          </div>
        )}

        <h4 className={styles.cardTitle} style={{ marginTop: 10, marginBottom: 6 }}>
          {i18n._('Dry-Run Simulated Command Log')}
        </h4>
        <div className={styles.dryLog}>
          {dryRunLog.length === 0 && (
            <span className={styles.muted}>
              {i18n._('Switch to Test Mode and press buttons or move sticks to verify commands safely.')}
            </span>
          )}
          {dryRunLog.map((entry) => (
            <div key={`${entry.timestamp}-${entry.action}-${entry.command}`}>
              [{new Date(entry.timestamp).toLocaleTimeString()}] {entry.action}: <strong>{entry.command}</strong>
            </div>
          ))}
        </div>
      </div>
    );
  }

  renderMappingsCard() {
    const { gamepadState, busy } = this.state;
    const { mappings, captureActionId } = gamepadState;

    return (
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{i18n._('Button & Axis Mapping')}</h3>
          <div className={styles.deviceActions}>
            {captureActionId && (
              <Button
                btnSize="xs"
                btnStyle="warning"
                onClick={() => this.runAction(() => api.gamepad.cancelCapture())}
              >
                {i18n._('Cancel Capture')}
              </Button>
            )}
            <Button
              btnSize="xs"
              disabled={busy}
              onClick={() => this.runAction(() => api.gamepad.resetMappings())}
            >
              {i18n._('Reset Defaults')}
            </Button>
          </div>
        </div>
        <table className={styles.mappingTable}>
          <thead>
            <tr>
              <th>{i18n._('Action')}</th>
              <th>{i18n._('Binding')}</th>
              <th>{i18n._('Controls')}</th>
            </tr>
          </thead>
          <tbody>
            {ACTION_ROWS.map((row) => {
              const mapping = mappings[row.id];
              const isCapturing = captureActionId === row.id;
              return (
                <tr key={row.id}>
                  <td>{i18n._(row.label)}</td>
                  <td>
                    {isCapturing
                      ? <strong>{i18n._('Press input on controller...')}</strong>
                      : this.renderBinding(mapping)}
                  </td>
                  <td>
                    <div className={styles.deviceActions}>
                      {row.type === 'axis' && mapping && (
                        <label className={styles.checkboxLabel}>
                          <input
                            type="checkbox"
                            checked={Boolean(mapping.inverted)}
                            onChange={() => this.handleToggleInvert(row.id)}
                          />
                          <span>{i18n._('Invert')}</span>
                        </label>
                      )}
                      <Button
                        btnSize="xs"
                        btnStyle={isCapturing ? 'primary' : 'default'}
                        disabled={busy}
                        onClick={() => this.runAction(() => api.gamepad.startCapture(row.id))}
                      >
                        {i18n._('Capture')}
                      </Button>
                      <Button
                        btnSize="xs"
                        disabled={busy || !mapping}
                        onClick={() => this.handleClearMapping(row.id)}
                      >
                        {i18n._('Clear')}
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  renderSafetyCard() {
    const { safetyDraft, safetyDirty, busy } = this.state;
    const safety = safetyDraft || this.state.gamepadState.safety;

    return (
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 className={styles.cardTitle}>{i18n._('Safety Interlocks & Feed Limits')}</h3>
          <Button
            btnSize="xs"
            btnStyle="primary"
            disabled={busy || !safetyDirty}
            onClick={this.handleSaveSafety}
          >
            {i18n._('Save Safety Settings')}
          </Button>
        </div>
        <div className={styles.checkboxList}>
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={Boolean(safety.requireDeadman)}
              onChange={this.handleSafetyCheckboxChange('requireDeadman')}
            />
            <span>{i18n._('Require deadman button held to jog')}</span>
          </label>
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={Boolean(safety.requireNeutralOnArm)}
              onChange={this.handleSafetyCheckboxChange('requireNeutralOnArm')}
            />
            <span>{i18n._('Require centered sticks before arming Live mode')}</span>
          </label>
          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={Boolean(safety.softLimitGuard)}
              onChange={this.handleSafetyCheckboxChange('softLimitGuard')}
            />
            <span>{i18n._('Enforce Grbl soft limits guard ($20/$23/$130-$132)')}</span>
          </label>
        </div>
        <div className={styles.formGrid}>
          <label className={styles.field}>
            <span>{i18n._('Stick Deadzone (0–0.8)')}</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="0.8"
              className={styles.fieldInput}
              value={safety.deadzone}
              onChange={this.handleSafetyFieldChange('deadzone')}
            />
          </label>
          <label className={styles.field}>
            <span>{i18n._('Watchdog Timeout (ms)')}</span>
            <input
              type="number"
              step="100"
              min="200"
              max="10000"
              className={styles.fieldInput}
              value={safety.watchdogTimeoutMs}
              onChange={this.handleSafetyFieldChange('watchdogTimeoutMs')}
            />
          </label>
          <label className={styles.field}>
            <span>{i18n._('Max XY Feedrate (mm/min)')}</span>
            <input
              type="number"
              step="50"
              min="10"
              className={styles.fieldInput}
              value={safety.maxXYFeedrate}
              onChange={this.handleSafetyFieldChange('maxXYFeedrate')}
            />
          </label>
          <label className={styles.field}>
            <span>{i18n._('Max Z Feedrate (mm/min)')}</span>
            <input
              type="number"
              step="25"
              min="10"
              className={styles.fieldInput}
              value={safety.maxZFeedrate}
              onChange={this.handleSafetyFieldChange('maxZFeedrate')}
            />
          </label>
          <label className={styles.field}>
            <span>{i18n._('Max Step (mm)')}</span>
            <input
              type="number"
              step="0.5"
              min="0.01"
              className={styles.fieldInput}
              value={safety.maxStepMetric}
              onChange={this.handleSafetyFieldChange('maxStepMetric')}
            />
          </label>
          <label className={styles.field}>
            <span>{i18n._('Max Step (in)')}</span>
            <input
              type="number"
              step="0.05"
              min="0.001"
              className={styles.fieldInput}
              value={safety.maxStepImperial}
              onChange={this.handleSafetyFieldChange('maxStepImperial')}
            />
          </label>
        </div>
      </div>
    );
  }

  render() {
    const { error, gamepadState } = this.state;
    const alert = gamepadState.alert;

    return (
      <div className={styles.gamepadPage}>
        {this.renderHeader()}

        {error && (
          <div className={classNames(styles.alert, styles.alertDanger)}>
            {error}
          </div>
        )}
        {alert && alert.message && (
          <div
            className={classNames(styles.alert, {
              [styles.alertSuccess]: alert.level === 'success',
              [styles.alertWarning]: alert.level === 'warning',
              [styles.alertDanger]: alert.level === 'danger',
            })}
          >
            {alert.message}
          </div>
        )}

        <div className={styles.gridTwo}>
          {this.renderBluetoothCard()}
          {this.renderMonitorCard()}
        </div>

        <div className={styles.gridTwo}>
          {this.renderMappingsCard()}
          {this.renderSafetyCard()}
        </div>
      </div>
    );
  }
}

export default Gamepad;
