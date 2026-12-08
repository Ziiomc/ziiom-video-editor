# Ziiom Video Studio — NVIDIA Cosmos3 Nano

Aplicación de escritorio para Windows construida con **Electron**. Combina un nuevo **estudio de creación de escenas con IA** y el **editor de video clásico de Ziiom** en la misma aplicación.

## Cosmos Studio

- **Texto → video** e **Imagen → video** con carga de referencia JPG/PNG/WebP.
- Prompt cinematográfico de hasta 4000 caracteres.
- Formatos **16:9, 9:16, 1:1, 4:3 y 3:4**.
- Resoluciones **256p, 480p o 720p**; 480p recomendado para pruebas.
- Duración de 1–8 s, 24 FPS, semilla opcional y 25/35/50 pasos.
- Prueba de enrutamiento API **sin ejecutar una generación**.
- Indicadores de progreso reales por etapas; no se inventan porcentajes.
- Guardado automático de MP4 y metadatos en la carpeta **Videos/Ziiom Cosmos Studio**.
- Biblioteca de escenas, reproducción y botón **Añadir al editor**.
- Acceso al Playground oficial de NVIDIA.

**Atención:** NVIDIA documenta la ruta `https://ai.api.nvidia.com/v1/cosmos/nvidia/cosmos3-nano`, pero diferentes cuentas están recibiendo **HTTP 404**. El editor ofrece un diagnóstico explícito cuando esto ocurre; **no puede habilitar el endpoint ni garantiza generaciones gratuitas**. Si la ruta falla, abre el Playground con el botón incluido. La conexión API en producción depende de los permisos y disponibilidad que NVIDIA otorgue a tu cuenta.

Fuente: [NVIDIA Cosmos3 Nano Model Card](https://build.nvidia.com/nvidia/cosmos3-nano/modelcard).

## Inicio en Windows

Requisitos: **Node.js 22** y conexión a Internet.

```powershell
git clone https://github.com/Ziiomc/ziiom-video-editor.git
cd ziiom-video-editor
npm install
npm start
```

La aplicación abrirá en **Escenas IA**, con la opción de regresar al **Editor de video** desde la barra superior.

### Conectar NVIDIA

1. Abre [NVIDIA Build / Cosmos3 Nano](https://build.nvidia.com/nvidia/cosmos3-nano) y consigue tu NVIDIA API Key.
2. En **Motor NVIDIA**, pega la clave y pulsa **Conectar**.
3. Pulsa **Comprobar ruta API**. Esta prueba envía un cuerpo inválido `{}` para identificar si existe el enrutamiento, **sin generar un video**. No confirma permisos de inferencia.
4. Si la ruta responde, escribe tu prompt y genera una escena corta (480p, 1 segundo) para validar la generación.
5. Si recibes **404**, no sigas repitiendo llamadas: es un problema de ruta o acceso que debe resolver NVIDIA.

Por seguridad, la clave se mantiene **solo en la memoria del proceso Electron**. Se borra al cerrar la aplicación y no se copia a proyectos, código, archivos MP4 o metadatos. También admite la variable de entorno local `NVIDIA_API_KEY`, si prefieres configurarla tú mismo. **Nunca publiques esa clave en GitHub ni envíes capturas donde aparezca**.

> El servidor de NVIDIA devuelve MP4 con pista VP9. Si un reproductor no admite VP9 en MP4, utiliza VLC o conviértelo antes de editar; el MP4 original queda guardado.

## Editor existente

Se conservan sus funciones: biblioteca de medios, línea de tiempo de video/audio, importar medios, recortar, dividir, velocidad, volumen, escala, rotación, opacidad, textos, guardar proyectos y exportación mediante FFmpeg.

Las escenas generadas se incorporan con **Añadir al editor**, sin borrar ni modificar proyectos existentes.

## Pruebas e instalador

```powershell
npm run check
npm test
npm run dist
```

El instalador NSIS sin firma se crea en `dist/`. También existe el flujo [Cosmos Studio · Windows](.github/workflows/cosmos-studio-windows.yml) en GitHub Actions, que comprueba sintaxis, pruebas del contrato NVIDIA y construye un instalador Windows descargable como artefacto si la compilación termina correctamente.

**Nota de seguridad:** el instalador no está firmado digitalmente; Windows puede advertirlo. Antes de instalar revisa el origen y el hash del archivo.

## Licencia

MIT.

## Motor alternativo: ComfyUI remoto (Wan 2.2)

El editor sigue siendo una app de Windows. La GPU y los modelos viven en **tu servidor remoto privado**, no en tu PC. No utiliza la cuenta de NVIDIA o el endpoint de Cosmos. No aprovisiona un servidor, no adquiere créditos ni incluye cómputo gratuito.

1. En una máquina con GPU NVIDIA instala/actualiza ComfyUI según el [flujo oficial Wan 2.2 5B](https://docs.comfy.org/tutorials/video/wan/wan2_2). Instala en **el servidor**, no en tu PC, los tres modelos del ejemplo oficial: `wan2.2_ti2v_5B_fp16.safetensors` en diffusion_models, `umt5_xxl_fp8_e4m3fn_scaled.safetensors` en text_encoders y `wan2.2_vae.safetensors` en vae.
2. Usa un túnel privado o un proxy HTTPS con autenticación Bearer. No publiques ComfyUI sin protección. El editor también admite HTTP exclusivamente en localhost, para un túnel que tú controles. No uses enlaces de inicio de sesión ni URLs con secretos en los parámetros.
3. Abre **Escenas IA → ComfyUI remoto**, introduce la URL base y, si tu proxy lo requiere, el token. El editor los conserva solo durante la sesión. Pulsa **Probar sin generar**: consulta GPU y modelos, sin encolar video.
4. Selecciona una imagen si eliges imagen → video. Prueba 3 segundos primero para medir costo y calidad. El preset vertical pide 720×1280 y el horizontal 1280×720; el lienzo se recorta en la GPU, sin reescalar el MP4 descargado. Se admiten 3, 5 o 10 segundos. El generador Wan no añade audio: impórtalo en la línea de tiempo si lo necesitas.
5. Los MP4 se guardan en la misma biblioteca local de escenas. Si se corta la conexión o cancelas la espera, el servidor podría seguir generando; consulta su cola antes de volver a enviar. El PNG de referencia, cuando se usa, queda en el directorio de entrada del servidor. Si alquilas GPU, verifica el costo y apágala al terminar.

Verificación local: `npm run check` y `npm test`. Las pruebas usan una API simulada, no alquilan una GPU.
