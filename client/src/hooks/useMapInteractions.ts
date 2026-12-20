import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { useAtlasContext } from '../context';
import { COUNTRIES_SOURCE_ID, COUNTRIES_SOURCE_LAYER } from '../utils';

import type { MapLayerMouseEvent, MapRef } from 'react-map-gl/maplibre';
import type { CountryFeatureProperties, HoverState } from '../types';


function getCountryProps(event: MapLayerMouseEvent): CountryFeatureProperties | undefined {
	return event.features?.[0]?.properties as CountryFeatureProperties | undefined;
}

export default function useMapInteractions(mapRef: RefObject<MapRef | null>) {
	const {
		selectedCountries,
		addCountry,
		removeCountry,
		setFocusedCountryId,
	} = useAtlasContext();

	const [hoverInfo, setHoverInfo] = useState<HoverState>({
		isVisible: false,
		x: 0,
		y: 0,
		countryId: null,
		isLocked: false,
	});

	const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const hoveredCountryRef = useRef<string | null>(null);
	const isMovingRef = useRef<boolean>(false);

	const clearHoverTimer = useCallback(() => {
		if (hoverTimerRef.current) {
			clearTimeout(hoverTimerRef.current);
			hoverTimerRef.current = null;
		}
	}, []);

	useEffect(() => clearHoverTimer, [clearHoverTimer]);

	const setHoverFeatureState = useCallback((nextId: string | null) => {
		const prevId = hoveredCountryRef.current;
		if (prevId === nextId) {
			return;
		}
		const map = mapRef.current?.getMap();
		if (map?.getSource(COUNTRIES_SOURCE_ID)) {
			if (prevId) {
				map.setFeatureState({ source: COUNTRIES_SOURCE_ID, sourceLayer: COUNTRIES_SOURCE_LAYER, id: prevId }, { hover: false });
			}
			if (nextId) {
				map.setFeatureState({ source: COUNTRIES_SOURCE_ID, sourceLayer: COUNTRIES_SOURCE_LAYER, id: nextId }, { hover: true });
			}
			map.getCanvas().style.cursor = nextId ? 'pointer' : '';
		}
		hoveredCountryRef.current = nextId;
	}, [mapRef]);

	const closeHoverPanel = useCallback(() => {
		setHoverFeatureState(null);
		clearHoverTimer();
		setHoverInfo((prev) => ({ ...prev, isVisible: false, isLocked: false, countryId: null }));
	}, [setHoverFeatureState, clearHoverTimer]);

	const handleMouseOut = useCallback(() => {
		setHoverFeatureState(null);
		clearHoverTimer();
		setHoverInfo((prev) => (prev.isLocked ? prev : { ...prev, isVisible: false, countryId: null }));
	}, [setHoverFeatureState, clearHoverTimer]);

	const handleMouseMove = useCallback((event: MapLayerMouseEvent) => {
		if (isMovingRef.current) {
			return;
		}

		const props = getCountryProps(event);
		const countryId = typeof props?.iso3 === 'string' ? props.iso3 : null;
		if (!countryId) {
			handleMouseOut();
			return;
		}

		if (countryId !== hoveredCountryRef.current) {
			setHoverFeatureState(countryId);
			clearHoverTimer();
			hoverTimerRef.current = setTimeout(() => {
				setHoverInfo((state) => ({ ...state, isVisible: true, isLocked: true }));
			}, 1500);
		}

		const { x, y } = event.point;
		setHoverInfo((prev) => (prev.isLocked ? prev : { ...prev, x, y, countryId, isVisible: false }));
	}, [handleMouseOut, setHoverFeatureState, clearHoverTimer]);

	const handleMapInteractionStart = useCallback(() => {
		isMovingRef.current = true;
		closeHoverPanel();
	}, [closeHoverPanel]);

	const handleMapInteractionEnd = useCallback(() => {
		isMovingRef.current = false;
	}, []);

	const handleClick = useCallback((event: MapLayerMouseEvent) => {
		const props = getCountryProps(event);
		const countryId = typeof props?.iso3 === 'string' ? props.iso3 : null;

		closeHoverPanel();
		if (!countryId) {
			return;
		}

		setFocusedCountryId(countryId);
		if (selectedCountries.includes(countryId)) {
			removeCountry(countryId);
			return;
		}

		const hadNoCountriesSelected = selectedCountries.length === 0;
		addCountry(countryId);

		if (
			hadNoCountriesSelected && mapRef.current &&
			Number.isFinite(props?.minLng) && Number.isFinite(props?.minLat) &&
			Number.isFinite(props?.maxLng) && Number.isFinite(props?.maxLat)
		) {
			mapRef.current.fitBounds(
				[[props!.minLng!, props!.minLat!], [props!.maxLng!, props!.maxLat!]],
				{ padding: 60, duration: 1200 },
			);
		}
	}, [selectedCountries, addCountry, removeCountry, setFocusedCountryId, mapRef, closeHoverPanel]);

	return {
		hoverInfo,
		setHoverInfo,
		handleMouseMove,
		handleMouseOut,
		handleClick,
		handleMapInteractionStart,
		handleMapInteractionEnd,
		closeHoverPanel,
	};
}
