import { useCallback, useEffect, useRef, useState } from "react";
import maplibregl from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { Layer, Map, Source } from "react-map-gl/maplibre";
import type { MapRef, MapSourceDataEvent } from "react-map-gl/maplibre";

import { SelectPanel, InfoPanel, HoverPanel } from "./components/panels";
import { useMapInteractions } from "./hooks";
import { useAtlasContext } from "./context";
import {
  COUNTRIES_BORDER_LAYER,
  COUNTRIES_FILL_LAYER,
  COUNTRIES_FILL_LAYER_ID,
  COUNTRIES_HIGHLIGHT_BORDER_LAYER,
  COUNTRIES_HOVER_LAYER,
  COUNTRIES_SOURCE_ID,
  COUNTRIES_SOURCE_LAYER,
  formatRegionName,
  syncCountryFeatureStates,
} from "./utils";

import 'maplibre-gl/dist/maplibre-gl.css';
import './App.css'

import type { HoverState } from "./types";

const pmtilesProtocol = new Protocol();
maplibregl.addProtocol('pmtiles', pmtilesProtocol.tile);


export default function App() {
  const mapRef = useRef<MapRef>(null);
  const [isSourceReady, setIsSourceReady] = useState(false);
  const styledIdsRef = useRef<Set<string>>(new Set());

  const { countryMetadata, reach, selectedCountries } = useAtlasContext();
  const {
    hoverInfo,
    setHoverInfo,
    handleMouseMove,
    handleMouseOut,
    handleClick,
    handleMapInteractionStart,
    handleMapInteractionEnd,
    closeHoverPanel
  } = useMapInteractions(mapRef);

  const handleSourceData = useCallback((event: MapSourceDataEvent) => {
    if (event.sourceId === COUNTRIES_SOURCE_ID) {
      setIsSourceReady(true);
    }
  }, []);

  useEffect(() => {
    if (!isSourceReady) {
      return;
    }
    const map = mapRef.current?.getMap();
    if (!map || !map.getSource(COUNTRIES_SOURCE_ID)) {
      return;
    }
    styledIdsRef.current = syncCountryFeatureStates(map, reach, selectedCountries, styledIdsRef.current);
  }, [reach, selectedCountries, isSourceReady]);

  const hoveredCountryID = hoverInfo.countryId;
  const hoveredCountry = hoveredCountryID ? countryMetadata[hoveredCountryID] : undefined;
  const hoveredReach = hoveredCountryID ? reach?.breakdown[hoveredCountryID]?.score : undefined;
  const hoveredCommunicablePopulation = hoveredCountryID
    ? reach?.breakdown[hoveredCountryID]?.reachable
    : undefined;

  return (
    <div className="appContainer">
      <div className="mapContainer">
        <Map
          ref={mapRef}
          mapStyle={`${import.meta.env.BASE_URL}basemap-data.style.json`}
          initialViewState={{
            longitude: 15,
            latitude: 22,
            zoom: 1.65,
            pitch: 0
          }}
          interactiveLayerIds={[COUNTRIES_FILL_LAYER_ID]}
          onSourceData={handleSourceData}
          onMouseMove={handleMouseMove}
          onMouseOut={handleMouseOut}
          onClick={handleClick}
          onMoveStart={handleMapInteractionStart}
          onMoveEnd={handleMapInteractionEnd}
          bearing={0}
          maxPitch={0}
          attributionControl={{
            compact: false
          }}
        >
          <Source
            id={COUNTRIES_SOURCE_ID}
            type="vector"
            url={`pmtiles://${window.location.origin}${import.meta.env.BASE_URL}static/geo/world.pmtiles`}
            promoteId={{ [COUNTRIES_SOURCE_LAYER]: 'iso3' }}
          >
            <Layer {...COUNTRIES_FILL_LAYER} beforeId="water_inland" />
            <Layer {...COUNTRIES_HOVER_LAYER} beforeId="water_inland" />
            <Layer {...COUNTRIES_BORDER_LAYER} beforeId="place_continent" />
            <Layer {...COUNTRIES_HIGHLIGHT_BORDER_LAYER} beforeId="place_continent" />
          </Source>
        </Map>
      </div>
      <div className="uiOverlay">
        <SelectPanel onMouseEnter={closeHoverPanel} />
        <InfoPanel onMouseEnter={closeHoverPanel} />
        {reach !== null && (
          <div className="choroplethLegend" aria-label="Communicability reach legend">
            <span>Reach</span>
            <div className="legendBar" />
            <div className="legendScale">
              <span>0%</span>
              <span>50%</span>
              <span>100%</span>
            </div>
          </div>
        )}
        <HoverPanel 
          isVisible={hoverInfo.isVisible}
          x={hoverInfo.x}
          y={hoverInfo.y}
          countryName={hoveredCountry?.name ?? (hoveredCountryID ?? 'Unknown Country')}
          population={hoveredCountry?.population ?? 0}
          communicablePopulation={hoveredCommunicablePopulation}
          continent={formatRegionName(hoveredCountry?.region)}
          flag={hoveredCountry?.flag}
          communicabilityIndex={hoveredReach}
          onClose={closeHoverPanel}
          onMouseEnter={() => setHoverInfo((prev: HoverState) => ({ ...prev, isLocked: true }))}
          onMouseLeave={closeHoverPanel}
        />
      </div>
    </div>
  )
}
