/* eslint-env jest */
import fs from 'fs';
import path from 'path';
import Sender, {
  SP_TYPE_SEND_RESPONSE,
  SP_TYPE_CHAR_COUNTING
} from '../Sender';

describe('Sender', () => {
  describe('null streaming protocol', () => {
    test('should create sender with null protocol', () => {
      const sender = new Sender(null);
      expect(sender.sp).toEqual(null);
    });
  });

  describe('send-response streaming protocol', () => {
    test('should process G-code file', () => {
      return new Promise((resolve) => {
        const sender = new Sender(SP_TYPE_SEND_RESPONSE);
        expect(sender.sp.type).toEqual(SP_TYPE_SEND_RESPONSE);

        const file = path.resolve(__dirname, '__fixtures__/jsdc.gcode');
        const content = fs.readFileSync(file, 'utf8');
        const context = {
          xmin: 0,
          xmax: 100,
          ymin: 0,
          ymax: 100,
          zmin: -2,
          zmax: 50
        };
        const ok = sender.load(path.basename(file), content, context);
        expect(ok).toEqual(true);

        expect(sender.toJSON()).toEqual({
          sp: SP_TYPE_SEND_RESPONSE,
          hold: false,
          holdReason: null,
          name: path.basename(file),
          context: context,
          size: sender.state.gcode.length,
          total: sender.state.total,
          sent: 0,
          received: 0,
          startTime: sender.state.startTime,
          finishTime: sender.state.finishTime,
          elapsedTime: sender.state.elapsedTime,
          remainingTime: sender.state.remainingTime
        });

        sender.on('data', () => {
          sender.ack();
        });

        sender.on('end', () => {
          expect(sender.toJSON()).toEqual({
            sp: SP_TYPE_SEND_RESPONSE,
            hold: false,
            holdReason: null,
            name: path.basename(file),
            context: context,
            size: sender.state.gcode.length,
            total: sender.state.total,
            sent: sender.state.sent,
            received: sender.state.received,
            startTime: sender.state.startTime,
            finishTime: sender.state.finishTime,
            elapsedTime: sender.state.elapsedTime,
            remainingTime: sender.state.remainingTime
          });

          sender.unload();

          expect(sender.sp.type).toEqual(SP_TYPE_SEND_RESPONSE);
          expect(sender.state).toEqual({
            name: '',
            hold: false,
            holdReason: null,
            context: {},
            gcode: '',
            lines: [],
            total: 0,
            sent: 0,
            received: 0,
            startTime: 0,
            finishTime: 0,
            elapsedTime: 0,
            remainingTime: 0
          });
          expect(sender.toJSON()).toEqual({
            sp: SP_TYPE_SEND_RESPONSE,
            hold: false,
            holdReason: null,
            name: '',
            context: {},
            size: 0,
            total: 0,
            sent: 0,
            received: 0,
            startTime: 0,
            finishTime: 0,
            elapsedTime: 0,
            remainingTime: 0
          });

          resolve();
        });

        while (sender.state.sent < sender.state.total) {
          sender.next();
        }
      });
    });
  });

  describe('character-counting streaming protocol', () => {
    test('should process G-code file with buffer management', () => {
      return new Promise((resolve) => {
        const sender = new Sender(SP_TYPE_CHAR_COUNTING, {
        bufferSize: 256
      });
      expect(sender.sp.type).toEqual(SP_TYPE_CHAR_COUNTING);

      // Validation
      sender.sp.bufferSize = 0;
      expect(sender.sp.bufferSize).toEqual(256);
      sender.sp.bufferSize = 128;
      expect(sender.sp.bufferSize).toEqual(128);
      sender.sp.dataLength = 120;
      sender.sp.bufferSize = 100;
      expect(sender.sp.bufferSize).toEqual(120); // Cannot reduce below data length
      sender.sp.clear();
      sender.sp.bufferSize = 256;
      expect(sender.sp.bufferSize).toEqual(256);
      expect(sender.sp.dataLength).toEqual(0);
      expect(sender.sp.queue.length).toEqual(0);
      expect(sender.sp.line).toEqual('');

      const file = path.resolve(__dirname, '__fixtures__/jsdc.gcode');
      const content = fs.readFileSync(file, 'utf8');
      const context = {
        xmin: 0,
        xmax: 100,
        ymin: 0,
        ymax: 100,
        zmin: -2,
        zmax: 50
      };
      const ok = sender.load(path.basename(file), content, context);
      expect(ok).toEqual(true);

      expect(sender.toJSON()).toEqual({
        sp: SP_TYPE_CHAR_COUNTING,
        hold: false,
        holdReason: null,
        name: path.basename(file),
        context: context,
        size: sender.state.gcode.length,
        total: sender.state.total,
        sent: 0,
        received: 0,
        startTime: sender.state.startTime,
        finishTime: sender.state.finishTime,
        elapsedTime: sender.state.elapsedTime,
        remainingTime: sender.state.remainingTime
      });

      sender.on('data', () => {
        sender.ack();
      });

      sender.on('end', () => {
        expect(sender.toJSON()).toEqual({
          sp: SP_TYPE_CHAR_COUNTING,
          hold: false,
          holdReason: null,
          name: path.basename(file),
          context: context,
          size: sender.state.gcode.length,
          total: sender.state.total,
          sent: sender.state.sent,
          received: sender.state.received,
          startTime: sender.state.startTime,
          finishTime: sender.state.finishTime,
          elapsedTime: sender.state.elapsedTime,
          remainingTime: sender.state.remainingTime
        });

        sender.unload();

        expect(sender.sp.type).toEqual(SP_TYPE_CHAR_COUNTING);
        expect(sender.state).toEqual({
          hold: false,
          holdReason: null,
          name: '',
          gcode: '',
          context: {},
          lines: [],
          total: 0,
          sent: 0,
          received: 0,
          startTime: 0,
          finishTime: 0,
          elapsedTime: 0,
          remainingTime: 0
        });
        expect(sender.toJSON()).toEqual({
          sp: SP_TYPE_CHAR_COUNTING,
          hold: false,
          holdReason: null,
          name: '',
          context: {},
          size: 0,
          total: 0,
          sent: 0,
          received: 0,
          startTime: 0,
          finishTime: 0,
          elapsedTime: 0,
          remainingTime: 0
        });

        resolve();
      });

      while (sender.state.sent < sender.state.total) {
        sender.next();
      }
      });
    });
  });

  describe('startFrom mid-job streaming', () => {
    test('streams preamble and overridden body lines in send-response mode and restores on rewind', () => {
      const sender = new Sender(SP_TYPE_SEND_RESPONSE);
      const sentLines = [];
      sender.on('data', (line) => {
        sentLines.push(line.trim());
        sender.ack();
      });

      const program = ['G21', 'G90', 'G0 X10 Y20', 'X30 Y40', 'M5'].join('\n');
      expect(sender.load('part.nc', program)).toBe(true);
      expect(sender.startFrom(3, ['G0 Z10', 'G0 X10 Y20'], { 0: 'G1 X30 Y40' })).toBe(true);

      expect(sender.toJSON()).toMatchObject({
        total: 4,
        sent: 0,
        received: 0,
        startLine: 4,
        preambleCount: 2,
        originalTotal: 5,
        programLine: 3,
      });

      while (sender.state.sent < sender.state.total) {
        sender.next();
      }

      expect(sentLines).toEqual([
        'G0 Z10',
        'G0 X10 Y20',
        'G1 X30 Y40',
        'M5',
      ]);
      expect(sender.toJSON()).toMatchObject({
        startLine: 4,
        preambleCount: 2,
        originalTotal: 5,
        programLine: 5,
      });

      expect(sender.rewind()).toBe(true);
      expect(sender.state.total).toBe(5);
      expect(sender.toJSON().startLine).toBeUndefined();
    });

    test('streams preamble and body lines in character-counting mode and validates bounds', () => {
      const sender = new Sender(SP_TYPE_CHAR_COUNTING, { bufferSize: 128 });
      const sentLines = [];
      sender.on('data', (line) => {
        sentLines.push(line.trim());
        sender.ack();
      });

      expect(sender.startFrom(0, [])).toBe(false);
      expect(sender.load('part.nc', 'G21\nG0 X5\nG1 X10 F500\nM5')).toBe(true);
      expect(sender.startFrom(-1, [])).toBe(false);
      expect(sender.startFrom(4, [])).toBe(false);
      expect(sender.startFrom(2, ['G0 Z5'], {})).toBe(true);

      while (sender.state.sent < sender.state.total) {
        sender.next();
      }

      expect(sentLines).toEqual([
        'G0 Z5',
        'G1 X10 F500',
        'M5',
      ]);
    });
  });
});
