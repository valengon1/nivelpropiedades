import { test, expect, type Page } from "@playwright/test";
import { DB, sql, sqlJson, useLocalSupabase } from "./helpers/supabaseLocal";

// E2E del módulo de propiedades, propietarios e inquilinos contra una base
// Postgres LOCAL con las migraciones reales (ver tests/fixtures/README.md).
// Sin GESTION_DB estos tests se saltean: nunca tocan producción.

test.skip(!DB, "Requiere GESTION_DB (base Postgres local). Ver tests/fixtures/README.md");
test.describe.configure({ mode: "serial" });

const RUN = Date.now().toString().slice(-6);
const dniBase = Number(RUN) * 10; // DNI únicos por corrida (7-8 dígitos)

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
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name.includes("iPhone"), "Los inputs de WebKit móvil se prueban en tests/mobile.spec.ts");
  });

  test("propietario nuevo: completa sólo datos personales y domicilio, y queda registrado y vinculado", async ({ page }, testInfo) => {
    const dni = String(dniBase + testInfo.workerIndex + (testInfo.project.name.includes("Android") ? 1 : 0));
    const { inmuebleId, sols } = nuevoLote(`E2E Libertador ${RUN}`, "3", "B", [], [{ nombre_ref: "Dueño E2E" }]);
    const s = sols[0];
    await useLocalSupabase(page);
    await page.goto(`/ficha/index?id=${s.id}&t=${s.token}`);

    await expect(page.getByRole("heading", { name: "Ficha de Datos del Propietario" })).toBeVisible();
    await expect(page.getByText(`E2E Libertador ${RUN} · Piso 3 · Depto B`)).toBeVisible();
    await page.getByRole("button", { name: "Comenzar" }).click();

    await expect(page.getByText("Paso 1 de 3")).toBeVisible();
    await completarDatosPersonales(page, { nombre: "Roberto", apellido: "Martínez", dni });
    await completarDomicilio(page);

    // Después del domicilio termina: no hay datos laborales ni documentación.
    await expect(page.getByRole("heading", { name: "Revisión", exact: true })).toBeVisible();
    await expect(page.getByText("Paso 3 de 3")).toBeVisible();
    await expect(page.getByText("Datos laborales")).toHaveCount(0);
    await expect(page.getByText("Laboral", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: /Confirmar y enviar/ }).click();

    await expect(page.getByRole("heading", { name: "Declaración final" })).toBeVisible();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Finalizar solicitud" }).click();
    await expect(page.getByRole("heading", { name: "¡Solicitud enviada con éxito!" })).toBeVisible({ timeout: 20_000 });

    const prop = sqlJson<{ id: number; datos_completos: boolean; celular: string }>(
      `SELECT to_json(p) FROM propietarios p WHERE dni_normalizado = '${dni}'`);
    expect(prop.datos_completos).toBe(true);
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE inmueble_id = ${inmuebleId} AND propietario_id = ${prop.id} AND desvinculado_at IS NULL`)).toBe("1");
    expect(sql(`SELECT estado || ',' || coalesce(propietario_id::text,'') FROM solicitudes WHERE id = ${s.id}`)).toBe(`completada,${prop.id}`);
    expect(sql(`SELECT (trabaja IS NULL AND empresa IS NULL AND dni_frente_url IS NULL)::text FROM fichas_personas WHERE solicitud_id = ${s.id}`)).toBe("true");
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

  test("asistente: propiedad nueva + 2 inquilinos + propietario existente + propietario nuevo", async ({ page }) => {
    // Propietario ya registrado (con datos completos) y vinculado a otra propiedad.
    propExistenteId = Number(sql(`
      WITH p AS (INSERT INTO propietarios (nombre, apellido, dni, cuit_cuil, fecha_nacimiento, estado_civil, dom_calle, dom_numero,
        dom_localidad, dom_provincia, dom_cp, telefono_particular, celular, email)
        VALUES ('Ana', 'Existente${RUN}', '${dniExistente}', '27-1-1', '1980-01-01', 'soltero', 'Mitre', '1', 'Morón', 'Buenos Aires',
        '1708', '011 1111-1111', '11 1111-1111', 'ana@mail.com') RETURNING id)
      SELECT id FROM p`, "authenticated"));
    const primera = sqlJson<{ id: number }>(`SELECT to_json(inmueble_obtener_o_crear('E2E Primera ${RUN}'))`, "authenticated");
    sql(`INSERT INTO inmueble_propietarios (inmueble_id, propietario_id, origen) VALUES (${primera.id}, ${propExistenteId}, 'manual')`, "authenticated");

    await useLocalSupabase(page, { admin: true });
    await page.goto("/admin");
    await page.getByRole("button", { name: "Solicitudes de datos" }).click();
    await page.getByRole("button", { name: /Generar nueva solicitud/ }).click();

    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /Nueva dirección/ }).click();
    await dialog.getByLabel(/Dirección \(calle/).fill(`E2E Segunda ${RUN}`);
    await dialog.getByLabel(/Piso/).fill("2");
    await dialog.getByLabel(/Depto/).fill("C");
    await dialog.getByRole("button", { name: /Siguiente/ }).click();

    await dialog.getByRole("button", { name: "2", exact: true }).click();
    await dialog.getByLabel("Referencia del inquilino 1").fill("Inquilino Uno");
    await dialog.getByLabel("Referencia del inquilino 2").fill("Inquilino Dos");
    await dialog.getByRole("button", { name: /Siguiente/ }).click();

    await dialog.getByRole("button", { name: "Existente", exact: true }).click();
    await dialog.getByPlaceholder(/Buscar por nombre, apellido o DNI/).fill(dniExistente);
    await dialog.getByRole("button", { name: new RegExp(`Ana Existente${RUN}`) }).click();
    await dialog.getByRole("button", { name: "Listo" }).click();
    await dialog.getByRole("button", { name: "+ Agregar nuevo propietario" }).click();
    await dialog.getByLabel("Referencia del propietario nuevo 1").fill("Dueño nuevo");
    await dialog.getByRole("button", { name: /Siguiente/ }).click();

    await expect(dialog.getByText(`E2E Segunda ${RUN} · Piso 2 · Depto C`)).toBeVisible();
    await expect(dialog.getByText("Se generarán 3 enlaces individuales", { exact: false })).toBeVisible();
    await dialog.getByRole("button", { name: /Generar enlaces/ }).click();

    await expect(dialog.getByText("Solicitudes generadas")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Copiar link/ })).toHaveCount(3);
    await expect(dialog.getByText("Propietario existente vinculado")).toBeVisible();
    await dialog.getByRole("button", { name: /Ir a la propiedad/ }).click();

    // Vista de la propiedad: secciones separadas
    await expect(page.getByRole("heading", { name: `E2E Segunda ${RUN}` })).toBeVisible();
    const props = page.locator("section", { has: page.getByRole("heading", { name: /Propietarios/ }) });
    const inqs = page.locator("section", { has: page.getByRole("heading", { name: /Inquilinos/ }) });
    await expect(props.getByText(`Ana Existente${RUN}`)).toBeVisible();
    await expect(props.getByText("Propietario existente vinculado")).toBeVisible();
    await expect(props.getByText("Dueño nuevo")).toBeVisible();
    await expect(props.getByText("Pendiente de completar")).toBeVisible();
    await expect(inqs.getByText("Inquilino Uno")).toBeVisible();
    await expect(inqs.getByText("Inquilino Dos")).toBeVisible();

    const inmId = Number(sql(`SELECT id FROM inmuebles WHERE direccion = 'E2E Segunda ${RUN}'`));
    expect(sql(`SELECT count(*) FROM solicitudes WHERE inmueble_id = ${inmId}`)).toBe("3");
    expect(sql(`SELECT count(*) FROM solicitudes WHERE propietario_id = ${propExistenteId}`)).toBe("0"); // no se le pidieron datos de nuevo
    expect(sql(`SELECT count(*) FROM propietarios WHERE dni_normalizado = '${dniExistente}'`)).toBe("1");
  });

  test("registro de propietarios: buscar, ver sus propiedades, editar y desvincular", async ({ page }) => {
    await useLocalSupabase(page, { admin: true });
    await page.goto("/admin");
    await page.getByRole("button", { name: "Propietarios", exact: true }).click();
    await page.getByPlaceholder(/Buscar por nombre, apellido, DNI o teléfono/).fill(dniExistente.slice(0, 5));
    await page.getByRole("button", { name: new RegExp(`Ana Existente${RUN}`) }).click();

    // Ficha con sus dos propiedades
    await expect(page.getByRole("heading", { name: `Ana Existente${RUN}` })).toBeVisible();
    await expect(page.getByText(`E2E Primera ${RUN}`)).toBeVisible();
    await expect(page.getByText(`E2E Segunda ${RUN}`)).toBeVisible();

    // Editar: se refleja en todas las propiedades
    await page.getByRole("button", { name: /Editar datos/ }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByPlaceholder("11 xxxx-xxxx").fill("11 9999-0000");
    await dlg.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.getByText("11 9999-0000").first()).toBeVisible();
    expect(sql(`SELECT celular FROM propietarios WHERE id = ${propExistenteId}`)).toBe("11 9999-0000");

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
    expect(sql(`SELECT count(*) FROM inmueble_propietarios WHERE propietario_id = ${propExistenteId} AND desvinculado_at IS NULL`)).toBe("1");
  });

  test("cancelar una solicitud pendiente pide confirmación y conserva el historial", async ({ page }) => {
    await useLocalSupabase(page, { admin: true });
    await page.goto("/admin");
    await page.getByRole("button", { name: "Solicitudes de datos" }).click();
    await page.getByPlaceholder(/Buscar por dirección/).fill(`E2E Segunda ${RUN}`);
    await page.getByRole("button", { name: new RegExp(`E2E Segunda ${RUN}`) }).click();

    const fila = page.locator("div.px-5.py-4", { hasText: "Inquilino Uno" });
    await fila.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("¿Cancelar esta solicitud?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar solicitud" }).click();
    await expect(page.getByText("Solicitud cancelada")).toBeVisible();
    expect(sql(`SELECT estado FROM solicitudes WHERE nombre_ref = 'Inquilino Uno' AND direccion LIKE 'E2E Segunda ${RUN}%'`)).toBe("cancelada");
    await expect(page.getByText(/Historial de inquilinos \(1\)/)).toBeVisible();
  });
});
