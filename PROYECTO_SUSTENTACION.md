# Documento de Sustentación: Motor de Migración Supabase a Firebase (Enterprise-Grade)

Este documento sirve como guía teórica y técnica para sustentar y defender el proyecto de migración. Explica la arquitectura, los patrones de diseño aplicados, el propósito detallado de cada archivo y los mecanismos que garantizan un proceso de grado empresarial tolerante a fallos y altamente escalable.

---

## 1. Resumen Ejecutivo y Objetivos

El objetivo principal de este proyecto es transformar un prototipo académico de migración acoplado en un **motor de migración robusto, modular y tolerante a fallos (Enterprise-Grade)** para transferir de forma segura tres componentes clave de Supabase a Firebase:

1.  **Autenticación:** Migración de `auth.users` (con hashes Bcrypt intactos) a Firebase Auth.
2.  **Base de Datos:** Migración relacional de PostgreSQL a Firestore (NoSQL Documental) aplicando transformaciones y mapeos de datos.
3.  **Storage:** Migración de archivos binarios entre buckets de Supabase Storage y Firebase Storage, garantizando integridad por MD5.

### ¿Por qué esta solución es lista para producción (10/10)?
*   **Tolerancia a fallos:** Sistema de *Checkpointing* que guarda el progreso. Si la migración se interrumpe por red o límites de cuota, se reanuda desde el último registro procesado sin duplicar datos.
*   **Seguridad:** Las credenciales nunca se exponen (uso estricto de `.env` ignorado por Git). Se definen reglas de acceso de mínimo privilegio (Principio de *Least Privilege*) en Firestore y Cloud Storage.
*   **Eficiencia y Concurrencia:** Control de concurrencia mediante colas con límite en Storage (para evitar throttling en la API) y escrituras en lotes (batching de 500 operaciones) con retroceso exponencial (*exponential backoff*) en Firestore.

---

## 2. Arquitectura de Software y Patrones de Diseño

El motor de migración se estructuró siguiendo principios **SOLID** y una arquitectura desacoplada por capas:

```mermaid
graph TD
    A[index.ts Entrypoint] --> B[PostgresAdapter]
    A --> C[FirebaseAdapter]
    A --> D[CheckpointRepository]
    
    A --> E[AuthMigrationService]
    A --> F[DBMigrationService]
    A --> G[StorageMigrationService]
    
    E --> H[UserTransformer]
    F --> I[EventTransformer]
    F --> J[AssistantTransformer]
    
    G --> K[p-limit Concurrency]
```

### Patrones Aplicados:
1.  **Singleton / Adapter Pattern:** Los adaptadores `postgres.adapter.ts` y `firebase.adapter.ts` actúan como wrappers únicos para inicializar y gestionar los pools de conexión y las instancias del SDK.
2.  **Strategy Pattern (Transformers):** Las transformaciones de datos no se hacen en la capa lógica. Se delegaron a clases específicas (`UserTransformer`, `EventTransformer`, `AssistantTransformer`) que cumplen una interfaz limpia de transformación de datos.
3.  **Repository Pattern:** `checkpoint.repository.ts` abstrae la persistencia del estado de la migración (lectura/escritura en JSON) abstrayendo el acceso al disco del flujo principal de servicios.
4.  **Bulkhead & Concurrency Control:** En el almacenamiento se implementa `p-limit` para regular el número de subidas simultáneas de archivos (evitando el bloqueo del sistema o throttling del proveedor).

---

## 3. Estructura del Proyecto y Mapeo de Archivos

A continuación se detalla el rol de cada archivo dentro del proyecto:

### 📂 Raíz del Proyecto
*   **[README.md](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/README.md):** Manual de operaciones del proyecto, guía de inicio rápido, configuración de variables, Troubleshooting y estrategias de Rollback.
*   **[firebase-service.json](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/firebase-service.json):** Archivo privado (cuenta de servicio) generado desde la consola de Firebase para autenticar y dar permisos de administrador al motor local.

### 📂 Directorio `migration_to_firestore/`
Contiene el código fuente en TypeScript, configuraciones de entorno y suites de pruebas del motor.

*   **[package.json](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/package.json):** Define las dependencias (`firebase-admin`, `@supabase/supabase-js`, `pg`, `winston`, `zod`, `p-limit`) y los scripts de ejecución (`build`, `dev`, `test`, `test:integration`).
*   **[tsconfig.json](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/tsconfig.json):** Configuración del compilador de TypeScript (habilitando `esModuleInterop` y strict null-checks).
*   **[.env.example](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/.env.example):** Plantilla pública sin secretos para configurar el entorno.
*   **[.gitignore](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/.gitignore):** Protege el código excluyendo `node_modules/`, compilados, archivos `.env`, credenciales y logs de depuración.
*   **[Dockerfile](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/Dockerfile) & [docker-compose.yml](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/docker-compose.yml):** Contenerización para ejecutar el motor en entornos aislados o pipelines de CI/CD.
*   **[firestore.rules](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/firestore.rules) & [storage.rules](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/storage.rules):** Definición de reglas de seguridad declarativas listas para desplegar a Firebase, restringiendo accesos no autorizados.

### 📂 Carpeta `src/` (Source Code)

#### ⚙️ Configuración y Observabilidad
*   **[src/config/env.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/config/env.ts):** Validación estricta en tiempo de arranque utilizando **Zod**. Si falta una variable en el `.env` (como las credenciales de base de datos), el motor aborta antes de iniciar, evitando fallos silenciosos.
*   **[src/observability/logger.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/observability/logger.ts):** Configuración de **Winston Logger**. Genera logs estructurados en consola y guarda archivos locales divididos por nivel (`combined.log` y `error.log`). Implementa también la clase `MigrationMonitor` para tracking en tiempo real de ratios de éxito/error.

#### 🔌 Adaptadores (Capa de Acceso)
*   **[src/adapters/postgres.adapter.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/adapters/postgres.adapter.ts):** Singleton que inicializa el Pool de conexiones a Supabase PostgreSQL. Expone métodos para consultar de forma masiva y un health check de conexión.
*   **[src/adapters/firebase.adapter.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/adapters/firebase.adapter.ts):** Singleton que inicializa el SDK de Firebase Admin mediante la cuenta de servicio y provee instancias listas para usar de Auth, Firestore y Storage.

#### 💾 Repositorios
*   **[src/repositories/checkpoint.repository.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/repositories/checkpoint.repository.ts):** Encargado de leer/escribir el archivo `migration_checkpoint.json`. Mantiene constancia de:
    *   Trabajos completados con éxito (ej. `auth`, `db_events`).
    *   Último ID/Offset procesado en bases de datos.
    *   Listado de usuarios o archivos específicos que fallaron durante la ejecución para permitir análisis y reintentos manuales dirigidos.

#### 🔄 Transformadores (Reglas de Negocio / Mapeo)
*   **[src/transformers/user.transformer.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/transformers/user.transformer.ts):** Toma los registros de la tabla `auth.users` de PostgreSQL y los transforma al formato que Firebase Auth necesita (mapea ID, email, fecha de creación, y formatea el hash Bcrypt agregando el prefijo correcto de Firebase).
*   **[src/transformers/event.transformer.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/transformers/event.transformer.ts):** Adapta los eventos relacionales. Mapea tipos de datos, maneja campos nulos y convierte marcas de tiempo (Timestamps de Postgres) a objetos `Timestamp` de Firestore.
*   **[src/transformers/assistant.transformer.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/transformers/assistant.transformer.ts):** Adapta y limpia los datos de los asistentes asignándoles formatos aptos para NoSQL.

#### 🚀 Servicios (Lógica del Pipeline)
*   **[src/services/auth-migration.service.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/services/auth-migration.service.ts):** Realiza la consulta de usuarios a la base de datos PostgreSQL, los pasa por el transformer y los carga en Firebase Auth en bloques usando `auth().importUsers()`. Configura la firma y algoritmo hash de Bcrypt para que los usuarios no pierdan su contraseña al migrar.
*   **[src/services/db-migration.service.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/services/db-migration.service.ts):** Controla la migración de bases de datos. Lee los registros por bloques (paginación por cursor mediante OFFSET/LIMIT), aplica los transformers correspondientes, y escribe en Firestore en lotes de hasta 500 registros con control transaccional de lotes.
*   **[src/services/storage-migration.service.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/services/storage-migration.service.ts):** Descarga archivos desde los buckets de Supabase y los sube a Firebase Storage. Calcula el MD5 checksum de cada archivo para asegurar que no hubo corrupción de datos y aplica control de concurrencia mediante la librería `p-limit`.
*   **[src/index.ts](file:///C:/Users/ASUS/Documents/ElectivaI/Migracion/Supabase-To-Firebase-Migration/migration_to_firestore/src/index.ts):** Punto de entrada (*Entrypoint*) de la aplicación CLI. Ejecuta las verificaciones de salud, orquesta el inicio secuencial de cada servicio, mide los tiempos de ejecución y emite el reporte final del sistema.

### 🧪 Suite de Pruebas (`tests/`)
*   **Pruebas Unitarias (`tests/*.spec.ts`):** Evalúan los transformers de forma aislada, garantizando que el mapeo y tratamiento de nulos funciona ante diversos payloads de datos sin depender de conexiones activas a base de datos.
*   **Pruebas de Integración (`tests/integration/`):** Suite completa que inicializa simuladores (emuladores locales de Firebase y contenedores temporales de Postgres) para validar que el pipeline escribe correctamente los datos de extremo a extremo.

---

## 4. Flujo Detallado de Datos y Algoritmos

### Migración de Contraseñas (Bcrypt Bridge)
Supabase almacena los hashes en formato Bcrypt standard en la columna `encrypted_password`. Para que Firebase los acepte y los usuarios puedan iniciar sesión con su misma contraseña:
1.  Se extraen los hashes del campo `encrypted_password` de Postgres.
2.  El transformer elimina la cabecera e inicializa los parámetros de Bcrypt (rondas de hashing).
3.  Se configuran los parámetros de importación de Firebase:
    ```typescript
    hashConfig: {
      algorithm: 'BCRYPT'
    }
    ```
4.  Se realiza la importación masiva de usuarios en Firebase Admin.

### Procesamiento por Lotes y Reanudación (Checkpointing)
Para bases de datos de gran tamaño:
1.  Se lee la tabla mediante cursores ordenados.
2.  Se procesa un bloque de tamaño parametrizable (por defecto 500).
3.  Se escribe en Firestore como un `WriteBatch` único.
4.  Si la escritura tiene éxito, se actualiza el checkpoint en memoria escribiendo a disco el ID del último registro guardado.
5.  Si falla un bloque, el sistema aplica políticas de reintento. Si persiste el error, se detiene la ejecución registrando el fallo exacto en el archivo de checkpoint. Al reiniciar, el sistema lee el archivo e inicia desde el offset guardado.

---

## 5. Puntos Clave para la Defensa del Proyecto (Tips de Sustentación)

Si vas a presentar este proyecto ante un comité evaluador o cliente enterprise, destaca los siguientes puntos técnicos de valor:

*   **No es un simple script secuencial:** Explica que es un **motor modular** con inyección de dependencias implícita. Si el origen cambia de Postgres a MySQL, solo se debe cambiar el adaptador de Postgres, el resto del motor (servicios de carga, validadores de entorno) se mantiene intacto.
*   **Resiliencia al Fallo de Red:** Enfatiza el algoritmo de **checkpointing**. Demuestra que puedes cortar la conexión de internet a mitad de la migración, volver a conectarla, iniciar el script y el motor sabrá exactamente dónde continuar sin duplicar registros.
*   **Control del Throttling (Cloud Protection):** Explica que subir miles de archivos a Firebase Storage al mismo tiempo causará un error de Denial of Service (DoS) por parte de Google. Por eso, implementaste control de concurrencia limitando las promesas activas con `p-limit`.
*   **Seguridad de los Datos:** Indica que el diseño no deja los servicios expuestos tras la migración. Las reglas escritas en `firestore.rules` y `storage.rules` validan que los tokens emitidos por Firebase Auth coincidan exactamente con la propiedad del recurso (`request.auth.uid == resource.data.user_id`), impidiendo accesos cruzados entre inquilinos (*tenant cross-access*).
