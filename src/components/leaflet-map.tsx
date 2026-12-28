'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface MapCoordinate {
  lat: number;
  lng: number;
}

// Neutral Uttar Pradesh / North India viewport used ONLY when no pin exists yet.
// Never placed as a saved marker unless the user explicitly clicks or selects a location.
const INITIAL_OVERVIEW_CENTER: MapCoordinate = { lat: 26.2, lng: 81.9 };
const INITIAL_OVERVIEW_ZOOM = 6;

function createPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'pc-leaflet-pin',
    html: `<div style="position:absolute;left:0;top:0;width:max-content;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:auto;">
      <div style="width:34px;height:34px;border-radius:9999px;background:#0f766e;border:2.5px solid #ffffff;box-shadow:0 4px 12px rgba(15,23,42,0.28);display:flex;align-items:center;justify-content:center;">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path>
          <circle cx="12" cy="10" r="3"></circle>
        </svg>
      </div>
      <div style="width:2.5px;height:9px;background:#0f5c55;"></div>
      <div style="width:10px;height:5px;border-radius:9999px;background:rgba(15,23,42,0.25);margin-top:-1px;"></div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function LeafletLocationMap({
  pin,
  viewZoom,
  focusVersion,
  onSelectPoint,
}: {
  pin: MapCoordinate | null;
  viewZoom: number;
  focusVersion: number;
  onSelectPoint: (coord: MapCoordinate) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onSelectRef = useRef(onSelectPoint);
  onSelectRef.current = onSelectPoint;

  // Initialize Leaflet map instance once on mount.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter = pin ?? INITIAL_OVERVIEW_CENTER;
    const initialZoom = pin ? viewZoom : INITIAL_OVERVIEW_ZOOM;

    const map = L.map(el, {
      center: [initialCenter.lat, initialCenter.lng],
      zoom: initialZoom,
      minZoom: 4,
      maxZoom: 19,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    map.on('click', (event: L.LeafletMouseEvent) => {
      onSelectRef.current({
        lat: event.latlng.lat,
        lng: event.latlng.lng,
      });
    });

    mapRef.current = map;

    // Ensure tiles fill the modal container cleanly after modal open animation settles.
    const rafId = requestAnimationFrame(() => map.invalidateSize());
    const timerId = window.setTimeout(() => map.invalidateSize(), 220);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // Intentionally initialize once per mount; subsequent updates handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep marker synced with `pin` state (create, move, or remove).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!pin) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }

    if (!markerRef.current) {
      const marker = L.marker([pin.lat, pin.lng], {
        draggable: true,
        autoPan: true,
        icon: createPinIcon(),
      }).addTo(map);

      marker.on('dragend', () => {
        const next = marker.getLatLng();
        onSelectRef.current({ lat: next.lat, lng: next.lng });
      });

      markerRef.current = marker;
    } else {
      const current = markerRef.current.getLatLng();
      if (Math.abs(current.lat - pin.lat) > 1e-7 || Math.abs(current.lng - pin.lng) > 1e-7) {
        markerRef.current.setLatLng([pin.lat, pin.lng]);
      }
    }
  }, [pin]);

  // Smoothly recenter map ONLY when a search result is chosen or modal resets with initial coords.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pin) return;
    map.setView([pin.lat, pin.lng], viewZoom, { animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusVersion]);

  return (
    <div
      ref={containerRef}
      className="relative z-0 h-[340px] w-full overflow-hidden rounded-2xl border border-[#d5e0db] bg-[#e9f1ee] sm:h-[380px]"
      aria-label="OpenStreetMap interactive pharmacy location picker"
    />
  );
}
