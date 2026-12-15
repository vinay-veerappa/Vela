import { describe, it, expect } from 'vitest';
import { Canvas2dBackend } from '../src/renderers/native/backend/Canvas2dBackend';
import { CoordinateSystem } from '../src/renderers/native/core/CoordinateSystem';
import { SceneGraph } from '../src/renderers/native/core/SceneGraph';
import { ChromeRenderer } from '../src/renderers/native/chrome/ChromeRenderer';
import { computePaneScale, overlaySeriesRange } from '../src/renderers/native/core/autoscale';
import { DARK_THEME } from '../src/core/theme';
import type { IndicatorModel } from '../src/core/model/indicator';
import type { OHLCV } from '../src/core/model/ohlcv';

function fakeCanvas2d() {
    const fillRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const strokes: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    let lx = 0;
    let ly = 0;
    const ctx = {
        save() {},
        restore() {},
        setTransform() {},
        clearRect() {},
        beginPath() {},
        rect() {},
        clip() {},
        closePath() {},
        setLineDash() {},
        moveTo(x: number, y: number) { lx = x; ly = y; },
        lineTo(x: number, y: number) { strokes.push({ x0: lx, y0: ly, x1: x, y1: y }); lx = x; ly = y; },
        stroke() {},
        strokeRect() {},
        fillRect(x: number, y: number, w: number, h: number) { fillRects.push({ x, y, w, h }); },
        fill() {},
        drawImage() {},
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineJoin: 'miter',
        lineCap: 'butt',
        globalAlpha: 1,
    };
    const canvas = {
        width: 800,
        height: 400,
        getContext: () => ctx,
    } as unknown as HTMLCanvasElement;
    return { canvas, fillRects, strokes };
}

describe('zero-range (first-tick / 4-price doji) candles', () => {
    it('draws valid high===low candles as visible 1-device-px bodies in full tier and skips NaN intro bars', () => {
        const { canvas, fillRects } = fakeCanvas2d();
        const backend = new Canvas2dBackend();
        backend.mount(canvas);

        const bars: OHLCV[] = [
            { time: 1_000, open: 100, high: 105, low: 98, close: 103, volume: 10 },
            { time: 6_000, open: 103, high: 103, low: 103, close: 103, volume: 1 }, // first-tick / 4-price doji
            { time: 11_000, open: NaN, high: NaN, low: NaN, close: NaN, volume: 0 }, // unstarted intro sentinel
        ];
        const coords = new CoordinateSystem();
        coords.setSize(740, 380, 2);
        coords.setBars(bars.map((b) => b.time));
        coords.setViewport({ barSpacing: 10, rightOffset: 5 });

        const scene = new SceneGraph();
        scene.bars = bars;
        const pane = scene.ensurePane('price', 'price', 0, 1);
        pane.bounds = { top: 0, height: 380 };
        pane.scale = { min: 95, max: 110 };

        backend.render(scene, coords, DARK_THEME);

        // Exactly 2 candle bodies painted: normal candle + zero-range candle (NaN skipped).
        expect(fillRects.length).toBe(2);
        // Zero-range candle body has 1-device-px height (0.5 CSS px at dpr=2).
        expect(fillRects[1]!.h).toBeCloseTo(0.5, 5);
    });
});

describe('IndicatorModel.excludeFromAutoscale', () => {
    it('excludes distant reference overlays from paneDrawingsRange and overlaySeriesRange', () => {
        const bars: OHLCV[] = [
            { time: 1_000, open: 26300, high: 26320, low: 26290, close: 26310, volume: 10 },
            { time: 6_000, open: 26310, high: 26330, low: 26305, close: 26325, volume: 10 },
        ];
        const vpModel: IndicatorModel = {
            id: 'vp',
            title: 'VP NQ',
            overlay: true,
            paneId: 'price',
            excludeFromAutoscale: true,
            series: [
                {
                    id: 'vp-s',
                    name: 'VP Line',
                    kind: 'line',
                    overlay: true,
                    points: [
                        { time: 1_000, value: 25700 },
                        { time: 6_000, value: 26900 },
                    ],
                    style: { color: '#00f', width: 1, lineStyle: 'solid' },
                },
            ],
            fills: [],
            backgrounds: [],
            priceLines: [{ id: 'pl-low', paneId: 'price', price: 25700, color: '#0ff', width: 1, lineStyle: 'solid' }],
            boxes: [{
                id: 'bx-hi',
                paneId: 'price',
                xloc: 'bar_time',
                left: 1_000,
                right: 6_000,
                top: 26900,
                bottom: 26850,
                extend: 'both',
                bgColor: 'rgba(0,0,0,0.2)',
                borderWidth: 1,
                borderStyle: 'solid',
                textSize: 'small',
                hAlign: 'right',
                vAlign: 'center',
                wrap: false,
                fontFamily: 'monospace',
                bold: false,
                italic: false,
                overlay: true,
            }],
        };

        const scene = new SceneGraph();
        scene.bars = bars;
        scene.indicators.set(vpModel.id, vpModel);
        const coords = new CoordinateSystem();
        coords.setSize(800, 400, 1);
        coords.setBars(bars.map((b) => b.time));

        const chrome = new ChromeRenderer();
        chrome.prepare(scene, coords, DARK_THEME);
        const dr = chrome.paneDrawingsRange([vpModel], scene, true, { from: 0, to: 1 });
        expect(dr).toBeNull();

        const or = overlaySeriesRange(scene.indicators.values(), 0, 1);
        expect(or).toBeNull();

        // Scale computed from candles alone stays tight around 26290..26330, not 25700..26900.
        const scale = computePaneScale([], bars, true, 0, 1, dr);
        expect(scale.min).toBeGreaterThan(26270);
        expect(scale.max).toBeLessThan(26350);
    });
});
