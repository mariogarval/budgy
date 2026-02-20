# Analizador de gastos hormiga (MVP)

Aplicación web estática para:

- Cargar **estados de cuenta en PDF** y **screenshots de pagos**.
- Extraer texto (PDF.js y OCR con Tesseract.js).
- Detectar transacciones con fecha, descripción, tipo e importe.
- Consolidar múltiples cuentas/fuentes en una sola vista.
- Señalar gastos hormiga recurrentes.
- Generar un presupuesto sugerido por categoría.
- Preguntar sólo cuando hay baja certeza (duplicados potenciales).

## Ejecutar localmente

```bash
python3 -m http.server 4173
```

Luego abre `http://localhost:4173`.

> Nota: Al ser un MVP heurístico, algunos bancos requerirán ajustar reglas de parsing.
