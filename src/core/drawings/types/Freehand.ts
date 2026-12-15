import type { Projector } from '../geometry';
import { PathDrawing } from './PathDrawing';

/**
 * Shared base for captured freehand strokes (brush, highlighter): press, drag to
 * capture the sampled path, release to finish. A stroke has too many points to edit
 * per-vertex, so it shows no handles and moves as a whole (its bounds come from the
 * captured path, for the settings-popup anchor). Subclasses set `type` (+ any style
 * schema); the placement/handle/bounds behavior is identical across them.
 */
export abstract class BrushStroke extends PathDrawing {
    override placementMode(): 'click' | 'freehand' {
        return 'freehand';
    }

    override handlePoints(_proj: Projector): Array<[number, number]> {
        return []; // a captured stroke is moved as a whole, not edited per-point
    }

    override bounds(proj: Projector): { x: number; y: number; w: number; h: number } | null {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const a of this.anchors) {
            const y = proj.yOf(a.price, this.paneId);
            if (y == null) continue;
            const x = proj.xOf(a.time);
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
        if (!Number.isFinite(minX)) return null;
        return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
}

/** A freehand brush stroke — a solid, thin captured line in the drawing's color. */
export class Freehand extends BrushStroke {
    readonly type = 'freehand' as const;
}
