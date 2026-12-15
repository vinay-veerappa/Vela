import { describe, it, expect } from 'vitest';
import { BarStore } from '../src/data/BarStore';
import { modelDrawingSet } from '../src/renderers/shared/DrawingSceneRenderer';
import { AnchoredVwap, computeVwap } from '../src/core/drawings/types/AnchoredVwap';
import { FixedRangeVolumeProfile, computeFixedRangeProfile } from '../src/core/drawings/types/FixedRangeVolumeProfile';
import type { Projector } from '../src/core/drawings';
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

    it('AnchoredVwap incremental forming-bar update matches full computeVwap, invalidates on barsKey gen, and memoizes layout', () => {
        const bars: OHLCV[] = [
            mkBar(1000, 100),
            mkBar(2000, 105),
            mkBar(3000, 110),
            mkBar(4000, 108),
        ];
        let barGen = 1;
        const makeProj = (): Projector => ({
            barsKey: `${bars.length}|${bars[0]!.time}|${bars[bars.length - 1]!.time}|${barGen}|`,
            xOf: (t) => t / 10,
            yOf: (p) => 500 - p,
            pxToPoint: (x, y) => ({ time: x * 10, price: 500 - y }),
            paneIdAtY: () => 'price',
            barsInRange: () => bars,
            width: 800,
            height: 600,
        });

        const vwap = new AnchoredVwap({ paneId: 'price', anchors: [{ time: 1000, price: 100 }] });
        const s1 = vwap.series(makeProj())!;
        const expected1 = computeVwap(bars.map((b) => ({ ...b, volume: b.volume ?? 0 })), vwap.vwap.multiplier)!;
        expect(s1).toEqual(expected1);

        // Memoized layout across repeated pointermoves
        const l1 = vwap.layout(makeProj());
        const l2 = vwap.layout(makeProj());
        expect(l1).toBe(l2);

        // Forming bar tick uses O(1) prefix path and matches full computeVwap
        bars[3] = { time: 4000, open: 108, high: 120, low: 106, close: 118, volume: 45 };
        const s2 = vwap.series(makeProj())!;
        const expected2 = computeVwap(bars.map((b) => ({ ...b, volume: b.volume ?? 0 })), vwap.vwap.multiplier)!;
        expect(s2[3]!.mid).toBeCloseTo(expected2[3]!.mid, 10);
        expect(s2[3]!.upper).toBeCloseTo(expected2[3]!.upper, 10);

        // Middle-bar revision via barsKey generation bump invalidates prefix cleanly
        bars[1] = { time: 2000, open: 105, high: 130, low: 100, close: 125, volume: 90 };
        barGen += 1;
        const s3 = vwap.series(makeProj())!;
        const expected3 = computeVwap(bars.map((b) => ({ ...b, volume: b.volume ?? 0 })), vwap.vwap.multiplier)!;
        expect(s3[3]!.mid).toBeCloseTo(expected3[3]!.mid, 10);
    });

    it('FixedRangeVolumeProfile incremental forming-bar update matches full computeFixedRangeProfile', () => {
        const bars: OHLCV[] = [
            { time: 1000, open: 100, high: 110, low: 90, close: 105, volume: 50 },
            { time: 2000, open: 105, high: 115, low: 95, close: 110, volume: 80 },
            { time: 3000, open: 110, high: 112, low: 98, close: 102, volume: 40 },
            { time: 4000, open: 102, high: 108, low: 96, close: 104, volume: 30 },
        ];
        const barGen = 1;
        const makeProj = (): Projector => ({
            barsKey: `${bars.length}|${bars[0]!.time}|${bars[bars.length - 1]!.time}|${barGen}|`,
            xOf: (t) => t / 10,
            yOf: (p) => 500 - p,
            pxToPoint: (x, y) => ({ time: x * 10, price: 500 - y }),
            paneIdAtY: () => 'price',
            barsInRange: () => bars,
            width: 800,
            height: 600,
        });

        const frvp = new FixedRangeVolumeProfile({
            paneId: 'price',
            anchors: [
                { time: 1000, price: 100 },
                { time: 4000, price: 104 },
            ],
        });
        frvp.frvp.showDevelopingPoc = true;
        frvp.frvp.showDevelopingVa = true;

        const r1 = frvp.compute(makeProj())!;
        expect(r1.developingPoc.length).toBe(4);

        // Forming bar changes inside [90, 115] → takes O(R) fast-path and matches full recompute
        bars[3] = { time: 4000, open: 102, high: 111, low: 97, close: 109, volume: 250 };
        const r2 = frvp.compute(makeProj())!;
        const full = computeFixedRangeProfile(
            bars.map((b) => ({ ...b, volume: b.volume ?? 0 })),
            frvp.frvp.rows,
            frvp.frvp.valueAreaPct / 100,
            true,
        )!;
        expect(r2.profile.poc).toBe(full.profile.poc);
        expect(r2.profile.vaFrom).toBe(full.profile.vaFrom);
        expect(r2.profile.vaTo).toBe(full.profile.vaTo);
        expect(r2.developingPoc[3]).toEqual(full.developingPoc[3]);
    });
});
