import {useEffect, useRef, useState, type DragEvent, type PointerEvent} from 'react';
import {isLand} from '../data/worldLandMask';

type SolarPhase = 'day' | 'sunrise' | 'sunset' | 'night';

interface PlaceInfo {
  label: string;
  lat: number;
  lng: number;
  tz: string;
}

interface Palette {
  back: string;
  text: string;
  rim: string;
  light: string;
  shade: string;
  cloud?: [string, string];
}

const DEG_TO_RAD = Math.PI / 180;
const NARROW_BREAKPOINT = 520;
const PIXEL_SCALE = 4;

const DEFAULT_PLACE: PlaceInfo = {
  label: 'Pune, India',
  lat: 18.5204,
  lng: 73.8567,
  tz: 'Asia/Kolkata',
};

const PALETTES: Record<SolarPhase, Palette> = {
  day: {
    back: '#d3ecfd',
    text: '#12263a',
    rim: '#8ccaf5',
    light: '#fde047',
    shade: '#fbbf24',
    cloud: ['#ffffff', '#b9dcf5'],
  },
  sunrise: {
    back: '#ffe0c7',
    text: '#3b2318',
    rim: '#ffbd94',
    light: '#fdba50',
    shade: '#f98f3c',
    cloud: ['#fff4e9', '#ffc6a1'],
  },
  sunset: {
    back: '#f7bda6',
    text: '#3a1d24',
    rim: '#f0937c',
    light: '#fb8a3c',
    shade: '#e8603c',
    cloud: ['#ffe1d1', '#e99a8c'],
  },
  night: {
    back: '#0b1026',
    text: '#ffffff',
    rim: '#2b4aa8',
    light: '#e2e8f0',
    shade: '#8b99ae',
  },
};

const PHASE_LABELS: Record<SolarPhase, string> = {
  day: 'Daytime',
  sunrise: 'Sunrise',
  sunset: 'Sunset',
  night: 'Night',
};

const LAND_DAY_SHADES = ['#a7f3d0', '#6ee7b7', '#34d399', '#10b981'];
const OCEAN_DAY_SHADES = ['#bae6fd', '#7dd3fc', '#38bdf8', '#0ea5e9'];
const CLOUD_SPRITE = [
  '....wwww......',
  '..wwwwwwww....',
  '.wwwwwwwwwwww.',
  'wwwwwwwwwwwwww',
  '.cccccccccccc.',
];
const FLAG_SPRITE = ['krrrr', 'krrrrr', 'krrrr', 'k', 'k', 'k', 'k'];

function hash2d(x: number, y: number): number {
  const raw = 43758.5453 * Math.sin(127.1 * x + 311.7 * y);
  return raw - Math.floor(raw);
}

function getSubsolarPoint(now: Date): {lat: number; lng: number} {
  const dayOfYear = (now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 0)) / 864e5;
  const b = (2 * Math.PI * (dayOfYear - 81)) / 364;
  const eqOfTime = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  return {
    lat: -23.44 * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365.25),
    lng: -15 * (now.getUTCHours() + now.getUTCMinutes() / 60 + eqOfTime / 60 - 12),
  };
}

function solarCosZenith(
  lat: number,
  lng: number,
  sun: {lat: number; lng: number},
): number {
  return (
    Math.sin(lat * DEG_TO_RAD) * Math.sin(sun.lat * DEG_TO_RAD) +
    Math.cos(lat * DEG_TO_RAD) *
      Math.cos(sun.lat * DEG_TO_RAD) *
      Math.cos((lng - sun.lng) * DEG_TO_RAD)
  );
}

function getLocalSolarHour(lng: number, sun: {lat: number; lng: number}): number {
  return (((12 + (lng - sun.lng) / 15) % 24) + 24) % 24;
}

function getSolarPhase(place: PlaceInfo, now: Date): SolarPhase {
  const sun = getSubsolarPoint(now);
  const cosZ = solarCosZenith(place.lat, place.lng, sun);
  if (cosZ > 0.12) return 'day';
  if (cosZ < -0.12) return 'night';
  return getLocalSolarHour(place.lng, sun) < 12 ? 'sunrise' : 'sunset';
}

function getTzOffsetHours(now: Date, timeZone?: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(now)
      .map((part) => [part.type, Number(part.value)]),
  );
  return (
    (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) -
      6e4 * Math.floor(now.getTime() / 6e4)) /
    36e5
  );
}

function formatPlaceClock(place: PlaceInfo, now: Date) {
  try {
    const diffHours = getTzOffsetHours(now, place.tz) - getTzOffsetHours(now);
    const absDiff = Number(Math.abs(diffHours).toFixed(1));
    return {
      time: new Intl.DateTimeFormat('en-US', {
        timeZone: place.tz,
        hour: 'numeric',
        minute: '2-digit',
      }).format(now),
      phase: PHASE_LABELS[getSolarPhase(place, now)],
      difference:
        absDiff === 0
          ? 'Same time as you'
          : `${absDiff}h ${diffHours > 0 ? 'ahead of' : 'behind'} you`,
    };
  } catch {
    return null;
  }
}

interface GlobeBannerProps {
  place?: PlaceInfo;
}

export function GlobeBanner({place = DEFAULT_PLACE}: GlobeBannerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [clockNow, setClockNow] = useState<Date>(() => new Date());

  const orbitRef = useRef<{
    lng: number;
    lat: number;
    from: [number, number];
    t0: number;
    drag: [number, number, number, number] | null;
  }>({
    lng: place.lng - 45,
    lat: 10,
    from: [place.lng - 45, 10],
    t0: 0,
    drag: null,
  });

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const resetOrbitOrigin = () => {
    const state = orbitRef.current;
    state.from = [state.lng, state.lat];
    state.t0 = performance.now();
  };

  useEffect(() => {
    resetOrbitOrigin();
  }, [place.lat, place.lng]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = canvas?.parentElement;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !container || !ctx) return;

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let rafId = 0;
    let lastFrameMs = -Infinity;

    const resize = () => {
      canvas.width = Math.max(1, Math.ceil(container.clientWidth / PIXEL_SCALE));
      canvas.height = Math.max(1, Math.ceil(container.clientHeight / PIXEL_SCALE));
      canvas.style.width = `${PIXEL_SCALE * canvas.width}px`;
      canvas.style.height = `${PIXEL_SCALE * canvas.height}px`;
      lastFrameMs = -Infinity;
    };

    const stepOrbit = (ms: number, still: boolean) => {
      const state = orbitRef.current;
      if (state.drag) return state;

      const t = still ? 1 : Math.min(1, Math.max(0, (ms - state.t0) / 2200));
      const ease = 1 - Math.pow(1 - t, 4);
      const deltaLng = (((place.lng - state.from[0]) % 360) + 540) % 360 - 180;
      const sway = still ? 0 : 5 * Math.sin((ms - state.t0) / 2600) * t;
      const targetLat = place.lat - 16;

      state.lng = state.from[0] + deltaLng * ease + sway;
      state.lat = state.from[1] + (targetLat - state.from[1]) * ease;
      return state;
    };

    const drawFrame = (ms: number) => {
      const still = reducedMotionQuery.matches;
      const W = canvas.width;
      const H = canvas.height;
      const narrow = container.clientWidth < NARROW_BREAKPOINT;
      const now = new Date();
      const sun = getSubsolarPoint(now);
      const palette = PALETTES[getSolarPhase(place, now)];
      const orbit = stepOrbit(ms, still);
      const animMs = still ? 0 : ms;

      const radius = narrow ? 44 : Math.min(56, Math.round(0.3 * W));
      const centerX = Math.round(narrow ? W / 2 : W - radius - 10);
      const centerY = narrow
        ? H - 4
        : Math.max(radius + 8, Math.round(H - 0.6 * radius));

      // Sky background
      ctx.fillStyle = palette.back;
      ctx.fillRect(0, 0, W, H);

      // Night stars
      if (!palette.cloud) {
        ctx.fillStyle = '#f1f5f9';
        for (let i = 0; i < 34; i++) {
          const sx = Math.floor(hash2d(i, 1) * W);
          const sy = Math.floor(hash2d(i, 2) * H);
          if (sx < 76 && sy < 30) continue;
          ctx.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(animMs / 1600 + i));
          ctx.fillRect(sx, sy, 1, 1);
        }
        ctx.globalAlpha = 1;
      }

      // Sun / Moon disc
      const orbRadius = narrow ? 5 : 7;
      const orbX = Math.round(narrow ? W - 13 : 0.13 * W);
      const orbY = Math.round(narrow ? 13 : 0.7 * H);
      for (let dy = -orbRadius; dy <= orbRadius; dy++) {
        for (let dx = -orbRadius; dx <= orbRadius; dx++) {
          if (Math.hypot(dx, dy) > orbRadius + 0.3) continue;
          ctx.fillStyle =
            Math.hypot(dx + 0.35 * orbRadius, dy + 0.35 * orbRadius) >
            1.05 * orbRadius
              ? palette.shade
              : palette.light;
          ctx.fillRect(orbX + dx, orbY + dy, 1, 1);
        }
      }

      // Floating pixel clouds (day, sunrise, sunset)
      if (palette.cloud) {
        const [cloudLight, cloudShade] = palette.cloud;
        const drift = Math.round(3 * Math.sin(animMs / 9000));
        const cloudPositions: Array<[number, number]> = narrow
          ? [[W - 25, 20]]
          : [
              [0.15 * W, 0.76 * H],
              [0.27 * W, 0.5 * H],
            ];
        for (const [cx, cy] of cloudPositions) {
          CLOUD_SPRITE.forEach((row, ry) => {
            [...row].forEach((ch, rx) => {
              if (ch === '.') return;
              ctx.fillStyle = ch === 'w' ? cloudLight : cloudShade;
              ctx.fillRect(Math.round(cx) + drift + rx, Math.round(cy) + ry, 1, 1);
            });
          });
        }
      }

      // Match text color to active solar phase
      container.style.color = palette.text;

      // Pixelated orthographic Earth with dithered day/night terminator
      const sinLat0 = Math.sin(orbit.lat * DEG_TO_RAD);
      const cosLat0 = Math.cos(orbit.lat * DEG_TO_RAD);

      for (let py = -radius; py <= radius; py++) {
        const screenY = centerY + py;
        if (screenY < 0 || screenY >= H) continue;

        for (let px = -radius - 1; px <= radius + 1; px++) {
          const nx = px / radius;
          const ny = -py / radius;
          const distSq = nx * nx + ny * ny;

          if (distSq > 1) {
            if (distSq < 1.045) {
              ctx.fillStyle = palette.rim;
              ctx.fillRect(centerX + px, screenY, 1, 1);
            }
            continue;
          }

          const nz = Math.sqrt(1 - distSq);
          const lat = Math.asin(ny * cosLat0 + nz * sinLat0) / DEG_TO_RAD;
          const lng =
            orbit.lng + Math.atan2(nx, nz * cosLat0 - ny * sinLat0) / DEG_TO_RAD;
          const land = isLand(lat, lng);
          const light =
            solarCosZenith(lat, lng, sun) + ((px + py) & 1 ? 0.035 : -0.035);
          const isIce = Math.abs(lat) > 70 && land;
          const shadeIndex = Math.min(
            3,
            1 + Math.floor((1 - (0.65 * nz + (ny - nx) * 0.25 + 0.25)) * 3.4),
          );

          let color: string;
          if (light > 0.02) {
            color = isIce
              ? '#f1f5f9'
              : (land ? LAND_DAY_SHADES : OCEAN_DAY_SHADES)[Math.max(0, shadeIndex)];
          } else if (light > -0.12) {
            color = land ? '#0f766e' : '#1d4ed8';
          } else {
            color = isIce
              ? '#64748b'
              : land
                ? '#134e4a'
                : shadeIndex > 1
                  ? '#14205a'
                  : '#1a2a70';

            if (
              land &&
              !isIce &&
              Math.abs(lat) < 60 &&
              hash2d(Math.round(lat / 1.7), Math.round((((lng % 360) + 360) % 360) / 1.7)) >
                0.9
            ) {
              color = '#fde047';
            }
          }

          ctx.fillStyle = color;
          ctx.fillRect(centerX + px, screenY, 1, 1);
        }
      }

      // Location marker flag with waving animation
      const markerLat = place.lat * DEG_TO_RAD;
      const dLng = (place.lng - orbit.lng) * DEG_TO_RAD;
      const orbitLatRad = orbit.lat * DEG_TO_RAD;
      const projX = Math.cos(markerLat) * Math.sin(dLng);
      const projY =
        Math.cos(orbitLatRad) * Math.sin(markerLat) -
        Math.sin(orbitLatRad) * Math.cos(markerLat) * Math.cos(dLng);
      const projZ =
        Math.sin(orbitLatRad) * Math.sin(markerLat) +
        Math.cos(orbitLatRad) * Math.cos(markerLat) * Math.cos(dLng);

      if (projZ > 0.1) {
        const fx = centerX + Math.round(projX * radius);
        const fy = centerY - Math.round(projY * radius);
        ctx.fillStyle = '#fff';
        ctx.fillRect(fx - 1, fy, 3, 1);
        FLAG_SPRITE.forEach((row, ry) => {
          [...row].forEach((ch, rx) => {
            const wave = rx > 0 && !still ? Math.round(0.6 * Math.sin(ms / 260 - rx)) : 0;
            ctx.fillStyle = ch === 'k' ? '#ffffff' : rx > 3 ? '#be123c' : '#f43f5e';
            ctx.fillRect(fx + rx, fy - 7 + ry + wave, 1, 1);
          });
        });
      }
    };

    const tick = (ms: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (ms - lastFrameMs < 1000 / 30 - 4) return;
      lastFrameMs = ms;
      drawFrame(ms);
    };

    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);

    const visibilityObserver = new IntersectionObserver(([entry]) => {
      window.cancelAnimationFrame(rafId);
      if (entry.isIntersecting) {
        rafId = window.requestAnimationFrame(tick);
      }
    });
    visibilityObserver.observe(canvas);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
    };
  }, [place]);

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    orbitRef.current.drag = [
      e.clientX,
      e.clientY,
      orbitRef.current.lng,
      orbitRef.current.lat,
    ];
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const drag = orbitRef.current.drag;
    if (!drag) return;
    orbitRef.current.lng = drag[2] - (e.clientX - drag[0]) * 0.4;
    orbitRef.current.lat = Math.max(
      -60,
      Math.min(60, drag[3] + (e.clientY - drag[1]) * 0.3),
    );
  };

  const handlePointerEnd = () => {
    if (!orbitRef.current.drag) return;
    orbitRef.current.drag = null;
    resetOrbitOrigin();
  };

  const handleDragStart = (e: DragEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const clock = formatPlaceClock(place, clockNow);

  return (
    <section
      aria-label={`Live daylight globe for ${place.label}`}
      className="border-b grid-line"
    >
      <div className="relative h-[240px] w-full select-none overflow-hidden sm:h-[260px]">
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          draggable
          onDragStart={handleDragStart}
          className="cursor-grab touch-pan-y [image-rendering:pixelated] active:cursor-grabbing"
        />
        <div className="pointer-events-none absolute inset-x-5 top-5 sm:inset-x-8 sm:top-6">
          <p
            className="line-clamp-2 max-w-[18rem] font-sans text-xl font-medium leading-snug tracking-wide sm:text-2xl sm:leading-snug"
            title={place.label}
          >
            {place.label}
          </p>
          {clock && (
            <div className="animate-hero-in">
              <p className="mt-1 text-sm font-medium tabular-nums">
                {clock.time} · {clock.phase}
              </p>
              <p className="mt-0.5 text-sm font-medium">{clock.difference}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
