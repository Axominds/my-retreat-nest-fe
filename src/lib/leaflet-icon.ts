import L from "leaflet";

/**
 * Default Leaflet marker using self-hosted images from `public/leaflet/`.
 * Avoids the remote unpkg URLs (and the CSP/img-src exception they need).
 */
export const defaultMarkerIcon = L.icon({
  iconUrl: "/leaflet/marker-icon.png",
  iconRetinaUrl: "/leaflet/marker-icon-2x.png",
  shadowUrl: "/leaflet/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});
