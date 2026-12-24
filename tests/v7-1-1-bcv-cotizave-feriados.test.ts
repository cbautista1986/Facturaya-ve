import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { consultarFuentesBcvOficial } from "../src/tasa-bcv";
import { calcularPascuaUtc, esFeriadoBancarioVe, estadoSemaforoTasaBcv, obtenerFeriadosSudebanAnio } from "../public/dinero.js";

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

test("Calendario bancario perpetuo (Computus Pascua + regla lunes SUDEBAN para 2028, 2029, 2030 y 2035)", () => {
  // Pascuas astronómicas gregorianas conocidas
  assert.equal(new Date(calcularPascuaUtc(2026)).toISOString().slice(0, 10), "2026-04-05");
  assert.equal(new Date(calcularPascuaUtc(2027)).toISOString().slice(0, 10), "2027-03-28");
  assert.equal(new Date(calcularPascuaUtc(2028)).toISOString().slice(0, 10), "2028-04-16");
  assert.equal(new Date(calcularPascuaUtc(2029)).toISOString().slice(0, 10), "2029-04-01");
  assert.equal(new Date(calcularPascuaUtc(2030)).toISOString().slice(0, 10), "2030-04-21");

  // 2028: Carnaval Lun 28/02 y Mar 29/02 (año bisiesto!), Jueves Santo 13/04, Viernes Santo 14/04
  assert.equal(esFeriadoBancarioVe("2028-02-28"), true);
  assert.equal(esFeriadoBancarioVe("2028-02-29"), true);
  assert.equal(esFeriadoBancarioVe("2028-04-13"), true);
  assert.equal(esFeriadoBancarioVe("2028-04-14"), true);
  // Semáforo en Viernes Santo 2028 con tasa del miércoles 2028-04-12 -> amarillo automático
  assert.equal(
    estadoSemaforoTasaBcv("100.00", "2028-04-12", Date.UTC(2028, 3, 14, 15, 0, 0)).estado,
    "amarillo"
  );
  // 2028: Ascensión (16/04 + 43 = 2028-05-29 Lun), Corpus Christi (16/04 + 64 = 2028-06-19 Lun)
  assert.equal(esFeriadoBancarioVe("2028-05-29"), true);
  assert.equal(esFeriadoBancarioVe("2028-06-19"), true);
  // 2028: Reyes (06/01 Jue -> 10/01 Lun)
  assert.equal(esFeriadoBancarioVe("2028-01-10"), true);

  // 2030: Jueves Santo 18/04, Viernes Santo 19/04 (coincide con fecha patria), Carnaval 04/03 y 05/03
  assert.equal(esFeriadoBancarioVe("2030-03-04"), true);
  assert.equal(esFeriadoBancarioVe("2030-03-05"), true);
  assert.equal(esFeriadoBancarioVe("2030-04-18"), true);
  assert.equal(esFeriadoBancarioVe("2030-04-19"), true);

  // 2035: fijos y móviles siguen operando sin editar tablas
  assert.equal(esFeriadoBancarioVe("2035-12-24"), true);
  assert.ok(obtenerFeriadosSudebanAnio(2035).size >= 10);
  // Día hábil común futuro sigue dando no-feriado
  assert.equal(esFeriadoBancarioVe("2028-04-12"), false);
});
