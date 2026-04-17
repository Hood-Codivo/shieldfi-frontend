"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";

import type { MarketCandle } from "@/lib/types";

export function CandlestickChart({
  candles,
}: {
  candles: MarketCandle[];
}) {
  const chartRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<{
    chart: IChartApi;
    series: ISeriesApi<"Candlestick">;
  } | null>(null);
  const chartData = useMemo<CandlestickData<Time>[]>(
    () =>
      candles
        .map((candle) => ({
          time: Math.floor(new Date(candle.timestamp).getTime() / 1000) as Time,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        }))
        .filter(
          (candle) =>
            Number.isFinite(candle.open) &&
            Number.isFinite(candle.high) &&
            Number.isFinite(candle.low) &&
            Number.isFinite(candle.close),
        ),
    [candles],
  );

  useEffect(() => {
    const container = chartRef.current;
    if (!container || chartData.length === 0) {
      return;
    }

    const chart = createChart(container, {
      width: container.clientWidth || 900,
      height: 420,
      autoSize: false,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#94a7c6",
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: "rgba(148, 163, 184, 0.08)" },
        horzLines: { color: "rgba(148, 163, 184, 0.08)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: "rgba(148, 163, 184, 0.14)",
      },
      timeScale: {
        borderColor: "rgba(148, 163, 184, 0.14)",
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#00d7a8",
      borderUpColor: "#00d7a8",
      wickUpColor: "#00d7a8",
      downColor: "#ff6f7c",
      borderDownColor: "#ff6f7c",
      wickDownColor: "#ff6f7c",
      priceFormat: {
        type: "price",
        precision: 2,
        minMove: 0.01,
      },
    });

    series.setData(chartData);
    chart.timeScale().fitContent();
    apiRef.current = { chart, series };

    const resizeObserver = new ResizeObserver(([entry]) => {
      chart.applyOptions({
        width: Math.floor(entry.contentRect.width),
        height: 420,
      });
      chart.timeScale().fitContent();
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      apiRef.current = null;
    };
  }, [chartData]);

  if (chartData.length === 0) {
    return (
      <div className="trading-chart-shell chart-empty-state">
        <div>
          <p className="eyebrow">Chart unavailable</p>
          <h3>Real candle data is not available right now.</h3>
          <p>
            The chart intentionally stays empty instead of showing generated
            candles that could be mistaken for live market history.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="trading-chart-shell">
      <div
        ref={chartRef}
        className="tradingview-chart-container"
        aria-label="TradingView lightweight candlestick chart"
      />
      <p className="chart-attribution">
        Charts by TradingView Lightweight Charts.
      </p>
    </div>
  );
}
