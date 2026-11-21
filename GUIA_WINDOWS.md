# MiniMarket API — OpenCode + OpenSpec (Windows / PowerShell)

Este ZIP **sí** contiene estructura nativa de OpenSpec para **cambios pendientes**. No incluye comandos autogenerados `.opencode/`: los genera la versión instalada de OpenSpec en tu equipo al ejecutar `openspec init`. `openspec/specs/` empieza vacío porque no hay funcionalidades implementadas todavía.

## Requisitos
- Node.js compatible (recomendado 22.12+; comprobar requisitos actuales de OpenSpec), npm y Git.
- OpenCode y cuenta/proveedor de modelo configurado.
- MongoDB Atlas con despliegue compatible con transacciones. Variables sensibles solo en `.env` local, jamás en el ZIP ni Git.

## Primer inicio, PowerShell
```powershell
node -v
npm -v
npm install -g opencode-ai@latest
npm install -g @fission-ai/openspec@latest
opencode --version
openspec --version
mkdir C:\proyectos\minimarket-api
cd C:\proyectos\minimarket-api
# Extraer EN ESTA CARPETA el contenido del ZIP: AGENTS.md, openspec/, reference/, modules/, prompts/, etc.
openspec init
# Seleccionar OpenCode cuando lo solicite; conservar openspec/config.yaml existente.
opencode
```
Si `opencode` ya está instalado, omití su instalación. Si `openspec init` ofrece sustituir archivos configurados, revisá antes de aceptar; no descartes la configuración y los changes del ZIP.

## Muy importante: dónde ejecutar cada comando
- **PowerShell**: `openspec init`, `openspec list`, `openspec status --change 01-base`.
- **Chat de OpenCode**: `/opsx-propose`, `/opsx-apply`, `/opsx-archive`. OpenCode utiliza normalmente guion (`-`) porque sus archivos de comandos son `.opencode/commands/opsx-*.md`; no usar automáticamente `/opsx:apply`.
- Si no aparecen los comandos: cerrá y reabrí OpenCode tras `openspec init`; mirá el resumen que imprime la inicialización.

## Primera ejecución
1. En PowerShell: `openspec list` para revisar que detecta los cambios pendientes.
2. En OpenCode, pegá este mensaje normal (sin comando):
   ```
   Leé AGENTS.md, reference/01-requisitos.md, reference/02-arquitectura.md,
   reference/04-datos-y-reglas.md y openspec/changes/01-base/.
   Comprobá el estado del repositorio y revisá proposal.md, design.md,
   tasks.md y specs/base-servidor/spec.md. No escribas código todavía.
   Señalá inconsistencias o dependencias y pedime autorización para implementar.
   ```
3. Revisá la propuesta. Como el cambio `01-base` YA está predefinido, **no hace falta invocar `/opsx-propose` para recrearlo**.
4. Cuando esté correcto, en el chat escribí `/opsx-apply 01-base` (si tu instalación pide seleccionar un cambio, elegí `01-base`).
5. Revisá archivos, rutas, pruebas ejecutadas y `.env.example`; no copies secretos al chat.
6. Para validar formalmente, habilitá el perfil ampliado (ver abajo) o solicitá la verificación como instrucción normal. No archives un cambio con pruebas críticas fallidas.
7. Luego `/opsx-archive 01-base` para actualizar las specs principales y archivar el cambio. **Solo entonces** seguí con el módulo `02-auth`.

## Orden de los cambios
1. `01-base` — base-servidor
2. `02-auth` — autenticacion-usuarios
3. `03-catalogos` — categorias-proveedores
4. `04-productos` — productos-precios
5. `05-inventario` — inventario-movimientos
6. `06-ventas` — ventas-cancelaciones
7. `07-tickets` — tickets-comercio
8. `08-pedidos` — pedidos-reposicion
9. `09-reportes` — reportes
10. `10-entrega` — documentacion-pruebas

**Dependencia cruzada:** el módulo 06 necesita congelar los datos del comercio al confirmar ventas. Crear el modelo mínimo BusinessSettings al implementar 06 o adelantar solamente ese subcomponente; el 07 genera el PDF y la API de configuración. Nunca omitir el snapshot histórico.

## Habilitar `/opsx-verify` si no aparece
En PowerShell, dentro del proyecto:
```powershell
openspec config profile
# Elegir el perfil ampliado / comandos adicionales, con verify
openspec update
```
Reiniciar OpenCode. Después de cada `/opsx-apply <cambio>`, ejecutar `/opsx-verify <cambio>` antes de archivar, si disponible. El conjunto de comandos depende de tu versión de OpenSpec.

## ¿Y los prompts anteriores?
- `openspec/changes/` es la estructura **nativa** para OpenSpec.
- `modules/` contiene listas de verificación detalladas.
- `reference/` registra todas las decisiones del grilling y funciona como fuente de requisitos.
- `prompts/` y `originales/` quedan como material auxiliar: **no pegues a la vez un prompt de implementación antigua y `/opsx-apply`**, para no disparar dos implementaciones independientes.

## Git y entrega
```powershell
git init
git add .
git commit -m "docs: especificacion inicial OpenSpec MiniMarket API"
```
El repositorio no contiene aún el backend implementado. No publiques `.env`. Antes de entregar, generar Swagger completo y ejecutar realmente las pruebas.
