/**
 * Great Pyramid interior layout: actual dimensions and junction positions.
 * Based on Wikipedia dimensions (Petrie 1883, Maragioglio & Rinaldi 1965).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Passage {
  id: string;
  start: Vec3;
  end: Vec3;
  width: number;
  height: number;
  label: string;
}

export interface Room {
  id: string;
  center: Vec3;
  width: number;
  height: number;
  depth: number;
  label: string;
}

// Real pyramid measurements (pacing slightly compressed for playability)
const D2R = Math.PI / 180;

// Exterior: approach the north face entrance
const EXTERIOR_START: Vec3 = { x: 0, y: 0, z: 20 };
const ENTRANCE: Vec3 = { x: 0, y: 2, z: 0 }; // Entrance ~17m up, simplified to 2m

// Descending Passage: 1.05m × 1.2m, 26.5° down, ~40m actual (compressed to 15m)
const DESCEND_LENGTH = 15;
const DESCEND_SLOPE = -26.5;
const DESCEND_END: Vec3 = {
  x: 0,
  y: ENTRANCE.y + DESCEND_LENGTH * Math.sin(DESCEND_SLOPE * D2R),
  z: ENTRANCE.z - DESCEND_LENGTH * Math.cos(DESCEND_SLOPE * D2R),
};

// Junction: where ascending passage branches up
const JUNCTION: Vec3 = { ...DESCEND_END };

// Ascending Passage: 1.05m × 1.2m, 26.1° up, ~39m actual (compressed to 20m)
const ASCEND_LENGTH = 20;
const ASCEND_SLOPE = 26.1;
const ASCEND_END: Vec3 = {
  x: 0,
  y: JUNCTION.y + ASCEND_LENGTH * Math.sin(ASCEND_SLOPE * D2R),
  z: JUNCTION.z - ASCEND_LENGTH * Math.cos(ASCEND_SLOPE * D2R),
};

// Grand Gallery: 8.6m high, 2.1m floor width, 46.7m long (compressed to 30m), same slope
const GALLERY_LENGTH = 30;
const GALLERY_END: Vec3 = {
  x: 0,
  y: ASCEND_END.y + GALLERY_LENGTH * Math.sin(ASCEND_SLOPE * D2R),
  z: ASCEND_END.z - GALLERY_LENGTH * Math.cos(ASCEND_SLOPE * D2R),
};

// Antechamber: 2.95m × 1.65m × 3.8m, horizontal
const ANTE_LENGTH = 3;
const ANTE_END: Vec3 = {
  x: 0,
  y: GALLERY_END.y,
  z: GALLERY_END.z - ANTE_LENGTH,
};

// King's Chamber: 10.47m × 5.23m × 5.84m
const KINGS_CENTER: Vec3 = {
  x: 0,
  y: ANTE_END.y + 2.9, // Floor height
  z: ANTE_END.z - 5.2, // Depth from ante
};

const KINGS_DEPTH = 5.2;

// Low granite passage from the Antechamber through the chamber's north wall.
const KINGS_DOOR: Vec3 = { x: 0, y: ANTE_END.y, z: KINGS_CENTER.z + KINGS_DEPTH / 2 };

// Great Pyramid proportions (base:height = 1.57). The north face passes
// through the entrance, which leaves the King's Chamber just south of the
// apex like the real one.
const PYRAMID_BASE = 130;
const PYRAMID_HEIGHT = PYRAMID_BASE / 1.57;
const PYRAMID_CENTER: Vec3 = {
  x: 0,
  y: 0,
  z: ENTRANCE.z - (PYRAMID_BASE / 2) * (1 - ENTRANCE.y / PYRAMID_HEIGHT),
};

export const PYRAMID = { base: PYRAMID_BASE, height: PYRAMID_HEIGHT, center: PYRAMID_CENTER };

export const WORLD_LAYOUT = {
  exterior: {
    start: EXTERIOR_START,
    end: ENTRANCE,
  },
  passages: [
    {
      id: "descend",
      start: ENTRANCE,
      end: DESCEND_END,
      width: 1.05,
      height: 1.2,
      label: "Descending Passage",
    },
    {
      id: "ascend",
      start: JUNCTION,
      end: ASCEND_END,
      width: 1.05,
      height: 1.2,
      label: "Ascending Passage",
    },
    {
      id: "gallery",
      start: ASCEND_END,
      end: GALLERY_END,
      width: 2.1,
      height: 8.6,
      label: "Grand Gallery",
    },
    {
      id: "ante",
      start: GALLERY_END,
      end: ANTE_END,
      width: 1.65,
      height: 3.8,
      label: "Antechamber",
    },
    {
      id: "kings_passage",
      start: ANTE_END,
      end: KINGS_DOOR,
      width: 1.05,
      height: 1.1,
      label: "King's Chamber passage",
    },
  ] as Passage[],
  rooms: [
    {
      id: "kings",
      center: KINGS_CENTER,
      width: 10.5,
      height: 5.8,
      depth: KINGS_DEPTH,
      label: "King's Chamber",
    },
  ] as Room[],
};

// Collision boxes for the controller
export interface CollisionBox {
  min: Vec3;
  max: Vec3;
  slope: number; // degrees (0 = flat, positive = up, negative = down)
}

export function getCollisionBoxes(): CollisionBox[] {
  const boxes: CollisionBox[] = [];
  
  // Exterior: the sand in front of the north face
  boxes.push({
    min: { x: -20, y: -1, z: 0 },
    max: { x: 20, y: 10, z: EXTERIOR_START.z + 5 },
    slope: 0,
  });
  
  // Each passage
  WORLD_LAYOUT.passages.forEach(p => {
    const len = Math.hypot(p.end.x - p.start.x, p.end.z - p.start.z);
    const slope = Math.atan2(p.end.y - p.start.y, len) / D2R;
    
    boxes.push({
      min: {
        x: Math.min(p.start.x, p.end.x) - p.width / 2,
        y: Math.min(p.start.y, p.end.y) - 0.5,
        z: Math.min(p.start.z, p.end.z) - 0.5,
      },
      max: {
        x: Math.max(p.start.x, p.end.x) + p.width / 2,
        y: Math.max(p.start.y, p.end.y) + p.height + 0.5,
        z: Math.max(p.start.z, p.end.z) + 0.5,
      },
      slope,
    });
  });
  
  // King's Chamber
  const k = WORLD_LAYOUT.rooms[0];
  boxes.push({
    min: {
      x: k.center.x - k.width / 2,
      y: k.center.y - k.height / 2,
      z: k.center.z - k.depth / 2,
    },
    max: {
      x: k.center.x + k.width / 2,
      y: k.center.y + k.height / 2,
      z: k.center.z + k.depth / 2,
    },
    slope: 0,
  });
  
  return boxes;
}
