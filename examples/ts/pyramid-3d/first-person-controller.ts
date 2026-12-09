/// <reference lib="dom" />

/**
 * First-person capsule controller for continuous pyramid world.
 * Desktop: WASD/arrows + mouse drag, Mobile: touch pad + drag look.
 * Collision against boxes, slope handling, gravity.
 */

import type { Player } from "@motion-sdk/core";
import type { CollisionBox } from "./world-layout";

interface Vec3 { x: number; y: number; z: number }

export interface PyramidControllerConfig {
  player: Player;
  canvas: HTMLCanvasElement;
  collisionBoxes: CollisionBox[];
  startPos: Vec3;
  handNode: string;
  fov: number;
  walkSpeed?: number;
  turnSpeed?: number;
  lookSpeed?: number;
}

export class PyramidController {
  private player: Player;
  private canvas: HTMLCanvasElement;
  private collisionBoxes: CollisionBox[];
  private handNodeIndex: number;
  private fov: number;
  private walkSpeed: number;
  private turnSpeed: number;
  private lookSpeed: number;
  
  private position: Vec3;
  private velocity: Vec3 = { x: 0, y: 0, z: 0 };
  private yaw = 0; // degrees
  private pitch = 0; // degrees
  private onGround = false;
  
  private keys = new Set<string>();
  private padKeys = new Set<string>();
  private dragging: { x: number; y: number } | null = null;
  private disposed = false;
  
  constructor(config: PyramidControllerConfig) {
    this.player = config.player;
    this.canvas = config.canvas;
    this.collisionBoxes = config.collisionBoxes;
    this.handNodeIndex = config.player.nodeIndex(config.handNode);
    this.fov = config.fov;
    this.walkSpeed = config.walkSpeed ?? 1.5;
    this.turnSpeed = config.turnSpeed ?? 90;
    this.lookSpeed = config.lookSpeed ?? 0.15;
    
    this.position = { ...config.startPos };
    
    this.setupControls();
    this.startUpdateLoop();
  }
  
  private setupControls(): void {
    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("keyup", this.onKeyUp);
    
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    
    this.canvas.style.touchAction = "none";
  }
  
  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d"].includes(key)) {
      e.preventDefault();
      this.keys.add(key);
    }
  };
  
  private onKeyUp = (e: KeyboardEvent): void => {
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    this.keys.delete(key);
  };
  
  private onPointerDown = (e: PointerEvent): void => {
    this.dragging = { x: e.clientX, y: e.clientY };
    this.canvas.setPointerCapture(e.pointerId);
  };
  
  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging) return;
    
    const dx = e.clientX - this.dragging.x;
    const dy = e.clientY - this.dragging.y;
    
    const sensitivity = this.lookSpeed;
    this.yaw -= dx * sensitivity;
    this.pitch = Math.max(-85, Math.min(85, this.pitch - dy * sensitivity));
    
    this.dragging.x = e.clientX;
    this.dragging.y = e.clientY;
  };
  
  private onPointerUp = (): void => {
    this.dragging = null;
  };
  
  public pressKey(key: string, down: boolean): void {
    if (down) this.padKeys.add(key);
    else this.padKeys.delete(key);
  }
  
  private isKeyHeld(key: string): boolean {
    return this.keys.has(key) || this.padKeys.has(key);
  }
  
  private lastTime = performance.now();
  private rafId = 0;
  
  private startUpdateLoop(): void {
    const loop = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(loop);
      
      const dt = Math.min(0.1, (now - this.lastTime) / 1000);
      this.lastTime = now;
      
      this.update(dt);
    };
    this.rafId = requestAnimationFrame(loop);
  }
  
  private update(dt: number): void {
    // Input
    const fwd = (this.isKeyHeld("ArrowUp") || this.isKeyHeld("w") ? 1 : 0) - 
                (this.isKeyHeld("ArrowDown") || this.isKeyHeld("s") ? 1 : 0);
    const strafe = (this.isKeyHeld("d") ? 1 : 0) - (this.isKeyHeld("a") ? 1 : 0);
    const turn = (this.isKeyHeld("ArrowLeft") ? 1 : 0) - (this.isKeyHeld("ArrowRight") ? 1 : 0);
    
    // Turn with arrow keys
    this.yaw += turn * this.turnSpeed * dt;
    
    // Movement direction
    const yawRad = this.yaw * Math.PI / 180;
    const fwdDir = { x: -Math.sin(yawRad), y: 0, z: -Math.cos(yawRad) };
    const rightDir = { x: Math.cos(yawRad), y: 0, z: -Math.sin(yawRad) };
    
    this.velocity.x = (fwdDir.x * fwd + rightDir.x * strafe) * this.walkSpeed;
    this.velocity.z = (fwdDir.z * fwd + rightDir.z * strafe) * this.walkSpeed;
    
    // Apply gravity
    if (!this.onGround) {
      this.velocity.y -= 9.8 * dt;
    }
    
    // Try to move
    const newPos = {
      x: this.position.x + this.velocity.x * dt,
      y: this.position.y + this.velocity.y * dt,
      z: this.position.z + this.velocity.z * dt,
    };
    
    // Collision detection & resolution
    const capsuleRadius = 0.3;
    const capsuleHeight = 1.6;
    const eyeHeight = 1.6;
    
    this.onGround = false;
    
    for (const box of this.collisionBoxes) {
      // Check if we're in this box's XZ bounds
      const inX = newPos.x + capsuleRadius > box.min.x && newPos.x - capsuleRadius < box.max.x;
      const inZ = newPos.z + capsuleRadius > box.min.z && newPos.z - capsuleRadius < box.max.z;
      
      if (inX && inZ) {
        // Clamp to box horizontally
        newPos.x = Math.max(box.min.x + capsuleRadius, Math.min(box.max.x - capsuleRadius, newPos.x));
        newPos.z = Math.max(box.min.z + capsuleRadius, Math.min(box.max.z - capsuleRadius, newPos.z));
        
        // Follow slope for Y
        const relZ = newPos.z - box.min.z;
        const boxLen = box.max.z - box.min.z;
        const slopeT = boxLen > 0 ? relZ / boxLen : 0;
        const slopeY = box.min.y + (box.max.y - box.min.y) * slopeT;
        const groundY = slopeY;
        
        if (newPos.y <= groundY + 0.1) {
          newPos.y = groundY;
          this.velocity.y = 0;
          this.onGround = true;
        }
        
        // Ceiling
        if (newPos.y + capsuleHeight > box.max.y) {
          newPos.y = box.max.y - capsuleHeight;
          this.velocity.y = 0;
        }
        
        break; // Use first containing box
      }
    }
    
    this.position = newPos;
    
    // Update camera
    const eye = {
      x: this.position.x,
      y: this.position.y + eyeHeight,
      z: this.position.z,
    };
    
    const pitchRad = this.pitch * Math.PI / 180;
    const dir = {
      x: -Math.sin(yawRad) * Math.cos(pitchRad),
      y: Math.sin(pitchRad),
      z: -Math.cos(yawRad) * Math.cos(pitchRad),
    };
    
    const target = {
      x: eye.x + dir.x * 4,
      y: eye.y + dir.y * 4,
      z: eye.z + dir.z * 4,
    };
    
    this.player.setCamera(
      [eye.x, eye.y, eye.z],
      [target.x, target.y, target.z],
      this.fov
    );
    
    // Update hand node (torch holder)
    if (this.handNodeIndex >= 0) {
      const records = new Float32Array(10);
      const handPitch = Math.max(-28, Math.min(28, this.pitch));
      records.set([
        this.handNodeIndex,
        eye.x, eye.y, eye.z,
        handPitch, this.yaw, 0,
        1, 1, 1
      ]);
      this.player.setTransforms(records, 1);
    }
  }
  
  public dispose(): void {
    this.disposed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    
    document.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("keyup", this.onKeyUp);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    
    // Clear overrides
    if (this.handNodeIndex >= 0) {
      const clear = new Float32Array(10);
      clear.set([this.handNodeIndex, NaN, 0, 0, 0, 0, 0, 1, 1, 1]);
      this.player.setTransforms(clear, 1);
    }
    this.player.setCamera(null);
  }
}
