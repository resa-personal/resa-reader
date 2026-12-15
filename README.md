# resa-reader

Lector diario de blogs curados. Una GitHub Action trae la edición todos los días a las 6:30 (Lima)
y GitHub Pages la publica.

- `feeds.json`: los blogs. Para sumar uno, copiá un bloque y cambiá id/nombre/url/color.
- `scripts/`: el motor (`fetch.js`), el generador de la edición (`edicion.js`) y una vista previa local (`servir-local.js`).
- `docs/`: el sitio que publica Pages. `docs/data/` lo escribe la Action; no se edita a mano.
- `datos/archivo.json`: todo lo ya visto, para no repetir artículos.
- `.github/workflows/edicion.yml`: la Action diaria.

En esta PC: `npm run edicion` trae una edición; `npm run ver` abre la vista previa en http://127.0.0.1:4032/.
