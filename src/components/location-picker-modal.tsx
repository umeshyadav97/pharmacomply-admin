'use client';

import {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Loader2, MapPin, Minus, Plus, Search } from 'lucide-react';
import { Btn, Input, Modal } from '@/components/ui';

const TILE_SIZE = 256;
// Initial viewport center ONLY (never saved unless the user confirms a pinned location).
const DEFAULT_CENTER = { lat: 26.8467, lng: 80.9462 }; // Lucknow, Uttar Pradesh

function latLngToWorld(lat: number, lng: number, zoom: number) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldToLatLng(x: number, y: number, zoom: number) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return {
    lat: Math.max(-85.0511, Math.min(85.0511, lat)),
    lng: ((lng + 540) % 360) - 180,
  };
}

interface SearchResult {
  id: string;
  displayName: string;
  lat: number;
  lng: number;
}

export interface ConfirmedLocation {
  lat: string;
  lng: string;
  address: string | null;
}

export function LocationPickerModal({
  open,
  onClose,
  initialLat,
  initialLng,
  initialAddress,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  initialLat?: string;
  initialLng?: string;
  initialAddress?: string;
  onConfirm: (location: ConfirmedLocation) => void;
}) {
  const parsedLat = initialLat ? Number(initialLat) : NaN;
  const parsedLng = initialLng ? Number(initialLng) : NaN;
  const hasInitialPin =
    !Number.isNaN(parsedLat) && !Number.isNaN(parsedLng) && initialLat !== '' && initialLng !== '';

  const [zoom, setZoom] = useState(hasInitialPin ? 16 : 12);
  const [center, setCenter] = useState(
    hasInitialPin ? { lat: parsedLat, lng: parsedLng } : DEFAULT_CENTER,
  );
  const [pin, setPin] = useState(
    hasInitialPin ? { lat: parsedLat, lng: parsedLng } : DEFAULT_CENTER,
  );
  const [selectedAddress, setSelectedAddress] = useState<string | null>(initialAddress || null);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [lookingUpAddress, setLookingUpAddress] = useState(false);

  const mapRef = useRef<HTMLDivElement>(null);
  const [mapSize, setMapSize] = useState({ width: 640, height: 360 });
  const dragState = useRef<{
    mode: 'map' | 'pin';
    startX: number;
    startY: number;
    startWorldX: number;
    startWorldY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    const valid =
      initialLat &&
      initialLng &&
      !Number.isNaN(Number(initialLat)) &&
      !Number.isNaN(Number(initialLng));
    const nextPoint = valid
      ? { lat: Number(initialLat), lng: Number(initialLng) }
      : DEFAULT_CENTER;
    setCenter(nextPoint);
    setPin(nextPoint);
    setZoom(valid ? 16 : 12);
    setSelectedAddress(initialAddress || null);
    setResults([]);
    setSearchError(null);
  }, [open, initialLat, initialLng, initialAddress]);

  useEffect(() => {
    if (!open || !mapRef.current) return;
    const updateSize = () => {
      if (!mapRef.current) return;
      const rect = mapRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMapSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [open]);

  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    setLookingUpAddress(true);
    try {
      const res = await fetch(
        `/api/geocode?lat=${encodeURIComponent(lat.toFixed(6))}&lng=${encodeURIComponent(
          lng.toFixed(6),
        )}`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as { address?: string | null };
      if (data.address) setSelectedAddress(data.address);
    } catch {
      // Non-fatal: coordinates remain accurate even if reverse lookup is unavailable.
    } finally {
      setLookingUpAddress(false);
    }
  }, []);

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setSearchError('Enter at least 3 characters (e.g. area, street, or landmark).');
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`);
      const data = (await res.json()) as { results?: SearchResult[]; error?: string };
      if (!res.ok) {
        setSearchError(data.error || 'Unable to search locations.');
        setResults([]);
        return;
      }
      const list = data.results ?? [];
      setResults(list);
      if (list.length === 0) {
        setSearchError('No matching locations found. Try a broader locality or drag the pin.');
      }
    } catch {
      setSearchError('Search service unreachable. Drag or click the map to place the pin.');
    } finally {
      setSearching(false);
    }
  };

  const selectResult = (item: SearchResult) => {
    const next = { lat: item.lat, lng: item.lng };
    setCenter(next);
    setPin(next);
    setZoom(17);
    setSelectedAddress(item.displayName);
    setResults([]);
  };

  const centerWorld = latLngToWorld(center.lat, center.lng, zoom);
  const topLeftX = centerWorld.x - mapSize.width / 2;
  const topLeftY = centerWorld.y - mapSize.height / 2;

  const pinWorld = latLngToWorld(pin.lat, pin.lng, zoom);
  const pinScreenX = pinWorld.x - topLeftX;
  const pinScreenY = pinWorld.y - topLeftY;

  const maxTileIndex = Math.pow(2, zoom) - 1;
  const minTileX = Math.floor(topLeftX / TILE_SIZE);
  const maxTileX = Math.floor((topLeftX + mapSize.width) / TILE_SIZE);
  const minTileY = Math.max(0, Math.floor(topLeftY / TILE_SIZE));
  const maxTileY = Math.min(maxTileIndex, Math.floor((topLeftY + mapSize.height) / TILE_SIZE));

  const tiles: Array<{ key: string; url: string; left: number; top: number }> = [];
  for (let tx = minTileX; tx <= maxTileX; tx += 1) {
    const wrappedX = ((tx % (maxTileIndex + 1)) + (maxTileIndex + 1)) % (maxTileIndex + 1);
    for (let ty = minTileY; ty <= maxTileY; ty += 1) {
      tiles.push({
        key: `${zoom}-${tx}-${ty}`,
        url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
        left: tx * TILE_SIZE - topLeftX,
        top: ty * TILE_SIZE - topLeftY,
      });
    }
  }

  const handleMapPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-map-control="true"]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragState.current = {
      mode: 'map',
      startX: e.clientX,
      startY: e.clientY,
      startWorldX: centerWorld.x,
      startWorldY: centerWorld.y,
      moved: false,
    };
  };

  const handlePinPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragState.current = {
      mode: 'pin',
      startX: e.clientX,
      startY: e.clientY,
      startWorldX: pinWorld.x,
      startWorldY: pinWorld.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragState.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;

    if (d.mode === 'map') {
      setCenter(worldToLatLng(d.startWorldX - dx, d.startWorldY - dy, zoom));
    } else {
      setPin(worldToLatLng(d.startWorldX + dx, d.startWorldY + dy, zoom));
    }
  };

  const handlePointerUp = () => {
    const d = dragState.current;
    dragState.current = null;
    if (d && d.mode === 'pin' && d.moved) {
      void reverseGeocode(pin.lat, pin.lng);
    }
  };

  const handleMapClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-map-control="true"]')) return;
    const rect = mapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const worldX = topLeftX + (e.clientX - rect.left);
    const worldY = topLeftY + (e.clientY - rect.top);
    const next = worldToLatLng(worldX, worldY, zoom);
    setPin(next);
    void reverseGeocode(next.lat, next.lng);
  };

  const handleConfirm = () => {
    onConfirm({
      lat: pin.lat.toFixed(6),
      lng: pin.lng.toFixed(6),
      address: selectedAddress,
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Select pharmacy location"
      subtitle="Search your address or nearby landmark, then click or drag the pin to your exact entrance."
      maxWidth="max-w-3xl"
      footer={
        <>
          <Btn secondary onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={handleConfirm}>
            <MapPin size={15} /> Confirm Location
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        <div className="relative">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search
                size={15}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSearch();
                  }
                }}
                placeholder="Search pharmacy address, area, or nearby landmark..."
                className="pl-10"
              />
            </div>
            <Btn secondary loading={searching} onClick={handleSearch}>
              Search
            </Btn>
          </div>
          {searchError && <p className="mt-1.5 text-xs text-amber-700">{searchError}</p>}
          {results.length > 0 && (
            <ul className="mt-2 max-h-44 overflow-y-auto rounded-xl border border-[#dce6e1] bg-white shadow-lg">
              {results.map((item) => (
                <li key={item.id} className="border-b border-[#eef3f1] last:border-0">
                  <button
                    type="button"
                    onClick={() => selectResult(item)}
                    className="flex w-full items-start gap-2 px-3.5 py-2.5 text-left text-xs text-[#18332d] hover:bg-brand-50"
                  >
                    <MapPin size={14} className="mt-0.5 shrink-0 text-brand-600" />
                    <span>{item.displayName}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Interactive OpenStreetMap Tile Viewport */}
        <div
          ref={mapRef}
          onPointerDown={handleMapPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onClick={handleMapClick}
          className="relative h-[340px] w-full cursor-grab select-none overflow-hidden rounded-2xl border border-[#d5e0db] bg-[#e9f1ee] active:cursor-grabbing"
          role="application"
          aria-label="OpenStreetMap location picker"
        >
          {tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              draggable={false}
              style={{
                position: 'absolute',
                left: t.left,
                top: t.top,
                width: TILE_SIZE,
                height: TILE_SIZE,
                pointerEvents: 'none',
              }}
            />
          ))}

          {/* Draggable Marker */}
          <div
            data-map-control="true"
            onPointerDown={handlePinPointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            style={{
              left: pinScreenX,
              top: pinScreenY,
              transform: 'translate(-50%, -100%)',
            }}
            className="absolute z-10 cursor-move touch-none"
            title="Drag to adjust exact location"
          >
            <div className="flex flex-col items-center">
              <div className="grid h-9 w-9 place-items-center rounded-full border-2 border-white bg-brand-600 text-white shadow-lg">
                <MapPin size={19} />
              </div>
              <div className="h-2.5 w-0.5 bg-brand-700" />
              <div className="h-1.5 w-2.5 rounded-full bg-black/25" />
            </div>
          </div>

          {/* Zoom Controls */}
          <div
            data-map-control="true"
            className="absolute right-3 top-3 z-20 flex flex-col overflow-hidden rounded-xl border border-[#d5e0db] bg-white shadow"
          >
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => Math.min(18, z + 1))}
              className="grid h-8 w-8 place-items-center border-b border-[#e7eeeb] text-[#123b33] hover:bg-brand-50"
            >
              <Plus size={15} />
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(4, z - 1))}
              className="grid h-8 w-8 place-items-center text-[#123b33] hover:bg-brand-50"
            >
              <Minus size={15} />
            </button>
          </div>

          <div
            data-map-control="true"
            className="absolute bottom-2 right-2 z-20 rounded bg-white/90 px-2 py-0.5 text-[10px] text-slate-600"
          >
            © OpenStreetMap contributors
          </div>
        </div>

        {/* Selected Location Summary */}
        <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[#e4ece8] bg-[#f7faf8] p-3.5 text-xs">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-semibold text-[#123b33]">
              <MapPin size={13} className="text-brand-600" />
              Selected location
              {lookingUpAddress && <Loader2 size={12} className="animate-spin text-slate-400" />}
            </div>
            <p className="mt-1 text-slate-600">
              {selectedAddress || 'Pinned on map (drag marker or search to confirm street address).'}
            </p>
          </div>
          <span className="shrink-0 rounded-lg bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-slate-500 ring-1 ring-[#dce6e1]">
            {pin.lat.toFixed(6)}, {pin.lng.toFixed(6)}
          </span>
        </div>
      </div>
    </Modal>
  );
}
