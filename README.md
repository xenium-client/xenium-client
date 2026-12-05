# Xenium Client

Launcher de Minecraft Java de código abierto, hecho con Electron.

## Características

- Instancias independientes (carpeta, versión, RAM y ajustes propios)
- Loaders: Vanilla, Fabric, Quilt y Forge
- Inicio de sesión con Microsoft u offline
- Gestor de mods (importar, activar/desactivar, eliminar), explorador de Modrinth y modpacks
- Skins y capas, copias de seguridad, Xenium Optimizer (RAM/JVM)
- Descarga automática de Java según la versión de Minecraft
- Avisos de versiones y novedades desde GitHub

## Requisitos

- Windows 10/11
- [Node.js LTS](https://nodejs.org)

## Ejecutar en desarrollo

```bash
npm install
npm start
```

## Crear el instalador

En Windows, abre `CREAR-INSTALADOR.bat`, o ejecuta:

```bash
npm run dist
```

El instalador queda en la carpeta `dist/`.

## Actualizaciones y anuncios

En **Ajustes > Launcher** puedes poner `usuario/repositorio`. Xenium leerá:

- las *Releases* del repositorio para avisar de nuevas versiones;
- un archivo `announcements.json` en la raíz del repositorio (ver `data/announcements.example.json`).

## Contribuir

Las contribuciones son bienvenidas: abre un *issue* o un *pull request*.

## Licencia

[MIT](LICENSE)

Xenium Client no está afiliado a Mojang ni a Microsoft. Minecraft es una marca de Mojang AB.
