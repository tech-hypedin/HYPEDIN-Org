// Reads the phone's location once. Resolves with { lat, lng, accuracy } or rejects with a message a person can act on.
export interface Position {
  lat: number;
  lng: number;
  accuracy: number; // metres
}

export const getPosition = (timeoutMs = 15_000): Promise<Position> =>
  new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      reject(new Error("This browser can't share your location. Try Chrome or Safari."));
      return;
    }
    // Browsers only give location to https:// pages (and localhost)
    if (!window.isSecureContext) {
      reject(new Error("Location needs a secure (https) connection. Ask the HYPEDIN team for the correct link."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error("Location is blocked. Allow location for this site in your browser settings, then try again."));
        } else if (err.code === err.TIMEOUT) {
          reject(new Error("Couldn't get your location in time. Step outside or near a window and try again."));
        } else {
          reject(new Error("Couldn't get your location. Check that location (GPS) is on, then try again."));
        }
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 }
    );
  });

// Best effort: a location for tagging a photo, or null (never blocks an upload)
export const tryGetPosition = async (timeoutMs = 6_000): Promise<Position | null> => {
  try {
    return await getPosition(timeoutMs);
  } catch {
    return null;
  }
};
