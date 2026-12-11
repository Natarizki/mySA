/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * One simulated entity with per-field change generations.
 *
 * A viewer stores the generation it last acknowledged for each field; the
 * difference is exactly the delta mask it still needs. That avoids a global
 * "dirty" flag that cannot describe several viewers at different baselines.
 */
import {
  FIELD_ORDER,
  FieldMask,
  type EntityKindId,
  type Vec3,
  type WireEntity,
} from "@mysa/protocol";

export interface EntityInit {
  readonly position: Vec3;
  readonly rotation?: Vec3;
  readonly velocity?: Vec3;
  readonly health?: number;
  readonly model?: number;
  readonly skin?: number;
  readonly name?: string;
}

export interface EntityHooks {
  /** Called after a position change so the spatial grid stays in sync. */
  onMove?(id: number, from: Vec3, to: Vec3): void;
}

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

function sameVec(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function copyVec(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

/** Index of a field mask bit inside `FIELD_ORDER`. */
export function fieldIndex(mask: number): number {
  const index = FIELD_ORDER.indexOf(mask as (typeof FIELD_ORDER)[number]);
  if (index < 0) throw new RangeError(`fieldIndex: unknown mask 0x${mask.toString(16)}`);
  return index;
}

export class Entity {
  readonly id: number;
  readonly kind: EntityKindId;

  /** Generation per field, indexed like `FIELD_ORDER`. */
  readonly versions = new Uint32Array(FIELD_ORDER.length);

  #position: Vec3;
  #rotation: Vec3;
  #velocity: Vec3;
  #health: number;
  #model: number;
  #skin: number;
  #name: string;
  readonly #hooks: EntityHooks;

  constructor(id: number, kind: EntityKindId, init: EntityInit, hooks: EntityHooks = {}) {
    this.id = id;
    this.kind = kind;
    this.#position = copyVec(init.position);
    this.#rotation = copyVec(init.rotation ?? ZERO);
    this.#velocity = copyVec(init.velocity ?? ZERO);
    this.#health = init.health ?? 100;
    this.#model = init.model ?? 0;
    this.#skin = init.skin ?? 0;
    this.#name = init.name ?? "";
    this.#hooks = hooks;
  }

  get position(): Vec3 {
    return this.#position;
  }

  get rotation(): Vec3 {
    return this.#rotation;
  }

  get velocity(): Vec3 {
    return this.#velocity;
  }

  get health(): number {
    return this.#health;
  }

  get model(): number {
    return this.#model;
  }

  get skin(): number {
    return this.#skin;
  }

  get name(): string {
    return this.#name;
  }

  setPosition(value: Vec3): void {
    if (sameVec(this.#position, value)) return;
    const from = this.#position;
    this.#position = copyVec(value);
    this.#bump(FieldMask.Position);
    this.#hooks.onMove?.(this.id, from, this.#position);
  }

  setRotation(value: Vec3): void {
    if (sameVec(this.#rotation, value)) return;
    this.#rotation = copyVec(value);
    this.#bump(FieldMask.Rotation);
  }

  setVelocity(value: Vec3): void {
    if (sameVec(this.#velocity, value)) return;
    this.#velocity = copyVec(value);
    this.#bump(FieldMask.Velocity);
  }

  setHealth(value: number): void {
    if (this.#health === value) return;
    this.#health = value;
    this.#bump(FieldMask.Health);
  }

  setModel(value: number): void {
    if (this.#model === value) return;
    this.#model = value;
    this.#bump(FieldMask.Model);
  }

  setSkin(value: number): void {
    if (this.#skin === value) return;
    this.#skin = value;
    this.#bump(FieldMask.Skin);
  }

  setName(value: string): void {
    if (this.#name === value) return;
    this.#name = value;
    this.#bump(FieldMask.Name);
  }

  #bump(mask: number): void {
    const index = fieldIndex(mask);
    this.versions[index] = (this.versions[index] ?? 0) + 1;
  }

  /** Fields that changed since `baseline` was captured. */
  changedSince(baseline: Uint32Array): number {
    let mask = 0;
    for (let i = 0; i < FIELD_ORDER.length; i++) {
      if (this.versions[i] !== baseline[i]) mask |= FIELD_ORDER[i]!;
    }
    return mask;
  }

  toWire(): WireEntity {
    return {
      id: this.id,
      kind: this.kind,
      position: this.#position,
      rotation: this.#rotation,
      velocity: this.#velocity,
      health: this.#health,
      model: this.#model,
      skin: this.#skin,
      name: this.#name,
    };
  }
}
