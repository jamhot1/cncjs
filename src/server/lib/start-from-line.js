import * as gcodeParser from 'gcode-parser';

export const WARNING_CODES = {
  TOOL_VERIFY: 'TOOL_VERIFY',
  NO_UNITS_SPECIFIED: 'NO_UNITS_SPECIFIED',
  SPINDLE_NO_SPEED: 'SPINDLE_NO_SPEED',
  MISSING_FEEDRATE: 'MISSING_FEEDRATE',
  INCREMENTAL_MODE: 'INCREMENTAL_MODE',
  ARC_START: 'ARC_START',
  TARGET_BELOW_ZERO: 'TARGET_BELOW_ZERO',
  CLEARANCE_BELOW_TARGET: 'CLEARANCE_BELOW_TARGET',
};

const WCS_CODES = new Set([
  'G54', 'G55', 'G56', 'G57', 'G58', 'G59',
  'G59.1', 'G59.2', 'G59.3',
]);
const PLANE_CODES = new Set(['G17', 'G18', 'G19']);
const MOTION_CODES = new Set(['G0', 'G1', 'G2', 'G3']);
const NON_MODAL_CODES = new Set(['G4', 'G10', 'G28', 'G30', 'G53', 'G92', 'G92.1']);
const TRAILING_WAIT_RE = /^%wait\b/i;

const IN_TO_MM = 25.4;
const EPSILON = 1e-4;

const normalizeWord = (word) => {
  if (typeof word !== 'string' || word.length === 0) {
    return '';
  }
  const letter = word[0].toUpperCase();
  const rawValue = word.slice(1).trim();
  if (!rawValue) {
    return letter;
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num)) {
    return letter + rawValue.toUpperCase();
  }
  return `${letter}${num}`;
};

const parseAxisWords = (words) => {
  const axes = {
    x: null,
    y: null,
    z: null,
    i: null,
    j: null,
    k: null,
    r: null,
  };
  let hasAxis = false;

  for (let idx = 0; idx < words.length; idx++) {
    const word = words[idx];
    if (typeof word !== 'string' || word.length < 2) {
      continue;
    }
    const letter = word[0].toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(axes, letter)) {
      continue;
    }
    const val = parseFloat(word.slice(1));
    if (Number.isFinite(val)) {
      axes[letter] = val;
      if (letter === 'x' || letter === 'y' || letter === 'z') {
        hasAxis = true;
      }
    }
  }

  return { axes, hasAxis };
};

const formatNumber = (value, isImperial) => {
  const decimals = isImperial ? 4 : 3;
  const rounded = Number(value.toFixed(decimals));
  if (Object.is(rounded, -0)) {
    return '0';
  }
  return String(rounded);
};

const roundUnits = (value, isImperial) => {
  const decimals = isImperial ? 4 : 3;
  const rounded = Number(value.toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
};

const isMotionBoundaryCode = (code) => {
  if (MOTION_CODES.has(code)) {
    return true;
  }
  if (/^G38(\.\d+)?$/.test(code)) {
    return true;
  }
  if (/^G8\d$/.test(code)) {
    return true;
  }
  return false;
};

/**
 * Split G-code into trimmed-non-empty lines matching Sender.load() line indexing.
 * Excludes CNCjs's trailing synthetic `%wait` footer from `userLineCount`.
 *
 * @param {string} gcode
 * @returns {{ lines: string[], userLineCount: number, hasTrailingWait: boolean }}
 */
export const parseNonEmptyLines = (gcode) => {
  if (typeof gcode !== 'string' || gcode.length === 0) {
    return {
      lines: [],
      userLineCount: 0,
      hasTrailingWait: false,
    };
  }

  const lines = gcode
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);

  const hasTrailingWait = lines.length > 0 && TRAILING_WAIT_RE.test(lines[lines.length - 1].trim());
  const userLineCount = hasTrailingWait ? Math.max(0, lines.length - 1) : lines.length;

  return {
    lines,
    userLineCount,
    hasTrailingWait,
  };
};

const parseLineWords = (rawLine) => {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed || trimmed[0] === '%') {
    return { strippedLine: '', words: [], normalized: [] };
  }

  const parsed = gcodeParser.parseLine(trimmed, {
    flatten: true,
    lineMode: 'stripped',
  });
  const strippedLine = parsed && parsed.line ? String(parsed.line).trim() : '';
  const words = Array.isArray(parsed && parsed.words) ? parsed.words : [];

  if (!strippedLine || words.length === 0) {
    return { strippedLine: '', words: [], normalized: [] };
  }

  const normalized = words.map(normalizeWord);
  return { strippedLine, words, normalized };
};

/**
 * Analyze modal state, tool position, bounds, and safety warnings before executing
 * a 1-based `startLine` in a G-code program.
 *
 * @param {string} gcode
 * @param {number} startLine 1-based line number within non-empty user lines
 * @param {object} [options]
 * @param {'mm'|'in'} [options.initialUnits='mm']
 * @returns {object}
 */
export const analyzeGCodeAtLine = (gcode, startLine, options = {}) => {
  const initialUnits = options.initialUnits === 'in' ? 'in' : 'mm';
  const { lines, userLineCount } = parseNonEmptyLines(gcode);

  if (userLineCount === 0) {
    return {
      valid: false,
      error: 'No G-code loaded',
    };
  }

  const lineNum = Number(startLine);
  if (!Number.isInteger(lineNum) || lineNum < 1 || lineNum > userLineCount) {
    return {
      valid: false,
      error: `Start line must be an integer between 1 and ${userLineCount}`,
    };
  }

  const startIndex = lineNum - 1;
  const modal = {
    units: null,
    wcs: null,
    plane: null,
    distance: 'G90',
    arcDistance: null,
    feedrateMode: null,
    motion: null,
    spindle: 'M5',
    coolant: [],
  };
  const coolantSet = new Set();

  const position = { x: 0, y: 0, z: 0 };
  const positionKnown = { x: false, y: false, z: false };
  let spindleSpeed = null;
  let feedrate = null;
  let detectedPlungeFeedrate = null;
  let tool = null;

  let trackedUnits = initialUnits;
  let scanUnits = initialUnits;
  let scanDistance = 'G90';
  let scanMotion = null;
  const scanPos = { x: 0, y: 0, z: 0 };
  let programMaxZ = null;
  let programRapidMaxZ = null;

  const convertZ = (val, factor) => (val === null ? null : val * factor);

  // First pass across full user program to compute safe Z bounds in the units active at startIndex
  // and track modal state / position up to startIndex (exclusive).
  for (let i = 0; i < userLineCount; i++) {
    const { normalized } = parseLineWords(lines[i]);
    if (normalized.length === 0) {
      continue;
    }

    const { axes, hasAxis } = parseAxisWords(normalized);
    let lineMotion = null;
    let isNonModal = false;

    for (let j = 0; j < normalized.length; j++) {
      const code = normalized[j];
      if (NON_MODAL_CODES.has(code)) {
        isNonModal = true;
      }
      if (MOTION_CODES.has(code)) {
        lineMotion = code;
      }
    }

    // Track units conversion for full-program Z bounds
    let lineUnitsChangedTo = null;
    for (let j = 0; j < normalized.length; j++) {
      const code = normalized[j];
      if (code === 'G20' && scanUnits !== 'in') {
        lineUnitsChangedTo = 'in';
      } else if (code === 'G21' && scanUnits !== 'mm') {
        lineUnitsChangedTo = 'mm';
      }
    }
    if (lineUnitsChangedTo) {
      const factor = lineUnitsChangedTo === 'in' ? (1 / IN_TO_MM) : IN_TO_MM;
      scanPos.x *= factor;
      scanPos.y *= factor;
      scanPos.z *= factor;
      programMaxZ = convertZ(programMaxZ, factor);
      programRapidMaxZ = convertZ(programRapidMaxZ, factor);
      scanUnits = lineUnitsChangedTo;
    }

    for (let j = 0; j < normalized.length; j++) {
      const code = normalized[j];
      if (code === 'G90' || code === 'G91') {
        scanDistance = code;
      }
    }
    if (lineMotion) {
      scanMotion = lineMotion;
    }
    if (!isNonModal && hasAxis && (lineMotion || scanMotion)) {
      if (axes.x !== null) {
        scanPos.x = scanDistance === 'G91' ? scanPos.x + axes.x : axes.x;
      }
      if (axes.y !== null) {
        scanPos.y = scanDistance === 'G91' ? scanPos.y + axes.y : axes.y;
      }
      if (axes.z !== null) {
        scanPos.z = scanDistance === 'G91' ? scanPos.z + axes.z : axes.z;
        if (programMaxZ === null || scanPos.z > programMaxZ) {
          programMaxZ = scanPos.z;
        }
        const effectiveScanMotion = lineMotion || scanMotion;
        if (effectiveScanMotion === 'G0') {
          if (programRapidMaxZ === null || scanPos.z > programRapidMaxZ) {
            programRapidMaxZ = scanPos.z;
          }
        }
      }
    }

    // Track exact modal state & entry position strictly BEFORE startIndex
    if (i >= startIndex) {
      continue;
    }

    let modalLineUnitsChangedTo = null;
    for (let j = 0; j < normalized.length; j++) {
      const code = normalized[j];
      if (code === 'G20') {
        modal.units = 'G20';
        if (trackedUnits !== 'in') {
          modalLineUnitsChangedTo = 'in';
        }
      } else if (code === 'G21') {
        modal.units = 'G21';
        if (trackedUnits !== 'mm') {
          modalLineUnitsChangedTo = 'mm';
        }
      } else if (WCS_CODES.has(code)) {
        modal.wcs = code;
      } else if (PLANE_CODES.has(code)) {
        modal.plane = code;
      } else if (code === 'G90' || code === 'G91') {
        modal.distance = code;
      } else if (code === 'G90.1' || code === 'G91.1') {
        modal.arcDistance = code;
      } else if (code === 'G93' || code === 'G94') {
        modal.feedrateMode = code;
      } else if (MOTION_CODES.has(code)) {
        modal.motion = code;
      } else if (code === 'M3' || code === 'M4' || code === 'M5') {
        modal.spindle = code;
      } else if (code === 'M7' || code === 'M8') {
        coolantSet.add(code);
      } else if (code === 'M9') {
        coolantSet.clear();
      } else if (code[0] === 'S') {
        const sVal = parseFloat(code.slice(1));
        if (Number.isFinite(sVal) && sVal >= 0) {
          spindleSpeed = sVal;
        }
      } else if (code[0] === 'F') {
        const fVal = parseFloat(code.slice(1));
        if (Number.isFinite(fVal) && fVal > 0) {
          feedrate = fVal;
        }
      } else if (code[0] === 'T') {
        const tVal = parseFloat(code.slice(1));
        if (Number.isFinite(tVal) && tVal >= 0) {
          tool = tVal;
        }
      }
    }

    if (modalLineUnitsChangedTo) {
      const factor = modalLineUnitsChangedTo === 'in' ? (1 / IN_TO_MM) : IN_TO_MM;
      position.x *= factor;
      position.y *= factor;
      position.z *= factor;
      if (feedrate !== null) {
        feedrate *= factor;
      }
      if (detectedPlungeFeedrate !== null) {
        detectedPlungeFeedrate *= factor;
      }
      trackedUnits = modalLineUnitsChangedTo;
    }

    if (!isNonModal && hasAxis && (lineMotion || modal.motion)) {
      const prevZ = position.z;
      const effectiveMotion = lineMotion || modal.motion;

      if (axes.x !== null) {
        position.x = modal.distance === 'G91' ? position.x + axes.x : axes.x;
        positionKnown.x = true;
      }
      if (axes.y !== null) {
        position.y = modal.distance === 'G91' ? position.y + axes.y : axes.y;
        positionKnown.y = true;
      }
      if (axes.z !== null) {
        position.z = modal.distance === 'G91' ? position.z + axes.z : axes.z;
        positionKnown.z = true;

        if (effectiveMotion === 'G1' && position.z < prevZ - EPSILON && feedrate !== null && feedrate > 0) {
          detectedPlungeFeedrate = feedrate;
        }
      }
    }
  }

  modal.coolant = Array.from(coolantSet).sort();

  // Convert program-wide Z bounds into active units at startIndex
  if (scanUnits !== trackedUnits) {
    const factor = trackedUnits === 'in' ? (1 / IN_TO_MM) : IN_TO_MM;
    programMaxZ = convertZ(programMaxZ, factor);
    programRapidMaxZ = convertZ(programRapidMaxZ, factor);
  }

  const isImperial = modal.units === 'G20' || (modal.units === null && initialUnits === 'in');
  const activeUnits = isImperial ? 'in' : 'mm';

  // Analyze target line
  const targetLine = lines[startIndex].trim();
  const targetParsed = parseLineWords(targetLine);
  const { axes: targetAxes, hasAxis: hasAxisWords } = parseAxisWords(targetParsed.normalized);
  let targetMotion = null;
  let hasFeedrateWord = false;
  let targetIsNonModal = false;

  for (let j = 0; j < targetParsed.normalized.length; j++) {
    const code = targetParsed.normalized[j];
    if (MOTION_CODES.has(code)) {
      targetMotion = code;
    }
    if (code[0] === 'F') {
      hasFeedrateWord = true;
    }
    if (NON_MODAL_CODES.has(code)) {
      targetIsNonModal = true;
    }
  }

  const hasMotionWord = targetMotion !== null;
  const effectiveTargetMotion = targetMotion || modal.motion;
  const isArcMove = effectiveTargetMotion === 'G2' || effectiveTargetMotion === 'G3';
  const isCuttingMove = effectiveTargetMotion === 'G1' || isArcMove;
  const needsModalMotionPrefix = !targetIsNonModal && hasAxisWords && !hasMotionWord && modal.motion !== null;

  // Scan forward from startIndex to find first line needing an implicit modal motion prefix
  let implicitMotionLineOffset = null;
  for (let i = startIndex; i < userLineCount; i++) {
    const fwd = parseLineWords(lines[i]);
    if (fwd.normalized.length === 0) {
      continue;
    }
    let hasBoundary = false;
    let isFwdNonModal = false;
    for (let j = 0; j < fwd.normalized.length; j++) {
      const code = fwd.normalized[j];
      if (isMotionBoundaryCode(code)) {
        hasBoundary = true;
        break;
      }
      if (NON_MODAL_CODES.has(code)) {
        isFwdNonModal = true;
      }
    }
    if (hasBoundary) {
      break;
    }
    const fwdAxes = parseAxisWords(fwd.normalized);
    if (!isFwdNonModal && (fwdAxes.hasAxis || targetAxes.i !== null) && modal.motion !== null) {
      implicitMotionLineOffset = i - startIndex;
      break;
    }
  }

  const targetLineAnalysis = {
    targetLine,
    targetMotion,
    effectiveTargetMotion,
    hasMotionWord,
    hasAxisWords,
    hasFeedrateWord,
    isArcMove,
    isCuttingMove,
    needsModalMotionPrefix,
    implicitMotionLineOffset,
  };

  // Compute safe defaults in active units
  const defaultMargin = isImperial ? 0.25 : 5;
  const baseZ = programRapidMaxZ !== null ? programRapidMaxZ : programMaxZ;
  let suggestedClearanceZ = baseZ !== null ? baseZ : (position.z + defaultMargin);
  if (suggestedClearanceZ <= position.z) {
    suggestedClearanceZ = position.z + defaultMargin;
  }
  if (suggestedClearanceZ <= 0) {
    suggestedClearanceZ = Math.max(position.z + defaultMargin, defaultMargin);
  }
  suggestedClearanceZ = roundUnits(suggestedClearanceZ, isImperial);

  const minFallbackPlunge = isImperial ? 2 : 50;
  const defaultPlunge = isImperial ? 4 : 100;
  let suggestedPlungeFeedrate = defaultPlunge;
  if (detectedPlungeFeedrate !== null && detectedPlungeFeedrate > 0) {
    suggestedPlungeFeedrate = roundUnits(detectedPlungeFeedrate, isImperial);
  } else if (feedrate !== null && feedrate > 0) {
    suggestedPlungeFeedrate = Math.max(minFallbackPlunge, Math.round(feedrate * 0.5));
  }

  const spindleActive = modal.spindle === 'M3' || modal.spindle === 'M4';
  const suggestedDefaults = {
    clearanceZ: suggestedClearanceZ,
    plungeFeedrate: suggestedPlungeFeedrate,
    feedrate: feedrate !== null ? roundUnits(feedrate, isImperial) : null,
    spindleSpeed: spindleSpeed !== null ? spindleSpeed : null,
    spindleDelay: spindleActive ? 3 : 0,
    restoreSpindle: spindleActive,
    restoreCoolant: modal.coolant.length > 0,
  };

  // Safety warnings
  const warnings = [];
  if (tool !== null) {
    warnings.push({
      code: WARNING_CODES.TOOL_VERIFY,
      severity: 'info',
      params: { tool },
    });
  }
  if (modal.units === null) {
    warnings.push({
      code: WARNING_CODES.NO_UNITS_SPECIFIED,
      severity: 'warning',
      params: { units: activeUnits },
    });
  }
  if (spindleActive && (!spindleSpeed || spindleSpeed <= 0)) {
    warnings.push({
      code: WARNING_CODES.SPINDLE_NO_SPEED,
      severity: 'warning',
      params: { spindle: modal.spindle },
    });
  }
  if (isCuttingMove && !hasFeedrateWord && (!feedrate || feedrate <= 0)) {
    warnings.push({
      code: WARNING_CODES.MISSING_FEEDRATE,
      severity: 'warning',
      params: { motion: effectiveTargetMotion },
    });
  }
  if (modal.distance === 'G91') {
    warnings.push({
      code: WARNING_CODES.INCREMENTAL_MODE,
      severity: 'warning',
      params: {},
    });
  }
  if (isArcMove) {
    warnings.push({
      code: WARNING_CODES.ARC_START,
      severity: 'warning',
      params: { motion: effectiveTargetMotion },
    });
  }
  if (position.z < -EPSILON) {
    warnings.push({
      code: WARNING_CODES.TARGET_BELOW_ZERO,
      severity: 'warning',
      params: {
        z: roundUnits(position.z, isImperial),
        units: activeUnits,
      },
    });
  }

  return {
    valid: true,
    startLine: lineNum,
    startIndex,
    userLineCount,
    totalLines: lines.length,
    units: activeUnits,
    modal,
    position: {
      x: roundUnits(position.x, isImperial),
      y: roundUnits(position.y, isImperial),
      z: roundUnits(position.z, isImperial),
    },
    positionKnown,
    spindleSpeed,
    feedrate: feedrate !== null ? roundUnits(feedrate, isImperial) : null,
    plungeFeedrate: detectedPlungeFeedrate !== null ? roundUnits(detectedPlungeFeedrate, isImperial) : null,
    tool,
    programMaxZ: programMaxZ !== null ? roundUnits(programMaxZ, isImperial) : null,
    programRapidMaxZ: programRapidMaxZ !== null ? roundUnits(programRapidMaxZ, isImperial) : null,
    targetLine,
    targetLineAnalysis,
    suggestedDefaults,
    warnings,
  };
};

/**
 * Build a validated, controller-aware safety preamble and line overrides to begin
 * a G-code job safely from a mid-program line.
 *
 * Strict safety execution order:
 * 1. Modal setup (units, WCS, plane, feed mode, absolute G90, arc distance)
 * 2. Z-only retract to clearance height BEFORE any XY motion
 * 3. Rapid XY travel to entry position at clearance height
 * 4. Spindle start + spin-up dwell (G4 S for Marlin/Smoothie, G4 P for Grbl/TinyG) + coolant
 * 5. Controlled Z plunge (G1 Z... F<plunge>) or rapid up to entry Z
 * 6. Restore cutting feedrate (G1 F<feed>) and remaining modal states (G93, G91)
 *
 * @param {string} gcode
 * @param {object} [options]
 * @returns {object}
 */
export const buildStartFromLinePlan = (gcode, options = {}) => {
  const {
    startLine,
    controllerType = 'Grbl',
    initialUnits = 'mm',
  } = options;

  const analysis = analyzeGCodeAtLine(gcode, startLine, { initialUnits });
  if (!analysis.valid) {
    return {
      valid: false,
      error: analysis.error,
    };
  }

  if (analysis.startLine === 1) {
    return {
      valid: true,
      startLine: 1,
      startIndex: 0,
      preamble: [],
      preambleSteps: [],
      lineOverrides: {},
      analysis,
      warnings: analysis.warnings,
    };
  }

  const isImperial = analysis.units === 'in';
  const isMarlin = controllerType === 'Marlin';
  const useSecondsDwell = controllerType === 'Marlin' || controllerType === 'Smoothie';
  const fmt = (val) => formatNumber(val, isImperial);

  const rawClearanceZ = options.clearanceZ !== undefined ? Number(options.clearanceZ) : analysis.suggestedDefaults.clearanceZ;
  if (!Number.isFinite(rawClearanceZ)) {
    return {
      valid: false,
      error: 'Clearance Z height must be a valid finite number',
    };
  }

  const rawSpindleDelay = options.spindleDelay !== undefined ? Number(options.spindleDelay) : analysis.suggestedDefaults.spindleDelay;
  if (!Number.isFinite(rawSpindleDelay) || rawSpindleDelay < 0) {
    return {
      valid: false,
      error: 'Spindle spin-up delay must be zero or a positive number',
    };
  }

  const rawPlungeFeedrate = options.plungeFeedrate !== undefined ? Number(options.plungeFeedrate) : analysis.suggestedDefaults.plungeFeedrate;
  const entryZ = analysis.position.z;
  const isPlunging = entryZ < rawClearanceZ - EPSILON;
  if (isPlunging && (!Number.isFinite(rawPlungeFeedrate) || rawPlungeFeedrate <= 0)) {
    return {
      valid: false,
      error: 'Plunge feedrate must be a positive number',
    };
  }

  const restoreSpindle = options.restoreSpindle !== undefined
    ? Boolean(options.restoreSpindle)
    : analysis.suggestedDefaults.restoreSpindle;
  const restoreCoolant = options.restoreCoolant !== undefined
    ? Boolean(options.restoreCoolant)
    : analysis.suggestedDefaults.restoreCoolant;

  const hasCustomSpindleSpeed = options.spindleSpeed !== undefined && options.spindleSpeed !== null && options.spindleSpeed !== '';
  const effectiveSpindleSpeed = hasCustomSpindleSpeed ? Number(options.spindleSpeed) : analysis.suggestedDefaults.spindleSpeed;
  if (effectiveSpindleSpeed !== null && (!Number.isFinite(effectiveSpindleSpeed) || effectiveSpindleSpeed < 0)) {
    return {
      valid: false,
      error: 'Spindle speed must be zero or a positive number',
    };
  }

  const hasCustomFeedrate = options.feedrate !== undefined && options.feedrate !== null && options.feedrate !== '';
  const effectiveFeedrate = hasCustomFeedrate ? Number(options.feedrate) : analysis.suggestedDefaults.feedrate;
  if (effectiveFeedrate !== null && (!Number.isFinite(effectiveFeedrate) || effectiveFeedrate <= 0)) {
    return {
      valid: false,
      error: 'Feedrate must be a positive number',
    };
  }

  const warnings = analysis.warnings.slice();
  if (rawClearanceZ <= entryZ) {
    warnings.push({
      code: WARNING_CODES.CLEARANCE_BELOW_TARGET,
      severity: 'danger',
      params: {
        clearanceZ: roundUnits(rawClearanceZ, isImperial),
        targetZ: entryZ,
        units: analysis.units,
      },
    });
  }

  const preambleSteps = [];
  const pushStep = (step, command) => {
    preambleSteps.push({ step, command });
  };

  // 1. Modal setup (one command per line for universal firmware compatibility)
  if (analysis.modal.units) {
    pushStep('modal', analysis.modal.units);
  }
  if (analysis.modal.wcs) {
    pushStep('modal', analysis.modal.wcs);
  }
  if (analysis.modal.plane && !isMarlin) {
    pushStep('modal', analysis.modal.plane);
  }
  if (!isMarlin) {
    pushStep('modal', 'G94');
  }
  pushStep('modal', 'G90');
  if (analysis.modal.arcDistance && !isMarlin) {
    pushStep('modal', analysis.modal.arcDistance);
  }

  // 2. Z-only retract to clearance height FIRST before any XY travel
  pushStep('clearance', `G0 Z${fmt(rawClearanceZ)}`);

  // 3. Rapid XY to entry position at safe clearance height
  pushStep('xy', `G0 X${fmt(analysis.position.x)} Y${fmt(analysis.position.y)}`);

  // 4. Spindle start + spin-up dwell + coolant
  if (restoreSpindle && (analysis.modal.spindle === 'M3' || analysis.modal.spindle === 'M4')) {
    const spindleCmd = effectiveSpindleSpeed && effectiveSpindleSpeed > 0
      ? `${analysis.modal.spindle} S${formatNumber(effectiveSpindleSpeed, false)}`
      : analysis.modal.spindle;
    pushStep('spindle', spindleCmd);
    if (rawSpindleDelay > 0) {
      const dwellCmd = useSecondsDwell
        ? `G4 S${formatNumber(rawSpindleDelay, false)}`
        : `G4 P${formatNumber(rawSpindleDelay, false)}`;
      pushStep('dwell', dwellCmd);
    }
  }
  if (restoreCoolant && analysis.modal.coolant.length > 0) {
    analysis.modal.coolant.forEach((code) => {
      pushStep('coolant', code);
    });
  }

  // 5. Controlled Z approach / plunge to entry Z
  if (isPlunging) {
    pushStep('approach', `G1 Z${fmt(entryZ)} F${fmt(rawPlungeFeedrate)}`);
  } else if (entryZ > rawClearanceZ + EPSILON) {
    pushStep('approach', `G0 Z${fmt(entryZ)}`);
  }

  // 6. Restore cutting feedrate & remaining modal modes
  if (effectiveFeedrate && effectiveFeedrate > 0) {
    pushStep('feed', `G1 F${fmt(effectiveFeedrate)}`);
  }
  if (analysis.modal.feedrateMode === 'G93' && !isMarlin) {
    pushStep('modal', 'G93');
  }
  if (analysis.modal.distance === 'G91') {
    pushStep('modal', 'G91');
  }

  // 7. Inject explicit modal motion word on first resumed motion line if omitted
  const lineOverrides = {};
  const { lines } = parseNonEmptyLines(gcode);
  const { implicitMotionLineOffset } = analysis.targetLineAnalysis;
  if (implicitMotionLineOffset !== null && analysis.modal.motion) {
    const overrideLine = lines[analysis.startIndex + implicitMotionLineOffset];
    if (overrideLine !== undefined) {
      lineOverrides[implicitMotionLineOffset] = `${analysis.modal.motion} ${overrideLine.trim()}`;
    }
  }

  const preamble = preambleSteps.map((entry) => entry.command);

  return {
    valid: true,
    startLine: analysis.startLine,
    startIndex: analysis.startIndex,
    preamble,
    preambleSteps,
    lineOverrides,
    analysis,
    warnings,
  };
};
