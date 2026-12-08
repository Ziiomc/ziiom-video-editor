'use strict';

const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');
const { unlink } = require('node:fs/promises');
const { setTimeout: sleep } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');

const MODELS = Object.freeze({
  diffusion_models: 'wan2.2_ti2v_5B_fp16.safetensors',
  text_encoders: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  vae: 'wan2.2_vae.safetensors'
});
const MAX_VIDEO = 100 * 1024 * 1024;
const RES = { '9_16': [720, 1280], '16_9': [1280, 720] };

function remoteConfig(rawUrl, rawToken = '') {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch {
    throw new Error('Introduce la URL HTTPS del servidor privado de ComfyUI.');
  }
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(u.hostname);
  if ((u.protocol !== 'https:' && !(loopback && u.protocol === 'http:')) ||
      u.username || u.password || u.search || u.hash) {
    throw new Error('Usa HTTPS sin credenciales ni parámetros en la URL; HTTP solo se admite en localhost.');
  }
  const token = String(rawToken || '').trim().replace(/^Bearer\s+/i, '');
  if (token.length > 512 || /[^\x21-\x7e]/.test(token)) throw new Error('El token no es válido.');
  return { url: u.href.replace(/\/+$/, ''), token };
}
function wanOptions(options, seed) {
  const prompt = String(options?.prompt || '').trim();
  const aspect = String(options?.aspect || '');
  const dims = Object.hasOwn(RES, aspect) ? RES[aspect] : null;
  const seconds = Number(options?.seconds);
  const mode = options?.mode;
  if (!prompt || prompt.length > 4000) throw new Error('Escribe un prompt de 1 a 4000 caracteres.');
  if (!dims || ![3, 5, 10].includes(seconds) || String(options?.tier) !== '720')
    throw new Error('Wan remoto admite 720p, horizontal o vertical, y 3, 5 o 10 segundos.');
  if (!['text2video', 'image2video'].includes(mode)) throw new Error('Modo de generación no válido.');
  const supplied = String(options?.seed ?? '').trim();
  if (supplied && (!/^\d{1,10}$/.test(supplied) || Number(supplied) > 2147483647)) throw new Error('Semilla no válida.');
  return { mode, prompt, aspect, dims, seconds, seed: supplied ? Number(supplied) : seed, fps: 24, frames: seconds * 24 + 1 };
}
const node = (class_type, inputs) => ({ class_type, inputs });
function buildWorkflow(o, imageName) {
  const [width, height] = o.dims;
  const w = Math.ceil(width / 32) * 32, h = Math.ceil(height / 32) * 32;
  const vae = ['39', 0];
  const graph = {
    37: node('UNETLoader', { unet_name: MODELS.diffusion_models, weight_dtype: 'default' }),
    38: node('CLIPLoader', { clip_name: MODELS.text_encoders, type: 'wan', device: 'default' }),
    39: node('VAELoader', { vae_name: MODELS.vae }),
    48: node('ModelSamplingSD3', { model: ['37', 0], shift: 8 }),
    6: node('CLIPTextEncode', { clip: ['38', 0], text: o.prompt }),
    7: node('CLIPTextEncode', { clip: ['38', 0], text: 'blur, distorted face, flicker, watermark, text, low detail' }),
    55: node('Wan22ImageToVideoLatent', { vae, width: w, height: h, length: o.frames, batch_size: 1 }),
    3: node('KSampler', { model: ['48', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['55', 0], seed: o.seed, steps: 20, cfg: 5, sampler_name: 'uni_pc', scheduler: 'simple', denoise: 1 }),
    8: node('VAEDecode', { samples: ['3', 0], vae }),
    59: node('ImageCrop', { image: ['8', 0], width, height, x: (w-width)/2, y: (h-height)/2 }),
    60: node('ImageFromBatch', { image:['59', 0], batch_index:0, length:o.seconds * o.fps }),
    57: node('CreateVideo', { images: ['60', 0], fps: o.fps }),
    58: node('SaveVideo', { video: ['57', 0], filename_prefix: 'ziiom/scene', format: 'auto' })
  };
  if (o.mode === 'image2video') {
    if (!imageName) throw new Error('Selecciona una imagen de referencia.');
    graph[56] = node('LoadImage', { image: imageName });
    graph[55].inputs.start_image = ['56', 0];
  }
  return graph;
}

function client(config, fetcher = fetch) {
  async function request(route, init = {}) {
    const { signal, ...rest } = init;
    const bounded = AbortSignal.timeout(route.startsWith('/view?') ? 120000 : 20000);
    let res;
    try {
      res = await fetcher(config.url + route, {
        ...rest, headers: { ...(config.token ? { Authorization: 'Bearer ' + config.token } : {}), ...rest.headers },
        signal: signal ? AbortSignal.any([signal, bounded]) : bounded, redirect: 'error'
      });
    } catch {
      if (signal?.aborted) throw new Error('Se interrumpió la espera local.');
      throw new Error('No pude conectar con ComfyUI remoto. Verifica URL, HTTPS y que el servidor esté encendido.');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      const advice = ({401:'Verifica el token.',403:'Verifica el acceso al servidor privado.',404:'Verifica la URL base y que el proxy permita esta ruta.',429:'Espera antes de volver a intentar.'})[res.status];
      throw new Error('ComfyUI devolvió HTTP ' + res.status + '. ' + (advice || 'Revisa el estado del servidor.'));
    }
    return res;
  }
  async function json(route, init) {
    const res = await request(route, init);
    if (!res.body) throw new Error('ComfyUI no devolvió JSON.');
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > 2 * 1024 * 1024) throw new Error('Respuesta de control de ComfyUI demasiado grande.');
      chunks.push(Buffer.from(chunk));
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new Error('La URL no devolvió JSON de ComfyUI. Usa el endpoint, no una página de inicio de sesión.'); }
  }
  return { request, json };
}
async function checkRemote(c) {
  const stats = await c.json('/system_stats');
  if (!Array.isArray(stats?.devices)) throw new Error('La URL no parece ser un servidor ComfyUI.');
  const models = await Promise.all(Object.entries(MODELS).map(async ([folder, model]) => {
    const choices = await c.json('/models/' + folder);
    return Array.isArray(choices) && choices.includes(model) ? null : model;
  }));
  const missing = models.filter(Boolean);
  const gpu = stats.devices.some(d => String(d.type || '').toLowerCase() === 'cuda');
  if (!gpu) return { available: false, detail: 'ComfyUI responde, pero no reporta una GPU CUDA. Revisa la GPU remota.' };
  if (missing.length) return { available: false, detail: 'ComfyUI responde, pero faltan modelos en el servidor: ' + missing.join(', ') + '.' };
  return { available: true, detail: 'Servidor, GPU y modelos detectados. La prueba no ejecutó ninguna generación.' };
}
async function runRemote(c, opts, image, signal, onProgress, wait = (s) => sleep(4000, undefined, { signal: s })) {
  let imageName;
  if (opts.mode === 'image2video') {
    if (!image) throw new Error('Selecciona una imagen de referencia.');
    const ext = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[image.mime];
    if (!ext) throw new Error('La imagen debe ser JPG, PNG o WebP.');
    const form = new FormData();
    form.append('image', new Blob([image.bytes], { type: image.mime }), 'ref-' + randomUUID() + '.' + ext);
    form.append('type', 'input');
    const up = await c.json('/upload/image', { method: 'POST', body: form, signal });
    if (!/^[\w.-]+\.(png|jpe?g|webp)$/i.test(up?.name || '') || up.subfolder)
      throw new Error('ComfyUI no devolvió un nombre de imagen válido.');
    imageName = up.name;
  }
  let queued;
  try {
    queued = await c.json('/prompt', { method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({prompt:buildWorkflow(opts,imageName),client_id:randomUUID()}), signal });
  } catch (error) {
    throw new Error(error.message + ' Si el envío quedó incierto, revisa la cola antes de repetirlo.');
  }
  const id = queued?.prompt_id;
  if (!/^[\w-]{8,100}$/.test(id || '')) throw new Error('ComfyUI no devolvió el ID; revisa la cola antes de repetir.');
  try {
    onProgress('Trabajo enviado a ComfyUI. ID: ' + id);
    for (;;) {
      const history = await c.json('/history/' + encodeURIComponent(id), {signal});
      const job = history?.[id];
      if (job?.status?.status_str === 'error') throw new Error('La GPU remota no completó la escena.');
      const output = job?.outputs?.['58'];
      const file = Object.values(output || {}).flatMap(a => Array.isArray(a) ? a : [])
        .find(f => f?.type === 'output' && /^[\w.-]+\.mp4$/i.test(f.filename || '') &&
          /^(?:[\w-]+\/)*[\w-]*$/.test(f.subfolder || ''));
      if (file) return { id, file };
      if (job?.status?.completed) throw new Error('El servidor terminó sin devolver un MP4.');
      await wait(signal);
    }
  } catch (e) { throw new Error((signal.aborted ? 'Se interrumpió la espera local; el servidor podría seguir trabajando.' : e.message) + ' ID: ' + id); }
}
async function downloadMp4(c, file, destination, signal, limit = MAX_VIDEO) {
  const res = await c.request('/view?' + new URLSearchParams({
    filename: file.filename, subfolder: file.subfolder || '', type: 'output'
  }), {signal});
  if (Number(res.headers.get('content-length')) > limit || !res.body) {
    await res.body?.cancel().catch(()=>{});
    throw new Error('El MP4 descargado está vacío o supera el límite de tamaño.');
  }
  let prefix = Buffer.alloc(0);
  let size = 0, created = false;
  const check = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > limit) return callback(new Error('El MP4 excede el límite de descarga.'));
      if (prefix.length < 8) prefix = Buffer.concat([prefix, chunk.subarray(0,8-prefix.length)]);
      callback(null, chunk);
    },
    flush(callback) { callback(prefix.toString('ascii',4,8) === 'ftyp' ? null : new Error('El servidor no devolvió un archivo MP4 válido.')); }
  });
  const dest = createWriteStream(destination,{flags:'wx'});
  dest.on('open',()=> { created = true; });
  try { await pipeline(Readable.fromWeb(res.body), check, dest, {signal}); }
  catch (e) { if (created) await unlink(destination).catch(()=>{}); throw e; }
}
module.exports = { remoteConfig, wanOptions, buildWorkflow, client, checkRemote, runRemote, downloadMp4, MODELS };
