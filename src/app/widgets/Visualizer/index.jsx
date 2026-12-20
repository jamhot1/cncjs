import chainedFunction from 'chained-function';
import classNames from 'classnames';
import ExpressionEvaluator from 'expr-eval';
import includes from 'lodash/includes';
import get from 'lodash/get';
import mapValues from 'lodash/mapValues';
import pubsub from 'pubsub-js';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import Anchor from 'app/components/Anchor';
import { Button } from 'app/components/Buttons';
import ModalTemplate from 'app/components/ModalTemplate';
import Modal from 'app/components/Modal';
import Widget from 'app/components/Widget';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import portal from 'app/lib/portal';
import * as WebGL from 'app/lib/three/WebGL';
import { in2mm } from 'app/lib/units';
import WidgetConfig from '../WidgetConfig';
import PrimaryToolbar from './PrimaryToolbar';
import SecondaryToolbar from './SecondaryToolbar';
import WorkflowControl from './WorkflowControl';
import Visualizer from './Visualizer';
import Dashboard from './Dashboard';
import Notifications from './Notifications';
import Loading from './Loading';
import Rendering from './Rendering';
import WatchDirectory from './WatchDirectory';
import StartFromLineControl from './StartFromLineControl';
import StartFromLineModal from './StartFromLineModal';
import {
  analyzeGCodeAtLine,
  parseNonEmptyLines,
} from '../../../server/lib/start-from-line';
import {
  // Units
  IMPERIAL_UNITS,
  METRIC_UNITS,
  // Grbl
  GRBL,
  GRBL_ACTIVE_STATE_ALARM,
  GRBL_ACTIVE_STATE_RUN,
  // Marlin
  MARLIN,
  // Smoothie
  SMOOTHIE,
  SMOOTHIE_ACTIVE_STATE_ALARM,
  SMOOTHIE_ACTIVE_STATE_RUN,
  // TinyG
  TINYG,
  TINYG_MACHINE_STATE_ALARM,
  TINYG_MACHINE_STATE_RUN,
  // Workflow
  WORKFLOW_STATE_RUNNING,
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_IDLE
} from '../../constants';
import {
  CAMERA_MODE_PAN,
  CAMERA_MODE_ROTATE,
  MODAL_START_FROM_LINE,
  MODAL_WATCH_DIRECTORY,
  NOTIFICATION_PROGRAM_ERROR,
  NOTIFICATION_M0_PROGRAM_PAUSE,
  NOTIFICATION_M1_PROGRAM_PAUSE,
  NOTIFICATION_M2_PROGRAM_END,
  NOTIFICATION_M30_PROGRAM_END,
  NOTIFICATION_M6_TOOL_CHANGE,
  NOTIFICATION_M109_SET_EXTRUDER_TEMPERATURE,
  NOTIFICATION_M190_SET_HEATED_BED_TEMPERATURE
} from './constants';
import styles from './index.styl';

const CAMERA_POSITIONS = ['top', '3d', 'front', 'left', 'right'];
const normalizeCameraPosition = (value) => (CAMERA_POSITIONS.includes(value) ? value : 'top');

const translateExpression = (function() {
  const { Parser } = ExpressionEvaluator;
  const reExpressionContext = new RegExp(/\[[^\]]+\]/g);

  return function (gcode, context = controller.context) {
    if (typeof gcode !== 'string') {
      log.error(`Invalid parameter: gcode=${gcode}`);
      return '';
    }

    const lines = gcode.split('\n');

    // The work position (i.e. posx, posy, posz) are not included in the context
    context = {
      ...controller.context,
      ...context
    };

    return lines.map(line => {
      try {
        line = line.replace(reExpressionContext, (match) => {
          const expr = match.slice(1, -1);
          return Parser.evaluate(expr, context);
        });
      } catch (e) {
        // Bypass unknown expression
      }

      return line;
    }).join('\n');
  };
}());

const displayWebGLErrorMessage = () => {
  portal(({ onClose }) => (
    <Modal disableOverlay size="xs" onClose={onClose}>
      <Modal.Header>
        <Modal.Title>
          WebGL Error Message
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <ModalTemplate type="warning">
          {window.WebGLRenderingContext && (
            <div>
              Your graphics card does not seem to support <Anchor href="http://khronos.org/webgl/wiki/Getting_a_WebGL_Implementation">WebGL</Anchor>.
              <br />
              Find out how to get it <Anchor href="http://get.webgl.org/">here</Anchor>.
            </div>
          )}
          {!window.WebGLRenderingContext && (
            <div>
              Your browser does not seem to support <Anchor href="http://khronos.org/webgl/wiki/Getting_a_WebGL_Implementation">WebGL</Anchor>.
              <br />
              Find out how to get it <Anchor href="http://get.webgl.org/">here</Anchor>.
            </div>
          )}
        </ModalTemplate>
      </Modal.Body>
      <Modal.Footer>
        <Button
          onClick={onClose}
        >
          {i18n._('OK')}
        </Button>
      </Modal.Footer>
    </Modal>
  ));
};

const GCodeName = ({ name, isProbeCompensationApplied, style, ...props }) => {
  if (!name) {
    return null;
  }

  return (
    <div style={{ position: 'absolute', bottom: 8, left: 8, pointerEvents: 'none' }}>
      {isProbeCompensationApplied && (
        <div
          style={{
            display: 'inline-block',
            marginBottom: 4,
            fontSize: '1.2rem',
            color: '#d9534f',
            fontWeight: 'bold',
            backgroundColor: 'var(--color-overlay-bg-strong)',
            padding: '4px 8px',
            borderRadius: '3px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          }}
        >
          {i18n._('Probe compensation applied')}
        </div>
      )}
      <div
        style={{
          fontSize: '1.5rem',
          color: 'var(--color-icon-active)',
          opacity: 0.5,
          ...style,
        }}
        {...props}
      >
        {name}
      </div>
    </div>
  );
};

class VisualizerWidget extends PureComponent {
    static propTypes = {
      widgetId: PropTypes.string.isRequired
    };

    config = new WidgetConfig(this.props.widgetId);

    state = {
      ...this.getInitialState(),
      heightmapOpacity: this.config.get('probe.heightmapOpacity', 50),
      heightmapVisible: false
    };

    _cachedAnalysis = {
      key: null,
      value: null,
    };

    getStartFromLineAnalysis(gcodeContent, startLine, initialUnits) {
      const key = `${startLine}|${initialUnits}|${gcodeContent.length}|${gcodeContent.slice(0, 64)}|${gcodeContent.slice(-64)}`;
      if (this._cachedAnalysis.key === key) {
        return this._cachedAnalysis.value;
      }
      const value = gcodeContent
        ? analyzeGCodeAtLine(gcodeContent, startLine, { initialUnits })
        : null;
      this._cachedAnalysis = { key, value };
      return value;
    }

    canRunJob() {
      const { port, gcode, workflow } = this.state;
      const controllerType = this.state.controller.type;
      const controllerState = this.state.controller.state;

      if (!port) {
        return false;
      }
      if (!gcode.ready) {
        return false;
      }
      if (!includes([WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED], workflow.state)) {
        return false;
      }
      if (controllerType === GRBL && get(controllerState, 'status.activeState') === GRBL_ACTIVE_STATE_ALARM) {
        return false;
      }
      if (controllerType === SMOOTHIE && get(controllerState, 'status.activeState') === SMOOTHIE_ACTIVE_STATE_ALARM) {
        return false;
      }
      if (controllerType === TINYG && get(controllerState, 'sr.machineState') === TINYG_MACHINE_STATE_ALARM) {
        return false;
      }

      return true;
    }

    handleHeightmapVisibilityChange = (heightmapVisible) => {
      if (heightmapVisible !== this.state.heightmapVisible) {
        this.setState({ heightmapVisible });
      }
    };

    actions = {
      changeHeightmapOpacity: (heightmapOpacity) => {
        this.setState({ heightmapOpacity });
      },
      setStartLine: (line) => {
        this.setState((state) => {
          const maxStartLine = Math.max(1, state.startFromLine.maxStartLine || 1);
          const parsed = Math.floor(Number(line));
          const clamped = Number.isFinite(parsed)
            ? Math.max(1, Math.min(parsed, maxStartLine))
            : 1;
          if (clamped === state.startFromLine.startLine) {
            return null;
          }
          return {
            startFromLine: {
              ...state.startFromLine,
              startLine: clamped,
            }
          };
        });
      },
      resetStartLine: () => {
        this.setState((state) => ({
          startFromLine: {
            ...state.startFromLine,
            startLine: 1,
          }
        }));
      },
      openStartFromLineModal: () => {
        this.actions.openModal(MODAL_START_FROM_LINE);
      },
      startFromBeginning: () => {
        this.setState((state) => ({
          startFromLine: {
            ...state.startFromLine,
            startLine: 1,
          },
          modal: {
            name: '',
            params: {},
          }
        }), () => {
          controller.command('gcode:start');
        });
      },
      startFromLine: (options) => {
        this.actions.closeModal();
        controller.command('gcode:start', options);
      },
      dismissNotification: () => {
        this.setState((state) => ({
          notification: {
            ...state.notification,
            type: '',
            data: ''
          }
        }));
      },
      openModal: (name = '', params = {}) => {
        this.setState((state) => ({
          modal: {
            name: name,
            params: params
          }
        }));
      },
      closeModal: () => {
        this.setState((state) => ({
          modal: {
            name: '',
            params: {}
          }
        }));
      },
      updateModalParams: (params = {}) => {
        this.setState((state) => ({
          modal: {
            ...state.modal,
            params: {
              ...state.modal.params,
              ...params
            }
          }
        }));
      },
      // Load file from watch directory
      loadFile: (file) => {
        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            loading: true,
            rendering: false,
            ready: false
          }
        }));

        controller.command('watchdir:load', file, (err, data) => {
          if (err) {
            this.setState((state) => ({
              gcode: {
                ...state.gcode,
                loading: false,
                rendering: false,
                ready: false
              }
            }));

            log.error(err);
            return;
          }

          log.debug(data); // TODO
        });
      },
      uploadFile: (gcode, meta) => {
        const { name } = { ...meta };
        const context = {};

        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            loading: true,
            rendering: false,
            ready: false,
            isProbeCompensationApplied: false
          }
        }));

        controller.command('gcode:load', name, gcode, context, (err, data) => {
          if (err) {
            this.setState((state) => ({
              gcode: {
                ...state.gcode,
                loading: false,
                rendering: false,
                ready: false
              }
            }));

            log.error(err);
            return;
          }

          log.debug(data); // TODO
        });
      },
      loadGCode: (name, gcode, isProbeCompensationApplied = false) => {
        const capable = {
          view3D: !!this.visualizer
        };

        const { userLineCount } = parseNonEmptyLines(gcode);
        const updater = (state) => ({
          startFromLine: {
            startLine: 1,
            maxStartLine: Math.max(1, userLineCount),
          },
          gcode: {
            ...state.gcode,
            loading: false,
            rendering: capable.view3D,
            ready: !capable.view3D,
            content: gcode,
            programLine: null,
            startLine: 1,
            isProbeCompensationApplied: isProbeCompensationApplied,
            bbox: {
              min: {
                x: 0,
                y: 0,
                z: 0
              },
              max: {
                x: 0,
                y: 0,
                z: 0
              }
            }
          }
        });
        const callback = () => {
          // Clear gcode bounding box
          controller.context = {
            ...controller.context,
            xmin: 0,
            xmax: 0,
            ymin: 0,
            ymax: 0,
            zmin: 0,
            zmax: 0
          };

          if (!capable.view3D) {
            return;
          }

          setTimeout(() => {
            this.visualizer.load(name, gcode, ({ bbox }) => {
              // Set gcode bounding box
              controller.context = {
                ...controller.context,
                xmin: bbox.min.x,
                xmax: bbox.max.x,
                ymin: bbox.min.y,
                ymax: bbox.max.y,
                zmin: bbox.min.z,
                zmax: bbox.max.z
              };

              pubsub.publish('gcode:bbox', bbox);

              this.setState((state) => ({
                gcode: {
                  ...state.gcode,
                  loading: false,
                  rendering: false,
                  ready: true,
                  bbox: bbox
                }
              }));
            });
          }, 0);
        };

        this.setState(updater, callback);
      },
      unloadGCode: () => {
        const visualizer = this.visualizer;
        if (visualizer) {
          visualizer.unload();
        }

        // Clear gcode bounding box
        controller.context = {
          ...controller.context,
          xmin: 0,
          xmax: 0,
          ymin: 0,
          ymax: 0,
          zmin: 0,
          zmax: 0
        };

        this._cachedAnalysis = { key: null, value: null };
        this.setState((state) => ({
          startFromLine: {
            startLine: 1,
            maxStartLine: 1,
          },
          modal: state.modal.name === MODAL_START_FROM_LINE
            ? { name: '', params: {} }
            : state.modal,
          gcode: {
            ...state.gcode,
            loading: false,
            rendering: false,
            ready: false,
            content: '',
            programLine: null,
            startLine: 1,
            isProbeCompensationApplied: false,
            bbox: {
              min: {
                x: 0,
                y: 0,
                z: 0
              },
              max: {
                x: 0,
                y: 0,
                z: 0
              }
            }
          }
        }));
      },
      handleRun: () => {
        const { workflow } = this.state;
        console.assert(includes([WORKFLOW_STATE_IDLE, WORKFLOW_STATE_PAUSED], workflow.state));

        if (workflow.state === WORKFLOW_STATE_IDLE) {
          if (this.state.startFromLine.startLine > 1) {
            this.actions.openModal(MODAL_START_FROM_LINE);
            return;
          }
          controller.command('gcode:start');
          return;
        }

        if (workflow.state === WORKFLOW_STATE_PAUSED) {
          const { notification } = this.state;

          // M6 Tool Change
          if (notification.type === NOTIFICATION_M6_TOOL_CHANGE) {
            portal(({ onClose }) => (
              <Modal disableOverlay size="xs" onClose={onClose}>
                <Modal.Header>
                  <Modal.Title>
                    {i18n._('Tool Change')}
                  </Modal.Title>
                </Modal.Header>
                <Modal.Body>
                  {i18n._('Are you sure you want to resume program execution?')}
                </Modal.Body>
                <Modal.Footer>
                  <Button onClick={onClose}>
                    {i18n._('No')}
                  </Button>
                  <Button
                    btnStyle="primary"
                    onClick={chainedFunction(
                      () => {
                        controller.command('gcode:resume');
                      },
                      onClose
                    )}
                  >
                    {i18n._('Yes')}
                  </Button>
                </Modal.Footer>
              </Modal>
            ));

            return;
          }

          controller.command('gcode:resume');
        }
      },
      handlePause: () => {
        const { workflow } = this.state;
        console.assert(includes([WORKFLOW_STATE_RUNNING], workflow.state));

        controller.command('gcode:pause');
      },
      handleStop: () => {
        const { workflow } = this.state;
        console.assert(includes([WORKFLOW_STATE_PAUSED], workflow.state));

        controller.command('gcode:stop', { force: true });
      },
      handleClose: () => {
        const { workflow } = this.state;
        console.assert(includes([WORKFLOW_STATE_IDLE], workflow.state));

        controller.command('gcode:unload');

        pubsub.publish('gcode:unload'); // Unload the G-code
      },
      setBoundingBox: (bbox) => {
        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            bbox: bbox
          }
        }));
      },
      toggle3DView: () => {
        if (!WebGL.isWebGLAvailable() && this.state.disabled) {
          displayWebGLErrorMessage();
          return;
        }

        this.setState((state) => ({
          disabled: !state.disabled
        }));
      },
      toPerspectiveProjection: (projection) => {
        this.setState((state) => ({
          projection: 'perspective'
        }));
      },
      toOrthographicProjection: (projection) => {
        this.setState((state) => ({
          projection: 'orthographic'
        }));
      },
      toggleGCodeFilename: () => {
        this.setState((state) => ({
          gcode: {
            ...state.gcode,
            displayName: !state.gcode.displayName
          }
        }));
      },
      toggleLimitsVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            limits: {
              ...state.objects.limits,
              visible: !state.objects.limits.visible
            }
          }
        }));
      },
      toggleCoordinateSystemVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            coordinateSystem: {
              ...state.objects.coordinateSystem,
              visible: !state.objects.coordinateSystem.visible
            }
          }
        }));
      },
      toggleGridLineNumbersVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            gridLineNumbers: {
              ...state.objects.gridLineNumbers,
              visible: !state.objects.gridLineNumbers.visible
            }
          }
        }));
      },
      toggleCuttingToolVisibility: () => {
        this.setState((state) => ({
          objects: {
            ...state.objects,
            cuttingTool: {
              ...state.objects.cuttingTool,
              visible: !state.objects.cuttingTool.visible
            }
          }
        }));
      },
      camera: {
        toRotateMode: () => {
          this.setState((state) => ({
            cameraMode: CAMERA_MODE_ROTATE
          }));
        },
        toPanMode: () => {
          this.setState((state) => ({
            cameraMode: CAMERA_MODE_PAN
          }));
        },
        zoomFit: () => {
          if (this.visualizer) {
            this.visualizer.zoomFit();
          }
        },
        zoomIn: () => {
          if (this.visualizer) {
            this.visualizer.zoomIn();
          }
        },
        zoomOut: () => {
          if (this.visualizer) {
            this.visualizer.zoomOut();
          }
        },
        panUp: () => {
          if (this.visualizer) {
            this.visualizer.panUp();
          }
        },
        panDown: () => {
          if (this.visualizer) {
            this.visualizer.panDown();
          }
        },
        panLeft: () => {
          if (this.visualizer) {
            this.visualizer.panLeft();
          }
        },
        panRight: () => {
          if (this.visualizer) {
            this.visualizer.panRight();
          }
        },
        lookAtCenter: () => {
          if (this.visualizer) {
            this.visualizer.lookAtCenter();
          }
        },
        toTopView: () => {
          this.setState({ cameraPosition: 'top' });
        },
        to3DView: () => {
          this.setState({ cameraPosition: '3d' });
        },
        toFrontView: () => {
          this.setState({ cameraPosition: 'front' });
        },
        toLeftSideView: () => {
          this.setState({ cameraPosition: 'left' });
        },
        toRightSideView: () => {
          this.setState({ cameraPosition: 'right' });
        }
      }
    };

    controllerEvents = {
      'serialport:open': (options) => {
        const { port } = options;
        this.setState((state) => ({ port: port }));
      },
      'serialport:close': (options) => {
        if (this.visualizer) {
          this.visualizer.hideProbeVisualization();
        }
        this.actions.unloadGCode();
        const initialState = this.getInitialState();
        this.setState((state) => ({ ...initialState }));
      },
      'gcode:load': (name, gcode, context) => {
        gcode = translateExpression(gcode, context); // e.g. xmin,xmax,ymin,ymax,zmin,zmax
        // Preserve isProbeCompensationApplied if already set by pubsub (e.g. autolevel compensation)
        const { isProbeCompensationApplied } = this.state.gcode;
        this.actions.loadGCode(name, gcode, isProbeCompensationApplied);
      },
      'gcode:unload': () => {
        this.actions.unloadGCode();
      },
      'sender:status': (data) => {
        const { hold, holdReason, name, size, total, sent, received, programLine, startLine } = data;
        const notification = {
          type: '',
          data: ''
        };

        if (hold) {
          const { err, data, msg } = { ...holdReason };

          if (err) {
            notification.type = NOTIFICATION_PROGRAM_ERROR;
            notification.data = msg;
          } else if (data === 'M0') {
            // M0 Program Pause
            notification.type = NOTIFICATION_M0_PROGRAM_PAUSE;
            notification.data = msg;
          } else if (data === 'M1') {
            // M1 Program Pause
            notification.type = NOTIFICATION_M1_PROGRAM_PAUSE;
            notification.data = msg;
          } else if (data === 'M2') {
            // M2 Program End
            notification.type = NOTIFICATION_M2_PROGRAM_END;
            notification.data = msg;
          } else if (data === 'M30') {
            // M30 Program End
            notification.type = NOTIFICATION_M30_PROGRAM_END;
            notification.data = msg;
          } else if (data === 'M6') {
            // M6 Tool Change
            notification.type = NOTIFICATION_M6_TOOL_CHANGE;
            notification.data = msg;
          } else if (data === 'M109') {
            // M109 Set Extruder Temperature
            notification.type = NOTIFICATION_M109_SET_EXTRUDER_TEMPERATURE;
            notification.data = msg;
          } else if (data === 'M190') {
            // M190 Set Heated Bed Temperature
            notification.type = NOTIFICATION_M190_SET_HEATED_BED_TEMPERATURE;
            notification.data = msg;
          }
        }

        this.setState(state => ({
          gcode: {
            ...state.gcode,
            name,
            size,
            total,
            sent,
            received,
            programLine: typeof programLine === 'number' ? programLine : null,
            startLine: typeof startLine === 'number' ? startLine : 1,
          },
          notification: {
            ...state.notification,
            ...notification
          }
        }));
      },
      'workflow:state': (workflowState) => {
        this.setState(state => {
          const finishedRun = state.workflow.state === WORKFLOW_STATE_RUNNING && workflowState === WORKFLOW_STATE_IDLE;
          return {
            workflow: {
              ...state.workflow,
              state: workflowState
            },
            startFromLine: finishedRun
              ? { ...state.startFromLine, startLine: 1 }
              : state.startFromLine,
            gcode: finishedRun
              ? { ...state.gcode, programLine: null, startLine: 1 }
              : state.gcode,
          };
        });
      },
      'controller:settings': (type, controllerSettings) => {
        this.setState(state => ({
          controller: {
            ...state.controller,
            type: type,
            settings: controllerSettings
          }
        }));
      },
      'controller:state': (type, controllerState) => {
        // Grbl
        if (type === GRBL) {
          const { status, parserstate } = { ...controllerState };
          const { mpos, wpos } = status;
          const { modal = {} } = { ...parserstate };
          const units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || this.state.units;
          const $13 = Number(get(controller.settings, 'settings.$13', 0)) || 0;

          this.setState(state => ({
            units: units,
            controller: {
              ...state.controller,
              type: type,
              state: controllerState
            },
            // Machine position are reported in mm ($13=0) or inches ($13=1)
            machinePosition: mapValues({
              ...state.machinePosition,
              ...mpos
            }, (val) => {
              return ($13 > 0) ? in2mm(val) : val;
            }),
            // Work position are reported in mm ($13=0) or inches ($13=1)
            workPosition: mapValues({
              ...state.workPosition,
              ...wpos
            }, val => {
              return ($13 > 0) ? in2mm(val) : val;
            })
          }));
        }

        // Marlin
        if (type === MARLIN) {
          const { pos, modal = {} } = { ...controllerState };
          const units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || this.state.units;

          this.setState(state => ({
            units: units,
            controller: {
              ...state.controller,
              type: type,
              state: controllerState
            },
            // Machine position are reported in current units
            machinePosition: mapValues({
              ...state.machinePosition,
              ...pos
            }, (val) => {
              return (units === IMPERIAL_UNITS) ? in2mm(val) : val;
            }),
            // Work position are reported in current units
            workPosition: mapValues({
              ...state.workPosition,
              ...pos
            }, (val) => {
              return (units === IMPERIAL_UNITS) ? in2mm(val) : val;
            })
          }));
        }

        // Smoothie
        if (type === SMOOTHIE) {
          const { status, parserstate } = { ...controllerState };
          const { mpos, wpos } = status;
          const { modal = {} } = { ...parserstate };
          const units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || this.state.units;

          this.setState(state => ({
            units: units,
            controller: {
              ...state.controller,
              type: type,
              state: controllerState
            },
            // Machine position are reported in current units
            machinePosition: mapValues({
              ...state.machinePosition,
              ...mpos
            }, (val) => {
              return (units === IMPERIAL_UNITS) ? in2mm(val) : val;
            }),
            // Work position are reported in current units
            workPosition: mapValues({
              ...state.workPosition,
              ...wpos
            }, (val) => {
              return (units === IMPERIAL_UNITS) ? in2mm(val) : val;
            })
          }));
        }

        // TinyG
        if (type === TINYG) {
          const { sr } = { ...controllerState };
          const { mpos, wpos, modal = {} } = { ...sr };
          const units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS
          }[modal.units] || this.state.units;

          this.setState(state => ({
            units: units,
            controller: {
              ...state.controller,
              type: type,
              state: controllerState
            },
            // https://github.com/synthetos/g2/wiki/Status-Reports
            // Canonical machine position are always reported in millimeters with no offsets.
            machinePosition: {
              ...state.machinePosition,
              ...mpos
            },
            // Work position are reported in current units, and also apply any offsets.
            workPosition: mapValues({
              ...state.workPosition,
              ...wpos
            }, (val) => {
              return (units === IMPERIAL_UNITS) ? in2mm(val) : val;
            })
          }));
        }
      }
    };

    pubsubTokens = [];

    // refs
    widgetContent = null;

    visualizer = null;

    componentDidMount() {
      this.addControllerEvents();

      // Subscribe to gcode:load pubsub events for metadata (e.g., isProbeCompensationApplied flag)
      // Defaults to false so loading a new G-code clears the compensation badge
      this.pubsubTokens.push(
        pubsub.subscribe('gcode:load', (_msg, data) => {
          if (data && typeof data === 'object') {
            this.setState((state) => ({
              gcode: {
                ...state.gcode,
                isProbeCompensationApplied: !!data.isProbeCompensationApplied
              }
            }));
          }
        })
      );

      if (!WebGL.isWebGLAvailable() && !this.state.disabled) {
        displayWebGLErrorMessage();

        setTimeout(() => {
          this.setState((state) => ({
            disabled: true
          }));
        }, 0);
      }
    }

    componentWillUnmount() {
      this.removeControllerEvents();

      // Unsubscribe from pubsub events
      this.pubsubTokens.forEach(token => {
        pubsub.unsubscribe(token);
      });
      this.pubsubTokens = [];
    }

    componentDidUpdate(prevProps, prevState) {
      if (this.state.heightmapOpacity !== prevState.heightmapOpacity) {
        this.config.set('probe.heightmapOpacity', this.state.heightmapOpacity);
      }
      if (this.state.disabled !== prevState.disabled) {
        this.config.set('disabled', this.state.disabled);
      }
      if (this.state.projection !== prevState.projection) {
        this.config.set('projection', this.state.projection);
      }
      if (this.state.cameraMode !== prevState.cameraMode) {
        this.config.set('cameraMode', this.state.cameraMode);
      }
      if (this.state.cameraPosition !== prevState.cameraPosition) {
        this.config.set('cameraPosition', this.state.cameraPosition);
      }
      if (this.state.gcode.displayName !== prevState.gcode.displayName) {
        this.config.set('gcode.displayName', this.state.gcode.displayName);
      }
      if (this.state.objects.limits.visible !== prevState.objects.limits.visible) {
        this.config.set('objects.limits.visible', this.state.objects.limits.visible);
      }
      if (this.state.objects.coordinateSystem.visible !== prevState.objects.coordinateSystem.visible) {
        this.config.set('objects.coordinateSystem.visible', this.state.objects.coordinateSystem.visible);
      }
      if (this.state.objects.gridLineNumbers.visible !== prevState.objects.gridLineNumbers.visible) {
        this.config.set('objects.gridLineNumbers.visible', this.state.objects.gridLineNumbers.visible);
      }
      if (this.state.objects.cuttingTool.visible !== prevState.objects.cuttingTool.visible) {
        this.config.set('objects.cuttingTool.visible', this.state.objects.cuttingTool.visible);
      }
    }

    getInitialState() {
      return {
        port: controller.port,
        units: METRIC_UNITS,
        controller: {
          type: controller.type,
          settings: controller.settings,
          state: controller.state
        },
        workflow: {
          state: controller.workflow.state
        },
        notification: {
          type: '',
          data: ''
        },
        modal: {
          name: '',
          params: {}
        },
        machinePosition: { // Machine position
          x: '0.000',
          y: '0.000',
          z: '0.000'
        },
        workPosition: { // Work position
          x: '0.000',
          y: '0.000',
          z: '0.000'
        },
        gcode: {
          displayName: this.config.get('gcode.displayName', true),
          loading: false,
          rendering: false,
          ready: false,
          content: '',
          bbox: {
            min: {
              x: 0,
              y: 0,
              z: 0
            },
            max: {
              x: 0,
              y: 0,
              z: 0
            }
          },
          // Updates by the "sender:status" event
          name: '',
          size: 0,
          total: 0,
          sent: 0,
          received: 0,
          programLine: null,
          startLine: 1,
          isProbeCompensationApplied: false
        },
        startFromLine: {
          startLine: 1,
          maxStartLine: 1,
        },
        disabled: this.config.get('disabled', false),
        projection: this.config.get('projection', 'orthographic'),
        objects: {
          limits: {
            visible: this.config.get('objects.limits.visible', true)
          },
          coordinateSystem: {
            visible: this.config.get('objects.coordinateSystem.visible', true)
          },
          gridLineNumbers: {
            visible: this.config.get('objects.gridLineNumbers.visible', true)
          },
          cuttingTool: {
            visible: this.config.get('objects.cuttingTool.visible', true)
          }
        },
        cameraMode: this.config.get('cameraMode', CAMERA_MODE_PAN),
        cameraPosition: normalizeCameraPosition(this.config.get('cameraPosition', 'top')),
        isAgitated: false // Defaults to false
      };
    }

    addControllerEvents() {
      Object.keys(this.controllerEvents).forEach(eventName => {
        const callback = this.controllerEvents[eventName];
        controller.addListener(eventName, callback);
      });
    }

    removeControllerEvents() {
      Object.keys(this.controllerEvents).forEach(eventName => {
        const callback = this.controllerEvents[eventName];
        controller.removeListener(eventName, callback);
      });
    }

    isAgitated() {
      const { workflow, disabled, objects } = this.state;
      const controllerType = this.state.controller.type;
      const controllerState = this.state.controller.state;

      if (workflow.state !== WORKFLOW_STATE_RUNNING) {
        return false;
      }
      // Return false when 3D view is disabled
      if (disabled) {
        return false;
      }
      // Return false when the cutting tool is not visible
      if (!objects.cuttingTool.visible) {
        return false;
      }
      if (!includes([GRBL, MARLIN, SMOOTHIE, TINYG], controllerType)) {
        return false;
      }
      if (controllerType === GRBL) {
        const activeState = get(controllerState, 'status.activeState');
        if (activeState !== GRBL_ACTIVE_STATE_RUN) {
          return false;
        }
      }
      if (controllerType === MARLIN) {
        // Marlin does not have machine state
        return false;
      }
      if (controllerType === SMOOTHIE) {
        const activeState = get(controllerState, 'status.activeState');
        if (activeState !== SMOOTHIE_ACTIVE_STATE_RUN) {
          return false;
        }
      }
      if (controllerType === TINYG) {
        const machineState = get(controllerState, 'sr.machineState');
        if (machineState !== TINYG_MACHINE_STATE_RUN) {
          return false;
        }
      }

      return true;
    }

    render() {
      const canRun = this.canRunJob();
      const showScrubber = (
        this.state.gcode.ready &&
        this.state.workflow.state === WORKFLOW_STATE_IDLE &&
        this.state.startFromLine.maxStartLine > 1 &&
        !this.state.gcode.loading &&
        !this.state.gcode.rendering
      );
      const startFromLineAnalysis = (this.state.gcode.ready && this.state.gcode.content)
        ? this.getStartFromLineAnalysis(
          this.state.gcode.content,
          this.state.startFromLine.startLine,
          this.state.units
        )
        : null;
      const previewClearanceZ = startFromLineAnalysis && startFromLineAnalysis.valid
        ? startFromLineAnalysis.suggestedDefaults.clearanceZ
        : null;
      const previewUnits = startFromLineAnalysis && startFromLineAnalysis.valid
        ? startFromLineAnalysis.units
        : 'mm';
      const state = {
        ...this.state,
        startFromLine: {
          ...this.state.startFromLine,
          previewClearanceZ,
          previewUnits,
        },
        isAgitated: this.isAgitated()
      };
      const actions = {
        ...this.actions
      };
      const showLoader = state.gcode.loading || state.gcode.rendering;
      const capable = {
        view3D: WebGL.isWebGLAvailable() && !state.disabled
      };
      const showDashboard = !capable.view3D && !showLoader;
      const showVisualizer = capable.view3D && !showLoader;
      const showNotifications = !!state.notification.type;

      return (
        <Widget aria-label="3D Visualizer widget" borderless>
          <Widget.Header className={styles.widgetHeader} fixed>
            <PrimaryToolbar
              state={state}
              actions={actions}
            />
          </Widget.Header>
          <Widget.Content
            ref={node => {
              this.widgetContent = node;
            }}
            className={classNames(
              styles.widgetContent,
              { [styles.view3D]: capable.view3D }
            )}
          >
            {state.gcode.loading &&
              <Loading />}
            {state.gcode.rendering &&
              <Rendering />}
            {state.modal.name === MODAL_WATCH_DIRECTORY && (
              <WatchDirectory
                state={state}
                actions={actions}
              />
            )}
            {state.modal.name === MODAL_START_FROM_LINE && startFromLineAnalysis && startFromLineAnalysis.valid && (
              <StartFromLineModal
                state={state}
                actions={actions}
                canRun={canRun}
                analysis={startFromLineAnalysis}
              />
            )}
            <WorkflowControl
              showHeightmap={showVisualizer && state.heightmapVisible}
              state={state}
              actions={actions}
            />
            <Dashboard
              show={showDashboard}
              state={state}
            />
            {WebGL.isWebGLAvailable() && (
              <Visualizer
                show={showVisualizer}
                onHeightmapVisibilityChange={this.handleHeightmapVisibilityChange}
                cameraPosition={state.cameraPosition}
                ref={node => {
                  this.visualizer = node;
                }}
                state={state}
              />
            )}
            {(showVisualizer && state.gcode.displayName) && (
              <GCodeName
                name={state.gcode.name}
                isProbeCompensationApplied={state.gcode.isProbeCompensationApplied}
                style={showScrubber ? { marginBottom: 84 } : undefined}
              />
            )}
            {showScrubber && (
              <StartFromLineControl
                state={state}
                actions={actions}
                canRun={canRun}
                analysis={startFromLineAnalysis}
              />
            )}
            {showNotifications && (
              <Notifications
                show={showNotifications}
                type={state.notification.type}
                data={state.notification.data}
                onDismiss={actions.dismissNotification}
              />
            )}
          </Widget.Content>
          {showVisualizer && (
            <Widget.Footer className={styles.widgetFooter}>
              <SecondaryToolbar
                is3DView={capable.view3D}
                cameraMode={state.cameraMode}
                cameraPosition={state.cameraPosition}
                camera={actions.camera}
              />
            </Widget.Footer>
          )}
        </Widget>
      );
    }
}

export default VisualizerWidget;
