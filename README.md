# Fuera de guion · V8

**Versión mejorada: 12 minijuegos, Risk España y UNO clásico.**

Juego web en español para grupos de hasta 16 personas. Cada jugador entra como invitado y utiliza su propio navegador. El anfitrión crea una sala, comparte el código o la invitación y elige una partida individual, un torneo, un orden personalizado o una selección aleatoria.

## Arrancar en un PC

Necesitas **Node.js 22.13 o posterior**. Descomprime el ZIP, abre una terminal en la carpeta `fuera-de-guion` y ejecuta:

```bash
npm start
```

Abre [http://localhost:3000](http://localhost:3000). Los archivos y las dependencias de ejecución vienen en el paquete. Para probar con otra persona en la misma red wifi, abrid el juego desde la dirección IP privada del equipo que ejecuta el servidor, por ejemplo `http://192.168.1.40:3000`. La dirección es un ejemplo. En Windows, `ipconfig` muestra la dirección IPv4 del adaptador de red. Autoriza el tráfico local al puerto 3000 si el cortafuegos del equipo lo bloquea. Crea la sala desde esa misma dirección para que el enlace copiado funcione en el resto de dispositivos de la red.

Para probar varios perfiles en un único ordenador, utiliza perfiles de navegador distintos o una ventana normal y otra privada. Dos pestañas del mismo perfil comparten el invitado guardado y la segunda recupera su sesión.

## Partidas por Internet

El frontend y el servidor se sirven desde el mismo dominio. El juego admite conexiones de redes distintas cuando el servidor Node está desplegado en una dirección pública accesible. Puedes utilizar un VPS o cualquier plataforma con un servicio web Node persistente y soporte para respuestas HTTP en streaming.

### Servicio web Node

Usa `npm start` como comando de arranque, `/health` como comprobación de salud y monta un volumen persistente para el directorio de datos. Deja que la plataforma determine `PORT` cuando lo proporcione. Habilita HTTPS y streaming de larga duración. El juego envía un pulso cada tres segundos para conservar la conexión. Un proxy puede cerrarla al alcanzar su límite y el cliente se reconecta automáticamente.

| Variable | Valor por defecto | Uso |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Dirección de escucha |
| `PORT` | `3000` | Puerto HTTP |
| `DATA_FILE` | `data/profiles.json` | Perfil, cosméticos y estadísticas |
| `MAX_ROOMS` | `100` | Salas simultáneas en la instancia |
| `MAX_PROFILES` | `10000` | Perfiles invitados almacenados |
| `GAME_DOMAIN` | Configurable en Compose | Dominio público del proxy TLS |

## Controles de sala

- Cambia la visibilidad, la contraseña, los tiempos, el plazo de reconexión y las reglas de cada juego desde **Configurar partida**.
- En **Personalizado** puedes repetir juegos y cambiar su orden. En **Aleatorio**, la plataforma mezcla la selección y omite los juegos que requieren más personas.
- El botón de preparado indica disponibilidad al anfitrión. El anfitrión puede iniciar cuando se cumpla el mínimo del juego.
- Para cambiar de dispositivo, abre **Tu perfil** y copia tu clave. Con el otro dispositivo, abre la invitación, cierra el cuadro de entrada y ve a **Tu perfil → Recuperar perfil en otro dispositivo**. La sesión anterior se cierra al conectar la nueva. La clave da acceso a tu perfil y se debe conservar en privado.
- Si alguien pierde conexión, conserva su papel durante el plazo configurado. Tras unos segundos de ausencia del anfitrión, el control pasa a otro jugador conectado. Una salida definitiva de un rol imprescindible puede interrumpir el juego.

## Minijuegos

| Juego | Mínimo | Mecánica |
| --- | ---: | --- |
| La media humana | 3 | Una pregunta, respuestas del 0 al 100 y puntos por acercarse a la media |
| El infiltrado del porcentaje | 4 | Una pregunta incompleta para el infiltrado, porcentajes, chat, votaciones y eliminación progresiva |
| El impostor clásico | 3 | Pistas, palabra secreta, uno o varios impostores y oportunidad final opcional |
| Dibujo a contrarreloj | 2 | Lienzo compartido, elección secreta entre tres palabras, pistas y aciertos por tiempo |
| ¿Qué prefieres? | 2 | De uno a tres dilemas propios por persona con votación secreta |
| ¿Quién es más probable que…? | 3 | Preguntas propias, votos y estadísticas del grupo |
| Dos verdades y una mentira | 3 | Tres afirmaciones propias, interrogatorio y votación |
| Conexión mental | 3 | Preguntas libres, coincidencias y variantes por parejas |
| El juicio absurdo | 4 | Caso aleatorio o personalizado, roles, testigos opcionales, jurado y veredicto |
| Bingo de palabras | 2 | Cartones de palabras, línea y bingo |
| Fronteras de Ámbar (Risk) | 2–6 | Mundo (42 territorios) o España (50 provincias) |
| UNO · Última carta | 2–10 | 108 cartas clásicas, gana quien se quede sin cartas |

Los minijuegos muestran puntos propios. En torneo, un juego competitivo aporta puntos por posición entre 0 y 100. Los empates comparten la media de las posiciones empatadas. Una partida social, interrumpida o sin puntos queda fuera del cálculo. El puntaje de La media humana aplica `redondear(1000 × (1 − distancia/100)³)`.

## Código y pruebas

- `server.js` gestiona HTTP, sala, sesiones, permisos, streaming y persistencia de perfiles.
- `engine.js` valida acciones, ejecuta las reglas y calcula qué datos puede recibir cada jugador.
- `content.js` contiene las palabras y casos de ejemplo.
- `public/` contiene la interfaz adaptable, el catálogo y el lienzo.
- `test/` abre un servidor aislado y usa clientes HTTP independientes. Ejecuta `npm test` para comprobar los nueve juegos, puntuación, reconexión, moderación, votaciones, roles secretos y sincronización de dibujo.

El servidor usa comandos HTTP y Server-Sent Events para recibir y difundir actualizaciones en tiempo real. Las salas activas viven en memoria y se cierran cuando se reinicia el proceso. Los perfiles y sus estadísticas se guardan en disco de manera periódica y en la salida normal del servidor. El filtro del infiltrado detecta copias y coincidencias evidentes en el chat. Las coincidencias de Conexión mental usan normalización, variantes locales y votación de similitudes dudosas. El juego funciona sin servicios de IA externos.

El proyecto incluye una ruta de despliegue para una sola instancia. Agrupar varias instancias requeriría mover las salas activas, la autenticación y la distribución de eventos a almacenamiento y mensajería compartidos.

## Versión alojada

`npm run build` genera el Worker en `dist/server/index.js`. Utiliza el binding `DB` y la migración de `drizzle/`. Reactiva un sitio existente conservando su manifiesto de alojamiento y su base de datos. El servidor alojado conserva los perfiles y resultados en D1 y admite varias instancias mediante escrituras condicionadas a la revisión de la sala. El cliente usa peticiones HTTP periódicas y recibe los cambios del lienzo desde la última revisión conocida. El paquete original para Node conserva el streaming de eventos.

## Cambios de V8

- Inicio compacto con catálogo por páginas; configuración dividida en Sala, Juegos y Reglas; marcador plegable y panel lateral móvil. Los formularios largos conservan desplazamiento como alternativa de accesibilidad en pantallas pequeñas.
- Risk: etiquetas y contadores se renderizan encima de todas las formas del mapa, con posiciones ajustadas y líneas guía. Los dados aparecen en una animación central con bajas y resultado. Se conservan las tiradas rápidas.
- Risk España: en **Configurar partida → Reglas → Fronteras de Ámbar → Mapa de campaña**, elige **españa**. Incluye las 50 provincias agrupadas en 17 comunidades autónomas, con bonificaciones de control. El dibujo de las provincias es esquemático (no una cartografía oficial), las rutas terrestres son modeladas y las rutas marítimas punteadas conectan las islas. Ceuta y Melilla no se incluyen porque no son provincias. Las bonificaciones se han elegido para el juego.
- Dibujo: permite escribir una palabra o frase propia en modo personalizada y aleatorias (también se ofrecen sugerencias en este último). El modo jugadores conserva la reserva de palabras aportadas.
- UNO: baraja clásica de 108 cartas, 7 iniciales por jugador, color, número y símbolos, salto, giro, +2, comodín y +4 impugnable; robo, descarte, canto de UNO y penalización; sin acumulación de +2/+4. La partida termina al vaciar la mano, con puntos según las cartas de los demás. No usa la variante de 112 cartas ni un torneo automático a 500 puntos. Las manos se validan en servidor y son privadas.
- Se conserva el backend original Node/SSE y el Worker/D1 para alojamiento. No hay un sitio público nuevo desplegado en este paquete.

### Comprobaciones

`npm test` ejecuta las pruebas originales y las nuevas de Risk España, UNO y sincronización en Worker. `npm run build` reconstruye `dist/server/index.js`; el paquete contiene una compilación generada. Para probar en un PC, ejecuta `npm start` y abre `http://localhost:3000`. Las pruebas de navegador visual no se pudieron completar en el entorno de edición, por lo que conviene probar en dispositivos reales.

### Publicar en Internet

Puedes desplegar el código en un servicio web Node persistente (por ejemplo Render) con `npm start` y comprobación de salud `/health`. El servidor escucha en `0.0.0.0` y utiliza `PORT`. Para conservar estadísticas entre reinicios monta almacenamiento persistente y establece `DATA_FILE` según tu proveedor; las salas activas del modo Node viven en memoria. Si utilizas la ruta Worker original, ejecuta `npm run build`, configura D1 con la migración `drizzle/0000_game.sql` y el binding `DB`. El archivo `.openai/hosting.json` conserva el identificador de alojamiento original, pero no concede acceso para publicarlo ni acredita un dominio público.

Referencia de reglas UNO clásicas: Mattel, instrucciones de 108 cartas, https://service.mattel.com/instruction_sheets/B0001-Eng.pdf .
