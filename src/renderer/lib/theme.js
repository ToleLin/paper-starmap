// Data colours for the map. Publication year is a magnitude, so it gets a one-hue sequential
// ramp (indigo). Each theme has its own steps: on the light surface recent = darker, on the
// dark surface recent = brighter, so "newer" always stands out further from the background.
// Every step keeps at least 2:1 contrast against its chart surface (checked by script).
import { interpolateRgb } from 'd3-interpolate';

export const YEAR_RAMP = {
  light: ['#97a2e9', '#7e89e4', '#676fdd', '#5354d3', '#423bc0', '#3225a3', '#24187e'],
  dark: ['#393e87', '#494dad', '#595fcf', '#6c74e7', '#828df3', '#9aa6fc', '#b5bffe', '#d1d8fe'],
};

export const CHART = {
  light: { surface: '#faf8f3', ink: '#1c1b22', ink2: '#5b5966', edge: '62,60,96', nullNode: '#b9b6c2', gold: '#b7791f', accent: '#3d3fb8' },
  dark: { surface: '#0a0c13', ink: '#e9eaf2', ink2: '#a6a9bb', edge: '170,178,230', nullNode: '#4a4d5e', gold: '#f2c14e', accent: '#9aa0ff' },
};

/** Piecewise-linear interpolation through the ramp stops; t in [0, 1] (0 = oldest). */
export function rampColor(theme, t) {
  const stops = YEAR_RAMP[theme] || YEAR_RAMP.light;
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return interpolateRgb(stops[i], stops[i + 1])(x - i);
}

/**
 * Year -> colour scale for a set of papers. The low end is clamped at the 5th percentile so one
 * very old paper does not squeeze everything else into the same shade.
 */
export function makeYearScale(years) {
  const ys = years.filter(y => Number.isFinite(y)).sort((a, b) => a - b);
  if (!ys.length) return { min: null, max: null, clamped: false, t: () => null };
  const max = ys[ys.length - 1];
  const trueMin = ys[0];
  let min = ys[Math.floor((ys.length - 1) * 0.05)];
  if (max - min < 1) min = max - 1;
  return {
    min,
    max,
    clamped: trueMin < min,
    t: year => (Number.isFinite(year) ? Math.min(1, Math.max(0, (year - min) / (max - min))) : null),
  };
}

export function rampGradientCss(theme) {
  const stops = YEAR_RAMP[theme] || YEAR_RAMP.light;
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}
