import * as THREE from 'three';

const PREVIEW_COLOR = 0xff9800;

class PreviewToolhead extends THREE.Group {
  constructor() {
    super();

    // Inverted cone with tip touching (0, 0, 0)
    const coneHeight = 16;
    const coneGeometry = new THREE.ConeGeometry(2.5, coneHeight, 24);
    coneGeometry.rotateX(-Math.PI / 2);
    coneGeometry.translate(0, 0, coneHeight / 2);
    const coneMaterial = new THREE.MeshBasicMaterial({
      color: PREVIEW_COLOR,
      opacity: 0.85,
      transparent: true,
    });
    const cone = new THREE.Mesh(coneGeometry, coneMaterial);
    this.add(cone);

    // Bright tip sphere at exact entry coordinate (0, 0, 0)
    const tipGeometry = new THREE.SphereGeometry(0.9, 16, 16);
    const tipMaterial = new THREE.MeshBasicMaterial({
      color: PREVIEW_COLOR,
    });
    const tip = new THREE.Mesh(tipGeometry, tipMaterial);
    this.add(tip);

    // Horizontal target ring visible from top view
    const ringGeometry = new THREE.RingGeometry(3.2, 4.2, 32);
    const ringMaterial = new THREE.MeshBasicMaterial({
      color: PREVIEW_COLOR,
      side: THREE.DoubleSide,
      opacity: 0.85,
      transparent: true,
    });
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.position.z = 0.05;
    this.add(ring);

    // Vertical clearance approach line showing Z drop from clearance height
    const lineGeometry = new THREE.Geometry();
    lineGeometry.vertices.push(new THREE.Vector3(0, 0, 0));
    lineGeometry.vertices.push(new THREE.Vector3(0, 0, 0));
    const lineMaterial = new THREE.LineBasicMaterial({
      color: PREVIEW_COLOR,
      linewidth: 2,
      opacity: 0.9,
      transparent: true,
    });
    this.clearanceLine = new THREE.Line(lineGeometry, lineMaterial);
    this.clearanceLine.visible = false;
    this.add(this.clearanceLine);
  }

  updateClearanceDrop(deltaZ) {
    if (!this.clearanceLine) {
      return;
    }
    const drop = Number(deltaZ);
    if (!Number.isFinite(drop) || Math.abs(drop) < 0.01) {
      this.clearanceLine.visible = false;
      return;
    }
    this.clearanceLine.geometry.vertices[0].set(0, 0, 0);
    this.clearanceLine.geometry.vertices[1].set(0, 0, drop);
    this.clearanceLine.geometry.verticesNeedUpdate = true;
    this.clearanceLine.visible = true;
  }
}

export default PreviewToolhead;
