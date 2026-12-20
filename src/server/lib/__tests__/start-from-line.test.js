/* eslint-env jest */
import {
  WARNING_CODES,
  parseNonEmptyLines,
  analyzeGCodeAtLine,
  buildStartFromLinePlan,
} from '../start-from-line';

const SAMPLE_METRIC_JOB = [
  'G21',
  'G90',
  'G54',
  'G17',
  'T2 M6',
  'M3 S12000',
  'M8',
  'G0 Z10',
  'G0 X10 Y20',
  'G1 Z-2 F150',
  'G1 X30 Y20 F800',
  'X50 Y40',
  'G2 X60 Y30 I0 J-10',
  'X70 Y30',
  'M5',
  'M9',
  'G0 Z15',
  '%wait ; Wait for the planner to empty',
].join('\n');

describe('start-from-line', () => {
  describe('parseNonEmptyLines', () => {
    test('strips blank lines and excludes trailing %wait from userLineCount', () => {
      const gcode = '\nG21\n\nG90\r\n  \nG0 X10\n%wait ; Wait for the planner to empty\n';
      const result = parseNonEmptyLines(gcode);
      expect(result.lines).toEqual([
        'G21',
        'G90',
        'G0 X10',
        '%wait ; Wait for the planner to empty',
      ]);
      expect(result.hasTrailingWait).toBe(true);
      expect(result.userLineCount).toBe(3);
    });

    test('handles empty input', () => {
      expect(parseNonEmptyLines('')).toEqual({
        lines: [],
        userLineCount: 0,
        hasTrailingWait: false,
      });
    });
  });

  describe('analyzeGCodeAtLine', () => {
    test('tracks modal state, position, plunge feedrate, spindle, coolant, and tool', () => {
      // Line 12 is "X50 Y40" (after line 11 "G1 X30 Y20 F800")
      const analysis = analyzeGCodeAtLine(SAMPLE_METRIC_JOB, 12);
      expect(analysis.valid).toBe(true);
      expect(analysis.units).toBe('mm');
      expect(analysis.modal).toEqual({
        units: 'G21',
        wcs: 'G54',
        plane: 'G17',
        distance: 'G90',
        arcDistance: null,
        feedrateMode: null,
        motion: 'G1',
        spindle: 'M3',
        coolant: ['M8'],
      });
      expect(analysis.position).toEqual({ x: 30, y: 20, z: -2 });
      expect(analysis.spindleSpeed).toBe(12000);
      expect(analysis.feedrate).toBe(800);
      expect(analysis.plungeFeedrate).toBe(150);
      expect(analysis.tool).toBe(2);
      expect(analysis.programRapidMaxZ).toBe(15);
      expect(analysis.targetLine).toBe('X50 Y40');
      expect(analysis.targetLineAnalysis.needsModalMotionPrefix).toBe(true);
      expect(analysis.targetLineAnalysis.implicitMotionLineOffset).toBe(0);
      expect(analysis.suggestedDefaults.clearanceZ).toBe(15);
      expect(analysis.suggestedDefaults.plungeFeedrate).toBe(150);
      expect(analysis.suggestedDefaults.spindleDelay).toBe(3);
      expect(analysis.suggestedDefaults.restoreSpindle).toBe(true);
      expect(analysis.suggestedDefaults.restoreCoolant).toBe(true);

      const warningCodes = analysis.warnings.map(w => w.code);
      expect(warningCodes).toContain(WARNING_CODES.TOOL_VERIFY);
      expect(warningCodes).toContain(WARNING_CODES.TARGET_BELOW_ZERO);
    });

    test('ignores non-modal G53/G4/G10 axis words when tracking work position', () => {
      const gcode = [
        'G21',
        'G90',
        'G0 X15 Y25 Z5',
        'G53 G0 Z0',
        'G4 P0.5',
        'G10 L20 P1 X0 Y0',
        'G1 X30 Y40 F600',
      ].join('\n');

      const analysis = analyzeGCodeAtLine(gcode, 7);
      expect(analysis.valid).toBe(true);
      expect(analysis.position).toEqual({ x: 15, y: 25, z: 5 });
    });

    test('handles imperial G20 and unit switching mid-file', () => {
      const gcode = [
        'G21',
        'G90',
        'G0 X25.4 Y50.8 Z25.4',
        'G20',
        'G1 X2 Y3 F20',
      ].join('\n');

      const analysis = analyzeGCodeAtLine(gcode, 5);
      expect(analysis.valid).toBe(true);
      expect(analysis.units).toBe('in');
      expect(analysis.position).toEqual({ x: 1, y: 2, z: 1 });
    });

    test('handles G91 incremental positioning and reports warning', () => {
      const gcode = [
        'G21',
        'G90',
        'G0 X10 Y10 Z5',
        'G91',
        'G1 X5 Y-2 Z-3 F400',
        'G1 X10',
      ].join('\n');

      const analysis = analyzeGCodeAtLine(gcode, 6);
      expect(analysis.valid).toBe(true);
      expect(analysis.modal.distance).toBe('G91');
      expect(analysis.position).toEqual({ x: 15, y: 8, z: 2 });
      expect(analysis.warnings.map(w => w.code)).toContain(WARNING_CODES.INCREMENTAL_MODE);
    });

    test('emits warnings for missing units, spindle speed, feedrate, and arc start', () => {
      const gcode = [
        'M3',
        'G2 X10 Y10 I5 J0',
        'G2 X20 Y20 I5 J0',
      ].join('\n');

      const analysis = analyzeGCodeAtLine(gcode, 3);
      const warningCodes = analysis.warnings.map(w => w.code);
      expect(warningCodes).toContain(WARNING_CODES.NO_UNITS_SPECIFIED);
      expect(warningCodes).toContain(WARNING_CODES.SPINDLE_NO_SPEED);
      expect(warningCodes).toContain(WARNING_CODES.MISSING_FEEDRATE);
      expect(warningCodes).toContain(WARNING_CODES.ARC_START);
    });

    test('rejects invalid start lines and empty programs', () => {
      expect(analyzeGCodeAtLine('', 1).valid).toBe(false);
      expect(analyzeGCodeAtLine(SAMPLE_METRIC_JOB, 0).valid).toBe(false);
      expect(analyzeGCodeAtLine(SAMPLE_METRIC_JOB, 18).valid).toBe(false); // %wait line excluded
      expect(analyzeGCodeAtLine(SAMPLE_METRIC_JOB, 999).valid).toBe(false);
      expect(analyzeGCodeAtLine(SAMPLE_METRIC_JOB, 2.5).valid).toBe(false);
    });
  });

  describe('buildStartFromLinePlan', () => {
    test('returns empty preamble for startLine 1', () => {
      const plan = buildStartFromLinePlan(SAMPLE_METRIC_JOB, { startLine: 1 });
      expect(plan.valid).toBe(true);
      expect(plan.startIndex).toBe(0);
      expect(plan.preamble).toEqual([]);
      expect(plan.lineOverrides).toEqual({});
    });

    test('builds strict Grbl safety preamble ordering with G4 P dwell and implicit G1 override', () => {
      const plan = buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        controllerType: 'Grbl',
        clearanceZ: 15,
        plungeFeedrate: 150,
        spindleDelay: 3,
      });

      expect(plan.valid).toBe(true);
      expect(plan.preamble).toEqual([
        'G21',
        'G54',
        'G17',
        'G94',
        'G90',
        'G0 Z15',
        'G0 X30 Y20',
        'M3 S12000',
        'G4 P3',
        'M8',
        'G1 Z-2 F150',
        'G1 F800',
      ]);
      expect(plan.lineOverrides).toEqual({
        0: 'G1 X50 Y40',
      });
    });

    test('builds Marlin preamble with G4 S dwell and without G94/G17', () => {
      const plan = buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        controllerType: 'Marlin',
        clearanceZ: 12,
        plungeFeedrate: 120,
        spindleDelay: 2,
      });

      expect(plan.valid).toBe(true);
      expect(plan.preamble).toContain('G4 S2');
      expect(plan.preamble).not.toContain('G4 P2');
      expect(plan.preamble).not.toContain('G94');
      expect(plan.preamble).not.toContain('G17');
    });

    test('builds Smoothie preamble with G4 S dwell', () => {
      const plan = buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        controllerType: 'Smoothie',
        clearanceZ: 15,
        plungeFeedrate: 150,
        spindleDelay: 4,
      });

      expect(plan.valid).toBe(true);
      expect(plan.preamble).toContain('G4 S4');
    });

    test('restores G91 after safe G90 approach and flags clearance below target', () => {
      const gcode = [
        'G21',
        'G90',
        'G0 X10 Y10 Z5',
        'G91',
        'G1 Z-2 F300',
        'G1 X5',
      ].join('\n');

      const plan = buildStartFromLinePlan(gcode, {
        startLine: 6,
        controllerType: 'Grbl',
        clearanceZ: 2,
        plungeFeedrate: 100,
      });

      expect(plan.valid).toBe(true);
      expect(plan.preamble[plan.preamble.length - 1]).toBe('G91');
      expect(plan.warnings.map(w => w.code)).toContain(WARNING_CODES.CLEARANCE_BELOW_TARGET);
    });

    test('rejects invalid recovery parameters', () => {
      expect(buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        clearanceZ: NaN,
      }).valid).toBe(false);
      expect(buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        clearanceZ: 15,
        plungeFeedrate: 0,
      }).valid).toBe(false);
      expect(buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        clearanceZ: 15,
        spindleDelay: -1,
      }).valid).toBe(false);
      expect(buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        clearanceZ: 15,
        feedrate: -10,
      }).valid).toBe(false);
      expect(buildStartFromLinePlan(SAMPLE_METRIC_JOB, {
        startLine: 12,
        clearanceZ: 15,
        spindleSpeed: -100,
      }).valid).toBe(false);
    });
  });
});
