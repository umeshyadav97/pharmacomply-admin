'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Info, Loader2, MapPin, Search } from 'lucide-react';
import { Btn, Input, Modal } from '@/components/ui';
import type { MapCoordinate } from '@/components/leaflet-map';

const DynamicLeafletMap = dynamic(
  () => import('@/components/leaflet-map').then((mod) => mod.LeafletLocationMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[340px] w-full items-center justify-center rounded-2xl border border-[#d5e0db] bg-[#f4f8f6] text-xs text-slate-500 sm:h-[380px]">
        <Loader2 size={16} className="mr-2 animate-spin text-brand-600" />
        Loading interactive map...
      </div>
    ),
  },
);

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
  const [pin, setPin] = useState<MapCoordinate | null>(null);
  const [viewZoom, setViewZoom] = useState(16);
  const [focusVersion, setFocusVersion] = useState(0);
  const [selectedAddress, setSelectedAddress] = useState<string | null>(initialAddress || null);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [broaderNotice, setBroaderNotice] = useState<string | null>(null);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [lookingUpAddress, setLookingUpAddress] = useState(false);

  const searchAbortRef = useRef<AbortController | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      searchAbortRef.current?.abort();
      reverseAbortRef.current?.abort();
      return;
    }

    const parsedLat = initialLat ? Number(initialLat) : NaN;
    const parsedLng = initialLng ? Number(initialLng) : NaN;
    const hasInitialPin =
      Boolean(initialLat?.trim()) &&
      Boolean(initialLng?.trim()) &&
      Number.isFinite(parsedLat) &&
      Number.isFinite(parsedLng);

    if (hasInitialPin) {
      setPin({ lat: parsedLat, lng: parsedLng });
      setViewZoom(16);
      setFocusVersion((v) => v + 1);
    } else {
      // Never pre-place an arbitrary Lucknow pin when no pharmacy location exists yet.
      setPin(null);
      setViewZoom(6);
    }

    setSelectedAddress(initialAddress || null);
    setResults([]);
    setSearchError(null);
    setBroaderNotice(null);
  }, [open, initialLat, initialLng, initialAddress]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      reverseAbortRef.current?.abort();
    };
  }, []);

  const reverseGeocode = useCallback(async (lat: number, lng: number) => {
    reverseAbortRef.current?.abort();
    const controller = new AbortController();
    reverseAbortRef.current = controller;

    setLookingUpAddress(true);
    try {
      const res = await fetch(
        `/api/geocode?lat=${encodeURIComponent(lat.toFixed(6))}&lng=${encodeURIComponent(
          lng.toFixed(6),
        )}`,
        { signal: controller.signal },
      );
      if (!res.ok) return;
      const data = (await res.json()) as { address?: string | null };
      if (data.address) {
        setSelectedAddress(data.address);
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      // Non-fatal: exact coordinates remain accurate even if reverse lookup fails.
    } finally {
      if (reverseAbortRef.current === controller) {
        setLookingUpAddress(false);
      }
    }
  }, []);

  const handleMapSelectPoint = useCallback(
    (coord: MapCoordinate) => {
      setPin(coord);
      setBroaderNotice(null);
      void reverseGeocode(coord.lat, coord.lng);
    },
    [reverseGeocode],
  );

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setSearchError('Enter at least 3 characters (e.g. Bhadohi, Varanasi, or a landmark).');
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    setSearchError(null);
    setBroaderNotice(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        results?: SearchResult[];
        isBroaderMatch?: boolean;
        matchedQuery?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setSearchError(
          data.error || 'Unable to search locations right now. Try clicking the map directly.',
        );
        setResults([]);
        return;
      }

      const list = data.results ?? [];
      setResults(list);
      if (list.length === 0) {
        setSearchError(
          `No matching locations found for "${trimmed}". Try a nearby town/district or click directly on the map to place the pin.`,
        );
      } else if (data.isBroaderMatch && data.matchedQuery) {
        setBroaderNotice(
          `Exact locality "${trimmed}" was not found in OpenStreetMap. Showing broader area results for "${data.matchedQuery}" — select one to jump nearby, then drag or click the pin to your exact shop.`,
        );
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setSearchError('Search service unreachable. Click directly on the map to place the pin.');
      setResults([]);
    } finally {
      if (searchAbortRef.current === controller) {
        setSearching(false);
      }
    }
  };

  const selectResult = (item: SearchResult) => {
    setPin({ lat: item.lat, lng: item.lng });
    setViewZoom(broaderNotice ? 13 : 16);
    setFocusVersion((v) => v + 1);
    setSelectedAddress(item.displayName);
    setResults([]);
  };

  const handleConfirm = () => {
    if (!pin) return;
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
      subtitle="Search your town, area, or landmark, then click the map or drag the marker to your exact entrance."
      maxWidth="max-w-3xl"
      footer={
        <>
          <Btn secondary onClick={onClose}>
            Cancel
          </Btn>
          <Btn disabled={!pin} onClick={handleConfirm}>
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
                placeholder="Search e.g. Bhadohi, Varanasi, or Prayagraj, Uttar Pradesh..."
                className="pl-10"
              />
            </div>
            <Btn secondary loading={searching} onClick={handleSearch}>
              Search
            </Btn>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Press Enter or click Search to query OpenStreetMap (no auto-requests while typing).
          </p>

          {searchError && (
            <p className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {searchError}
            </p>
          )}
          {broaderNotice && (
            <div className="mt-1.5 flex items-start gap-2 rounded-lg border border-brand-100 bg-brand-50/70 px-3 py-2 text-xs text-[#123b33]">
              <Info size={14} className="mt-0.5 shrink-0 text-brand-600" />
              <span>{broaderNotice}</span>
            </div>
          )}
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

        {/* Interactive Leaflet + OpenStreetMap Map */}
        {open && (
          <DynamicLeafletMap
            pin={pin}
            viewZoom={viewZoom}
            focusVersion={focusVersion}
            onSelectPoint={handleMapSelectPoint}
          />
        )}

        {/* Selected Location Summary */}
        <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[#e4ece8] bg-[#f7faf8] p-3.5 text-xs">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-semibold text-[#123b33]">
              <MapPin size={13} className="text-brand-600" />
              Selected location
              {lookingUpAddress && <Loader2 size={12} className="animate-spin text-slate-400" />}
            </div>
            <p className="mt-1 text-slate-600">
              {pin
                ? selectedAddress ||
                  'Pinned on map (drag marker to fine-tune or search a nearby landmark).'
                : 'No pin placed yet. Search your address above or click directly on the map.'}
            </p>
          </div>
          <span className="shrink-0 rounded-lg bg-white px-2.5 py-1 font-mono text-[11px] font-medium text-slate-500 ring-1 ring-[#dce6e1]">
            {pin ? `${pin.lat.toFixed(6)}, ${pin.lng.toFixed(6)}` : 'No coordinates'}
          </span>
        </div>
      </div>
    </Modal>
  );
}
