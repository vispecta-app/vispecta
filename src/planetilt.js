// Tilting an X / Y / plan section plane (viewer coordinates, Y up). Two angles per plane:
// a1 turns about U1 (the vertical for X/Y sections, the X axis for a plan section), a2 tilts
// about U2 = A × U1 turned along by a1. So v = R(U1, a1) · R(U2, a2) · A, and each angle can be
// changed on its own (the handles in 3D turn about exactly these axes).
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
/** Largest angle (degrees) either way: past it the plane would turn into a section along another axis. */
export const MAX_TILT = 80;

/** The first rotation axis of a section with base axis A (unit vector along X, Y or Z). */
export const tiltAxis1 = (A) => (Math.abs(A.y) > 0.5 ? X : UP);

/** The direction of the plane (unit vector) for the angles a1, a2 (radians). */
export function tiltVector(A, a1, a2) {
  const U1 = tiltAxis1(A);
  return A.clone().multiplyScalar(Math.cos(a2)).addScaledVector(U1, Math.sin(a2)).applyAxisAngle(U1, a1).normalize();
}

/** The angles [a1, a2] (radians) of a plane direction v (either sign) against its base axis A. */
export function tiltAngles(A, v) {
  const U1 = tiltAxis1(A);
  const w = v.dot(A) < 0 ? v.clone().negate() : v;
  const a2 = Math.asin(Math.max(-1, Math.min(1, w.dot(U1))));
  const hz = w.clone().addScaledVector(U1, -w.dot(U1));
  const a1 = hz.lengthSq() < 1e-12 ? 0 : Math.atan2(new THREE.Vector3().crossVectors(A, hz).dot(U1), A.dot(hz));
  return [a1, a2];
}

/** The two rotation axes for the angles a1 (U1) and a2 (U2 turned by a1). */
export function tiltAxes(A, a1) {
  const U1 = tiltAxis1(A);
  return [U1.clone(), new THREE.Vector3().crossVectors(A, U1).applyAxisAngle(U1, a1).normalize()];
}
