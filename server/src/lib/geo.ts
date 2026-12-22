export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(1));
}

/**
 * Delivery ETA = prep_minutes + travel time derived from distance.
 * Assumes ~2.5 min/km + 4 min rider dispatch buffer in metro traffic.
 */
export function calculateEtaMinutes(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): { distanceKm: number; etaMinutes: number } {
  const distanceKm = haversineKm(userLat, userLng, restLat, restLng);
  // Clamp unrealistically huge distances (e.g., if user asks for another city)
  const effectiveKm = Math.min(distanceKm, 25);
  const travelMinutes = Math.max(5, Math.round(effectiveKm * 2.5 + 4));
  return {
    distanceKm,
    etaMinutes: Math.round(prepMinutes + travelMinutes),
  };
}
