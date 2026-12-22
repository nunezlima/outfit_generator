# Armarios múltiples y viajes — diseño

Amplía Guardarropa de un inventario único a varios armarios físicos, con viajes, maletas virtuales y un planificador de outfits por día. Este documento es la referencia de diseño; complementa a [`DISENO.md`](DISENO.md) y al [modelo de amenazas](THREAT_MODEL.md).

## Principios

1. **Ampliar, no reemplazar.** Las tablas, pantallas y el generador existentes siguen funcionando igual. Con un solo armario, la app se ve y se comporta como antes.
2. **Mismas convenciones.** Cada tabla nueva tiene `user_id`, `created_at`, `updated_at` (lo pone el servidor), `deleted_at` (borrado lógico para sincronizar), RLS "solo el dueño", `unique (user_id, id)` y claves foráneas compuestas `(user_id, x_id)`. Las relaciones de muchos a muchos se guardan como arreglos de id en la fila (como `outfits.garment_ids`), según DISENO.md §2.
3. **Nada se borra ni se duplica.** Mover una prenda cambia un campo; una maleta solo guarda referencias.
4. **El servidor protege la integridad** aunque un cliente viejo (PWA en caché) o un script escriba sin conocer las columnas nuevas.
5. **Despliegue en dos pasos:** primero la migración (compatible con la app actual), después la app.

## Modelo de datos

### Armarios

```
closets
  id uuid PK, user_id, name text (1–60), location text null (≤80), sort_order int,
  created_at, updated_at, deleted_at, unique (user_id, id)

garments
  + closet_id uuid null  → FK (user_id, closet_id) → closets (user_id, id)

user_settings
  + default_closet_id uuid null → FK (user_id, default_closet_id) → closets (user_id, id)
```

- **Una ubicación por prenda:** `garments.closet_id` (un solo valor). Mover = cambiar ese valor.
- **`closet_id` es anulable a propósito.** Un `NOT NULL` haría fallar a los clientes viejos y a los envíos mixtos (PostgREST rellena con `NULL` las columnas que una fila del lote no trae). En su lugar, el **trigger** `garments_closet` (`BEFORE INSERT OR UPDATE`, en todas las prendas) garantiza el valor. Elige, en este orden:
  1. **El armario que llega**, si existe, es del usuario y no está eliminado.
  2. **Si no, el que ya tenía la prenda** (si sigue vivo). En un `UPDATE` es el valor anterior; en un `INSERT` busca la fila existente. Esa búsqueda es necesaria porque en `INSERT … ON CONFLICT DO UPDATE`, `EXCLUDED` ya trae lo que puso el trigger de inserción: sin ella, un reenvío sin `closet_id` movería la prenda al armario predeterminado.
  3. **Si tampoco hay**, el predeterminado del usuario o, si no hay, su primer armario (por `sort_order`, `created_at`, `id`).

  Así nunca falla por la clave foránea, y cubre estos casos:
  - la versión anterior de la app, un importador o un lote mixto: la prenda conserva su armario;
  - un armario eliminado en otro dispositivo, o que no llegó a subirse: la prenda se queda donde estaba;
  - el armario de otro usuario: no se ve (RLS) y la prenda va a uno propio.
- **El armario predeterminado vive en `user_settings.default_closet_id`.** Es la configuración persistente y sincronizada del usuario, con clave foránea (a diferencia del JSON `prefs`).
- **Respaldo en el cliente:** si el predeterminado falta o fue eliminado, se usa el primer armario. Una prenda cuyo armario no existe (o fue borrado en otro dispositivo) se muestra en el armario actual: nunca desaparece.
- **Validación en el servidor:** el trigger `closets_guard_delete` impide eliminar (borrado lógico) un armario que todavía tiene prendas sin eliminar, también archivadas (error `23503`, que la app muestra como fallo permanente; ese dispositivo vuelve a descargar los armarios, así que el armario reaparece con sus prendas). No bloquea «Reemplazar todo» al restaurar un respaldo: ese flujo borra las prendas antes que los armarios, y el envío conserva el orden. La clave foránea también impide borrar de verdad un armario con prendas; borrar una cuenta sí funciona (se prueba).

### Viajes

```
trips
  id uuid PK, user_id, name text (1–80), days smallint (1–365),
  start_date date null, end_date date null,
  check (end_date >= start_date), check (end_date - start_date + 1 = days),
  notes text null (≤1000),
  suitcase_garment_ids uuid[] not null default '{}',     -- la maleta
  created_at, updated_at, deleted_at, unique (user_id, id)

trip_outfits
  id uuid PK, user_id, trip_id → FK (user_id, trip_id) → trips,
  day_number smallint (1–365), name text null (1–80),
  garment_ids uuid[] not null default '{}',
  source_outfit_id uuid null → FK (user_id, source_outfit_id) → outfits (on delete set null),
  sort_order int, created_at, updated_at, deleted_at, unique (user_id, id)
```

- **La maleta es un arreglo de referencias** en el viaje (`suitcase_garment_ids`). No mueve ni copia prendas, y una prenda puede estar en varias maletas.
- **Los días no son una tabla:** se derivan de `days` (Día 1…N) y, si hay fecha de inicio, de `start_date + n − 1`. Así no hay filas de "día" que sincronizar ni que puedan quedar huérfanas.
- **Los outfits del viaje** se guardan aparte de los outfits guardados (`outfits`), con la misma forma (`garment_ids`). Así no aparecen en la lista de Outfits ni en sus estadísticas, y editar o borrar un outfit guardado no cambia el plan del viaje. `source_outfit_id` recuerda de dónde vino (informativo).
- **Sin columna `status`:** el estado (próximo, en curso, terminado, sin fecha) se calcula con las fechas, así nunca queda desactualizado.

## Migración (`20261220000001_armarios_y_viajes.sql`)

Idempotente, no destructiva y compatible con la app actual:

1. Crea `closets`, `trips` y `trip_outfits` con triggers de `updated_at`, índices de sincronización, RLS (4 políticas), permisos para `authenticated` y `revoke` para `anon`.
2. Agrega `garments.closet_id` y `user_settings.default_closet_id`. Si la migración se revirtió y se vuelve a aplicar, primero pone en `NULL` los valores que ya no apuntan a ningún armario.
3. **Datos existentes:** crea un armario **"Armario principal"** para cada usuario que no tenga uno, asigna a ese armario **todas** sus prendas (también las borradas, para que no quede ninguna sin armario) y lo marca como predeterminado. El `UPDATE` sobre las prendas actualiza su `updated_at`, así que cada dispositivo vuelve a descargarlas con su armario. Los id, fotos, outfits, reglas e historial no cambian.
4. Agrega las claves foráneas compuestas (después de asignar los armarios) y el índice `(user_id, closet_id)`.
5. Instala los triggers `garments_closet` y `closets_guard_delete`. Nadie puede llamar sus funciones directamente.
6. Actualiza `seed_default_catalog()` para que los usuarios nuevos también reciban su primer armario. El resto de la función no cambia.

### Reversión

`supabase/rollback/20261220000001_armarios_y_viajes.down.sql` no se aplica sola. Primero se regresa la app a la versión anterior en Vercel y después se pega el script en *SQL Editor*.

- **Quita** los triggers, las funciones, las claves foráneas, el índice y las tablas `closets`, `trips` y `trip_outfits`, y restaura `seed_default_catalog()` exactamente como la dejó la migración 3.
- **Se pierden** los armarios, los viajes, sus maletas y sus outfits planeados. Si hay viajes o algún usuario tiene más de un armario, el script se detiene sin cambiar nada hasta que se descomenta su línea de confirmación.
- **No toca** prendas, outfits, historial, ajustes ni fotos: no escribe ninguna fila de esas tablas.
- **Conserva** las columnas `garments.closet_id` y `user_settings.default_closet_id`, sin clave foránea y sin efecto. Los dispositivos que ya sincronizaron tienen esas columnas en su copia local y las vuelven a enviar (la app manda filas completas); si las columnas desaparecieran, el servidor rechazaría sus cambios.
- La migración se puede volver a aplicar encima: las prendas regresan a un "Armario principal" nuevo. Para eso se pega en *SQL Editor*: la Action no la vuelve a aplicar sola, porque su versión sigue en el historial de migraciones. Si se prefiere la Action, antes hay que borrar ese registro con `npx supabase migration repair --status reverted 20261220000001` y luego correrla a mano (*Run workflow*).
- Después de volver a aplicarla, en cada dispositivo que ya usó la versión nueva hay que esperar a que no queden cambios por enviar, cerrar sesión y volver a entrar. Esos dispositivos conservan en su copia local los armarios y viajes que borró la reversión: sin ese paso muestran armarios vacíos de más (se pueden eliminar en *Ajustes → Armarios*), y un viaje viejo que se edite vuelve a subirse.

### Pruebas de la base (`npm run test:rls`)

Corren en un Postgres desechable y sin red, también en la CI:

- **Datos de antes** (`supabase/rls-tests/antes-de/`): antes de aplicar la migración se cargan dos usuarios con el esquema anterior: uno con catálogo, prendas en todos los estados, outfits, historial, perfumes, reglas, preferencias y fotos, y otro sin datos. Se guarda una "fotografía" de sus datos y del esquema.
- **Migración** (`armarios-y-viajes.test.sql`): cada usuario recibe un solo armario. Sus datos quedan iguales: mismas filas, id y valores, salvo `updated_at` y el armario. También se prueban:
  - el trigger en cada caso de arriba;
  - la protección al eliminar;
  - las restricciones de viajes y outfits planeados;
  - el aislamiento entre usuarios (RLS y claves foráneas);
  - borrar una cuenta y «Reemplazar todo».
- **Reversión:** sin confirmación se niega. Al revertir, el esquema queda igual al de antes, salvo las dos columnas conservadas, y los datos no cambian. Revertir otra vez no falla. Luego la migración se aplica dos veces más y deja el mismo esquema, un armario por usuario y todas las prendas en uno.
- **Comprobación de las pruebas:** se introdujeron a propósito errores en la migración y en la reversión, y cada uno hizo fallar la suite. Los errores fueron: sin la búsqueda en `INSERT`, una protección que no bloquea, prendas borradas sin asignar, una reversión que borra la columna o no restaura la función, y sin limpiar valores huérfanos.

## Cliente

### Datos

- **Tipos:**
  - nuevos: `Closet`, `Trip` y `TripOutfit`;
  - `Garment.closet_id?` y `UserSettings.default_closet_id?`, opcionales por las filas antiguas.
- **`db.ts`:**
  - `SYNC_TABLES` con `closets` y `user_settings` antes de `garments`, y `trips` y `trip_outfits` después de `outfits`;
  - Dexie `version(3)` con los nuevos almacenes y el índice `closet_id`.
- **`repo.ts`:**
  - Armarios:
    - `createCloset` y `updateCloset` validan el nombre (sin repetir, sin distinguir mayúsculas) y la ubicación.
    - `setDefaultCloset`: si el dispositivo aún no tiene la fila de ajustes, no envía `prefs`, para no pisar las del servidor.
    - `moveGarments(prendas, armario)` devuelve lo necesario para `undoMoveGarments`.
    - `deleteCloset(armario, destino)`: primero mueve sus prendas, después cambia el predeterminado si hacía falta y al final lo elimina. La cola de envío conserva ese orden, así el servidor nunca recibe un armario eliminado que aún tiene prendas.
  - Prendas nuevas: `createGarment(…, closetId)` usa el armario pedido si existe; si no, el actual. Sin armarios, no envía `closet_id`.
  - Viajes: `createTrip`, `updateTrip` (al acortar, los outfits de los días que sobran pasan al último día) y `deleteTrip` (borra también sus outfits del viaje).
  - Maleta:
    - `addToSuitcase`: sin duplicar y solo con prendas que existen.
    - `removeFromSuitcase`: también quita la prenda de los outfits del viaje que la usan y devuelve cómo deshacerlo.
  - Outfits del viaje:
    - `createTripOutfit`, `updateTripOutfit` y `deleteTripOutfit`.
    - `addOutfitToTrip(viaje, prendas, día | null, nombre, outfitDeOrigen)`: con día crea el outfit; sin día solo suma las prendas a la maleta. En los dos casos, sin duplicar.
  - `deleteGarments` limpia también maletas y outfits de viajes.
- **`sync.ts`** (el resto de la sincronización no cambia):
  - Un dispositivo que aún no tiene armarios descarga los ajustes antes que los armarios: cuando llegan, el predeterminado ya está, así que nunca se toma otro como actual. Mientras tanto la app funciona como sin armarios, y una prenda creada entonces va sin `closet_id` (el servidor la pone en el predeterminado).
  - Si el servidor rechaza eliminar un armario (otro dispositivo le agregó prendas), se vuelven a descargar todos los armarios para que reaparezca.
  - Un rechazo del servidor que trae código de error se clasifica por su estado HTTP y no por su texto. El texto puede incluir el nombre de un armario (p. ej. «Network»): si contara, ese rechazo parecería un fallo de red y detendría la sincronización.
- **`hooks.ts`:**
  - `useClosets`, `useTrips`, `useTrip`, `useTripOutfits(tripId)`, `useTripOutfit` y `useAllTripOutfits`.
  - `useGarments()` **sigue devolviendo todas** las prendas, porque se usa para buscar prendas por id (outfits guardados, reglas, conteos).
- **`ui/ClosetContext.tsx`:**
  - `ClosetProvider` carga los armarios y los ajustes una sola vez.
  - `useClosetIndex()` da el armario actual (con su respaldo), `ready` (hay al menos un armario), `multi` (hay más de uno), `closetOf(prenda)` e `inCurrent(prenda)`.
  - `useCurrentGarments()` devuelve solo las prendas del armario actual.
- **Respaldo:**
  - Exporta e importa las tablas nuevas. `remapIds` reasigna `closet_id`, `default_closet_id`, viajes, maletas y outfits del viaje; el outfit de origen de un outfit del viaje solo se conserva si viene en el respaldo. Formato `version: 2`.
  - Un respaldo v1 (sin armarios) se puede importar: cada prenda conserva su armario local si ya existía o va al armario actual, y «Reemplazar todo» no borra los armarios.
  - El predeterminado importado solo se usa si ese armario existe.
- **Datos de ejemplo:** se cargan en el armario actual.

### Qué usa solo el armario actual

| Usa solo el armario actual | Usa todos los armarios |
|---|---|
| Armario, antes «Guardarropa» (lista, filtros, selección, conteo) | Outfits guardados y su detalle (para no perder prendas al editar) |
| Generar (candidatas, fijar, participantes) | Calendario e historial |
| Cesto (lista e insignia de la barra) | Reglas, categorías y conteos |
| Análisis (prendas y días registrados con ellas) | Viajes y maletas |

Reglas que evitan regresiones:

- **Cambio de armario predeterminado:** el resultado del generador, las prendas fijadas y las bloqueadas se reinician.
- **Prendas de otro armario:**
  - «Generar un outfit con esta prenda» solo aparece si la prenda está en el armario actual;
  - «Variar» fija solo las prendas del armario actual y avisa si se dejó alguna fuera.
- **Armario actual vacío:** si es el actual el que está vacío pero hay prendas en otros armarios, Generar lo dice en lugar de ofrecer los datos de ejemplo.
- **Sin parpadeos:** las pantallas que dependen del armario esperan a que cargue la configuración, para no mostrar un momento el armario equivocado ni crear prendas sin armario.
- **Degradación segura:** si no hay ningún armario (la base todavía no tiene la migración o el usuario es nuevo y aún no sincroniza), la app funciona como hoy:
  - sin filtrar por armario;
  - sin enviar `closet_id`;
  - con la sección Viajes desactivada.

  Así, aunque la app se publicara antes que la migración, no fallaría ninguna escritura.
- **Con un solo armario,** la interfaz no muestra insignias, filtros ni botones de mover.

### Interfaz

- **Barra inferior:** 6 pestañas. «Guardarropa» pasa a llamarse **«Armario»** (cabe en 375 px) y el título de esa pantalla muestra el nombre del armario actual. Se agrega **«Viajes»**.
- **Ajustes:**
  - Nueva sección **Armarios**: «Armario predeterminado» (lista de armarios) y «Gestión de armarios».
  - Pantalla `/ajustes/armarios`:
    - crear, editar nombre y ubicación, y ver cuántas prendas tiene cada armario (y cuántas archivadas);
    - eliminar: la confirmación aparece dentro de la misma hoja, sin diálogos encima. Si tiene prendas, eliges a qué armario pasan; si es el predeterminado, eliges el nuevo. No se puede eliminar el último.
- **Nota de armario:** con varios armarios, Generar, Cesto y Análisis muestran «Usa (Muestra, Analiza) solo «X» · Cambiar».
- **Mover prendas:**
  - Desde el detalle de la prenda: botón «Mover a otro armario», con lista de destinos, confirmación y opción de deshacer. El detalle muestra en qué armario está.
  - Desde el Armario, en modo selección: botón «Mover». Con varios armarios, la barra muestra solo «Ninguna · Mover · Editar» para caber en 375 px; el título ya dice cuántas van seleccionadas.
  - Al crear una prenda se elige el armario; por defecto, el actual.
- **Viajes:**
  - `/viajes`: tarjetas con estado (en curso, próximo, sin fechas, terminado), fechas, prendas en la maleta y outfits; botón para crear.
  - Formulario del viaje: nombre, salida y regreso opcionales y notas. Con las dos fechas, los días se calculan solos (cambiar los días mueve el regreso). Al acortar, avisa qué outfits pasarán al último día.
  - `/viajes/:id` con pestañas **Resumen · Mi maleta · Planificador**:
    - **Resumen:** estado y fechas; tres cifras (prendas en la maleta, outfits planeados, días sin outfit); de qué armarios sale la maleta; outfits por día; eliminar el viaje.
    - **Mi maleta:** cuadrícula con fotos, búsqueda, filtros por categoría, armario y color, el armario de origen de cada prenda y cuántas veces se usa en el plan. Para agregar prendas se eligen de cualquier armario. Para quitarlas se usa el modo selección: si alguna se usa en outfits, se pide confirmación, y siempre se puede deshacer.
    - **Planificador:** cada día con sus tarjetas de outfits y «+ Agregar outfit».
  - El constructor de outfits es una pantalla completa que reutiliza `GarmentPicker` (limitado a la maleta), `GarmentRow` y los avisos de `validateOutfit`, igual que al editar un outfit guardado. Los avisos no impiden guardar. Es una pantalla y no una hoja para no apilar hojas: Escape cierra todas a la vez.
- **`GarmentPicker`** recibe propiedades opcionales para filtrar por armario y color y para mostrar el armario de origen. Sin ellas, se comporta exactamente como hoy.
- **«Añadir a un viaje»:**
  - Está en Generar y en el detalle de un outfit guardado.
  - Una sola hoja permite elegir el viaje (o crear uno ahí mismo, sin otra hoja ni perder el outfit), el día (Día 1…N o «Sin día (solo a la maleta)») y el nombre.
  - Las prendas se suman a la maleta sin duplicar. El aviso final dice cuántas eran nuevas y ofrece «Ver».
- **No se usa «Lo usé hoy» con los outfits del viaje.** El historial (`wear_log.outfit_id`) tiene una clave foránea a los outfits guardados, así que esa función queda fuera de este alcance.

## Despliegue

1. **PR 1:** la migración, sus pruebas y la reversión. Es compatible con la app actual. Al fusionarla, apruebas la Action de migraciones.
2. **PR 2:** la app. Se publica cuando la migración ya está aplicada, así nunca corre la app nueva contra la base vieja.

Si aun así la app nueva llegara antes que la migración, sigue funcionando como hoy: no filtra por armario, no envía columnas que la base no tiene y desactiva Viajes. *Ajustes* muestra «El servidor aún no tiene: closets, trips, trip_outfits. Falta aplicar la última migración de Supabase.». Al aplicarla, la siguiente sincronización descarga todo.

Si hubiera que regresar la app a la versión anterior (*Instant Rollback* en Vercel), esa versión abre con la base local de la nueva, sigue sincronizando y no cambia el armario de ninguna prenda. Para volver a la versión nueva basta publicarla otra vez; los armarios y viajes siguen ahí.

## Validación

- **Pruebas unitarias** (`npm test`, 112 en total):
  - reglas de armarios: orden, armario actual, conteos y validación;
  - reglas de viajes: fechas, estados, días, outfits por día, acortar y quitar de la maleta;
  - respaldo v2: reasigna los id de armarios y viajes, deja sin origen un outfit del viaje cuyo outfit guardado no viene en el respaldo e importa un respaldo v1;
  - sincronización: un rechazo del servidor es definitivo aunque su mensaje parezca de red, y los fallos de red se siguen reintentando.
- **Base de datos** (`npm run test:rls`, 185 comprobaciones): ver [Pruebas de la base](#pruebas-de-la-base-npm-run-testrls).
- **Aceptación de punta a punta** (205 comprobaciones): Chromium a 375 px contra un Supabase simulado en local, con la versión de `main` y con la nueva. El arnés de esta prueba no forma parte del repositorio. Se probó:
  - **Despliegue en el orden previsto:**
    - con la app de `main` se cargan datos y se aplica la migración con la app abierta: sigue creando y editando prendas sin errores y sin cambiar su armario;
    - luego se publica la app nueva: misma sesión, mismas prendas (id, fotos y datos), outfits e historial intactos, y todas las prendas en «Armario principal».
  - **Armarios:**
    - crear un armario: se rechazan el nombre repetido y el vacío;
    - mover prendas desde la selección y desde el detalle, sin copias y con deshacer;
    - mover a otro armario las prendas del outfit que muestra Generar: deja de ofrecer guardarlo, registrarlo o añadirlo a un viaje;
    - cambiar el predeterminado: Armario, Generar, Cesto y la insignia cambian; el generador se reinicia y nunca usa prendas de otro armario;
    - crear una prenda en otro armario;
    - eliminar un armario con prendas.
  - **Viajes:**
    - crear un viaje: se validan el nombre y las fechas, y los días se calculan;
    - armar la maleta con prendas de los dos armarios;
    - planear varios outfits por día: los avisos de reglas no bloquean, y los outfits se pueden editar;
    - quitar una prenda de la maleta, con confirmación y deshacer;
    - «Añadir a un viaje» desde Generar (creando ahí el viaje) y desde un outfit guardado (sin duplicar);
    - acortar el viaje;
    - borrar una prenda que está en una maleta;
    - borrar un viaje.
  - **Integridad final:**
    - ninguna prenda perdida ni duplicada, y cada una en un armario existente;
    - la copia local es igual al servidor;
    - la cola de envío queda vacía y no hay errores en la consola.
  - **Reversión de la app y orden invertido:** los dos casos descritos en [Despliegue](#despliegue).
  - **Usuario nuevo:** empieza con «Armario principal» y no puede eliminar su único armario.
  - **Dispositivo nuevo** de un usuario con varios armarios, cuyo predeterminado no es el primero: mientras descarga, aunque los ajustes tarden en llegar, nunca muestra otro armario como actual.
  - **Cambios desde otro dispositivo:**
    - un dispositivo desfasado elimina un armario que en el servidor ya tiene prendas: el servidor lo rechaza y el armario reaparece en ese dispositivo con sus prendas. También con un armario llamado «Network room», cuyo mensaje de error parece de red: la sincronización no se detiene y los cambios siguientes llegan al servidor;
    - con «Añadir a un viaje» abierto se borra el viaje elegido: la hoja pasa a otro viaje sin romper la app;
    - con «Guardar outfit» abierto en Generar cambia el armario actual: la hoja se cierra y no se guarda un outfit vacío.
  - **Interfaz a 375 px:**
    - las pantallas nuevas no tienen desbordes, controles sin nombre ni campos sin etiqueta;
    - el «Deshacer» de los avisos tiene un área de toque de 44 px.

## Limitaciones conocidas

- La maleta y los outfits de un viaje usan "gana la última escritura" por fila: si dos dispositivos editan la misma maleta sin conexión al mismo tiempo, se conserva la última versión.
- Una versión anterior de la app (PWA en caché) reenvía el `closet_id` que descargó. Así conserva el armario, pero si otro dispositivo movió la prenda y la versión anterior la edita antes de sincronizar, gana la última escritura, igual que con cualquier otro campo.
- El análisis no sabe desde cuándo una prenda está en un armario: una prenda recién movida se compara con todo el periodo.
- Las fotos de prendas de otros armarios se descargan cuando se ven por primera vez; sin conexión pueden mostrarse sin foto.
