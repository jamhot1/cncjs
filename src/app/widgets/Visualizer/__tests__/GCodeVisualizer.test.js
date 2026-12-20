/* eslint-env jest */
/* eslint-disable global-require */
describe('GCodeVisualizer theme refresh', () => {
  let GCodeVisualizer;
  let setToolpathColors;

  beforeAll(() => {
    global.document = { documentElement: { getAttribute: () => null } };
    ({ default: GCodeVisualizer, setToolpathColors } = require('../GCodeVisualizer'));
  });

  afterAll(() => {
    delete global.document;
  });

  test('refreshColors updates the material tint along with the vertex colors', () => {
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\nG1 X10 Y0\nG1 X10 Y10');
    const workpiece = visualizer.group.children[0];

    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#aaaaaa' });
    visualizer.refreshColors();

    expect(workpiece.material.color.getHexString()).toBe('aaaaaa');
    expect(workpiece.geometry.colors.some(c => c.getHexString() === 'ff0000')).toBe(true);
    expect(workpiece.geometry.colorsNeedUpdate).toBe(true);
  });

  test('refreshColors does nothing without a toolpath', () => {
    const visualizer = new GCodeVisualizer();
    expect(() => visualizer.refreshColors()).not.toThrow();
  });

  test('normalizes blank lines and tracks entry position for getFramePosition and setCompletedLines', () => {
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\n\nG1 X10 Y0\n\nG1 X10 Y10');

    expect(visualizer.frames.length).toBe(3);
    expect(visualizer.getFramePosition(0)).toEqual({ x: 0, y: 0, z: 0 });
    expect(visualizer.getFramePosition(1)).toEqual({ x: 5, y: 5, z: 0 });
    expect(visualizer.getFramePosition(2)).toEqual({ x: 10, y: 0, z: 0 });

    const workpiece = visualizer.group.children[0];
    visualizer.setCompletedLines(2);
    expect(visualizer.completedVertexCount).toBe(visualizer.frames[1].vertexIndex);
    expect(workpiece.geometry.colorsNeedUpdate).toBe(true);

    visualizer.setCompletedLines(0);
    expect(visualizer.completedVertexCount).toBe(0);
  });
});
