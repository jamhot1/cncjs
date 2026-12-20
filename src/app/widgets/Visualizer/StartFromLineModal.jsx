import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import { Button } from 'app/components/Buttons';
import Modal from 'app/components/Modal';
import i18n from 'app/lib/i18n';
import {
  WARNING_CODES,
  buildStartFromLinePlan,
  parseNonEmptyLines,
} from '../../../server/lib/start-from-line';
import styles from './start-from-line.styl';

const formatWarningMessage = (warning) => {
  const { code, params = {} } = warning;
  switch (code) {
    case WARNING_CODES.TOOL_VERIFY:
      return i18n._('Verify that tool T{{tool}} is installed and its Z zero is set correctly.', { tool: params.tool });
    case WARNING_CODES.NO_UNITS_SPECIFIED:
      return i18n._('No G20/G21 units command was found before this line. Assuming {{units}}.', { units: params.units });
    case WARNING_CODES.SPINDLE_NO_SPEED:
      return i18n._('Spindle {{spindle}} is active without a preceding S speed. Enter an RPM below before starting.', { spindle: params.spindle });
    case WARNING_CODES.MISSING_FEEDRATE:
      return i18n._('A cutting move ({{motion}}) will run without a detected feedrate. Enter a feedrate below.', { motion: params.motion });
    case WARNING_CODES.INCREMENTAL_MODE:
      return i18n._('Program is in incremental mode (G91). Safe positioning runs in G90 and restores G91 before resuming.');
    case WARNING_CODES.ARC_START:
      return i18n._('Starting on an arc move ({{motion}}). Verify the entry XY/Z position carefully before cutting.');
    case WARNING_CODES.TARGET_BELOW_ZERO:
      return i18n._('Entry Z ({{z}} {{units}}) is below Z0. Verify the tool path is clear before plunging.', { z: params.z, units: params.units });
    case WARNING_CODES.CLEARANCE_BELOW_TARGET:
      return i18n._('Clearance Z ({{clearanceZ}} {{units}}) is at or below the entry Z ({{targetZ}} {{units}}). Raise clearance Z for safe travel.', {
        clearanceZ: params.clearanceZ,
        targetZ: params.targetZ,
        units: params.units,
      });
    default:
      return code;
  }
};

class StartFromLineModal extends PureComponent {
  static propTypes = {
    state: PropTypes.object.isRequired,
    actions: PropTypes.object.isRequired,
    canRun: PropTypes.bool,
    analysis: PropTypes.object,
  };

  constructor(props) {
    super(props);
    const defaults = props.analysis && props.analysis.valid ? props.analysis.suggestedDefaults : {};
    this.state = {
      clearanceZ: defaults.clearanceZ !== undefined ? String(defaults.clearanceZ) : '5',
      plungeFeedrate: defaults.plungeFeedrate !== undefined ? String(defaults.plungeFeedrate) : '100',
      feedrate: defaults.feedrate !== null && defaults.feedrate !== undefined ? String(defaults.feedrate) : '',
      spindleSpeed: defaults.spindleSpeed !== null && defaults.spindleSpeed !== undefined ? String(defaults.spindleSpeed) : '',
      spindleDelay: defaults.spindleDelay !== undefined ? String(defaults.spindleDelay) : '0',
      restoreSpindle: Boolean(defaults.restoreSpindle),
      restoreCoolant: Boolean(defaults.restoreCoolant),
    };
  }

  handleFieldChange = (field) => (event) => {
    this.setState({ [field]: event.currentTarget.value });
  };

  handleCheckboxChange = (field) => (event) => {
    this.setState({ [field]: event.currentTarget.checked });
  };

  getPlanOptions() {
    const { state } = this.props;
    const {
      clearanceZ,
      plungeFeedrate,
      feedrate,
      spindleSpeed,
      spindleDelay,
      restoreSpindle,
      restoreCoolant,
    } = this.state;

    return {
      startLine: state.startFromLine.startLine,
      controllerType: state.controller.type || 'Grbl',
      initialUnits: state.units === 'in' ? 'in' : 'mm',
      clearanceZ: clearanceZ.trim() === '' ? NaN : Number(clearanceZ),
      plungeFeedrate: plungeFeedrate.trim() === '' ? NaN : Number(plungeFeedrate),
      feedrate: feedrate.trim() === '' ? null : Number(feedrate),
      spindleSpeed: spindleSpeed.trim() === '' ? null : Number(spindleSpeed),
      spindleDelay: spindleDelay.trim() === '' ? NaN : Number(spindleDelay),
      restoreSpindle,
      restoreCoolant,
    };
  }

  handleConfirmStart = () => {
    const { actions, state } = this.props;
    const planOptions = this.getPlanOptions();
    const plan = buildStartFromLinePlan(state.gcode.content, planOptions);
    if (!plan.valid) {
      return;
    }
    actions.startFromLine(planOptions);
  };

  renderSnippet() {
    const { state } = this.props;
    const startLine = state.startFromLine.startLine;
    const { lines, userLineCount } = parseNonEmptyLines(state.gcode.content);
    const startIdx = Math.max(0, startLine - 3);
    const endIdx = Math.min(userLineCount - 1, startLine);
    const rows = [];

    for (let i = startIdx; i <= endIdx; i++) {
      const isTarget = i === startLine - 1;
      rows.push(
        <div
          key={i}
          className={classNames(
            styles.modalSnippetLine,
            { [styles.modalSnippetActive]: isTarget }
          )}
        >
          <span className={styles.modalSnippetNum}>{i + 1}</span>
          <span>{lines[i]}</span>
        </div>
      );
    }

    return (
      <div className={styles.modalSection}>
        <h5 className={styles.modalSectionTitle}>{i18n._('Target G-code')}</h5>
        <div className={styles.modalSnippet}>
          {rows}
        </div>
      </div>
    );
  }

  render() {
    const { state, actions, canRun, analysis } = this.props;
    const planOptions = this.getPlanOptions();
    const plan = buildStartFromLinePlan(state.gcode.content, planOptions);
    const startLine = state.startFromLine.startLine;
    const units = analysis && analysis.valid ? analysis.units : 'mm';
    const decimals = units === 'in' ? 4 : 3;
    const modalState = analysis && analysis.valid ? analysis.modal : {};
    const pos = analysis && analysis.valid ? analysis.position : { x: 0, y: 0, z: 0 };
    let warnings = [];
    if (plan.valid) {
      warnings = plan.warnings;
    } else if (analysis && analysis.valid) {
      warnings = analysis.warnings;
    }
    const spindleActive = modalState.spindle === 'M3' || modalState.spindle === 'M4';
    const coolantActive = Array.isArray(modalState.coolant) && modalState.coolant.length > 0;
    const preambleText = plan.valid
      ? plan.preamble.concat([`; --- ${i18n._('Resume at line {{line}}', { line: startLine })} ---`, analysis.targetLine]).join('\n')
      : '';

    return (
      <Modal
        disableOverlay
        size="md"
        onClose={actions.closeModal}
      >
        <Modal.Header>
          <Modal.Title>
            {i18n._('Start from Line {{line}}', { line: startLine })}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {this.renderSnippet()}

          <div className={styles.modalSection}>
            <h5 className={styles.modalSectionTitle}>{i18n._('Detected Modal State & Entry Position')}</h5>
            <div className={styles.modalStateGrid}>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('Entry X')}</span>
                <span className={styles.modalStateValue}>{pos.x.toFixed(decimals)} {units}</span>
              </div>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('Entry Y')}</span>
                <span className={styles.modalStateValue}>{pos.y.toFixed(decimals)} {units}</span>
              </div>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('Entry Z')}</span>
                <span className={styles.modalStateValue}>{pos.z.toFixed(decimals)} {units}</span>
              </div>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('Units')}</span>
                <span className={styles.modalStateValue}>{modalState.units || i18n._('Default ({{units}})', { units })}</span>
              </div>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('WCS')}</span>
                <span className={styles.modalStateValue}>{modalState.wcs || i18n._('Current')}</span>
              </div>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('Plane / Mode')}</span>
                <span className={styles.modalStateValue}>
                  {modalState.plane || '—'} / {modalState.distance || 'G90'}
                </span>
              </div>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('Spindle')}</span>
                <span className={styles.modalStateValue}>
                  {spindleActive ? modalState.spindle : i18n._('Off')}
                </span>
              </div>
              <div className={styles.modalStateCell}>
                <span className={styles.modalStateLabel}>{i18n._('Coolant / Tool')}</span>
                <span className={styles.modalStateValue}>
                  {coolantActive ? modalState.coolant.join(' ') : i18n._('Off')}
                  {' / '}
                  {analysis && analysis.tool !== null ? `T${analysis.tool}` : '—'}
                </span>
              </div>
            </div>
          </div>

          <div className={styles.modalWarnings}>
            <div className={styles.modalWarningWarn}>
              {i18n._('Safety check: confirm workpiece clamps are clear, work zero is set, and the tool can safely retract to Clearance Z before starting.')}
            </div>
            {warnings.map((warning) => (
              <div
                key={`${warning.code}-${warning.severity}-${JSON.stringify(warning.params || {})}`}
                className={classNames({
                  [styles.modalWarningDanger]: warning.severity === 'danger',
                  [styles.modalWarningWarn]: warning.severity === 'warning',
                  [styles.modalWarningInfo]: warning.severity === 'info',
                })}
              >
                {formatWarningMessage(warning)}
              </div>
            ))}
          </div>

          <div className={styles.modalSection}>
            <h5 className={styles.modalSectionTitle}>{i18n._('Safety Recovery Parameters')}</h5>
            <div className={styles.modalFormGrid}>
              <label className={styles.modalField}>
                <span className={styles.modalFieldLabel}>
                  {i18n._('Clearance Z ({{units}})', { units })}
                </span>
                <input
                  type="number"
                  step="any"
                  className={styles.modalFieldInput}
                  value={this.state.clearanceZ}
                  onChange={this.handleFieldChange('clearanceZ')}
                />
              </label>
              <label className={styles.modalField}>
                <span className={styles.modalFieldLabel}>
                  {i18n._('Plunge Feedrate ({{units}}/min)', { units })}
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  className={styles.modalFieldInput}
                  value={this.state.plungeFeedrate}
                  onChange={this.handleFieldChange('plungeFeedrate')}
                />
              </label>
              <label className={styles.modalField}>
                <span className={styles.modalFieldLabel}>
                  {i18n._('Spindle Speed (RPM)')}
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  className={styles.modalFieldInput}
                  value={this.state.spindleSpeed}
                  disabled={!spindleActive || !this.state.restoreSpindle}
                  onChange={this.handleFieldChange('spindleSpeed')}
                />
              </label>
              <label className={styles.modalField}>
                <span className={styles.modalFieldLabel}>
                  {i18n._('Spindle Spin-up Dwell (s)')}
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  className={styles.modalFieldInput}
                  value={this.state.spindleDelay}
                  disabled={!spindleActive || !this.state.restoreSpindle}
                  onChange={this.handleFieldChange('spindleDelay')}
                />
              </label>
              <label className={styles.modalField}>
                <span className={styles.modalFieldLabel}>
                  {i18n._('Cutting Feedrate ({{units}}/min)', { units })}
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  className={styles.modalFieldInput}
                  value={this.state.feedrate}
                  onChange={this.handleFieldChange('feedrate')}
                />
              </label>
            </div>
            <div className={styles.modalCheckboxRow}>
              <label className={styles.modalCheckboxLabel}>
                <input
                  type="checkbox"
                  checked={this.state.restoreSpindle}
                  disabled={!spindleActive}
                  onChange={this.handleCheckboxChange('restoreSpindle')}
                />
                <span>{i18n._('Restore spindle ({{spindle}})', { spindle: spindleActive ? modalState.spindle : i18n._('Off') })}</span>
              </label>
              <label className={styles.modalCheckboxLabel}>
                <input
                  type="checkbox"
                  checked={this.state.restoreCoolant}
                  disabled={!coolantActive}
                  onChange={this.handleCheckboxChange('restoreCoolant')}
                />
                <span>{i18n._('Restore coolant')}</span>
              </label>
            </div>
            {!plan.valid && (
              <div className={styles.modalError}>
                {plan.error}
              </div>
            )}
          </div>

          {plan.valid && (
            <div className={styles.modalSection}>
              <h5 className={styles.modalSectionTitle}>{i18n._('Safety Preamble Preview')}</h5>
              <pre className={styles.modalPreamblePreview}>
                {preambleText}
              </pre>
            </div>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button onClick={actions.closeModal}>
            {i18n._('Cancel')}
          </Button>
          <Button
            disabled={!canRun}
            onClick={actions.startFromBeginning}
          >
            {i18n._('Start from Line 1')}
          </Button>
          <Button
            btnStyle="primary"
            disabled={!canRun || !plan.valid}
            onClick={this.handleConfirmStart}
          >
            {i18n._('Start from Line {{line}}', { line: startLine })}
          </Button>
        </Modal.Footer>
      </Modal>
    );
  }
}

export default StartFromLineModal;
