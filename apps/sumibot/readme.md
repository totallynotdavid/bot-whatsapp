# SumiBot

SumiBot es un bot de ejemplo en TypeScript y Bun sobre `@bot-whatsapp/whatsapp`
que registra la apertura y el cierre de una biblioteca en SQLite y guarda las
fotos en disco local. Solo responde en grupos y en español.

## Instalación

Necesitas [mise](https://mise.jdx.dev) (instala Bun y `ffmpeg`). No requiere
Supabase ni servicios externos.

```bash
git clone https://github.com/totallynotdavid/bot-whatsapp
cd bot-whatsapp
mise install
bun install --frozen-lockfile
```

Prueba sin teléfono usando el REPL interactivo:

```bash
cd apps/sumibot
OWNER_PHONE=51999999999 bun run repl
```

O configura para WhatsApp:

```bash
cp apps/sumibot/.env.example apps/sumibot/.env
# Edita apps/sumibot/.env: OWNER_PHONE es obligatoria
cd apps/sumibot
bun start
```

## Configuración

Las variables se validan con zod al arrancar (`src/config/schema.ts`).

| Variable           | Obligatoria | Predeterminado          | Descripción                                                   |
| ------------------ | ----------- | ----------------------- | ------------------------------------------------------------- |
| `OWNER_PHONE`      | **Sí**      | —                       | Número del propietario, de 10 a 15 dígitos.                   |
| `COMMAND_PREFIX`   | No          | `!`                     | Prefijo de comandos (1 a 3 caracteres).                       |
| `DB_PATH`          | No          | `./data/sumibot.sqlite` | Ruta del archivo SQLite (`library_attendance`, `librarians`). |
| `PHOTOS_DIR`       | No          | `./data/sumibot-photos` | Carpeta donde se guardan las fotos por encargado.             |
| `BAILEYS_AUTH_DIR` | No          | `.baileys_auth`         | Carpeta con las credenciales de Baileys.                      |
| `HTTP_HOST`        | No          | `127.0.0.1`             | Interfaz donde escucha la API de envío.                       |
| `HTTP_PORT`        | No          | `6000`                  | Puerto de la API de envío.                                    |
| `NOTIFY_TOKEN`     | No          | —                       | Token Bearer opcional para proteger `POST /send-message`.     |
| `LOG_LEVEL`        | No          | `info`                  | `debug`, `info`, `warn` o `error`.                            |
| `NODE_ENV`         | No          | `production`            | `development`, `production` o `test`.                         |

## Comandos

| Comando    | Qué hace                                                             |
| ---------- | -------------------------------------------------------------------- |
| `!abierto` | Registra la apertura con una foto como pie de mensaje.               |
| `!cerrado` | Registra el cierre con una foto como pie de mensaje.                 |
| `!estado`  | Muestra si la biblioteca está abierta según el último registro.      |
| `!revisar` | Envía las fotos de las aperturas de hoy almacenadas en `PHOTOS_DIR`. |

## API de envío

```bash
curl -X POST http://127.0.0.1:6000/send-message \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer <NOTIFY_TOKEN>' \
  -d '{"text": "Hola", "recipientNumber": "51999999999"}'
```

Si `NOTIFY_TOKEN` está configurado, las peticiones sin ese token reciben `401`.
Sin él, mantén `HTTP_HOST=127.0.0.1`.

## Licencia

MIT.
