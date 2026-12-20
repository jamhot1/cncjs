import Toolpath from 'gcode-toolpath';
import * as THREE from 'three';
import log from 'app/lib/log';
import { getScenePalette } from './scene-theme';

const initialPalette = getScenePalette();
const defaultColor = new THREE.Color(initialPalette.done);
const motionColor = {
  'G0': new THREE.Color(initialPalette.rapid),
  'G1': new THREE.Color(initialPalette.cut),
  'G2': new THREE.Color(initialPalette.arc),
  'G3': new THREE.Color(initialPalette.arc)
};

// Recolor in place: the geometry holds references to these shared Color objects,
// so every vertex follows without reloading the G-code.
export const setToolpathColors = ({ rapid, cut, arc, done }) => {
  motionColor.G0.set(rapid);
  motionColor.G1.set(cut);
  motionColor.G2.set(arc);
  motionColor.G3.set(arc);
  defaultColor.set(done);
};

class GCodeVisualizer {
  constructor() {
    this.group = new THREE.Object3D();
    this.geometry = new THREE.Geometry();

    // Example
    // [
    //   {
    //     code: 'G1 X1',
    //     vertexIndex: 2
    //   }
    // ]
    this.frames = []; // Example
    this.frameIndex = 0;
    this.completedVertexCount = 0;

    return this;
  }

  render(gcode) {
    this.frames = [];
    this.frameIndex = 0;
    this.completedVertexCount = 0;
    this.geometry = new THREE.Geometry();

    const toolpath = new Toolpath({
      // @param {object} modal The modal object.
      // @param {object} v1 A 3D vector of the start point.
      // @param {object} v2 A 3D vector of the end point.
      addLine: (modal, v1, v2) => {
        const { motion } = modal;
        const color = motionColor[motion] || defaultColor;
        this.geometry.vertices.push(new THREE.Vector3(v2.x, v2.y, v2.z));
        this.geometry.colors.push(color);
      },
      // @param {object} modal The modal object.
      // @param {object} v1 A 3D vector of the start point.
      // @param {object} v2 A 3D vector of the end point.
      // @param {object} v0 A 3D vector of the fixed point.
      addArcCurve: (modal, v1, v2, v0) => {
        const { motion, plane } = modal;
        const isClockwise = (motion === 'G2');
        const radius = Math.sqrt(
          ((v1.x - v0.x) ** 2) + ((v1.y - v0.y) ** 2)
        );
        let startAngle = Math.atan2(v1.y - v0.y, v1.x - v0.x);
        let endAngle = Math.atan2(v2.y - v0.y, v2.x - v0.x);

        // Draw full circle if startAngle and endAngle are both zero
        if (startAngle === endAngle) {
          endAngle += (2 * Math.PI);
        }

        const arcCurve = new THREE.ArcCurve(
          v0.x, // aX
          v0.y, // aY
          radius, // aRadius
          startAngle, // aStartAngle
          endAngle, // aEndAngle
          isClockwise // isClockwise
        );
        const divisions = 30;
        const points = arcCurve.getPoints(divisions);
        const color = motionColor[motion] || defaultColor;

        for (let i = 0; i < points.length; ++i) {
          const point = points[i];
          const z = ((v2.z - v1.z) / points.length) * i + v1.z;

          if (plane === 'G17') { // XY-plane
            this.geometry.vertices.push(new THREE.Vector3(point.x, point.y, z));
          } else if (plane === 'G18') { // ZX-plane
            this.geometry.vertices.push(new THREE.Vector3(point.y, z, point.x));
          } else if (plane === 'G19') { // YZ-plane
            this.geometry.vertices.push(new THREE.Vector3(z, point.x, point.y));
          }
          this.geometry.colors.push(color);
        }
      }
    });

    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      child.geometry.dispose();
    }

    const normalizedGcode = String(gcode || '')
      .split(/\r?\n/)
      .filter(line => line.trim().length > 0)
      .join('\n');

    toolpath.loadFromStringSync(normalizedGcode, (line, index) => {
      const vertexIndex = this.geometry.vertices.length;
      const lastVertex = vertexIndex > 0 ? this.geometry.vertices[vertexIndex - 1] : null;
      this.frames.push({
        data: line,
        vertexIndex, // remember current vertex index
        position: lastVertex
          ? { x: lastVertex.x, y: lastVertex.y, z: lastVertex.z }
          : { x: 0, y: 0, z: 0 }
      });
    });

    const workpiece = new THREE.Line(
      new THREE.Geometry(),
      new THREE.LineBasicMaterial({
        color: defaultColor,
        linewidth: 1,
        vertexColors: THREE.VertexColors,
        opacity: 0.5,
        transparent: true
      })
    );
    workpiece.geometry.vertices = this.geometry.vertices.slice();
    workpiece.geometry.colors = this.geometry.colors.slice();

    this.group.add(workpiece);

    log.debug({
      workpiece: workpiece,
      frames: this.frames,
      frameIndex: this.frameIndex
    });

    return this.group;
  }

  getFramePosition(startIndex) {
    if (!Number.isFinite(startIndex) || startIndex <= 0 || this.frames.length === 0) {
      return { x: 0, y: 0, z: 0 };
    }
    const prevIdx = Math.min(Math.floor(startIndex) - 1, this.frames.length - 1);
    const frame = this.frames[prevIdx];
    if (!frame || !frame.position) {
      return { x: 0, y: 0, z: 0 };
    }
    return {
      x: frame.position.x,
      y: frame.position.y,
      z: frame.position.z
    };
  }

  setCompletedLines(completedCount) {
    if (this.frames.length === 0) {
      return;
    }

    const workpiece = this.group.children[0];
    if (!workpiece) {
      return;
    }

    const clampedCount = Math.max(0, Math.min(Math.floor(completedCount) || 0, this.frames.length));
    const targetVertexCount = clampedCount > 0 ? this.frames[clampedCount - 1].vertexIndex : 0;

    if (targetVertexCount > this.completedVertexCount) {
      for (let i = this.completedVertexCount; i < targetVertexCount; ++i) {
        workpiece.geometry.colors[i] = defaultColor;
      }
      workpiece.geometry.colorsNeedUpdate = true;
    } else if (targetVertexCount < this.completedVertexCount) {
      for (let i = targetVertexCount; i < this.completedVertexCount; ++i) {
        workpiece.geometry.colors[i] = this.geometry.colors[i];
      }
      workpiece.geometry.colorsNeedUpdate = true;
    }

    this.completedVertexCount = targetVertexCount;
    this.frameIndex = Math.max(0, Math.min(clampedCount, this.frames.length - 1));
  }

  setFrameIndex(frameIndex) {
    if (this.frames.length === 0) {
      return;
    }

    frameIndex = Math.min(frameIndex, this.frames.length - 1);
    frameIndex = Math.max(frameIndex, 0);

    const v1 = this.frames[this.frameIndex].vertexIndex;
    const v2 = this.frames[frameIndex].vertexIndex;

    // Completed path is grayed out
    if (v1 < v2) {
      const workpiece = this.group.children[0];
      for (let i = v1; i < v2; ++i) {
        workpiece.geometry.colors[i] = defaultColor;
      }
      workpiece.geometry.colorsNeedUpdate = true;
    }

    // Restore the path to its original colors
    if (v2 < v1) {
      const workpiece = this.group.children[0];
      for (let i = v2; i < v1; ++i) {
        workpiece.geometry.colors[i] = this.geometry.colors[i];
      }
      workpiece.geometry.colorsNeedUpdate = true;
    }

    this.completedVertexCount = v2;
    this.frameIndex = frameIndex;
  }

  refreshColors() {
    const workpiece = this.group.children[0];
    if (workpiece) {
      workpiece.material.color.copy(defaultColor); // the tint follows the palette, like a fresh load
      workpiece.geometry.colorsNeedUpdate = true;
    }
  }
}

export default GCodeVisualizer;
