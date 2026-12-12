"use client";
import { useLayoutEffect, useRef } from 'react';
import { trackLoadingCenter } from '@/lib/loading-center.mjs';

// Eight trapezoid petals chase around a static centre word, like the
// reference loader: one dark leading petal fading into a pale tail.
// Colours blend only the project's two main colours — teal (leading)
// into the peach header tone (tail).
const PETALS = [
  ['#0f766e', 1], ['#17806f', .95], ['#3d9c7d', .90], ['#7db98f', .85],
  ['#c2cf9b', .80], ['#eec39a', .85], ['#f7c4a5', .92], ['#e3b98d', .97],
];
const WEDGE = 'M34.6 21.8 L29.8 5.2 A36.5 36.5 0 0 1 50.2 5.2 L45.4 21.8 Z';

export default function LoadingIndicator({ label = "در حال بارگذاری اطلاعات", inline = false }) {
  const rootRef = useRef(null);
  useLayoutEffect(() => {
    if (!inline) return trackLoadingCenter(rootRef.current, window);
  }, [inline]);
  return <span ref={rootRef} role="status" aria-live="polite" aria-atomic="true" aria-label={label}
    className={`app-loading${inline ? ' app-loading--inline' : ''}`}>
    <span className="app-loading__graphic" aria-hidden="true">
      <svg className="app-loading__spinner" viewBox="0 0 80 80" focusable="false" aria-hidden="true">
        {PETALS.map(([color, opacity], index) => <path key={index}
          d={WEDGE}
          transform={`rotate(${index * 45} 40 40)`} fill={color} fillOpacity={opacity}
          stroke={color} strokeWidth="2.5" strokeLinejoin="round" />)}
      </svg>
      {!inline && <span className="app-loading__word">امور</span>}
    </span>
    <span className="sr-only">{label}</span>
  </span>;
}
