import { ChevronDown, Layers, LocateFixed, Maximize2, Minimize2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  GOOGLE_DARK_MAP_STYLES,
  GOOGLE_LIGHT_MAP_STYLES,
  loadGoogleMaps,
  type GoogleInfoWindowInstance,
  type GoogleMapInstance,
  type GoogleMapsNamespace,
  type GoogleMarkerInstance,
  type GooglePolylineInstance,
} from '@/lib/google-maps';
import { cn } from '@/lib/utils';
import { BALAGTAS_LAT, BALAGTAS_LNG, DEFAULT_ZOOM } from './constants';

const BALAGTAS_CENTER = { lat: BALAGTAS_LAT, lng: BALAGTAS_LNG };

/** Distinct from the incident-type reds/oranges so routes never read as incidents. */
const ROUTE_COLORS = ['#2563eb', '#7c3aed', '#0891b2', '#db2777', '#4f46e5', '#0d9488', '#9333ea', '#0369a1', '#c026d3', '#15803d'];

export interface HeatPoint {
  lat: number;
  lng: number;
  type: string;
  color: string;
  intensity: number;
}

export interface VehicleRoute {
  id: string;
  vehicleId: number | null;
  label: string;
  plate: string | null;
  vehicleType: string | null;
  vehicleStatus: string | null;
  teamName: string | null;
  driverName: string | null;
  reports: string[];
  distanceKm: number;
  pointCount: number;
  startedAt: string;
  lastSeenAt: string;
  isLive: boolean;
  latest: { lat: number; lng: number; speed: number; heading: number };
  /** Breadcrumb segments as [lat, lng] pairs; a new segment starts after a long pause. */
  segments: [number, number][][];
}

interface RouteOverlay {
  lines: GooglePolylineInstance[];
  start: GoogleMarkerInstance | null;
  end: GoogleMarkerInstance;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isDarkDocument(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('dark');
}

function intensityLabel(intensity: number): string {
  if (intensity >= 0.9) return 'Critical priority';
  if (intensity >= 0.7) return 'High priority';
  if (intensity >= 0.45) return 'Medium priority';
  return 'Low priority';
}

function routeColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return ROUTE_COLORS[hash % ROUTE_COLORS.length];
}

function formatRelative(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} d ago`;
}

function formatDistance(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

function createHeatSpotIcon(maps: GoogleMapsNamespace, color: string, intensity: number, gradId: string) {
  const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#b42318';
  const size = Math.round(Math.max(28, Math.min(60, 22 + intensity * 38)));
  const half = size / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <defs>
      <radialGradient id="${gradId}" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${safeColor}" stop-opacity="0.72" />
        <stop offset="55%" stop-color="${safeColor}" stop-opacity="0.32" />
        <stop offset="100%" stop-color="${safeColor}" stop-opacity="0" />
      </radialGradient>
    </defs>
    <circle cx="${half}" cy="${half}" r="${half}" fill="url(#${gradId})" />
    <circle cx="${half}" cy="${half}" r="4.2" fill="${safeColor}" stroke="#ffffff" stroke-width="1.5" />
  </svg>`;

  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new maps.Size(size, size),
    anchor: new maps.Point(Math.round(half), Math.round(half)),
  };
}

/** Current vehicle position: coloured disc with a heading arrow (or a dot when stopped). */
function createVehicleIcon(maps: GoogleMapsNamespace, route: VehicleRoute, color: string, focused: boolean) {
  const size = focused ? 40 : 34;
  const c = size / 2;
  const r = focused ? 13 : 11;
  const moving = route.latest.speed > 0;
  const glyph = moving
    ? `<g transform="rotate(${route.latest.heading} ${c} ${c})"><path d="M${c} ${c - r + 3.5} L${c + 4.5} ${c + r - 4} L${c} ${c + r - 6.5} L${c - 4.5} ${c + r - 4} Z" fill="#ffffff"/></g>`
    : `<circle cx="${c}" cy="${c}" r="3.6" fill="#ffffff"/>`;
  const halo = route.isLive ? `<circle cx="${c}" cy="${c}" r="${c - 0.5}" fill="${color}" fill-opacity="0.22"/>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    ${halo}
    <circle cx="${c}" cy="${c}" r="${r}" fill="${color}" stroke="${focused ? '#f59e0b' : '#ffffff'}" stroke-width="2.5"/>
    ${glyph}
  </svg>`;

  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new maps.Size(size, size),
    anchor: new maps.Point(c, c),
  };
}

function buildRoutePopupHtml(route: VehicleRoute, color: string): string {
  const vehicleLine = [route.plate, route.vehicleType].filter(Boolean).join(' · ');
  const crewLine = [route.teamName, route.driverName].filter(Boolean).join(' · ');
  const state = route.isLive
    ? `<span style="color:#17703f;font-weight:600;">Live</span> · ${route.latest.speed} km/h`
    : `Last seen ${escapeHtml(formatRelative(route.lastSeenAt))}`;
  const reports = route.reports.length
    ? `<div style="margin-top:4px;font-size:12px;color:#2b5fe8;">→ ${route.reports.map(escapeHtml).join(', ')}</div>`
    : '';

  return `<div style="min-width:180px;font-family:system-ui,-apple-system,sans-serif;color:#1d201e;">
    <div style="display:flex;align-items:center;gap:6px;font-weight:600;font-size:13px;">
      <span style="display:inline-block;width:10px;height:10px;border-radius:9999px;background:${color};"></span>
      ${escapeHtml(route.label)}
    </div>
    ${vehicleLine ? `<div style="margin-top:2px;font-size:12px;color:#62665f;">${escapeHtml(vehicleLine)}</div>` : ''}
    ${crewLine ? `<div style="margin-top:2px;font-size:12px;color:#62665f;">${escapeHtml(crewLine)}</div>` : ''}
    <div style="margin-top:4px;font-size:12px;color:#62665f;">${state}</div>
    <div style="margin-top:2px;font-size:11px;color:#62665f;font-variant-numeric:tabular-nums;">${escapeHtml(formatDistance(route.distanceKm))} travelled · ${route.pointCount} GPS fixes</div>
    ${reports}
  </div>`;
}

/** Google Maps incident heat map with vehicle route tracking on the same map. */
export default function IncidentHeatMap({
  points,
  routes = [],
  apiKey,
  className = 'h-[360px]',
}: {
  points: HeatPoint[];
  routes?: VehicleRoute[];
  apiKey?: string | null;
  className?: string;
}) {
  const idPrefix = useId().replace(/:/g, '');
  const containerRef = useRef<HTMLDivElement>(null);
  const mapsRef = useRef<GoogleMapsNamespace | null>(null);
  const mapRef = useRef<GoogleMapInstance | null>(null);
  const infoWindowRef = useRef<GoogleInfoWindowInstance | null>(null);
  const markersRef = useRef<GoogleMarkerInstance[]>([]);
  const routeOverlaysRef = useRef<Map<string, RouteOverlay>>(new Map());
  const openRouteIdRef = useRef<string | null>(null);
  const initialFramedRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(isDarkDocument);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showIncidents, setShowIncidents] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [focusedRouteId, setFocusedRouteId] = useState<string | null>(null);
  const [legendOpen, setLegendOpen] = useState<boolean>(
    () => typeof window === 'undefined' || window.matchMedia('(min-width: 640px)').matches,
  );

  const validPoints = useMemo(
    () => points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)),
    [points],
  );

  const validRoutes = useMemo(
    () =>
      routes
        .map((route) => ({
          ...route,
          segments: route.segments
            .map((segment) => segment.filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng)))
            .filter((segment) => segment.length > 0),
        }))
        .filter((route) => route.segments.length > 0),
    [routes],
  );

  // Drop a focus that no longer exists after a refresh.
  useEffect(() => {
    if (focusedRouteId && !validRoutes.some((route) => route.id === focusedRouteId)) {
      setFocusedRouteId(null);
    }
  }, [validRoutes, focusedRouteId]);

  const centerOnBalagtas = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setCenter(BALAGTAS_CENTER);
    map.setZoom(DEFAULT_ZOOM);
  }, []);

  const frameCoordinates = useCallback((coords: { lat: number; lng: number }[]) => {
    const maps = mapsRef.current;
    const map = mapRef.current;
    if (!maps || !map) return;

    if (coords.length === 0) {
      map.setCenter(BALAGTAS_CENTER);
      map.setZoom(DEFAULT_ZOOM);
      return;
    }
    if (coords.length === 1) {
      map.setCenter(coords[0]);
      map.setZoom(15);
      return;
    }
    const bounds = new maps.LatLngBounds();
    for (const coord of coords) {
      bounds.extend(coord);
    }
    map.fitBounds(bounds, 56);
  }, []);

  const routeCoordinates = useCallback(
    (list: VehicleRoute[]) =>
      list.flatMap((route) => route.segments.flatMap((segment) => segment.map(([lat, lng]) => ({ lat, lng })))),
    [],
  );

  const framePoints = useCallback(() => {
    const focused = focusedRouteId ? validRoutes.find((route) => route.id === focusedRouteId) : null;
    if (focused && showRoutes) {
      frameCoordinates(routeCoordinates([focused]));
      return;
    }
    frameCoordinates([
      ...(showIncidents ? validPoints.map((p) => ({ lat: p.lat, lng: p.lng })) : []),
      ...(showRoutes ? routeCoordinates(validRoutes) : []),
    ]);
  }, [focusedRouteId, validRoutes, validPoints, showIncidents, showRoutes, frameCoordinates, routeCoordinates]);

  const openRouteInfo = useCallback((route: VehicleRoute) => {
    const map = mapRef.current;
    const overlay = routeOverlaysRef.current.get(route.id);
    if (!map || !overlay || !infoWindowRef.current) return;
    infoWindowRef.current.setContent(buildRoutePopupHtml(route, routeColor(route.id)));
    infoWindowRef.current.open({ map, anchor: overlay.end });
    openRouteIdRef.current = route.id;
  }, []);

  const toggleRouteFocus = useCallback(
    (route: VehicleRoute) => {
      if (focusedRouteId === route.id) {
        setFocusedRouteId(null);
        infoWindowRef.current?.close();
        openRouteIdRef.current = null;
        return;
      }
      setShowRoutes(true);
      setFocusedRouteId(route.id);
      frameCoordinates(routeCoordinates([route]));
    },
    [focusedRouteId, frameCoordinates, routeCoordinates],
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => setDarkMode(isDarkDocument()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  useEffect(() => {
    if (!apiKey) {
      setLoadError('Google Maps API key is not configured.');
      return;
    }
    let cancelled = false;
    loadGoogleMaps(apiKey)
      .then((maps) => {
        if (cancelled || !containerRef.current) return;
        mapsRef.current = maps;
        if (!mapRef.current) {
          mapRef.current = new maps.Map(containerRef.current, {
            center: BALAGTAS_CENTER,
            zoom: DEFAULT_ZOOM,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false,
            zoomControl: true,
            styles: isDarkDocument() ? GOOGLE_DARK_MAP_STYLES : GOOGLE_LIGHT_MAP_STYLES,
          });
          infoWindowRef.current = new maps.InfoWindow();
          // A popup the user dismissed must not reopen on the next route refresh.
          infoWindowRef.current.addListener('closeclick', () => {
            openRouteIdRef.current = null;
          });
        }
        setLoadError(null);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load Google Maps.');
      });
    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  useEffect(() => {
    if (!mapRef.current) return;
    mapRef.current.setOptions({ styles: darkMode ? GOOGLE_DARK_MAP_STYLES : GOOGLE_LIGHT_MAP_STYLES });
  }, [darkMode, ready]);

  useEffect(() => {
    if (!ready || initialFramedRef.current) return;
    initialFramedRef.current = true;
    centerOnBalagtas();
  }, [ready, centerOnBalagtas]);

  // Incident heat spots.
  useEffect(() => {
    const maps = mapsRef.current;
    const map = mapRef.current;
    if (!ready || !maps || !map) return;

    for (const marker of markersRef.current) {
      marker.setMap(null);
    }
    markersRef.current = [];
    if (!showIncidents) return;

    validPoints.forEach((point, index) => {
      const marker = new maps.Marker({
        map,
        position: { lat: point.lat, lng: point.lng },
        title: point.type,
        icon: createHeatSpotIcon(maps, point.color, point.intensity, `${idPrefix}-g-${index}`),
        zIndex: Math.round(10 + point.intensity * 20),
      });
      marker.addListener('click', () => {
        if (!infoWindowRef.current) return;
        infoWindowRef.current.setContent(
          `<div style="min-width:150px;font-family:system-ui,-apple-system,sans-serif;color:#1d201e;">
            <div style="font-weight:600;font-size:13px;">${escapeHtml(point.type)}</div>
            <div style="margin-top:2px;font-size:12px;color:#62665f;">${escapeHtml(intensityLabel(point.intensity))}</div>
            <div style="margin-top:4px;font-size:11px;color:#62665f;font-variant-numeric:tabular-nums;">${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}</div>
          </div>`,
        );
        infoWindowRef.current.open({ map, anchor: marker });
        openRouteIdRef.current = null;
      });
      markersRef.current.push(marker);
    });
  }, [validPoints, ready, idPrefix, showIncidents]);

  // Vehicle routes: casing + coloured line with direction arrows, start dot and current position.
  useEffect(() => {
    const maps = mapsRef.current;
    const map = mapRef.current;
    if (!ready || !maps || !map) return;

    for (const overlay of routeOverlaysRef.current.values()) {
      overlay.lines.forEach((line) => line.setMap(null));
      overlay.start?.setMap(null);
      overlay.end.setMap(null);
    }
    routeOverlaysRef.current = new Map();

    const reopenId = openRouteIdRef.current;
    if (!showRoutes) {
      if (reopenId) {
        infoWindowRef.current?.close();
        openRouteIdRef.current = null;
      }
      return;
    }

    const casingColor = darkMode ? '#0b0f0d' : '#ffffff';

    validRoutes.forEach((route, index) => {
      const color = routeColor(route.id);
      const focused = route.id === focusedRouteId;
      const dimmed = focusedRouteId !== null && !focused;
      const weight = focused ? 6 : 4;
      const zBase = focused ? 400 : 100 + index * 2;
      const lines: GooglePolylineInstance[] = [];

      for (const segment of route.segments) {
        if (segment.length < 2) continue;
        const path = segment.map(([lat, lng]) => ({ lat, lng }));
        lines.push(
          new maps.Polyline({
            map,
            path,
            clickable: false,
            strokeColor: casingColor,
            strokeOpacity: dimmed ? 0.25 : 0.85,
            strokeWeight: weight + 3,
            zIndex: zBase,
          }),
        );
        const line = new maps.Polyline({
          map,
          path,
          strokeColor: color,
          strokeOpacity: dimmed ? 0.3 : 0.95,
          strokeWeight: weight,
          zIndex: zBase + 1,
          icons: dimmed
            ? []
            : [
                {
                  icon: {
                    path: maps.SymbolPath.FORWARD_CLOSED_ARROW,
                    scale: focused ? 2.6 : 2.1,
                    strokeColor: casingColor,
                    strokeWeight: 1,
                    fillColor: color,
                    fillOpacity: 1,
                  },
                  offset: '60px',
                  repeat: '140px',
                },
              ],
        });
        line.addListener('click', () => {
          setFocusedRouteId(route.id);
          openRouteInfo(route);
        });
        lines.push(line);
      }

      const [startLat, startLng] = route.segments[0][0];
      const start =
        route.pointCount > 1
          ? new maps.Marker({
              map,
              position: { lat: startLat, lng: startLng },
              title: `${route.label} · route start`,
              opacity: dimmed ? 0.4 : 1,
              zIndex: 35,
              icon: {
                path: maps.SymbolPath.CIRCLE,
                scale: 4.5,
                fillColor: '#ffffff',
                fillOpacity: 1,
                strokeColor: color,
                strokeWeight: 2.5,
              },
            })
          : null;

      const end = new maps.Marker({
        map,
        position: { lat: route.latest.lat, lng: route.latest.lng },
        title: route.label,
        icon: createVehicleIcon(maps, route, color, focused),
        opacity: dimmed ? 0.5 : 1,
        zIndex: focused ? 600 : 40 + index,
      });
      end.addListener('click', () => {
        setFocusedRouteId(route.id);
        openRouteInfo(route);
      });

      routeOverlaysRef.current.set(route.id, { lines, start, end });
    });

    // Keep an open vehicle popup attached to the refreshed marker.
    if (reopenId) {
      const route = validRoutes.find((r) => r.id === reopenId);
      if (route) {
        openRouteInfo(route);
      } else {
        infoWindowRef.current?.close();
        openRouteIdRef.current = null;
      }
    }
  }, [validRoutes, ready, showRoutes, focusedRouteId, darkMode, openRouteInfo]);

  const visibleIncidents = showIncidents ? validPoints.length : 0;
  const visibleRoutes = showRoutes ? validRoutes.length : 0;
  const hasAnything = validPoints.length > 0 || validRoutes.length > 0;
  const emptyMessage =
    validPoints.length === 0 && validRoutes.length === 0
      ? 'No geocoded incidents or vehicle routes yet'
      : 'All map layers are hidden';
  const liveCount = validRoutes.filter((route) => route.isLive).length;

  return (
    <div
      className={cn(
        'relative overflow-hidden bg-muted',
        isFullscreen ? 'fixed inset-0 z-50 h-dvh w-screen rounded-none border-0' : 'rounded-lg border',
        !isFullscreen && className,
      )}
    >
      <div ref={containerRef} className="size-full" />

      {loadError && (
        <div className="absolute inset-0 flex items-center justify-center bg-card/95 p-6 text-center text-sm text-muted-foreground">
          {loadError}
        </div>
      )}

      {!loadError && ready && visibleIncidents === 0 && visibleRoutes === 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center">
          <span className="rounded-md border bg-card/95 px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm">
            {emptyMessage}
          </span>
        </div>
      )}

      {!loadError && (
        <div
          className={cn(
            'absolute bottom-8 left-3 z-20 max-w-[calc(100%-1.5rem)] rounded-lg border bg-card/95 text-xs shadow-sm backdrop-blur-sm',
            legendOpen ? 'w-64' : 'w-auto',
          )}
        >
          <button
            type="button"
            onClick={() => setLegendOpen((open) => !open)}
            aria-expanded={legendOpen}
            className="flex min-h-9 w-full items-center justify-between gap-2 px-3 font-medium text-foreground"
          >
            <span className="flex items-center gap-1.5">
              <Layers className="size-3.5" aria-hidden="true" />
              Map layers
            </span>
            <ChevronDown
              className={cn('size-3.5 text-muted-foreground transition-transform', legendOpen && 'rotate-180')}
              aria-hidden="true"
            />
          </button>

          {legendOpen && (
            <div className="border-t px-2 pb-2 pt-1.5">
              <LayerToggle
                pressed={showIncidents}
                onToggle={() => setShowIncidents((value) => !value)}
                label="Incidents"
                count={validPoints.length}
                swatch={
                  <span
                    className="size-3 rounded-full"
                    style={{ background: 'radial-gradient(circle, #b42318 0 30%, rgba(180,35,24,0.3) 60%, transparent 70%)' }}
                  />
                }
              />
              <LayerToggle
                pressed={showRoutes}
                onToggle={() => setShowRoutes((value) => !value)}
                label="Vehicle routes"
                count={validRoutes.length}
                hint={liveCount > 0 ? `${liveCount} live` : undefined}
                swatch={<span className="h-1 w-3.5 rounded-full bg-[#2563eb]" />}
              />

              {showRoutes && validRoutes.length > 0 && (
                <ul className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto border-t pt-1.5" aria-label="Tracked vehicles">
                  {validRoutes.map((route) => {
                    const focused = route.id === focusedRouteId;
                    return (
                      <li key={route.id}>
                        <button
                          type="button"
                          onClick={() => toggleRouteFocus(route)}
                          aria-pressed={focused}
                          className={cn(
                            'flex min-h-8 w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-muted',
                            focused && 'bg-muted',
                          )}
                        >
                          <span
                            className="h-1 w-3.5 shrink-0 rounded-full"
                            style={{ backgroundColor: routeColor(route.id) }}
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-foreground">{route.label}</span>
                              {route.isLive && (
                                <span className="size-1.5 shrink-0 rounded-full bg-emerald-600" aria-label="Live" />
                              )}
                            </span>
                            <span className="block truncate text-[11px] text-muted-foreground tabular-nums">
                              {formatDistance(route.distanceKm)} · {route.isLive ? 'live' : formatRelative(route.lastSeenAt)}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {showRoutes && validRoutes.length === 0 && (
                <p className="mt-1.5 border-t px-1.5 pt-1.5 text-[11px] text-muted-foreground">
                  No vehicle movement recorded in this window.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {!loadError && (
        <div className="pointer-events-none absolute right-3 top-3 z-20 flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={centerOnBalagtas}
            className="pointer-events-auto border bg-card/95 text-foreground shadow-sm backdrop-blur-sm hover:bg-card"
            aria-label="Center heat map on Balagtas"
          >
            <LocateFixed className="size-4" aria-hidden="true" />
            Balagtas
          </Button>
          {hasAnything && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={framePoints}
              className="pointer-events-auto border bg-card/95 text-foreground shadow-sm backdrop-blur-sm hover:bg-card"
              aria-label="Fit heat map bounds"
            >
              Fit view
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setIsFullscreen((prev) => !prev)}
            className="pointer-events-auto border bg-card/95 text-foreground shadow-sm backdrop-blur-sm hover:bg-card"
            aria-label={isFullscreen ? 'Exit full map' : 'Full map'}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="size-4" aria-hidden="true" />
                Exit
              </>
            ) : (
              <>
                <Maximize2 className="size-4" aria-hidden="true" />
                Full map
              </>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}

function LayerToggle({
  pressed,
  onToggle,
  label,
  count,
  hint,
  swatch,
}: {
  pressed: boolean;
  onToggle: () => void;
  label: string;
  count: number;
  hint?: string;
  swatch: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={pressed}
      className="flex min-h-8 w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-muted"
    >
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
          pressed ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background',
        )}
        aria-hidden="true"
      >
        {pressed && (
          <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M2.5 6.2 5 8.5 9.5 3.5" />
          </svg>
        )}
      </span>
      <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true">
        {swatch}
      </span>
      <span className="flex-1 text-foreground">{label}</span>
      {hint && <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">{hint}</span>}
      <span className="font-mono text-muted-foreground tabular-nums">{count}</span>
    </button>
  );
}
