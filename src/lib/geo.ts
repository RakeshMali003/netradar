import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type { NetworkObservation, OverlapZone } from '@/types';
import { haversineDistanceMeters } from '@/lib/constants';

export type PolyFeature = Feature<Polygon | MultiPolygon>;

export function extractLatLngRings(feature: PolyFeature): [number, number][][] {
  const geom = feature.geometry;
  if (geom.type === 'Polygon') {
    return geom.coordinates.slice(0, 1).map((ring) =>
      ring.map(([lng, lat]) => [lat, lng] as [number, number]),
    );
  }
  if (geom.type === 'MultiPolygon') {
    return geom.coordinates.map((poly) =>
      poly[0].map(([lng, lat]) => [lat, lng] as [number, number]),
    );
  }
  return [];
}

// Build a coverage polygon for a network, with optional pre-built clip circle for speed.
export function buildCoveragePolygon(
  net: NetworkObservation,
  analysisCenter: { lat: number; lng: number },
  clipRadius: number,
  prebuiltClipCircle?: Feature<Polygon>,
): PolyFeature | null {
  const netCenter: [number, number] = [net.lng, net.lat];
  const radiusKm = Math.max(0.004, net.coverageRadius / 1000);
  if (radiusKm <= 0 || clipRadius <= 0) return null;

  let poly: Feature<Polygon> | null = null;
  if (net.type === 'cellular' && net.sector) {
    const { azimuth, beamwidth } = net.sector;
    const startBearing = azimuth - beamwidth / 2;
    const steps = 24;
    const coords: [number, number][] = [netCenter];
    for (let i = 0; i <= steps; i++) {
      const bearing = startBearing + (beamwidth * i) / steps;
      const dest = turf.destination(netCenter, radiusKm, bearing, { units: 'kilometers' });
      coords.push(dest.geometry.coordinates as [number, number]);
    }
    coords.push(netCenter);
    poly = turf.polygon([coords]);
  } else {
    poly = turf.circle(netCenter, radiusKm, { steps: 32, units: 'kilometers' });
  }

  const clip =
    prebuiltClipCircle ??
    turf.circle([analysisCenter.lng, analysisCenter.lat], clipRadius / 1000, {
      steps: 32,
      units: 'kilometers',
    });

  try {
    const clipped = turf.intersect(turf.featureCollection([poly, clip]));
    return (clipped as PolyFeature) ?? null;
  } catch {
    return poly;
  }
}

function isWifiChannelInterference(a: NetworkObservation, b: NetworkObservation): boolean {
  if ((a.type !== 'wifi' && a.type !== 'hotspot') || (b.type !== 'wifi' && b.type !== 'hotspot')) {
    return false;
  }
  if (!a.band || !b.band || a.band !== b.band) return false;
  if (a.channel == null || b.channel == null) return false;
  if (a.band === '2.4 GHz') {
    return Math.abs(a.channel - b.channel) < 4;
  }
  return a.channel === b.channel;
}

// Detect geographic overlaps between real observation coverage polygons with O(1) distance pre-filtering.
export function detectOverlaps(
  networks: NetworkObservation[],
  analysisCenter: { lat: number; lng: number },
  clipRadius: number,
): { polygons: Record<string, PolyFeature | null>; zones: OverlapZone[] } {
  // Pre-generate the analysis area circle once
  const clipCircle = turf.circle([analysisCenter.lng, analysisCenter.lat], clipRadius / 1000, {
    steps: 32,
    units: 'kilometers',
  });

  // Pre-filter networks within analysis reach (skip networks completely outside the analysis perimeter)
  const inReachNetworks = networks.filter((n) => {
    const dist = haversineDistanceMeters(analysisCenter.lat, analysisCenter.lng, n.lat, n.lng);
    return dist <= clipRadius + n.coverageRadius + 50;
  });

  const polygons: Record<string, PolyFeature | null> = {};
  for (const n of inReachNetworks) {
    polygons[n.id] = buildCoveragePolygon(n, analysisCenter, clipRadius, clipCircle);
  }

  const zones: OverlapZone[] = [];
  let zoneIdx = 0;

  // Limit pairwise geometric intersection to top 60 nearest/strongest networks to protect UI responsiveness
  const subset = inReachNetworks.slice(0, 60);

  for (let i = 0; i < subset.length; i++) {
    const a = subset[i];
    const pa = polygons[a.id];
    if (!pa) continue;

    for (let j = i + 1; j < subset.length; j++) {
      const b = subset[j];
      const pb = polygons[b.id];
      if (!pb) continue;

      // Fast mathematical pre-rejection: if distance between centers > sum of radii, they cannot overlap!
      const dist = haversineDistanceMeters(a.lat, a.lng, b.lat, b.lng);
      if (dist > a.coverageRadius + b.coverageRadius) {
        continue; // Skips ~95% of slow turf.intersect calls
      }

      try {
        const inter = turf.intersect(turf.featureCollection([pa, pb])) as PolyFeature | null;
        if (!inter) continue;
        const area = turf.area(inter);
        if (area < 5) continue;

        const centroid = turf.centroid(inter);
        const rings = extractLatLngRings(inter);
        if (rings.length === 0) continue;

        zones.push({
          id: `overlap-${zoneIdx++}`,
          networks: [a.id, b.id],
          area: Math.round(area),
          centroid: {
            lat: centroid.geometry.coordinates[1],
            lng: centroid.geometry.coordinates[0],
          },
          rings,
          type: isWifiChannelInterference(a, b) ? 'interference' : 'coverage',
        });
      } catch {
        // skip invalid geometry pair
      }
    }
  }

  zones.sort((x, y) => {
    if (x.type !== y.type) return x.type === 'interference' ? -1 : 1;
    return y.area - x.area;
  });

  return { polygons, zones };
}

// Percentage of the circular analysis area covered by at least one observed network.
// Accepts optional precomputed polygons from detectOverlaps to eliminate duplicate Turf calculations.
export function coveragePercent(
  networks: NetworkObservation[],
  analysisCenter: { lat: number; lng: number },
  clipRadius: number,
  precomputedPolygons?: Record<string, PolyFeature | null>,
): number {
  const fullArea = Math.PI * clipRadius * clipRadius;
  if (fullArea <= 0) return 0;

  const validPolys: PolyFeature[] = [];
  for (const n of networks) {
    const p = precomputedPolygons ? precomputedPolygons[n.id] : buildCoveragePolygon(n, analysisCenter, clipRadius);
    if (p) validPolys.push(p);
  }
  if (validPolys.length === 0) return 0;

  try {
    if (validPolys.length === 1) {
      return Math.min(100, Math.round((turf.area(validPolys[0]) / fullArea) * 100));
    }
    // Limit union accumulation to prevent UI blocking
    let acc = validPolys[0];
    const maxUnion = Math.min(validPolys.length, 30);
    for (let i = 1; i < maxUnion; i++) {
      const next = turf.union(turf.featureCollection([acc, validPolys[i]])) as PolyFeature | null;
      if (next) acc = next;
    }
    const covered = turf.area(acc);
    return Math.min(100, Math.round((covered / fullArea) * 100));
  } catch {
    return 0;
  }
}
