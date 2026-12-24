import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { consultarFuentesBcvOficial } from "../src/tasa-bcv";
import { esFeriadoBancarioVe, estadoSemaforoTasaBcv } from "../public/dinero.js";

test("Cotizave API v2: respaldo y validación cruzada con X-API-Key sin gastar cuota si bcv.org.ve + DolarApi responden", async () => {
  // 1) Si bcv.org.ve y DolarApi responden, Cotizave NO se consulta (ahorra cuota mensual)
  let llamoCotizave = 0;
  const resOk = await consultarFuentesBcvOficial(
    async (input) => {
      const url = String(input);
      if (url.includes("bcv.org.ve")) {
        return new Response(
          `<html><body><div id="dolar"><strong>948,9664</strong></div><span>Fecha Valor: <span class="date-display-single" content="2026-12-23T00:00:00-04:00">23 Diciembre 2026</span></span></body></html>`,
          { status: 200 }
        );
      }
      if (url.includes("dolarapi.com")) {
        return new Response(JSON.stringify({ promedio: 948.97, fechaActualizacion: "2026-12-23T00:00:00-04:00" }), { status: 200 });
      }
      if (url.includes("cotizave.com")) {
        llamoCotizave++;
        return new Response(JSON.stringify({ rate: 948.9664, updated_at: "2026-12-23T04:00:00Z" }), { status: 200 });
      }
      return new Response("off", { status: 503 });
    },
    { cotizaveApiKey: "ctz_test_dummy_key_0000" }
  );
  assert.ok(resOk);
  assert.equal(resOk.fuente, "BCV Oficial (bcv.org.ve)");
  assert.equal(resOk.confirmada_doble, true);
  assert.equal(llamoCotizave, 0);

  // 2) Si bcv.org.ve y DolarApi fallan, Cotizave responde con X-API-Key y parsea fecha_valor de 04:00:00Z (00:00 VET)
  let headerRecibido = "";
  const resCotizave = await consultarFuentesBcvOficial(
    async (input, init) => {
      const url = String(input);
      if (url.includes("cotizave.com")) {
        headerRecibido = new Headers(init?.headers).get("X-API-Key") || "";
        return new Response(
          JSON.stringify({ market: "reference", currency: "USD", rate: 948.9664, updated_at: "2026-12-23T04:00:00Z", stale: false }),
          { status: 200 }
        );
      }
      return new Response("error", { status: 502 });
    },
    { cotizaveApiKey: "ctz_test_dummy_key_1234" }
  );
  assert.ok(resCotizave);
  assert.equal(headerRecibido, "ctz_test_dummy_key_1234");
  assert.equal(resCotizave.fuente, "BCV Oficial (Cotizave API)");
  assert.equal(resCotizave.tasa_bcv, "948.9664");
  assert.equal(resCotizave.fecha_valor, "2026-12-23");
  assert.equal(resCotizave.fecha_valor_asumida, 0);

  // 3) Si bcv.org.ve falla y responden DolarApi + Cotizave coincidentes -> doble confirmación sin llamar PyDolarVE
  let llamoPyDolar = 0;
  const resCruce = await consultarFuentesBcvOficial(
    async (input) => {
      const url = String(input);
      if (url.includes("dolarapi.com")) {
        return new Response(JSON.stringify({ promedio: 948.9664, fechaActualizacion: "2026-12-23T00:00:00-04:00" }), { status: 200 });
      }
      if (url.includes("cotizave.com")) {
        return new Response(JSON.stringify({ rate: 948.97, updated_at: "2026-12-23T04:00:00Z" }), { status: 200 });
      }
      if (url.includes("pydolarve.org")) {
        llamoPyDolar++;
        return new Response("err", { status: 502 });
      }
      return new Response("ssl err", { status: 526 });
    },
    { cotizaveApiKey: "ctz_test_dummy_key_5678" }
  );
  assert.ok(resCruce);
  assert.equal(resCruce.fuente, "BCV Oficial (DolarApi VE)");
  assert.equal(resCruce.confirmada_doble, true);
  assert.equal(resCruce.fuente_confirmacion, "BCV Oficial (Cotizave API)");
  assert.equal(llamoPyDolar, 0);
});

test("Calendario bancario SUDEBAN 2026-2027 y fechaLocal sin desfase UTC-4", () => {
  // 24/12/2026 (Nochebuena) con tasa 2026-12-23 -> amarillo automático
  const navidadVispera = Date.UTC(2026, 11, 24, 10, 33, 0);
  const r24 = estadoSemaforoTasaBcv("948.97", "2026-12-23", navidadVispera);
  assert.equal(r24.estado, "amarillo");
  assert.equal(r24.etiqueta, "Feriado BCV");

  // 24/12/2026 con tasa vieja 2026-12-22 -> rojo
  assert.equal(estadoSemaforoTasaBcv("948.00", "2026-12-22", navidadVispera).estado, "rojo");

  // 25/12/2026 (Navidad) y 26/12/2026 (sábado) con tasa 2026-12-23 -> amarillo
  assert.equal(estadoSemaforoTasaBcv("948.97", "2026-12-23", Date.UTC(2026, 11, 25, 14, 0, 0)).estado, "amarillo");
  assert.equal(estadoSemaforoTasaBcv("948.97", "2026-12-23", Date.UTC(2026, 11, 26, 14, 0, 0)).estado, "amarillo");

  // 28/12/2026 (lunes hábil) con tasa 2026-12-23 -> rojo hasta actualizar
  assert.equal(estadoSemaforoTasaBcv("948.97", "2026-12-23", Date.UTC(2026, 11, 28, 14, 0, 0)).estado, "rojo");

  // Fechas clave SUDEBAN 2026 y 2027
  assert.equal(esFeriadoBancarioVe("2026-12-31"), true);
  assert.equal(esFeriadoBancarioVe("2027-01-11"), true); // Reyes trasladado
  assert.equal(esFeriadoBancarioVe("2027-02-08"), true); // Carnaval 2027
  assert.equal(esFeriadoBancarioVe("2027-03-26"), true); // Viernes Santo 2027
  assert.equal(esFeriadoBancarioVe("2027-11-01"), true); // Todos los Santos 2027
  assert.equal(esFeriadoBancarioVe("2026-12-28"), false);

  // fechaLocal maneja fecha pura YYYY-MM-DD sin restar 4 horas
  const comunJs = fs.readFileSync("public/comun.js", "utf8");
  assert.match(comunJs, /const soloFecha = s\.match\(\/\^\(\\d\{4\}\)-\(\\d\{2\}\)-\(\\d\{2\}\)\$\/\);/);
  assert.match(comunJs, /return `\$\{soloFecha\[3\]\}\/\$\{soloFecha\[2\]\}\/\$\{soloFecha\[1\]\}`;/);
});
