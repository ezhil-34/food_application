import { memo } from 'react';
import { splitName } from '../lib/format';
import { CuisineArt, type Inks } from './CuisineArt';

const [INK, CREAM] = ['#0b2a22', '#fbf6e3'];

interface Colourway {
  ground: string;
  ray: string;
  band: string;
  bandText: string;
  art: Inks;
}

/** Five print runs. Neighbouring numbers in a series never share one. */
const COLOURWAYS: Colourway[] = [
  {
    ground: '#c92f1b',
    ray: '#df4a2f',
    band: '#f7ac00',
    bandText: INK,
    art: { main: '#f7ac00', second: '#25743a', light: CREAM, dark: INK },
  },
  {
    ground: '#f7ac00',
    ray: '#ffc544',
    band: '#c92f1b',
    bandText: CREAM,
    art: { main: '#c92f1b', second: '#0a6f77', light: CREAM, dark: INK },
  },
  {
    ground: '#0a6f77',
    ray: '#1a868d',
    band: CREAM,
    bandText: '#c92f1b',
    art: { main: '#f0562f', second: '#f7ac00', light: CREAM, dark: INK },
  },
  {
    ground: '#25743a',
    ray: '#378b4c',
    band: '#f7ac00',
    bandText: INK,
    art: { main: '#f7ac00', second: '#d8412b', light: CREAM, dark: INK },
  },
  {
    ground: '#b8235a',
    ray: '#ce3d70',
    band: '#f7ac00',
    bandText: INK,
    art: { main: '#f7ac00', second: '#1f8d94', light: CREAM, dark: INK },
  },
];

const RAYS = 28;
const [CX, CY] = [160, 122];
const rays = Array.from({ length: RAYS / 2 }, (_, i) => {
  const at = (step: number) => {
    const angle = (step / RAYS) * Math.PI * 2;
    return `${(CX + Math.cos(angle) * 260).toFixed(1)} ${(CY + Math.sin(angle) * 260).toFixed(1)}`;
  };
  return `M${CX} ${CY}L${at(i * 2)}L${at(i * 2 + 1)}z`;
}).join('');

interface Props {
  name: string;
  cuisine: string;
  /** Printed bottom left, where a real label counts its matches. */
  note?: string | undefined;
  closed?: boolean | undefined;
  className?: string | undefined;
}

export const MatchboxLabel = memo(function MatchboxLabel({ name, cuisine, note, closed, className }: Props) {
  const { title, number } = splitName(name);
  const series = Number(number ?? [...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0));
  const { ground, ray, band, bandText, art } = COLOURWAYS[series % COLOURWAYS.length]!;
  const clip = `label-${series}-${cuisine.replace(/\W/g, '')}`;
  const titleSize = Math.min(30, 330 / Math.max(title.length, 8));

  return (
    <svg
      viewBox="0 0 320 224"
      role="img"
      aria-label={[name, cuisine, closed && 'closed'].filter(Boolean).join(', ')}
      className={className}
      style={{ filter: closed ? 'grayscale(1) contrast(0.8)' : undefined, '--misprint': band } as React.CSSProperties}
    >
      <clipPath id={clip}>
        <rect x="11" y="11" width="298" height="202" rx="3" />
      </clipPath>
      <rect width="320" height="224" rx="7" fill={CREAM} />
      <g clipPath={`url(#${clip})`}>
        <rect width="320" height="224" fill={ground} />
        <path d={rays} fill={ray} />
        <circle
          cx={CX}
          cy={CY}
          r="66"
          fill={ray}
          stroke={band}
          strokeWidth="2"
          strokeDasharray="1 6"
          strokeLinecap="round"
        />
        <g transform="translate(80 58)" className="misprint">
          <CuisineArt cuisine={cuisine} inks={art} />
        </g>
        <path d="M0 11h320v38q-160 12 -320 0z" fill={band} />
        <rect y="186" width="320" height="40" fill={INK} />
      </g>
      <rect x="11" y="11" width="298" height="202" rx="3" fill="none" stroke={INK} strokeWidth="2.5" />
      <rect x="4" y="4" width="312" height="216" rx="5" fill="none" stroke={INK} strokeWidth="1.2" />

      <g fontFamily="inherit" style={{ fontStretch: '125%' }}>
        <text x="160" y="41" textAnchor="middle" fontSize={titleSize} fontWeight="800" fill={bandText}>
          {title.toUpperCase()}
        </text>
        <text x="21" y="205" fontSize="12.5" fontWeight="650" fill={CREAM}>
          {(note ?? cuisine).toUpperCase()}
        </text>
        {number && (
          <text x="299" y="205" textAnchor="end" fontSize="12.5" fontWeight="650" fill="#f7ac00">
            No. {number}
          </text>
        )}
      </g>
      {closed && (
        <g transform="rotate(-9 160 122)">
          <rect x="82" y="96" width="156" height="48" fill={CREAM} stroke={INK} strokeWidth="3" />
          <text
            x="160"
            y="130"
            textAnchor="middle"
            fontSize="28"
            fontWeight="800"
            fill={INK}
            style={{ fontStretch: '125%' }}
          >
            CLOSED
          </text>
        </g>
      )}
    </svg>
  );
});
