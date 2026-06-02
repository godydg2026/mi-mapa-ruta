// app.js

let map;
let draw;
let routeLayerId = 'route-path';
let markers = [];

// Initialize Map
function initMap() {
    map = new maplibregl.Map({
        container: 'map',
        style: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
        center: [-3.70379, 40.41678], // Madrid
        zoom: 6
    });

    // Add navigation controls
    map.addControl(new maplibregl.NavigationControl(), 'bottom-right');

    // Initialize Drawing tool
    draw = new MapboxDraw({
        displayControlsDefault: false,
        controls: {
            polygon: true,
            trash: true
        }
    });
    map.addControl(draw, 'top-right');

    // Load saved polygons
    map.on('load', () => {
        loadSavedZones();
        
        // Optional: Change style to something more "premium" looking like OSM Carto or similar
        // For now using the demo style, but in a real app we might use a custom tile server
    });

    // Save polygons when created/edited/deleted
    map.on('draw.create', saveZones);
    map.on('draw.update', saveZones);
    map.on('draw.delete', saveZones);
}

// Persistance
function saveZones() {
    const data = draw.getAll();
    localStorage.setItem('avoidance_zones', JSON.stringify(data));
}

function loadSavedZones() {
    const saved = localStorage.getItem('avoidance_zones');
    if (saved) {
        try {
            const data = JSON.parse(saved);
            draw.add(data);
        } catch (e) {
            console.error("Error loading saved zones", e);
        }
    }
    
    // Load ORS key if exists, otherwise use the provided one
    const key = localStorage.getItem('ors_api_key');
    if (key) {
        document.getElementById('ors-key').value = key;
    } else {
        const defaultKey = "eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6IjcyYzMzOWNiZTA1NDQzZWVhZDU1MTljM2Q0OTEyNTVlIiwiaCI6Im11cm11cjY0In0=";
        document.getElementById('ors-key').value = defaultKey;
        localStorage.setItem('ors_api_key', defaultKey);
    }
}

// Geocoding (Nominatim - Free/No Key required for low volume)
async function geocode(q) {
    if (!q) return null;
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=1`;
    try {
        const resp = await fetch(url);
        const data = await resp.json();
        if (data && data.length > 0) {
            return [parseFloat(data[0].lon), parseFloat(data[0].lat)];
        }
    } catch (e) {
        console.error("Geocoding error", e);
    }
    return null;
}

// Routing with ORS
async function calculateRoute() {
    const originText = document.getElementById('origin').value;
    const destText = document.getElementById('destination').value;
    const orsKey = document.getElementById('ors-key').value;

    if (!orsKey) {
        alert("Por favor, introduce tu API Key de OpenRouteService en la sección de configuración.");
        return;
    }

    // Save key
    localStorage.setItem('ors_api_key', orsKey);

    const btn = document.getElementById('btn-route');
    btn.textContent = "Calculando...";
    btn.disabled = true;

    try {
        let startCoords;
        if (originText === "Mi ubicación actual" && window.currentPos) {
            startCoords = window.currentPos;
        } else {
            startCoords = await geocode(originText);
        }
        
        const endCoords = await geocode(destText);

        if (!startCoords || !endCoords) {
            alert("No se pudo encontrar una de las ubicaciones. Prueba con más detalle (ej: Ciudad, País)");
            return;
        }

        // Prepare avoidance polygons
        const zones = draw.getAll();
        const avoid_polygons = {
            type: "MultiPolygon",
            coordinates: zones.features.map(f => {
                // ORS expects MultiPolygon or Polygon. 
                // Let's wrap each polygon in a MultiPolygon structure if needed, or send as is
                return [f.geometry.coordinates];
            })
        };

        // Call ORS API
        const url = "https://api.openrouteservice.org/v2/directions/driving-car/geojson";
        const body = {
            coordinates: [startCoords, endCoords],
            avoid_polygons: zones.features.length > 0 ? avoid_polygons : undefined,
            units: "km",
            language: "es"
        };

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': orsKey
            },
            body: JSON.stringify(body)
        });

        const data = await response.json();

        if (data.features && data.features.length > 0) {
            renderRoute(data.features[0]);
            updateMarkers(startCoords, endCoords);
        } else {
            alert("No se encontró una ruta. Puede que las zonas de evasión bloqueen todo acceso.");
        }

    } catch (e) {
        console.error("Routing error", e);
        alert("Error al calcular la ruta. Revisa tu conexión y tu API Key.");
    } finally {
        btn.textContent = "Calcular Ruta";
        btn.disabled = false;
    }
}

function renderRoute(feature) {
    // Remove old layer if exists
    if (map.getSource('route')) {
        map.removeLayer(routeLayerId);
        map.removeSource('route');
    }

    map.addSource('route', {
        type: 'geojson',
        data: feature
    });

    map.addLayer({
        id: routeLayerId,
        type: 'line',
        source: 'route',
        layout: {
            'line-join': 'round',
            'line-cap': 'round'
        },
        paint: {
            'line-color': '#6366f1',
            'line-width': 6,
            'line-opacity': 0.8
        }
    });

    // Fit bounds
    const coordinates = feature.geometry.coordinates;
    const bounds = coordinates.reduce((acc, coord) => {
        return acc.extend(coord);
    }, new maplibregl.LngLatBounds(coordinates[0], coordinates[0]));

    map.fitBounds(bounds, { padding: 50 });

    // Update info panel
    const props = feature.properties.summary;
    document.getElementById('dist-val').textContent = props.distance.toFixed(1) + " km";
    document.getElementById('time-val').textContent = Math.round(props.duration / 60) + " min";
    document.getElementById('route-info').classList.remove('hidden');
}

function updateMarkers(start, end) {
    markers.forEach(m => m.remove());
    markers = [];

    const m1 = new maplibregl.Marker({ color: '#6366f1' }).setLngLat(start).addTo(map);
    const m2 = new maplibregl.Marker({ color: '#ef4444' }).setLngLat(end).addTo(map);
    
    markers.push(m1, m2);
}

// Event Listeners
document.getElementById('btn-route').addEventListener('click', calculateRoute);

document.getElementById('btn-draw').addEventListener('click', () => {
    draw.changeMode('draw_polygon');
});

document.getElementById('btn-locate').addEventListener('click', () => {
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition((pos) => {
            const coords = [pos.coords.longitude, pos.coords.latitude];
            map.flyTo({ center: coords, zoom: 14 });
            
            // Set origin as current location name
            document.getElementById('origin').value = "Mi ubicación actual";
            // Store coordinates for routing directly to avoid geocoding "Mi ubicación"
            window.currentPos = coords;
        }, (err) => {
            alert("No se pudo obtener tu ubicación: " + err.message);
        });
    } else {
        alert("Tu navegador no soporta geolocalización.");
    }
});

document.getElementById('btn-clear-zones').addEventListener('click', () => {
    if (confirm("¿Seguro que quieres borrar todas las zonas prohibidas?")) {
        draw.deleteAll();
        saveZones();
    }
});

// Init
initMap();
