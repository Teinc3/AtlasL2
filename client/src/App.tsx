import { useMemo, useRef } from "react";
import { Map, useControl, MapRef } from "react-map-gl/maplibre";
import { GeoJsonLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';

import { SelectPanel, InfoPanel, HoverPanel } from "./components/panels";
import { useMapInteractions } from "./hooks";
import { useAtlasContext } from "./context";
import { formatRegionName, getCommunicabilityColor, getElevation } from "./utils";

import 'maplibre-gl/dist/maplibre-gl.css';
import './App.css'

import type { MapboxOverlayProps } from "@deck.gl/mapbox";
import type { CountryFeatureProperties, HoverState } from "./types";


function DeckGLOverlay(props: MapboxOverlayProps) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay(props));
  overlay.setProps(props);
  return null;
}


export default function App() {
  const mapRef = useRef<MapRef>(null);
  const { countryMetadata, reach, selectedCountries } = useAtlasContext();
  const {
    hoverInfo,
    setHoverInfo,
    handleHover,
    handleClick,
    handleMapInteractionStart,
    handleMapInteractionEnd,
    closeHoverPanel
  } = useMapInteractions(mapRef);

  const layers = useMemo(() => [new GeoJsonLayer<CountryFeatureProperties>({
    id: 'country-fill-layer',
    data: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson',
    filled: true,
    stroked: false,
    extruded: true,
    wireframe: false,
    getFillColor: feature => getCommunicabilityColor(feature, reach, selectedCountries),
    getElevation: feature => getElevation(feature, countryMetadata, reach, selectedCountries),
    updateTriggers: {
      getFillColor: [reach, selectedCountries],
      getElevation: [reach, countryMetadata, selectedCountries],
    },
    autoHighlight: true,
    highlightColor: [168, 85, 247, 50],
    pickable: true,
    onHover: handleHover,
    onClick: handleClick
  })], [countryMetadata, reach, selectedCountries, handleHover, handleClick]);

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
          onMoveStart={handleMapInteractionStart}
          onMoveEnd={handleMapInteractionEnd}
          onZoomStart={handleMapInteractionStart}
          onZoomEnd={handleMapInteractionEnd}
          onPitchStart={handleMapInteractionStart}
          onPitchEnd={handleMapInteractionEnd}
          bearing={0}
          maxPitch={30}
          attributionControl={{
            compact: false
          }}
        >
          <DeckGLOverlay layers={layers} />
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
