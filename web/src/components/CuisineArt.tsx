import type { ReactElement } from 'react';

export interface Inks {
  main: string;
  second: string;
  light: string;
  dark: string;
}

const Steam = ({ x, y, color }: { x: number; y: number; color: string }) => (
  <g className="animate-steam" stroke={color} strokeWidth="3" strokeLinecap="round" fill="none">
    {[-14, 0, 14].map((dx) => (
      <path key={dx} d={`M${x + dx} ${y}q-5 -6 0 -12t0 -12`} />
    ))}
  </g>
);

/** Flat, few-ink drawings on a 160 × 120 stage, standing on y = 110. */
const DRAWINGS: Record<string, (inks: Inks) => ReactElement> = {
  'South Indian': ({ main, second, light, dark }) => (
    <>
      <path d="M8 100q72 -26 144 0q-72 20 -144 0z" fill={second} />
      <path d="M80 91v18M44 94l8 12M116 94l-8 12" stroke={dark} strokeWidth="1.5" />
      <path d="M70 12L108 98q-38 10 -76 0z" fill={main} stroke={dark} strokeWidth="2.5" strokeLinejoin="round" />
      <path
        d="M70 12q14 40 12 90M62 31q10 5 17 1M54 50q16 8 31 2M46 69q22 10 45 2M39 86q30 10 62 2"
        fill="none"
        stroke={dark}
        strokeWidth="1.8"
      />
      <path d="M106 82h34q-1 20 -17 20t-17 -20z" fill={light} stroke={dark} strokeWidth="2.5" />
      <ellipse cx="123" cy="82" rx="17" ry="5" fill={second} stroke={dark} strokeWidth="2.5" />
    </>
  ),
  Biryani: ({ main, second, light, dark }) => (
    <>
      <path d="M44 52q36 -40 72 0z" fill={light} stroke={dark} strokeWidth="2.5" />
      {[
        [60, 45],
        [72, 36],
        [86, 34],
        [98, 44],
        [79, 46],
        [68, 49],
        [92, 49],
      ].map(([x, y], i) => (
        <path
          key={i}
          d={`M${x} ${y}l6 ${i % 2 ? 3 : -3}`}
          stroke={i % 3 ? main : second}
          strokeWidth="3"
          strokeLinecap="round"
        />
      ))}
      <path
        d="M36 52h88l-6 10q14 12 8 28q-6 18 -46 18t-46 -18q-6 -16 8 -28z"
        fill={main}
        stroke={dark}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M33 76q47 14 94 0" fill="none" stroke={light} strokeWidth="4" />
      <path
        d="M36 86q44 12 88 0"
        fill="none"
        stroke={second}
        strokeWidth="2.5"
        strokeDasharray="2 6"
        strokeLinecap="round"
      />
      <Steam x={80} y={22} color={light} />
    </>
  ),
  Chinese: ({ main, second, light, dark }) => (
    <>
      <path d="M26 8l66 54M40 2l58 58" stroke={second} strokeWidth="5" strokeLinecap="round" />
      <path d="M40 60q2 -26 14 -14t14 4t14 -4t14 4t14 -4t10 14z" fill={light} stroke={dark} strokeWidth="2.5" />
      <path d="M50 58q4 -14 12 -2M70 58q5 -16 13 -2M91 58q5 -14 13 0" fill="none" stroke={dark} strokeWidth="1.8" />
      <path
        d="M28 60h104q-2 34 -30 42v8h-44v-8q-28 -8 -30 -42z"
        fill={main}
        stroke={dark}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M34 74q8 -8 16 0t16 0t16 0t16 0t16 0t13 0" fill="none" stroke={light} strokeWidth="3" />
    </>
  ),
  Desserts: ({ main, second, light, dark }) => (
    <>
      <circle cx="58" cy="44" r="18" fill={main} stroke={dark} strokeWidth="2.5" />
      <circle cx="100" cy="44" r="18" fill={main} stroke={dark} strokeWidth="2.5" />
      <circle cx="79" cy="30" r="18" fill={main} stroke={dark} strokeWidth="2.5" />
      <path d="M70 24q6 -8 14 -5M49 38q5 -7 12 -5" fill="none" stroke={light} strokeWidth="3" strokeLinecap="round" />
      <path d="M79 10l3 5h-6z" fill={second} />
      <path
        d="M30 50h100q-4 32 -38 36v12h16v10h-56v-10h16v-12q-34 -4 -38 -36z"
        fill={light}
        stroke={dark}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M36 62q44 14 88 0" fill="none" stroke={second} strokeWidth="5" />
    </>
  ),
  Healthy: ({ main, second, light, dark }) => (
    <>
      <path d="M80 62q-44 -8 -44 -48q40 4 44 48z" fill={second} stroke={dark} strokeWidth="2.5" />
      <path d="M80 62q-4 -44 16 -56q22 26 -16 56z" fill={main} stroke={dark} strokeWidth="2.5" />
      <path d="M80 62q10 -34 48 -34q-6 34 -48 34z" fill={second} stroke={dark} strokeWidth="2.5" />
      <path
        d="M80 62q-18 -26 -36 -40M80 62q10 -28 14 -46M80 62q18 -18 38 -28"
        fill="none"
        stroke={dark}
        strokeWidth="1.6"
      />
      <path d="M28 62h104q-6 46 -52 46t-52 -46z" fill={light} stroke={dark} strokeWidth="2.5" />
      <path d="M36 76h88" stroke={main} strokeWidth="5" />
      <path d="M41 87h78" stroke={second} strokeWidth="3" />
    </>
  ),
  'North Indian': ({ main, second, light, dark }) => (
    <>
      <path d="M112 14q34 24 20 58q-8 16 -28 10t-18 -28q4 -26 26 -40z" fill={light} stroke={dark} strokeWidth="2.5" />
      {[
        [112, 38],
        [122, 56],
        [106, 62],
        [118, 72],
      ].map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="3.5" fill={second} />
      ))}
      <path d="M22 60h90q-4 32 -45 32t-45 -32z" fill={main} stroke={dark} strokeWidth="2.5" />
      <ellipse cx="67" cy="60" rx="45" ry="9" fill={second} stroke={dark} strokeWidth="2.5" />
      <path d="M46 58l12 -5l10 6M78 62l10 -6l8 4" fill="none" stroke={light} strokeWidth="4" strokeLinecap="round" />
      <path d="M22 62q-14 -2 -12 8t16 6M112 62q14 -2 12 8t-16 6" fill="none" stroke={dark} strokeWidth="4" />
      <path
        d="M42 110q-5 -10 5 -15q1 6 6 5q2 -8 8 -9q2 7 7 9q4 -3 4 -9q8 3 8 10q4 0 5 -5q7 6 3 14z"
        fill={second}
        stroke={dark}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <Steam x={62} y={42} color={light} />
    </>
  ),
  Seafood: ({ main, second, light, dark }) => (
    <>
      <path d="M116 58l34 -28q-8 28 0 56z" fill={second} stroke={dark} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M66 26q18 -20 34 6z" fill={second} stroke={dark} strokeWidth="2.5" />
      <path d="M10 58q52 -62 112 0q-60 62 -112 0z" fill={main} stroke={dark} strokeWidth="2.5" />
      <path d="M42 34q14 24 0 48" fill="none" stroke={dark} strokeWidth="2.5" />
      {[56, 72, 88].flatMap((x) =>
        [44, 58, 72].map((y) => (
          <path
            key={`${x}${y}`}
            d={`M${x} ${y - 6}q9 6 0 12`}
            fill="none"
            stroke={light}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        )),
      )}
      <circle cx="29" cy="52" r="5.5" fill={light} stroke={dark} strokeWidth="2.5" />
      <path d="M8 104q9 -9 18 0t18 0t18 0t18 0t18 0t18 0t18 0t18 0" fill="none" stroke={light} strokeWidth="4" />
    </>
  ),
  'Street Food': ({ main, second, light, dark }) => (
    <>
      <path d="M22 40q58 -62 116 0z" fill={main} stroke={dark} strokeWidth="2.5" />
      <path
        d="M80 9q-30 8 -36 31h22q2 -20 14 -31q12 11 14 31h22q-6 -23 -36 -31z"
        fill={light}
        stroke={dark}
        strokeWidth="1.8"
      />
      <path d="M80 40v30M34 40v30M126 40v30" stroke={dark} strokeWidth="3" />
      <path d="M26 68h108v20h-108z" fill={second} stroke={dark} strokeWidth="2.5" />
      {[44, 62, 98, 116].map((x) => (
        <circle key={x} cx={x} cy="62" r="7" fill={light} stroke={dark} strokeWidth="2.2" />
      ))}
      <path d="M30 78h100" stroke={light} strokeWidth="3" strokeDasharray="8 6" />
      {[48, 112].map((x) => (
        <g key={x} stroke={dark} strokeWidth="2.5">
          <circle cx={x} cy="96" r="13" fill={light} />
          <path d={`M${x - 13} 96h26M${x} 83v26`} />
        </g>
      ))}
    </>
  ),
};

const Flame = ({ main, second, light, dark }: Inks) => (
  <>
    <path
      d="M82 8q6 30 34 48q18 40 -36 54q-52 -10 -36 -54q14 6 16 22q18 -26 22 -70z"
      fill={main}
      stroke={dark}
      strokeWidth="2.5"
    />
    <path d="M80 56q4 18 18 28q4 18 -18 24q-20 -6 -16 -24q12 -8 16 -28z" fill={second} />
    <path d="M80 82q8 12 6 20h-12q-2 -8 6 -20z" fill={light} />
  </>
);

export const CuisineArt = ({ cuisine, inks }: { cuisine: string; inks: Inks }) => (DRAWINGS[cuisine] ?? Flame)(inks);
