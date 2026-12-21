import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { DB, sql, sqlJson, useLocalSupabase } from "./helpers/supabaseLocal";

// E2E del módulo de propiedades, propietarios e inquilinos contra una base
// Postgres LOCAL con las migraciones reales (ver tests/fixtures/README.md).
// Sin GESTION_DB estos tests se saltean: nunca tocan producción.

test.skip(!DB, "Requiere GESTION_DB (base Postgres local). Ver tests/fixtures/README.md");
test.describe.configure({ mode: "serial" });

const RUN = Date.now().toString().slice(-6);
const dniBase = 10_000_000 + Number(RUN) * 10; // DNI únicos por corrida (siempre 8 dígitos)

function nuevoLote(direccion: string, piso: string, depto: string, inquilinos: object[], nuevos: object[], existentes: object[] = []) {
  const inm = sqlJson<{ id: number }>(`SELECT to_json(inmueble_obtener_o_crear('${direccion}', '${piso}', '${depto}'))`, "authenticated");
  const sols = sqlJson<Array<{ id: number; token: string; tipo: string }>>(
    `SELECT coalesce(json_agg(t), '[]') FROM solicitudes_crear_lote(${inm.id}, '${JSON.stringify(inquilinos)}', '${JSON.stringify(existentes)}', '${JSON.stringify(nuevos)}') t`,
    "authenticated"
  );
  return { inmuebleId: inm.id, sols };
}

async function completarDatosPersonales(page: Page, d: { nombre: string; apellido: string; dni: string }) {
  await page.getByPlaceholder("María", { exact: true }).fill(d.nombre);
  await page.getByPlaceholder("González", { exact: true }).fill(d.apellido);
  await page.getByPlaceholder("28123456", { exact: true }).fill(d.dni);
  await page.getByPlaceholder("27-28123456-4", { exact: true }).fill(`20-${d.dni}-3`);
  await page.locator('input[type="date"]').fill("1970-05-10");
  await page.locator("select").first().selectOption("casado");
  await page.getByPlaceholder("Juan", { exact: true }).fill("Laura");
  await page.getByPlaceholder("García", { exact: true }).fill("Sosa");
  await page.getByRole("button", { name: /Siguiente/ }).click();
}

const DNI_IMG = path.join(__dirname, "fixtures", "dni-prueba.jpg");
const URL_DNI = (sol: number, lado: string) => `https://x/storage/v1/object/public/solicitudes-docs/solicitud-${sol}/persona-1/${lado}-1.jpg`;

/** Carga una foto del DNI con el mismo componente que usan los inquilinos. */
async function cargarFotoDni(page: Page, lado: "Frente" | "Dorso") {
  const bloque = page.locator("div.border.bg-white.overflow-hidden", { hasText: `DNI ${lado}` });
  await bloque.locator('input[type="file"]').setInputFiles(DNI_IMG);
  // Sin detección automática de bordes (OpenCV bloqueado en el test) aparece el recorte manual.
  const sinCorregir = bloque.getByRole("button", { name: /Usar sin corregir/ });
  const confirmar = bloque.getByRole("button", { name: /Confirmar documento/ });
  await expect(sinCorregir.or(confirmar)).toBeVisible({ timeout: 15_000 });
  if (await sinCorregir.isVisible()) await sinCorregir.click();
  await confirmar.click();
  await expect(bloque.getByRole("button", { name: /Cambiar foto/ })).toBeVisible({ timeout: 15_000 });
}

/** Completa como anon (vía las funciones públicas) el formulario de un propietario. */
function completarPropietarioPorSql(sol: { id: number; token: string }, d: { nombre: string; apellido: string; dni: string }) {
  const datos = {
    nombre: d.nombre, apellido: d.apellido, dni: d.dni, cuit_cuil: `20-${d.dni}-1`, fecha_nacimiento: "1970-01-01",
    estado_civil: "soltero", dom_calle: "Mitre", dom_numero: "1", dom_localidad: "Morón", dom_provincia: "Buenos Aires",
    dom_cp: "1708", telefono_particular: "011 1", celular: "11 1", email: "x@mail.com",
    dni_frente_url: URL_DNI(sol.id, "frente"), dni_dorso_url: URL_DNI(sol.id, "dorso"), completada: true,
  };
  sql(`SELECT ficha_guardar(${sol.id}, '${sol.token}', 1, '${JSON.stringify(datos)}'); SELECT ficha_finalizar(${sol.id}, '${sol.token}')`, "anon");
}

async function completarDomicilio(page: Page) {
  await expect(page.getByRole("heading", { name: "Domicilio", exact: true })).toBeVisible();
  await page.getByPlaceholder("Av. Álvarez Thomas", { exact: true }).fill("Cabildo");
  await page.getByPlaceholder("1234", { exact: true }).fill("100");
  await page.getByPlaceholder("Ramos Mejía", { exact: true }).fill("CABA");
  await page.getByPlaceholder("1704", { exact: true }).fill("1426");
  await page.getByPlaceholder("011 4xxx-xxxx", { exact: true }).fill("011 4444-5555");
  await page.getByPlaceholder("11 xxxx-xxxx", { exact: true }).fill("11 5555-6666");
  await page.getByPlaceholder("nombre@email.com", { exact: true }).fill("prop@mail.com");
  await page.getByRole("button", { name: /Siguiente/ }).click();
}

test.describe("Formulario público", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.includes("iPhone"), "Los inputs de WebKit móvil se prueban en tests/mobile.spec.ts");
    // Sin OpenCV (CDN externo): el componente cae al recorte manual.
    await page.route("https://docs.opencv.org/**", (r) => r.abort());
  });

  test("propietario nuevo: datos personales, domicilio y DNI (frente y dorso); queda registrado y vinculado", async ({ page }, testInfo) => {
    const dni = String(dniBase + testInfo.workerIndex + (testInfo.project.name.includes("Android") ? 1 : 0));
    const { inmuebleId, sols } = nuevoLote(`E2E Libertador ${RUN}`, "3", "B", [], [{ nombre_ref: "Dueño E2E" }]);
    const s = sols[0];
    await useLocalSupabase(page);
    await page.goto(`/ficha/index?id=${s.id}&t=${s.token}`);

    await expect(page.getByRole("heading", { name: "Ficha de Datos del Propietario" })).toBeVisible();
    await expect(page.getByText(`E2E Libertador ${RUN} · Piso 3 · Depto B`)).toBeVisible();
    await expect(page.getByText(/DNI \(frente y dorso\)/)).toBeVisible();
    await page.getByRole("button", { name: "Comenzar" }).click();

    await expect(page.getByText("Paso 1 de 4")).toBeVisible();
    await completarDatosPersonales(page, { nombre: "Roberto", apellido: "Martínez", dni });
    await completarDomicilio(page);

    // Documentación: el mismo componente de carga que los inquilinos (cámara o archivo/galería).
    await expect(page.getByRole("heading", { name: "Documentación", exact: true })).toBeVisible();
    await expect(page.getByText("Paso 3 de 4")).toBeVisible();
    await expect(page.getByRole("button", { name: /Tomar foto/ })).toHaveCount(2);
    await page.getByRole("button", { name: /Siguiente/ }).click();
    await expect(page.getByText("El DNI Frente es obligatorio")).toBeVisible();
    await cargarFotoDni(page, "Frente");
    await cargarFotoDni(page, "Dorso");
    await page.getByRole("button", { name: /Siguiente/ }).click();

    // Revisión: sin datos laborales ni habitacionales.
    await expect(page.getByRole("heading", { name: "Revisión", exact: true })).toBeVisible();
    await expect(page.getByText("Paso 4 de 4")).toBeVisible();
    await expect(page.getByText("Laboral", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Habitacional", { exact: true })).toHaveCount(0);
    await expect(page.getByText("✓ Cargado")).toHaveCount(2);
    await page.getByRole("button", { name: /Confirmar y enviar/ }).click();

    await expect(page.getByRole("heading", { name: "Declaración final" })).toBeVisible();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Finalizar solicitud" }).click();
    await expect(page.getByRole("heading", { name: "¡Solicitud enviada con éxito!" })).toBeVisible({ timeout: 20_000 });

    const prop = sqlJson<{ id: number; datos_completos: boolean; dni_frente_url: string; dni_dorso_url: string }>(
      `SELECT to_json(p) FROM propietarios p WHERE dni_normalizado = '${dni}'`);
    expect(prop.datos_completos).toBe(true);
    expect(prop.dni_frente_url).toContain(`/solicitudes-docs/solicitud-${s.id}/persona-1/frente-`);
    expect(prop.dni_dorso_url).toContain(`/solicitudes-docs/solicitud-${s.id}/persona-1/dorso-`);
    expect(sql(`SELECT count(*) FROM storage.objects WHERE name LIKE 'solicitud-${s.id}/persona-1/%'`)).toBe("2");
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE inmueble_id = ${inmuebleId} AND propietario_id = ${prop.id} AND desvinculado_at IS NULL`)).toBe("1");
    expect(sql(`SELECT estado || ',' || coalesce(propietario_id::text,'') FROM solicitudes WHERE id = ${s.id}`)).toBe(`completada,${prop.id}`);
    expect(sql(`SELECT (trabaja IS NULL AND empresa IS NULL AND alquila IS NULL)::text FROM fichas_personas WHERE solicitud_id = ${s.id}`)).toBe("true");
    expect(sql(`SELECT (pdf_url LIKE '%/solicitudes-docs/solicitud-${s.id}/%')::text FROM solicitudes WHERE id = ${s.id}`)).toBe("true");

    // El enlace usado ya no expone datos.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Solicitud completada con éxito" })).toBeVisible();
  });

  test("inquilino: el formulario mantiene todos sus pasos (laboral después del domicilio)", async ({ page }) => {
    const { sols } = nuevoLote(`E2E Inquilinos ${RUN}`, "", "", [{ nombre_ref: "Inq" }], []);
    const s = sols[0];
    await useLocalSupabase(page);
    await page.goto(`/ficha/index?id=${s.id}&t=${s.token}`);
    await expect(page.getByRole("heading", { name: "Ficha de Datos Personales" })).toBeVisible();
    await page.getByRole("button", { name: "Comenzar" }).click();
    await expect(page.getByText("Paso 1 de 6")).toBeVisible();
    await completarDatosPersonales(page, { nombre: "Carla", apellido: "Gómez", dni: "29888777" });
    await completarDomicilio(page);
    await expect(page.getByRole("heading", { name: "Datos laborales", level: 2 })).toBeVisible();
    await expect(page.getByText("Paso 3 de 6")).toBeVisible();
    // Se autoguardó en la base a través de la función con token
    expect(sql(`SELECT paso_completado || ',' || dom_calle FROM fichas_personas WHERE solicitud_id = ${s.id}`)).toBe("2,Cabildo");
  });

  test("enlaces anteriores siguen funcionando y un token incorrecto no muestra nada", async ({ page }) => {
    // Solicitud creada "a la antigua" (sin propiedad): se agrupa sola por dirección.
    const s = sqlJson<{ id: number; token: string; inmueble_id: number }>(
      `WITH r AS (INSERT INTO solicitudes (direccion, cantidad_personas) VALUES ('E2E Legacy ${RUN}', 2) RETURNING *) SELECT to_json(r) FROM r`);
    expect(s.inmueble_id).toBeGreaterThan(0);
    await useLocalSupabase(page);
    await page.goto(`/ficha/index?id=${s.id}&t=${s.token}`);
    await expect(page.getByText("2 personas")).toBeVisible();

    await page.goto(`/ficha/index?id=${s.id}&t=00000000-0000-0000-0000-000000000000`);
    await expect(page.getByRole("heading", { name: "Solicitud no encontrada" })).toBeVisible();
  });
});

test.describe("Panel de administración", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "Desktop Chrome", "Flujo de panel: se prueba en escritorio; el responsive se revisa aparte");
  });

  const dniExistente = String(dniBase + 7);
  let propExistenteId = 0;
  const propSel = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: /Propietarios/ }) });
  const inqSel = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: /Inquilinos/ }) });

  async function abrirPropiedad(page: Page, direccion: string) {
    await page.goto("/admin");
    await page.getByRole("button", { name: "Solicitudes de datos" }).click();
    await page.getByPlaceholder(/Buscar por dirección/).fill(direccion);
    await page.getByRole("button", { name: new RegExp(direccion) }).first().click();
    await expect(page.getByRole("heading", { name: direccion, level: 2 })).toBeVisible();
  }

  test("nueva solicitud en una pantalla: dirección + nombre + cantidad, con propietario nuevo y existente", async ({ page }) => {
    // Propietario ya registrado (datos y DNI completos) y vinculado a otra propiedad.
    propExistenteId = Number(sql(`
      WITH p AS (INSERT INTO propietarios (nombre, apellido, dni, cuit_cuil, fecha_nacimiento, estado_civil, dom_calle, dom_numero,
        dom_localidad, dom_provincia, dom_cp, telefono_particular, celular, email, dni_frente_url, dni_dorso_url)
        VALUES ('Ana', 'Existente${RUN}', '${dniExistente}', '27-1-1', '1980-01-01', 'soltero', 'Mitre', '1', 'Morón', 'Buenos Aires',
        '1708', '011 1111-1111', '11 1111-1111', 'ana@mail.com', '${URL_DNI(0, "frente")}', '${URL_DNI(0, "dorso")}') RETURNING id)
      SELECT id FROM p`, "authenticated"));
    sql(`INSERT INTO storage.objects (bucket_id, name) VALUES ('solicitudes-docs', 'solicitud-0/persona-1/frente-1.jpg'), ('solicitudes-docs', 'solicitud-0/persona-1/dorso-1.jpg')`);
    const primera = sqlJson<{ id: number }>(`SELECT to_json(inmueble_obtener_o_crear('E2E Primera ${RUN}'))`, "authenticated");
    sql(`INSERT INTO inmueble_propietarios (inmueble_id, propietario_id, origen) VALUES (${primera.id}, ${propExistenteId}, 'manual')`, "authenticated");

    await useLocalSupabase(page, { admin: true });
    await page.goto("/admin");
    await page.getByRole("button", { name: "Solicitudes de datos" }).click();
    await page.getByRole("button", { name: /Generar nueva solicitud/ }).click();

    // Todo en una sola pantalla
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Dirección \(calle/).fill(`E2E Segunda ${RUN}`);
    await dialog.getByLabel(/Piso/).fill("2");
    await dialog.getByLabel(/Depto/).fill("C");
    await dialog.getByLabel(/Nombre de referencia/).fill("Familia Pérez");
    await dialog.getByRole("button", { name: "2", exact: true }).click();
    await expect(dialog.getByText("Propietarios", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Continuar sin propietario/ })).toHaveAttribute("aria-pressed", "true");

    await dialog.getByRole("button", { name: /Solicitar datos a un propietario nuevo/ }).click();
    await dialog.getByLabel("Referencia del propietario nuevo 1").fill("Dueño nuevo");
    await dialog.getByRole("button", { name: /Asignar propietario existente/ }).click();
    await dialog.getByPlaceholder(/Buscar por nombre, apellido o DNI/).fill(dniExistente);
    await dialog.getByRole("button", { name: new RegExp(`Ana Existente${RUN}`) }).click();
    await expect(dialog.getByText("Datos completos")).toBeVisible();
    await dialog.getByRole("button", { name: "Generar 2 enlaces" }).click();

    // Enlaces independientes (inquilinos y propietario) para copiar y compartir
    await expect(dialog.getByText("2 enlaces generados")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Copiar link/ })).toHaveCount(2);
    await expect(dialog.getByRole("link", { name: "WhatsApp" })).toHaveCount(2);
    const links = await dialog.getByRole("link", { name: /Ver link/ }).evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
    expect(new Set(links).size).toBe(2);
    await expect(dialog.getByText(`Ana Existente${RUN}`)).toBeVisible();
    await expect(dialog.getByText("Vinculado", { exact: true })).toBeVisible();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await dialog.getByRole("button", { name: /Copiar link/ }).first().click();
    await expect(page.getByText("Link copiado al portapapeles")).toBeVisible();
    await dialog.getByRole("button", { name: /Ir a la propiedad/ }).click();

    // Una sola ficha para la dirección, con propietarios e inquilinos
    await expect(page.getByRole("heading", { name: `E2E Segunda ${RUN}`, level: 2 })).toBeVisible();
    await expect(propSel(page).getByText(`Ana Existente${RUN}`)).toBeVisible();
    await expect(propSel(page).getByText("Propietario existente vinculado")).toBeVisible();
    await expect(propSel(page).getByText("Dueño nuevo")).toBeVisible();
    await expect(propSel(page).getByText("Pendiente de completar")).toBeVisible();
    await expect(inqSel(page).getByText("Familia Pérez")).toBeVisible();

    const inmId = Number(sql(`SELECT id FROM inmuebles WHERE direccion = 'E2E Segunda ${RUN}'`));
    expect(sql(`SELECT count(*) FROM inmuebles WHERE direccion = 'E2E Segunda ${RUN}'`)).toBe("1");
    expect(sql(`SELECT string_agg(tipo || ':' || cantidad_personas, ',' ORDER BY tipo) FROM solicitudes WHERE inmueble_id = ${inmId}`)).toBe("inquilino:2,propietario:1");
    expect(sql(`SELECT count(*) FROM solicitudes WHERE propietario_id = ${propExistenteId}`)).toBe("0"); // no se le pidieron datos de nuevo

    // El propietario nuevo completa su enlace → aparece en la misma ficha (sin duplicarla)
    const solNuevo = sqlJson<{ id: number; token: string }>(`SELECT to_json(s) FROM solicitudes s WHERE inmueble_id = ${inmId} AND tipo = 'propietario'`);
    completarPropietarioPorSql(solNuevo, { nombre: "Pedro", apellido: `Nuevo${RUN}`, dni: String(dniBase + 8) });
    await abrirPropiedad(page, `E2E Segunda ${RUN}`);
    await expect(propSel(page).getByText(`Pedro Nuevo${RUN}`)).toBeVisible();
    expect(sql(`SELECT count(*) FROM inmuebles WHERE direccion = 'E2E Segunda ${RUN}'`)).toBe("1");
  });

  test("propiedad antigua: agregar un propietario nuevo por enlace y asignar uno registrado", async ({ page }) => {
    // Propiedad "vieja": sólo tiene una solicitud de inquilinos creada antes del cambio.
    const vieja = sqlJson<{ id: number; inmueble_id: number }>(
      `WITH r AS (INSERT INTO solicitudes (direccion, cantidad_personas, nombre_ref) VALUES ('E2E Antigua ${RUN}', 1, 'Inquilino viejo') RETURNING *) SELECT to_json(r) FROM r`);
    const antes = sql(`SELECT md5(string_agg(s::text, '|' ORDER BY id)) FROM solicitudes s WHERE tipo = 'inquilino' AND inmueble_id = ${vieja.inmueble_id}`);

    await useLocalSupabase(page, { admin: true });
    await abrirPropiedad(page, `E2E Antigua ${RUN}`);
    await expect(propSel(page).getByText("Sin propietarios vinculados.")).toBeVisible();

    // 1) Solicitar datos a un propietario nuevo
    await propSel(page).getByRole("button", { name: /Agregar propietario/ }).first().click();
    let dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Agregar propietario" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Continuar sin propietario/ })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Generar enlace" }).click();
    await expect(dialog.getByText(/Elegí una opción/)).toBeVisible();
    await dialog.getByRole("button", { name: /Solicitar datos a un propietario nuevo/ }).click();
    await dialog.getByRole("button", { name: "Generar enlace" }).click();
    await expect(dialog.getByText("Enlace generado")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Copiar link/ })).toHaveCount(1);
    await dialog.getByRole("button", { name: /Ir a la propiedad/ }).click();
    await expect(propSel(page).getByText("Propietario nuevo")).toBeVisible();
    await expect(propSel(page).getByText("Pendiente de completar")).toBeVisible();
    // Pendiente: se gestiona desde la propiedad sin esperar a que complete
    await expect(propSel(page).getByRole("button", { name: /Copiar link/ })).toBeVisible();
    await expect(propSel(page).getByRole("button", { name: /Eliminar solicitud/ })).toBeVisible();

    // 2) Asignar un propietario registrado
    await propSel(page).getByRole("button", { name: /Agregar propietario/ }).first().click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Asignar propietario existente/ }).click();
    await dialog.getByPlaceholder(/Buscar por nombre, apellido o DNI/).fill(`Existente${RUN}`);
    await dialog.getByRole("button", { name: new RegExp(`Ana Existente${RUN}`) }).click();
    await dialog.getByRole("button", { name: "Vincular propietario" }).click();
    await expect(dialog.getByText("Propietario vinculado")).toBeVisible();
    await dialog.getByRole("button", { name: /Ir a la propiedad/ }).click();
    await expect(propSel(page).getByText(`Ana Existente${RUN}`)).toBeVisible();

    // Misma ficha, inquilinos anteriores intactos, sin pedirle datos a Ana
    expect(sql(`SELECT count(*) FROM inmuebles WHERE direccion = 'E2E Antigua ${RUN}'`)).toBe("1");
    expect(sql(`SELECT md5(string_agg(s::text, '|' ORDER BY id)) FROM solicitudes s WHERE tipo = 'inquilino' AND inmueble_id = ${vieja.inmueble_id}`)).toBe(antes);
    expect(sql(`SELECT count(*) FROM solicitudes WHERE tipo = 'propietario' AND inmueble_id = ${vieja.inmueble_id}`)).toBe("1");
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE inmueble_id = ${vieja.inmueble_id} AND propietario_id = ${propExistenteId} AND desvinculado_at IS NULL`)).toBe("1");
  });

  test("registro de propietarios: buscar, ver documentación, imprimir, editar y desvincular", async ({ page }, testInfo) => {
    await useLocalSupabase(page, { admin: true });
    await page.goto("/admin");
    await page.getByRole("button", { name: "Propietarios", exact: true }).click();
    await expect(page.getByRole("button", { name: /Solicitar datos a un propietario/ })).toBeVisible();
    await page.getByPlaceholder(/Buscar por nombre, apellido, DNI o teléfono/).fill(dniExistente.slice(0, 5));
    await page.getByRole("button", { name: new RegExp(`Ana Existente${RUN}`) }).click();

    // Ficha con sus tres propiedades y su documentación (enlaces firmados: bucket privado)
    await expect(page.getByRole("heading", { name: `Ana Existente${RUN}` })).toBeVisible();
    await expect(page.getByText(`E2E Primera ${RUN}`)).toBeVisible();
    await expect(page.getByText(`E2E Segunda ${RUN}`)).toBeVisible();
    await expect(page.getByText(`E2E Antigua ${RUN}`)).toBeVisible();
    const fotos = page.locator("section", { has: page.getByRole("heading", { name: "Documentación" }) }).locator("img");
    await expect(fotos).toHaveCount(2);
    for (const src of await fotos.evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src))) {
      expect(src).toContain("/storage/v1/object/sign/solicitudes-docs/");
    }

    // Imprimir ficha: arma la hoja A4 (oculta en pantalla) y abre el diálogo de impresión
    await page.evaluate(() => { (window as unknown as { impresiones: number }).impresiones = 0; window.print = () => { (window as unknown as { impresiones: number }).impresiones++; }; });
    await page.getByRole("button", { name: /Imprimir ficha/ }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { impresiones: number }).impresiones)).toBe(1);
    const hoja = page.locator("#ficha-imprimible");
    await expect(hoja).toBeHidden(); // en pantalla no se ve
    await expect(hoja).toContainText(`Ana Existente${RUN}`);
    await expect(hoja).toContainText(`DNI ${dniExistente}`);
    await expect(hoja).toContainText(`E2E Primera ${RUN}`);
    await expect(hoja).toContainText(`E2E Antigua ${RUN}`);
    const fotosHoja = await hoja.locator("figure img").evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src));
    expect(fotosHoja).toHaveLength(2);
    for (const src of fotosHoja) expect(src).toContain("/storage/v1/object/sign/solicitudes-docs/");
    await page.emulateMedia({ media: "print" });
    await expect(hoja).toBeVisible(); // al imprimir solo se ve la hoja
    await expect(page.getByRole("button", { name: /Editar datos/ })).toBeHidden();
    await page.pdf({ path: testInfo.outputPath("ficha-propietario.pdf"), format: "A4", printBackground: true, preferCSSPageSize: true });
    await page.emulateMedia({ media: "screen" });

    // Editar: se refleja en todas las propiedades
    await page.getByRole("button", { name: /Editar datos/ }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByPlaceholder("11 xxxx-xxxx").fill("11 9999-0000");
    await dlg.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.getByText("11 9999-0000").first()).toBeVisible();
    expect(sql(`SELECT celular || ',' || (dni_frente_url IS NOT NULL)::text FROM propietarios WHERE id = ${propExistenteId}`)).toBe("11 9999-0000,true");

    // Ir a una propiedad desde la ficha y ver el dato actualizado
    await page.getByRole("button", { name: new RegExp(`^E2E Segunda ${RUN}`) }).click();
    await expect(page.getByRole("heading", { name: `E2E Segunda ${RUN}` })).toBeVisible();
    await expect(page.getByText(/11 9999-0000/)).toBeVisible();

    // Desvincular (con confirmación) sin eliminar al propietario
    const fila = page.locator("div.px-5.py-4", { hasText: `Ana Existente${RUN}` });
    await fila.getByRole("button", { name: /Desvincular/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Desvincular" }).click();
    await expect(page.getByText("Propietario desvinculado")).toBeVisible();
    expect(sql(`SELECT count(*) FROM propietarios WHERE id = ${propExistenteId}`)).toBe("1");
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = ${propExistenteId} AND desvinculado_at IS NULL`)).toBe("2");
  });

  test("eliminar solicitudes pendientes y completadas: van a la papelera, el enlace deja de funcionar y no se borra nada", async ({ page }) => {
    await useLocalSupabase(page, { admin: true });
    const inmSeg = Number(sql(`SELECT id FROM inmuebles WHERE direccion = 'E2E Segunda ${RUN}'`));
    const pedro = sqlJson<{ id: number }>(`SELECT to_json(p) FROM propietarios p WHERE apellido = 'Nuevo${RUN}'`);
    // Pedro también es propietario de otra propiedad
    const otra = sqlJson<{ id: number }>(`SELECT to_json(inmueble_obtener_o_crear('E2E Otra de Pedro ${RUN}'))`, "authenticated");
    sql(`INSERT INTO inmueble_propietarios (inmueble_id, propietario_id, origen) VALUES (${otra.id}, ${pedro.id}, 'manual')`, "authenticated");
    const solPedro = sqlJson<{ id: number; token: string }>(`SELECT to_json(s) FROM solicitudes s WHERE inmueble_id = ${inmSeg} AND tipo = 'propietario'`);
    const solInq = sqlJson<{ id: number; token: string }>(`SELECT to_json(s) FROM solicitudes s WHERE inmueble_id = ${inmSeg} AND tipo = 'inquilino'`);
    sql(`INSERT INTO storage.objects (bucket_id, name) VALUES ('solicitudes-docs', 'solicitud-${solPedro.id}/persona-1/frente-1.jpg'), ('solicitudes-docs', 'solicitud-${solPedro.id}/persona-1/dorso-1.jpg'), ('solicitudes-docs', 'solicitud-${solPedro.id}/solicitud.pdf')`);

    await abrirPropiedad(page, `E2E Segunda ${RUN}`);

    // 1) Solicitud COMPLETADA de propietario
    const filaPedro = propSel(page).locator("div.px-5.py-4", { hasText: `Pedro Nuevo${RUN}` });
    await filaPedro.getByRole("button", { name: /Eliminar solicitud/ }).click();
    const alerta = page.getByRole("alertdialog");
    await expect(alerta).toContainText("El propietario sigue en el registro general");
    await expect(alerta).toContainText("No se borra ningún dato");
    await alerta.getByRole("button", { name: "Mover a la papelera" }).click();
    await expect(page.getByText("Solicitud movida a la papelera")).toBeVisible();
    await expect.poll(() => sql(`SELECT (eliminada_at IS NOT NULL)::text FROM solicitudes WHERE id = ${solPedro.id}`)).toBe("true");
    expect(sql(`SELECT count(*) FROM fichas_personas WHERE solicitud_id = ${solPedro.id}`)).toBe("1");
    expect(sql(`SELECT datos_completos::text FROM propietarios WHERE id = ${pedro.id}`)).toBe("true");
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = ${pedro.id} AND desvinculado_at IS NULL`)).toBe("2");
    // No se borra ningún archivo (fotos ni PDF)
    expect(sql(`SELECT count(*) FROM storage.objects WHERE name LIKE 'solicitud-${solPedro.id}/%'`)).toBe("3");
    await expect(propSel(page).getByText(`Pedro Nuevo${RUN}`)).toBeVisible();

    // 2) Solicitud PENDIENTE de inquilinos
    await inqSel(page).locator("div.px-5.py-4", { hasText: "Familia Pérez" }).getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toContainText("el enlace deja de funcionar");
    await page.getByRole("alertdialog").getByRole("button", { name: "Volver", exact: true }).click(); // primero se arrepiente
    expect(sql(`SELECT (eliminada_at IS NULL)::text FROM solicitudes WHERE id = ${solInq.id}`)).toBe("true");
    await inqSel(page).locator("div.px-5.py-4", { hasText: "Familia Pérez" }).getByRole("button", { name: "Eliminar", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Mover a la papelera" }).click();
    await expect.poll(() => sql(`SELECT (eliminada_at IS NOT NULL)::text FROM solicitudes WHERE id = ${solInq.id}`)).toBe("true");
    await expect(inqSel(page).getByText("Familia Pérez")).toHaveCount(0);

    // 3) Solicitud COMPLETADA de inquilinos (en la propiedad antigua)
    const inmAnt = Number(sql(`SELECT id FROM inmuebles WHERE direccion = 'E2E Antigua ${RUN}'`));
    sql(`UPDATE solicitudes SET estado = 'completada', fecha_completada = now() WHERE inmueble_id = ${inmAnt} AND tipo = 'inquilino'`);
    await abrirPropiedad(page, `E2E Antigua ${RUN}`);
    await inqSel(page).locator("div.px-5.py-4", { hasText: "Inquilino viejo" }).getByRole("button", { name: "Eliminar", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Mover a la papelera" }).click();
    await expect.poll(() => sql(`SELECT count(*) FROM solicitudes WHERE inmueble_id = ${inmAnt} AND tipo = 'inquilino' AND eliminada_at IS NOT NULL`)).toBe("1");

    // Los enlaces eliminados dejan de funcionar
    for (const s of [solPedro, solInq]) {
      await page.goto(`/ficha/index?id=${s.id}&t=${s.token}`);
      await expect(page.getByRole("heading", { name: "Solicitud no encontrada" })).toBeVisible();
    }

    // Papelera: se ven y se restauran; el enlace vuelve a funcionar
    await page.goto("/admin");
    await page.getByRole("button", { name: "Solicitudes de datos" }).click();
    await page.getByRole("button", { name: /Papelera \(\d+\)/ }).click();
    await expect(page.getByRole("heading", { name: "Papelera" })).toBeVisible();
    const filaInq = page.locator("div.px-5.flex-wrap", { hasText: new RegExp(`#${solInq.id} ·`) });
    await expect(filaInq).toContainText("Familia Pérez");
    await filaInq.getByRole("button", { name: /Restaurar/ }).click();
    await expect(page.getByText("Solicitud restaurada")).toBeVisible();
    await expect(page.getByRole("heading", { name: `E2E Segunda ${RUN}`, level: 2 })).toBeVisible();
    await expect(inqSel(page).getByText("Familia Pérez")).toBeVisible();
    await page.goto(`/ficha/index?id=${solInq.id}&t=${solInq.token}`);
    await expect(page.getByRole("button", { name: "Comenzar" })).toBeVisible();
  });

  test("eliminar una propiedad la manda a la papelera sin borrar nada, y se puede restaurar", async ({ page }) => {
    await useLocalSupabase(page, { admin: true });
    const inmAnt = Number(sql(`SELECT id FROM inmuebles WHERE direccion = 'E2E Antigua ${RUN}'`));
    const pendiente = sqlJson<{ id: number; token: string }>(`SELECT to_json(s) FROM solicitudes s WHERE inmueble_id = ${inmAnt} AND tipo = 'propietario'`);
    await abrirPropiedad(page, `E2E Antigua ${RUN}`);
    await page.getByRole("button", { name: "Eliminar", exact: true }).first().click();
    const alerta = page.getByRole("alertdialog");
    await expect(alerta).toContainText("No se borra ningún dato");
    await alerta.getByRole("button", { name: "Mover a la papelera" }).click();
    await expect(page.getByText("Propiedad movida a la papelera")).toBeVisible();
    expect(sql(`SELECT (eliminado_at IS NOT NULL)::text FROM inmuebles WHERE id = ${inmAnt}`)).toBe("true");
    expect(sql(`SELECT count(*) FROM solicitudes WHERE inmueble_id = ${inmAnt} AND eliminada_at IS NULL`)).toBe("0");
    expect(sql(`SELECT count(*) FROM propietarios WHERE id = ${propExistenteId}`)).toBe("1");
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = ${propExistenteId} AND desvinculado_at IS NULL`)).toBe("1"); // E2E Primera
    await page.goto(`/ficha/index?id=${pendiente.id}&t=${pendiente.token}`);
    await expect(page.getByRole("heading", { name: "Solicitud no encontrada" })).toBeVisible();

    // Restaurar la propiedad: vuelve con sus solicitudes y su propietario
    await page.goto("/admin");
    await page.getByRole("button", { name: "Solicitudes de datos" }).click();
    await page.getByRole("button", { name: /Papelera/ }).click();
    await page.locator("section", { hasText: `E2E Antigua ${RUN}` }).getByRole("button", { name: /Restaurar propiedad/ }).click();
    await expect(page.getByText("Propiedad restaurada")).toBeVisible();
    await expect(page.getByRole("heading", { name: `E2E Antigua ${RUN}`, level: 2 })).toBeVisible();
    await expect(propSel(page).getByText(`Ana Existente${RUN}`)).toBeVisible();
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = ${propExistenteId} AND desvinculado_at IS NULL`)).toBe("2");
    await page.goto(`/ficha/index?id=${pendiente.id}&t=${pendiente.token}`);
    await expect(page.getByRole("button", { name: "Comenzar" })).toBeVisible();
  });

  test("cancelar una solicitud pendiente pide confirmación y conserva el historial", async ({ page }) => {
    nuevoLote(`E2E Cancelar ${RUN}`, "", "", [{ nombre_ref: "Inquilino Uno" }], []);
    await useLocalSupabase(page, { admin: true });
    await abrirPropiedad(page, `E2E Cancelar ${RUN}`);

    const fila = page.locator("div.px-5.py-4", { hasText: "Inquilino Uno" });
    await fila.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("¿Cancelar esta solicitud?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar solicitud" }).click();
    await expect(page.getByText("Solicitud cancelada")).toBeVisible();
    expect(sql(`SELECT estado FROM solicitudes WHERE nombre_ref = 'Inquilino Uno' AND direccion LIKE 'E2E Cancelar ${RUN}%'`)).toBe("cancelada");
    await expect(page.getByText(/Historial de inquilinos \(1\)/)).toBeVisible();
  });
});
