# Rocketball (3 vs 3)

Videojuego web 3D estilo *Rocket League* (PWA instalable en horizontal) pensado para móvil y tablet, y también jugable en PC o con mando Bluetooth (`Gamepad API`).

## Características (v1)

- Partido clásico **3 contra 3** (Equipo Azul: Lucas + 2 aliados IA vs. Equipo Naranja: 3 rivales IA).
- Reloj de **5 minutos (`05:00`)**, cuenta atrás `3, 2, 1, ¡YA!`, explosión física en cada gol, regla de **`00:00`** (el partido sigue mientras el balón siga en el aire) y **Prórroga con Gol de Oro**.
- Estadio 3D nocturno con vallas translúcidas neón, chaflanes anti-atasco a `45°`, anillo de sombra bajo el balón y **18 placas de turbo** (`6` grandes + `12` pequeñas).
- Coches arcade imposibles de volcar, con salto, *flip* aéreo de remate, estela de turbo y **Cámara de Balón (`Ball Cam`)** alternable.
- IA táctica con roles dinámicos (`STRIKER`, `SUPPORT`, `GOALIE`) y maniobra anti-atasco.
- Efectos de sonido sintetizados con `Web Audio API` (cero archivos externos pesados).

## Controles

- **Móvil / Tablet (en horizontal):** Joystick virtual izquierdo + botones `TURBO` y `SALTO` derechos + `🎥` (cambiar cámara) y `⏸` (pausa).
- **Mando Bluetooth (PlayStation / Xbox):** Stick izquierdo dirección, `R2` acelerar, `L2` marcha atrás, `Cruz/A` salto y *flip*, `Círculo/B` o `R1` turbo, `Triángulo/Y` cámara, `Options` pausa.
- **Teclado:** `WASD` / Flechas, `Espacio` salto y *flip*, `Shift` o `J` turbo, `C` cámara, `Escape` / `P` pausa.

## Despliegue en GitHub Pages

El proyecto se publica automáticamente en `https://zitor83.github.io/Rocketball/` mediante el workflow [deploy.yml](.github/workflows/deploy.yml) en cada `push` a `main` (ejecuta tests, compila `dist/` y despliega en GitHub Pages).

## Cómo ejecutarlo en local y probarlo en el móvil/tablet

```bash
npm install
npm run dev -- --host
```

Abre la URL de red local (por ejemplo `http://192.168.1.X:5173`) desde el móvil o la tablet conectados a la misma Wi-Fi. En Chrome/Safari puedes pulsar **«Añadir a pantalla de inicio»** para instalarlo como app a pantalla completa.

## Pruebas y compilación

```bash
npm test       # Ejecuta todas las pruebas unitarias e integración con Vitest
npm run build  # Verifica TypeScript (strict) y genera la PWA lista en dist/
```

## Créditos de assets 3D

- Modelo de coche deportivo (`public/models/sportscar.glb`): adaptado de *Ferrari 458 Italia* por **vicent091036** (licencia **CC BY 4.0**, incluido en los ejemplos oficiales de [Three.js](https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/ferrari.glb)). La copia incluida está diezmada para móvil con `npm run optimize:car` (ver `scripts/optimize-car.mjs`): de ~359.000 a ~35.000 triángulos y de 1,68 MB a ~0,38 MB, conservando nombres de piezas/materiales y el crédito original. Ejecutar el script una sola vez sobre el modelo original, no sobre el ya optimizado.
