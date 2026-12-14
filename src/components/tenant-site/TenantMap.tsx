"use client";

import { useState } from "react";
import { MapContainer, TileLayer, Marker } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { defaultMarkerIcon } from "@/lib/leaflet-icon";

export function TenantMap({
  latitude,
  longitude,
}: {
  latitude: number;
  longitude: number;
}) {
  const [position] = useState<[number, number]>([latitude, longitude]);
  return (
    <MapContainer
      center={position}
      zoom={14}
      scrollWheelZoom={false}
      className="relative z-0 h-80 w-full lg:h-full lg:min-h-[420px]"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Marker position={position} icon={defaultMarkerIcon} />
    </MapContainer>
  );
}
