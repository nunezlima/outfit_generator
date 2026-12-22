import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classify } from '../sync';

describe('sincronización: qué errores se reintentan', () => {
  beforeEach(() => vi.stubGlobal('navigator', { onLine: true }));
  afterEach(() => vi.unstubAllGlobals());

  it('un rechazo del servidor es definitivo aunque su mensaje parezca de red', () => {
    // closets_guard_delete pone el nombre del armario en el mensaje (23503 → 409).
    for (const name of ['Network room', 'Fetch', 'Timeout', 'Bodega aborted', 'Load failed']) {
      const err = { code: '23503', message: `El armario "${name}" todavía tiene prendas: muévelas a otro armario antes de eliminarlo.` };
      expect(classify(err, 409).transient, name).toBe(false);
    }
  });

  it('los fallos de red se siguen reintentando', () => {
    // postgrest-js: la petición no llegó o falló al leer la respuesta (estado 0, código vacío).
    expect(classify({ code: '', message: 'TypeError: Failed to fetch' }, 0).transient).toBe(true);
    // Una respuesta que no es JSON (p. ej. de un proxy) conserva su estado y no
    // trae código: ahí el texto sigue contando.
    expect(classify({ message: '<html>Network error</html>' }, 400).transient).toBe(true);
    // Storage sin respuesta: sin estado ni código.
    expect(classify({ message: 'Load failed' }).transient).toBe(true);
    // Sin conexión, cualquier error se reintenta.
    vi.stubGlobal('navigator', { onLine: false });
    expect(classify({ code: '23514', message: 'viola una restricción' }, 400).transient).toBe(true);
  });

  it('401, 408, 429 y 5xx se reintentan; los demás rechazos son definitivos', () => {
    for (const st of [401, 408, 429, 500, 503]) expect(classify({ code: 'PGRST000', message: 'x' }, st).transient, String(st)).toBe(true);
    for (const st of [400, 403, 404, 409]) expect(classify({ code: '23514', message: 'x' }, st).transient, String(st)).toBe(false);
  });
});
