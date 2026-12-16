// fetch.js — trae los feeds, saca imagen y resumen de cada artículo, y los suma al archivo.
// No sabe nada del servidor ni de la interfaz: recibe la config y el archivo, devuelve el
// archivo actualizado + un reporte por blog. Así la misma pieza sirve después para la
// prueba B (GitHub Actions) copiándola tal cual.

const { XMLParser } = require('fast-xml-parser');

// Algunos sitios (80 Level, Creative Bloq) responden distinto a un cliente "raro";
// con un User-Agent de navegador común se comportan igual que al abrirlos a mano.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  processEntities: true,
  htmlEntities: true,
  trimValues: true
});

// ---------- fechas en hora de Lima (UTC-5 fijo, Perú no tiene horario de verano) ----------

function enLima(d) { return new Date((d || new Date()).getTime() - 5 * 3600e3); }
function fechaLima(d) { return enLima(d).toISOString().slice(0, 10); }

// Día al que va un artículo nuevo: la fecha de Lima en que se trajo. Hasta el 15 dic 2026 el
// día arrancaba a las 6:30 (había UNA edición diaria a esa hora); con la actualización cada
// hora, lo traído de madrugada ya es del día nuevo.
function edicionVigente(ahora) {
  return fechaLima(ahora);
}

// ---------- utilidades de texto ----------

const NOMBRADAS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', eacute: 'é', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', copy: '©', reg: '®', trade: '™' };

function decodificar(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&([a-z]+);/gi, (m, n) => NOMBRADAS[n.toLowerCase()] ?? m);
}

function texto(v) {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return texto(v[0]);
  if (typeof v === 'object') return texto(v['#text'] ?? '');
  return '';
}

function lista(v) { return v == null ? [] : Array.isArray(v) ? v : [v]; }

function sinHtml(html) {
  return decodificar(String(html || '')
    .replace(/<(script|style|figure|figcaption)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

// Resumen: el description del feed, sin HTML ni las colas automáticas de WordPress,
// recortado en una palabra. La interfaz lo corta visualmente a ~2 líneas; acá se manda
// un poco más para que en desktop (líneas más largas) no quede corto.
function resumir(html, titulo) {
  let t = sinHtml(html)
    .replace(/\s*The (post|article) .{0,300}? appeared first on .{0,120}?\s*\.?\s*$/i, '')
    // Colossal mete un pedido de membresía en cada description.
    .replace(/\s*Do stories and artists like this matter to you\?.*?per month\.?/i, '')
    .replace(/\s*Become a [\w ]{1,40} Member today[^.]*\.?/i, '')
    // Blender Nation termina cada resumen con el link "Source".
    .replace(/\s+Source\s*$/i, '')
    // Relleno de Substack (visto en Fashion Neurosis, 16 dic 2026): la lista "Follow and review
    // us on Apple Podcasts · Follow and rate us on Spotify…" y el pedido de suscripción. Si no
    // queda nada, la nota va sin resumen (mejor que mostrar el relleno).
    .replace(/^(?:\s*(?:Follow and (?:review|rate) us on|Watch and subscribe on|Listen on|Follow us on)\s+(?:Apple Podcasts|Spotify|YouTube|Instagram|TikTok)(?:\s*(?:and|,)\s*(?:Instagram|TikTok|YouTube))*\.?)+/i, '')
    .replace(/[^.]*\bis a reader-supported publication\.[^.]*(?:subscriber|subscription)\.?/i, '')
    .replace(/\s*(Continue reading|Read more|Leer más)\b.*$/i, '')
    .replace(/\[(…|\.\.\.)\]\s*$/, '…')
    .trim();
  if (titulo && t.toLowerCase().startsWith(titulo.toLowerCase())) t = t.slice(titulo.length).replace(/^[\s:–—-]+/, '');
  if (t.length > 280) t = t.slice(0, 280).replace(/\s+\S*$/, '') + '…';
  return t;
}

// ---------- URLs ----------

// id de un artículo = su URL normalizada (dedupe acordado). Sin www, sin #, sin
// parámetros de tracking, sin barra final: la misma nota con utm_ distintos es una sola.
function normalizarUrl(u) {
  try {
    const x = new URL(String(u).trim());
    x.hash = '';
    x.hostname = x.hostname.toLowerCase().replace(/^www\./, '');
    for (const k of [...x.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|ref$|source$)/i.test(k)) x.searchParams.delete(k);
    }
    x.protocol = 'https:';
    return x.toString().replace(/\/$/, '');
  } catch { return String(u || '').trim(); }
}

function absoluta(u, base) {
  try { return new URL(decodificar(u), base).toString(); } catch { return ''; }
}

// ---------- imagen ----------

const ES_IMAGEN = /\.(jpe?g|png|webp|gif|avif)(\?|$)/i;
// Píxeles de tracking, avatares y emojis que aparecen como <img> en los feeds.
const BASURA = /(feedburner|pixel|gravatar|emoji|\/smilies\/|1x1|spacer|blank\.gif|doubleclick|stats\.wp)/i;

function imagenDelItem(item, base) {
  const cands = [];
  const medias = [...lista(item['media:content']), ...lista(item['media:group']).flatMap(g => lista(g['media:content']))];
  for (const m of medias) {
    const url = m['@_url'];
    if (!url) continue;
    const esImg = m['@_medium'] === 'image' || /^image\//.test(m['@_type'] || '') || ES_IMAGEN.test(url);
    if (esImg) cands.push({ url, w: +m['@_width'] || 0 });
  }
  if (cands.length) { cands.sort((a, b) => b.w - a.w); return absoluta(cands[0].url, base); }
  for (const t of lista(item['media:thumbnail'])) if (t['@_url']) return absoluta(t['@_url'], base);
  for (const e of lista(item.enclosure)) {
    if (e['@_url'] && (/^image\//.test(e['@_type'] || '') || ES_IMAGEN.test(e['@_url']))) return absoluta(e['@_url'], base);
  }
  for (const campo of ['content:encoded', 'content', 'description', 'summary']) {
    const html = texto(item[campo]);
    const re = /<img\b[^>]*?\ssrc=["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(html))) {
      if (!BASURA.test(m[1])) return absoluta(m[1], base);
    }
  }
  return '';
}

// Fallback acordado: si el feed no trae imagen, abrir el artículo y leer og:image
// (o twitter:image). Tolera cualquier orden de atributos en el <meta>.
function imagenDeHtml(html, base) {
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  for (const clave of ['og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) {
    for (const tag of metas) {
      const prop = (tag.match(/\b(?:property|name)=["']([^"']+)["']/i) || [])[1];
      if (!prop || prop.toLowerCase() !== clave) continue;
      const cont = (tag.match(/\bcontent=["']([^"']*)["']/i) || [])[1];
      if (cont && cont.trim()) return absoluta(cont.trim(), base);
    }
  }
  return '';
}

// ---------- red ----------

async function traerTexto(url, ms) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept': 'application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(ms || 20000)
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

async function enTandas(items, n, fn) {
  let i = 0;
  const trabajadores = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  });
  await Promise.all(trabajadores);
}

// ---------- un feed ----------

function itemsDe(xml) {
  const doc = parser.parse(xml);
  if (doc.rss) return { tipo: 'rss', items: lista(doc.rss.channel && doc.rss.channel.item) };
  if (doc['rdf:RDF']) return { tipo: 'rss', items: lista(doc['rdf:RDF'].item) };
  if (doc.feed) return { tipo: 'atom', items: lista(doc.feed.entry) };
  throw new Error('no parece un feed RSS/Atom');
}

function linkDe(item, tipo) {
  if (tipo === 'atom') {
    const links = lista(item.link);
    const alt = links.find(l => !l['@_rel'] || l['@_rel'] === 'alternate') || links[0];
    return alt ? (alt['@_href'] || texto(alt)) : '';
  }
  return texto(item.link) || (item.guid && item.guid['@_isPermaLink'] !== 'false' ? texto(item.guid) : '');
}

async function leerFeed(feed, maxDias, ahora) {
  // 80 Level a veces contesta una página HTML en vez del feed (visto el 4 dic 2026 al
  // pedirlo varias veces seguidas); un segundo intento unos segundos después suele andar.
  let tipo, items;
  for (let intento = 1; ; intento++) {
    try {
      ({ tipo, items } = itemsDe(await traerTexto(feed.url)));
      break;
    } catch (e) {
      if (intento >= 2) throw e;
      await new Promise(r => setTimeout(r, 4000));
    }
  }
  const limite = ahora.getTime() - maxDias * 86400e3;
  const out = [];
  for (const it of items) {
    const link = linkDe(it, tipo);
    if (!link) continue;
    if ((feed.excluir || []).some(x => link.includes(x))) continue;
    const fechaTxt = texto(it.pubDate) || texto(it['dc:date']) || texto(it.published) || texto(it.updated);
    const fecha = fechaTxt ? new Date(fechaTxt) : null;
    // Sin este tope, un feed congelado (CG Channel, sep 2024) o la primera traída
    // meterían artículos de hace meses en la edición de hoy.
    if (fecha && !isNaN(fecha) && fecha.getTime() < limite) continue;
    // e-flux marca las cursivas con asteriscos de Markdown: "Peter Wollen’s *Arrows of Desire*".
    // Fashion Neurosis termina cada título con " | Fashion Neurosis": repite el nombre del blog,
    // que la tarjeta ya muestra.
    const nombreBlog = String(feed.nombre || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const titulo = sinHtml(texto(it.title)).replace(/\*([^*\s][^*]*?)\*/g, '$1')
      .replace(nombreBlog ? new RegExp('\\s+[|–—-]\\s+' + nombreBlog + '\\b.*$', 'i') : /$^/, '');
    out.push({
      id: normalizarUrl(link),
      url: link.trim(),
      titulo,
      // Si la descripción queda vacía tras limpiarla (solo traía relleno), se prueba con el cuerpo.
      resumen: resumir(texto(it.description) || texto(it.summary), titulo) || resumir(texto(it['content:encoded']) || texto(it.content), titulo),
      imagen: imagenDelItem(it, link),
      blog: feed.id,
      fecha: fecha && !isNaN(fecha) ? fecha.toISOString() : null
    });
  }
  return out;
}

// ---------- blogs sin feed: leer la portada ----------
// Para los que no tienen feed usable (LWLies: el feed redirige a sí mismo; Brand New:
// error 500, ambos vistos el 4 dic 2026). Se buscan en la portada los links que matcheen
// `patron`, y de cada artículo NUEVO se abre la página para leer título, imagen, resumen
// y fecha de sus <meta>. Lo ya visto no se vuelve a abrir.

const MESES = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function metasDe(html) {
  const m = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const k = (tag.match(/\b(?:property|name|itemprop)=["']([^"']+)["']/i) || [])[1];
    const v = (tag.match(/\bcontent=["']([^"']*)["']/i) || [])[1];
    if (k && v != null && !(k.toLowerCase() in m)) m[k.toLowerCase()] = decodificar(v).trim();
  }
  return m;
}

function fechaDePagina(html, metas) {
  const iso = metas['article:published_time'] || metas['datepublished'] ||
    (html.match(/"datePublished"\s*:\s*"([^"]+)"/) || [])[1];
  if (iso && !isNaN(new Date(iso))) return new Date(iso);
  // Brand New solo escribe la fecha en texto: "Nov. 30, 2026". La primera que aparece
  // es la del propio post (las de "relacionados" vienen más abajo).
  const t = html.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),\s+(20\d\d)\b/);
  if (t) return new Date(Date.UTC(+t[3], MESES[t[1].toLowerCase()], +t[2], 12));
  return null;
}

function tituloDePagina(html, metas) {
  const og = metas['og:title'] || metas['twitter:title'];
  // LWLies corta og:title con "…"; el título entero está en el "headline" del JSON-LD.
  if (og && /…$|\.\.\.$/.test(og)) {
    const h = (html.match(/"headline"\s*:\s*"((?:[^"\\]|\\.)+)"/) || [])[1];
    if (h) { try { return decodificar(JSON.parse('"' + h + '"')); } catch { /* sigue con og */ } }
  }
  if (og) return og;
  // Brand New deja og:title vacío y pone el título en og:description.
  const d = metas['og:description'];
  if (d && d.length < 140) return d;
  return sinHtml((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+[|–—-]\s+[^|–—-]+$/, '');
}

async function leerPortada(feed, maxDias, ahora, archivo) {
  const html = await traerTexto(feed.url);
  const patron = new RegExp(feed.patron);
  const links = [];
  for (const m of html.matchAll(/href=["']([^"'#]+)["']/gi)) {
    const u = absoluta(m[1], feed.url);
    if (!patron.test(u) || (feed.excluir || []).some(x => u.includes(x))) continue;
    if (!links.includes(u)) links.push(u);
  }
  const limite = ahora.getTime() - maxDias * 86400e3;
  const porAbrir = links.slice(0, feed.max || 15).filter(u => {
    const id = normalizarUrl(u);
    return !archivo.articulos[id] && !(archivo.descartados || {})[id];
  });
  const arts = [], descartados = [];
  await enTandas(porAbrir, 4, async url => {
    try {
      const pag = await traerTexto(url, 15000);
      const metas = metasDe(pag);
      const fecha = fechaDePagina(pag, metas);
      // Viejos (la portada de Brand New también lista posts de hace meses): se anotan
      // como descartados para no volver a abrirlos en cada edición.
      if (fecha && fecha.getTime() < limite) { descartados.push(normalizarUrl(url)); return; }
      const titulo = tituloDePagina(pag, metas);
      arts.push({
        id: normalizarUrl(url),
        url,
        titulo,
        resumen: resumir(metas['og:description'] || metas['description'] || '', titulo),
        imagen: imagenDeHtml(pag, url),
        blog: feed.id,
        fecha: fecha ? fecha.toISOString() : null
      });
    } catch { /* un artículo que no abre no frena al resto */ }
  });
  // Un resumen que se repite en varios artículos del mismo blog es la descripción
  // genérica del sitio ("Opinions on corporate and brand identity work"), no un resumen.
  const veces = {};
  for (const a of arts) veces[a.resumen] = (veces[a.resumen] || 0) + 1;
  for (const a of arts) if (veces[a.resumen] > 1 || a.resumen === a.titulo) a.resumen = '';
  // Orden de la portada = orden de publicación cuando no hay fecha.
  arts.sort((a, b) => links.indexOf(a.url) - links.indexOf(b.url));
  return { arts, descartados };
}

// ---------- la edición ----------

// archivo = { version, ultimaEdicion, articulos: { [id]: articulo } }
// Devuelve { archivo, reporte }. Los artículos nuevos (id nunca visto) van a la edición
// vigente; los ya vistos no se repiten ni se modifican.
async function traerEdicion(config, archivo, opciones) {
  const ahora = (opciones && opciones.ahora) || new Date();
  const edicion = edicionVigente(ahora);
  archivo = archivo || { version: 1, ultimaEdicion: null, articulos: {} };
  archivo.descartados = archivo.descartados || {};
  const activos = config.feeds.filter(f => f.activo !== false);
  const reporte = [];
  const nuevos = [];

  await Promise.all(activos.map(async feed => {
    const r = { id: feed.id, ok: true, enFeed: 0, nuevos: 0, error: null };
    try {
      let arts;
      if (feed.tipo === 'portada') {
        const p = await leerPortada(feed, config.maxDiasAntiguedad || 7, ahora, archivo);
        arts = p.arts;
        for (const id of p.descartados) archivo.descartados[id] = fechaLima(ahora);
      } else {
        arts = await leerFeed(feed, config.maxDiasAntiguedad || 7, ahora);
      }
      r.enFeed = arts.length;
      for (const a of arts) {
        if (archivo.articulos[a.id] || nuevos.some(n => n.id === a.id)) continue;
        nuevos.push(a);
        r.nuevos++;
      }
    } catch (e) {
      r.ok = false;
      r.error = String(e && e.message || e);
    }
    reporte.push(r);
  }));

  // og:image solo para los nuevos que vinieron sin imagen (de a 4, para no martillar los sitios).
  const sinImagen = nuevos.filter(a => !a.imagen);
  await enTandas(sinImagen, 4, async a => {
    try { a.imagen = imagenDeHtml(await traerTexto(a.url, 12000), a.url); } catch { /* queda el placeholder */ }
  });

  const traido = ahora.toISOString();
  for (const a of nuevos) archivo.articulos[a.id] = { ...a, edicion, traido };
  archivo.ultimaEdicion = edicion;
  reporte.sort((a, b) => a.id.localeCompare(b.id));
  return { archivo, reporte, edicion, nuevos: nuevos.length, sinImagen: nuevos.filter(a => !a.imagen).length };
}

module.exports = { traerEdicion, edicionVigente, fechaLima, normalizarUrl, imagenDeHtml, resumir };
