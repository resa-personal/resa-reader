// edicion.js — lo corre la GitHub Action cada día (y se puede correr a mano: npm run edicion).
// Trae la edición con el mismo motor de la prueba A (fetch.js) y escribe:
//   datos/archivo.json           todo lo visto, para no repetir artículos (no lo lee el sitio)
//   docs/data/indice.json        días disponibles, blogs y el reporte de la última corrida
//   docs/data/dias/AAAA-MM-DD.json  los artículos de cada día
// El sitio es estático: no hay servidor que pagine, así que los datos van partidos por día
// y el celular solo baja los días que muestra.

const fs = require('fs');
const path = require('path');
const { traerEdicion } = require('./fetch');

const RAIZ = path.join(__dirname, '..');
const F_FEEDS = path.join(RAIZ, 'feeds.json');
const F_ARCHIVO = path.join(RAIZ, 'datos', 'archivo.json');
const D_DATA = path.join(RAIZ, 'docs', 'data');
const D_DIAS = path.join(D_DATA, 'dias');

function leerJson(f, porDefecto) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return porDefecto; }
}
// Solo reescribe si cambió: así el commit diario toca únicamente lo que de verdad es nuevo.
function escribir(f, obj, sangria) {
  const txt = JSON.stringify(obj, null, sangria) + '\n';
  if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === txt) return false;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', txt);
  fs.renameSync(f + '.tmp', f);
  return true;
}

// Solo lo que el sitio necesita mostrar (el archivo interno guarda además `traido`).
const publico = a => ({ id: a.id, url: a.url, titulo: a.titulo, resumen: a.resumen, imagen: a.imagen, blog: a.blog, fecha: a.fecha, edicion: a.edicion });

(async () => {
  const config = leerJson(F_FEEDS, null);
  if (!config) throw new Error('No se pudo leer feeds.json');
  const t0 = Date.now();
  const r = await traerEdicion(config, leerJson(F_ARCHIVO, null));

  // Un blog borrado de feeds.json se va del sitio con todos sus artículos, también de días
  // pasados (pedido de René, 15 dic 2026, al cambiar la lista de blogs). Uno apagado con
  // activo:false NO se borra: solo deja de traer cosas nuevas.
  const conocidos = new Set(config.feeds.map(f => f.id));
  let borrados = 0;
  for (const [id, a] of Object.entries(r.archivo.articulos)) {
    if (!conocidos.has(a.blog)) { delete r.archivo.articulos[id]; borrados++; }
  }

  escribir(F_ARCHIVO, r.archivo, 1);

  const porDia = {};
  for (const a of Object.values(r.archivo.articulos)) (porDia[a.edicion] = porDia[a.edicion] || []).push(a);
  const fechas = Object.keys(porDia).sort().reverse();
  let tocados = 0;
  for (const f of fechas) {
    const arts = porDia[f].sort((a, b) => (b.fecha || b.traido).localeCompare(a.fecha || a.traido)).map(publico);
    if (escribir(path.join(D_DIAS, f + '.json'), arts)) tocados++;
  }
  // Un día que se quedó sin artículos (porque eran todos de blogs borrados) se va también.
  for (const f of fs.existsSync(D_DIAS) ? fs.readdirSync(D_DIAS) : []) {
    if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && !porDia[f.slice(0, 10)]) { fs.unlinkSync(path.join(D_DIAS, f)); tocados++; }
  }

  escribir(path.join(D_DATA, 'indice.json'), {
    generado: new Date().toISOString(),
    ultimaEdicion: r.edicion,
    dias: fechas.map(f => ({ fecha: f, n: porDia[f].length })),
    feeds: config.feeds.map(f => ({ id: f.id, nombre: f.nombre, color: f.color, activo: f.activo !== false })),
    reporte: r.reporte
  }, 1);

  const seg = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`Edición ${r.edicion}: ${r.nuevos} artículos nuevos en ${seg} s` + (r.sinImagen ? ` (${r.sinImagen} sin imagen)` : '') + ` · ${tocados} día(s) actualizados` + (borrados ? ` · ${borrados} de blogs borrados` : ''));
  for (const f of r.reporte) console.log(`  ${f.ok ? '✓' : '✗'} ${f.id.padEnd(14)} ${f.ok ? `${f.nuevos} nuevos de ${f.enFeed}` : f.error}`);

  // Que la Action se marque en rojo solo si no se pudo leer NINGÚN blog (algo grave);
  // fallas sueltas quedan en el reporte y el sitio las muestra al pie.
  if (r.reporte.length && r.reporte.every(f => !f.ok)) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
