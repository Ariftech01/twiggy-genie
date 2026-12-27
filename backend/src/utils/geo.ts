import { env } from '../config/env.js';

export const CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export function getCityCenter(city: string): { lat: number; lng: number } {
  const key = Object.keys(CITY_COORDINATES).find(
    (c) => c.toLowerCase() === city.trim().toLowerCase()
  );
  return key ? CITY_COORDINATES[key] : CITY_COORDINATES.Bengaluru;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers between two lat/lng points.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export interface EtaBreakdown {
  distanceKm: number;
  prepMinutes: number;
  travelMinutes: number;
  totalMinutes: number;
}

/**
 * ETA = prep_minutes + road-adjusted travel time from restaurant to user coords.
 */
export function calculateEta(
  restaurantLat: number,
  restaurantLng: number,
  userLat: number,
  userLng: number,
  prepMinutes: number
): EtaBreakdown {
  const straightKm = haversineDistanceKm(
    restaurantLat,
    restaurantLng,
    userLat,
    userLng
  );
  const roadKm = straightKm * env.roadDistanceMultiplier;
  const rawTravelMin = (roadKm / Math.max(env.avgTravelSpeedKmph, 5)) * 60;
  // Minimum 5 min travel time even for very close restaurants (pickup/dropoff overhead)
  const travelMinutes = Math.max(5, Math.round(rawTravelMin));
  const safePrep = Math.max(1, Math.round(prepMinutes));
  return {
    distanceKm: Math.round(roadKm * 100) / 100,
    prepMinutes: safePrep,
    travelMinutes,
    totalMinutes: safePrep + travelMinutes,
  };
}
