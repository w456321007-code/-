/**
 * Geometry utilities for Stroke Eraser and Precision Eraser in normalized [0..1] document space.
 * All distances scale X by `aspect = canvasWidth / canvasHeight` so the eraser hit area is a true circle.
 */

export function distPointToSegment(px, py, ax, ay, bx, by, aspect = 1) {
  const pxA = px * aspect;
  const axA = ax * aspect;
  const bxA = bx * aspect;
  const dx = bxA - axA;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(pxA - axA, py - ay);
  }
  let t = ((pxA - axA) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = axA + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(pxA - projX, py - projY);
}

export function strokeHitByEraserSegment(points, eFrom, eTo, radiusY, aspect = 1) {
  if (!Array.isArray(points) || points.length === 0) return false;
  if (points.length === 1) {
    return distPointToSegment(points[0].x, points[0].y, eFrom.x, eFrom.y, eTo.x, eTo.y, aspect) <= radiusY;
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    // Sample along segment in case segments cross
    const segLen = Math.hypot((b.x - a.x) * aspect, b.y - a.y);
    const steps = Math.max(1, Math.ceil(segLen / Math.max(0.004, radiusY * 0.5)));
    for (let s = 0; s <= steps; s += 1) {
      const f = s / steps;
      const sx = a.x + (b.x - a.x) * f;
      const sy = a.y + (b.y - a.y) * f;
      if (distPointToSegment(sx, sy, eFrom.x, eFrom.y, eTo.x, eTo.y, aspect) <= radiusY) {
        return true;
      }
    }
  }
  return false;
}

function subdividePolyline(points, maxStep = 0.005, aspect = 1) {
  if (points.length <= 1) return points;
  const out = [points[0]];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const dist = Math.hypot((b.x - a.x) * aspect, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / maxStep));
    for (let s = 1; s <= steps; s += 1) {
      const f = s / steps;
      out.push({
        x: Number((a.x + (b.x - a.x) * f).toFixed(4)),
        y: Number((a.y + (b.y - a.y) * f).toFixed(4)),
      });
    }
  }
  return out;
}

function pointHitByEraserPath(pt, eraserPath, radiusY, aspect) {
  if (!eraserPath.length) return false;
  if (eraserPath.length === 1) {
    return Math.hypot((pt.x - eraserPath[0].x) * aspect, pt.y - eraserPath[0].y) <= radiusY;
  }
  for (let i = 0; i < eraserPath.length - 1; i += 1) {
    if (
      distPointToSegment(
        pt.x,
        pt.y,
        eraserPath[i].x,
        eraserPath[i].y,
        eraserPath[i + 1].x,
        eraserPath[i + 1].y,
        aspect,
      ) <= radiusY
    ) {
      return true;
    }
  }
  return false;
}

function decimateSegment(seg, minDist = 0.0025, aspect = 1) {
  if (seg.length <= 2) return seg;
  const out = [seg[0]];
  for (let i = 1; i < seg.length - 1; i += 1) {
    const prev = out[out.length - 1];
    const cur = seg[i];
    if (Math.hypot((cur.x - prev.x) * aspect, cur.y - prev.y) >= minDist) {
      out.push(cur);
    }
  }
  out.push(seg[seg.length - 1]);
  return out;
}

export function sliceStrokeByEraserPath(points, eraserPath, radiusY, aspect = 1) {
  if (!Array.isArray(points) || points.length < 2 || !eraserPath.length) {
    return { changed: false, segments: [points] };
  }

  const dense = subdividePolyline(points, Math.min(0.005, radiusY * 0.4), aspect);
  let removedAny = false;
  const segments = [];
  let current = [];

  for (const pt of dense) {
    if (pointHitByEraserPath(pt, eraserPath, radiusY, aspect)) {
      removedAny = true;
      if (current.length >= 2) {
        segments.push(decimateSegment(current, 0.0025, aspect));
      }
      current = [];
    } else {
      current.push(pt);
    }
  }
  if (current.length >= 2) {
    segments.push(decimateSegment(current, 0.0025, aspect));
  }

  if (!removedAny) {
    return { changed: false, segments: [points] };
  }
  return { changed: true, segments };
}
