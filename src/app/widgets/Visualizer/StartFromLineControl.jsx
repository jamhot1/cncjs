import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import { Button, ButtonGroup } from 'app/components/Buttons';
import i18n from 'app/lib/i18n';
import styles from './start-from-line.styl';

class StartFromLineControl extends PureComponent {
  static propTypes = {
    state: PropTypes.object.isRequired,
    actions: PropTypes.object.isRequired,
    canRun: PropTypes.bool,
    analysis: PropTypes.object,
  };

  containerEl = null;

  setContainerRef = (node) => {
    this.containerEl = node;
  };

  stopEvent = (event) => {
    event.stopPropagation();
  };

  componentDidMount() {
    if (this.containerEl) {
      this.containerEl.addEventListener('mousedown', this.stopEvent);
      this.containerEl.addEventListener('wheel', this.stopEvent);
    }
  }

  componentWillUnmount() {
    if (this.containerEl) {
      this.containerEl.removeEventListener('mousedown', this.stopEvent);
      this.containerEl.removeEventListener('wheel', this.stopEvent);
    }
  }

  handleRangeChange = (event) => {
    const value = Number(event.currentTarget.value);
    if (Number.isFinite(value)) {
      this.props.actions.setStartLine(value);
    }
  };

  handleInputChange = (event) => {
    const value = parseInt(event.currentTarget.value, 10);
    if (Number.isFinite(value)) {
      this.props.actions.setStartLine(value);
    }
  };

  stepLine = (delta) => {
    const { state, actions } = this.props;
    const current = state.startFromLine.startLine;
    actions.setStartLine(current + delta);
  };

  render() {
    const { state, actions, canRun, analysis } = this.props;
    const { startLine, maxStartLine } = state.startFromLine;
    const targetLine = analysis && analysis.valid ? analysis.targetLine : '';
    const units = analysis && analysis.valid ? analysis.units : 'mm';
    const position = analysis && analysis.valid ? analysis.position : { x: 0, y: 0, z: 0 };
    const spindle = analysis && analysis.valid ? analysis.modal.spindle : 'M5';
    const spindleSpeed = analysis && analysis.valid ? analysis.spindleSpeed : null;
    const feedrate = analysis && analysis.valid ? analysis.feedrate : null;
    const isSpindleOn = spindle === 'M3' || spindle === 'M4';
    const decimals = units === 'in' ? 4 : 3;

    return (
      <div
        ref={this.setContainerRef}
        className={styles.scrubberBar}
        role="region"
        aria-label={i18n._('Start from line scrubber')}
      >
        <div className={styles.scrubberHeader}>
          <div className={styles.scrubberControls}>
            <span className={styles.scrubberLineTotal}>
              {i18n._('Line')}
            </span>
            <input
              type="number"
              className={styles.scrubberLineInput}
              aria-label={i18n._('Start line number')}
              min={1}
              max={maxStartLine}
              step={1}
              value={startLine}
              onChange={this.handleInputChange}
            />
            <span className={styles.scrubberLineTotal}>
              / {maxStartLine}
            </span>
            <ButtonGroup btnSize="xs">
              <Button
                aria-label={i18n._('Step back 10 lines')}
                disabled={startLine <= 1}
                onClick={() => this.stepLine(-10)}
              >
                -10
              </Button>
              <Button
                aria-label={i18n._('Previous line')}
                disabled={startLine <= 1}
                onClick={() => this.stepLine(-1)}
              >
                -1
              </Button>
              <Button
                aria-label={i18n._('Next line')}
                disabled={startLine >= maxStartLine}
                onClick={() => this.stepLine(1)}
              >
                +1
              </Button>
              <Button
                aria-label={i18n._('Step forward 10 lines')}
                disabled={startLine >= maxStartLine}
                onClick={() => this.stepLine(10)}
              >
                +10
              </Button>
            </ButtonGroup>
          </div>
          <div
            className={styles.scrubberCode}
            title={targetLine}
          >
            {targetLine || i18n._('—')}
          </div>
          <div className={styles.scrubberActions}>
            {startLine > 1 && (
              <Button
                btnSize="xs"
                onClick={actions.resetStartLine}
              >
                {i18n._('Reset')}
              </Button>
            )}
            {startLine > 1 && (
              <Button
                btnStyle="primary"
                btnSize="xs"
                disabled={!canRun}
                onClick={actions.openStartFromLineModal}
              >
                {i18n._('Start from Line {{line}}...', { line: startLine })}
              </Button>
            )}
          </div>
        </div>
        <input
          type="range"
          className={styles.scrubberRange}
          aria-label={i18n._('Scrub job start line')}
          min={1}
          max={maxStartLine}
          step={1}
          value={startLine}
          onChange={this.handleRangeChange}
        />
        <div className={styles.scrubberMeta}>
          <span className={styles.scrubberMetaItem}>
            {i18n._('Entry')}: X {position.x.toFixed(decimals)} Y {position.y.toFixed(decimals)} Z {position.z.toFixed(decimals)} {units}
          </span>
          <span className={styles.scrubberMetaItem}>
            {i18n._('Spindle')}: {isSpindleOn ? `${spindle}${spindleSpeed ? ` S${spindleSpeed}` : ''}` : i18n._('Off')}
            {' · '}
            {i18n._('Feed')}: {feedrate !== null ? `F${feedrate}` : i18n._('N/A')}
          </span>
        </div>
      </div>
    );
  }
}

export default StartFromLineControl;
