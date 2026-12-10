// electron-builder configuration for the Windows builds (NSIS installer + single-file portable).
// The values were proven on a non-admin Windows 11 machine without Developer Mode.
// .cjs on purpose: the root package.json says "type": "module".

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.paperstarmap.app',
  productName: 'Paper Starmap',
  copyright: 'Copyright © 2026 Paper Starmap',

  // ./app is produced by scripts/build.mjs: bundled main + preload + renderer and a minimal
  // package.json. It has no node_modules, so there is nothing to rebuild or prune.
  directories: { app: 'app', output: 'dist', buildResources: 'build' },
  files: ['**/*'],
  asar: true,
  npmRebuild: false,

  // Chromium ships 55 locale packs; keep the ones this app has a UI for.
  electronLanguages: ['en-US', 'zh-TW', 'zh-CN'],

  // electron-builder no longer reads ELECTRON_CACHE by itself.
  electronDownload: process.env.ELECTRON_CACHE ? { cache: process.env.ELECTRON_CACHE } : undefined,

  compression: 'normal',
  publish: null,

  win: {
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
    ],
    // A ready-made .ico (scripts/make-icons.mjs): no PNG -> ICO conversion step is needed.
    icon: 'build/icon.ico',
  },

  nsis: {
    // A normal wizard: per-user (no administrator rights needed), folder can be chosen.
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    allowElevation: false,
    include: 'build/installer.nsh',
    installerLanguages: ['en_US', 'zh_TW', 'zh_CN'],
    displayLanguageSelector: false, // follows the Windows display language
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Paper Starmap',
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    uninstallDisplayName: '${productName} ${version}',
    artifactName: 'PaperStarmap-${version}-win-${arch}-setup.${ext}',
    // No auto-updater: skip the block map and let both targets share one compressed payload.
    differentialPackage: false,
    preCompressedFileExtensions: null,
    packElevateHelper: true,
  },

  portable: {
    artifactName: 'PaperStarmap-${version}-win-${arch}-portable.${ext}',
    unpackDirName: 'PaperStarmap-portable',
    splashImage: 'build/splash.bmp',
  },
};
