import { describe, it, expect } from 'vitest';
import { BarStore } from '../src/data/BarStore';
import { modelDrawingSet } from '../src/renderers/shared/DrawingSceneRenderer';
import type { OHLCV } from '../src/core/model/ohlcv';
import type { DrawingLine } from '../src/core/model/drawings';

const mkBar = (time: number, close = 100): OHLCV => ({
    time,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 10,
});

describe('Wave 2 perf invariants', () => {
    it('BarStore.merge handles tail update, append, prepend, middle overlap, and 50k cap', () => {
        const store = new BarStore();
        const key = 'test|NQ|1m';
        store.merge(key, [mkBar(100, 10), mkBar(200, 20), mkBar(300, 30)]);
        // Tail update + append fast-path
        const afterTail = store.merge(key, [mkBar(300, 35), mkBar(400, 40)]);
        expect(afterTail.map((b) => [b.time, b.close])).toEqual([
            [100, 10],
            [200, 20],
            [300, 35],
            [400, 40],
        ]);
        // Prepend fast-path
        const afterPrepend = store.merge(key, [mkBar(50, 5), mkBar(75, 7)]);
        expect(afterPrepend.map((b) => b.time)).toEqual([50, 75, 100, 200, 300, 400]);
        // Middle overlap fallback
        const afterMid = store.merge(key, [mkBar(200, 22), mkBar(250, 25)]);
        expect(afterMid.map((b) => [b.time, b.close])).toEqual([
            [50, 5],
            [75, 7],
            [100, 10],
            [200, 22],
            [250, 25],
            [300, 35],
            [400, 40],
        ]);
        // 50k cap trims oldest bars cleanly
        const huge: OHLCV[] = [];
        for (let i = 0; i < 51_000; i += 1) huge.push(mkBar(1000 + i * 60_000, 100));
        const capped = store.merge('test|ES|1m', huge);
        expect(capped.length).toBe(50_000);
        expect(capped[0]!.time).toBe(1000 + 1000 * 60_000);
    });

    it('modelDrawingSet memoizes per model and invalidates on array ref or length change', () => {
        const line1 = { id: 'l1', x1: 0, y1: 1, x2: 1, y2: 2, overlay: false } as unknown as DrawingLine;
        const line2 = { id: 'l2', x1: 0, y1: 1, x2: 1, y2: 2, overlay: true } as unknown as DrawingLine;
        const model = { lines: [line1, line2] };

        const own1 = modelDrawingSet(model, false);
        const own2 = modelDrawingSet(model, false);
        const ov1 = modelDrawingSet(model, true);
        expect(own1).toBe(own2);
        expect(own1.lines).toEqual([line1]);
        expect(ov1.lines).toEqual([line2]);

        // Length mutation invalidates cache
        model.lines.push({ id: 'l3', x1: 2, y1: 3, x2: 3, y2: 4, overlay: false } as unknown as DrawingLine);
        const own3 = modelDrawingSet(model, false);
        expect(own3).not.toBe(own1);
        expect(own3.lines.length).toBe(2);
    });
});
